import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

import {
  PLAN_SETTINGS_PATH,
  SINGLE_MATCH_HREF,
  decodePlanIntent,
  encodePlanIntent,
  isSingleMatchIntent,
  parsePlanIntent,
  planIntentFromPath,
  planIntentHref,
} from "@/lib/billing/plan-intent";
import { dialogForIntent } from "@/lib/billing/plan-page-view";
import { referralPlanIntent } from "@/lib/billing/referral";
import { safeNext } from "@/lib/auth/safe-next";
import { PLAN_HREF } from "@/lib/services/credits/packs";

/**
 * `/sign-up?plan=<id>&period=<p>` from the landing site: the two values are
 * checked against the plan module wherever they are read, carried to
 * Settings › Plan, and open the checkout dialog there. Anything else is
 * dropped silently.
 */

test.describe("the two values", () => {
  test("a paid plan and a period are an intent", () => {
    expect(parsePlanIntent("player", "monthly")).toEqual({
      plan: "player",
      period: "monthly",
    });
    expect(parsePlanIntent("player-pro", "yearly")).toEqual({
      plan: "player-pro",
      period: "yearly",
    });
  });

  test("the ids from before the rename are read as the plans they became", () => {
    // The landing site still links `?plan=coach` until it is updated.
    expect(parsePlanIntent("coach", "monthly")).toEqual({
      plan: "player",
      period: "monthly",
    });
    expect(parsePlanIntent("coach-pro", "yearly")).toEqual({
      plan: "player-pro",
      period: "yearly",
    });
    expect(parsePlanIntent(["coach-pro", "player"], "monthly")).toEqual({
      plan: "player-pro",
      period: "monthly",
    });
    // The href and the cookie written from one carry the new id.
    const intent = parsePlanIntent("coach", "yearly")!;
    expect(planIntentHref(intent)).toBe(
      "/dashboard/settings/plan?plan=player&period=yearly",
    );
    expect(encodePlanIntent(intent)).toBe("player.yearly");
    // A path or cookie made before the rename still opens the checkout.
    expect(
      planIntentFromPath(
        "/dashboard/settings/plan?plan=coach-pro&period=monthly",
      ),
    ).toEqual({ plan: "player-pro", period: "monthly" });
    expect(decodePlanIntent("coach.monthly")).toEqual({
      plan: "player",
      period: "monthly",
    });
    // Only those two spellings: nothing near them.
    for (const plan of ["Coach", "coach_pro", "coachpro", "coach-pro "]) {
      expect(parsePlanIntent(plan, "monthly"), plan).toBeNull();
    }
  });

  test("free lands on Home as it always did", () => {
    expect(parsePlanIntent("free", "monthly")).toBeNull();
    expect(parsePlanIntent("free", undefined)).toBeNull();
  });

  test("anything else is dropped", () => {
    for (const [plan, period] of [
      ["player", undefined],
      ["player", ""],
      ["player", "weekly"],
      ["player", "Monthly"],
      ["Player", "monthly"],
      ["player_pro", "monthly"],
      ["pro", "monthly"],
      ["starter", "monthly"],
      ["elite", "yearly"],
      [undefined, "monthly"],
      [null, null],
      [42, "monthly"],
      ["__proto__", "monthly"],
      ["constructor", "yearly"],
      ["player&period=yearly", "monthly"],
      [{ plan: "player" }, "monthly"],
    ] as const) {
      expect(parsePlanIntent(plan, period), `${plan} / ${period}`).toBeNull();
    }
  });

  test("a repeated query value reads its first", () => {
    expect(parsePlanIntent(["player", "player-pro"], ["yearly"])).toEqual({
      plan: "player",
      period: "yearly",
    });
    expect(parsePlanIntent(["nope", "player"], "monthly")).toBeNull();
  });
});

test.describe("carried as the Plan page's own query", () => {
  test("the href is the Plan page with both values, and survives the next clamp", () => {
    const href = planIntentHref({ plan: "player-pro", period: "yearly" });
    expect(href).toBe("/dashboard/settings/plan?plan=player-pro&period=yearly");
    expect(safeNext(href)).toBe(href);
    expect(planIntentFromPath(href)).toEqual({
      plan: "player-pro",
      period: "yearly",
    });
    // One path for the page, wherever it is spelled.
    expect(PLAN_SETTINGS_PATH).toBe(PLAN_HREF);
  });

  test("only the Plan page's path carries one", () => {
    for (const path of [
      "/dashboard",
      "/dashboard/settings/plan",
      "/dashboard/settings/plan?plan=free&period=monthly",
      "/dashboard/settings/plan?plan=player",
      "/dashboard/settings/usage?plan=player&period=monthly",
      "/join/abc?plan=player&period=monthly",
      "https://evil.example/dashboard/settings/plan?plan=player&period=monthly",
      "//evil.example/dashboard/settings/plan?plan=player&period=monthly",
      "",
      null,
      undefined,
    ]) {
      expect(planIntentFromPath(path), String(path)).toBeNull();
    }
  });

  test("the cookie holds a plan name and a period and nothing else", () => {
    const intent = { plan: "player-pro", period: "monthly" } as const;
    expect(encodePlanIntent(intent)).toBe("player-pro.monthly");
    expect(decodePlanIntent("player-pro.monthly")).toEqual(intent);
    expect(decodePlanIntent("player.yearly")).toEqual({
      plan: "player",
      period: "yearly",
    });
    for (const value of [
      "",
      null,
      undefined,
      "player",
      ".monthly",
      "player.",
      "free.monthly",
      "player.monthly.extra",
      "player-pro/monthly",
      "elite.yearly",
    ]) {
      expect(decodePlanIntent(value), String(value)).toBeNull();
    }
  });
});

test.describe("what opens on arrival", () => {
  const playerMonthly = { plan: "player", period: "monthly" } as const;
  const proYearly = { plan: "player-pro", period: "yearly" } as const;

  test("a Free player gets the plan they picked, chosen", () => {
    expect(dialogForIntent(proYearly, "free")).toEqual({
      kind: "choose",
      plan: "player-pro",
      period: "yearly",
    });
  });

  test("Player who picked Player Pro gets the upgrade; nobody is sold the plan they have", () => {
    expect(dialogForIntent(proYearly, "player")).toEqual({ kind: "upgrade" });
    // A yearly Player is not offered the monthly-only Player Verified here.
    expect(dialogForIntent(proYearly, "player", "yearly")).toBeNull();
    expect(dialogForIntent(playerMonthly, "player")).toBeNull();
    expect(dialogForIntent(playerMonthly, "player-pro")).toBeNull();
    expect(dialogForIntent(proYearly, "player-pro")).toBeNull();
    expect(dialogForIntent(null, "free")).toBeNull();
  });
});

test.describe("an affiliate link's referral", () => {
  // Cj, 2026-12-03 (board 1b): a coach or creator link opens checkout on
  // Player, monthly, unless the link named Player Pro; a player's invite
  // link, and no link, land where they always did.
  test("a coach or creator referral opens Player, monthly", () => {
    for (const type of ["coach", "creator"]) {
      const intent = referralPlanIntent(type, null)!;
      expect(intent).toEqual({ plan: "player", period: "monthly" });
      expect(planIntentHref(intent)).toBe(
        "/dashboard/settings/plan?plan=player&period=monthly",
      );
    }
  });

  test("a link that named Player Pro opens Player Pro, monthly", () => {
    expect(planIntentHref(referralPlanIntent("creator", "player-pro")!)).toBe(
      "/dashboard/settings/plan?plan=player-pro&period=monthly",
    );
  });

  test("a player referral, or none, lands on Home", () => {
    expect(referralPlanIntent("player", "player-pro")).toBeNull();
    expect(referralPlanIntent(null, null)).toBeNull();
    expect(referralPlanIntent(undefined, "player-pro")).toBeNull();
  });
});

test.describe("wiring", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  test("sign-up turns the two values into next only once plans are on sale, and a join link wins", () => {
    const page = read("src/app/(auth)/sign-up/page.tsx");
    expect(page).toContain(
      "requested === null && plansOnSale() ? parsePlanIntent(plan, period) : null",
    );
    expect(page).toContain("? planIntentHref(intent)");
    // The single-match link is gated the same way, and a join link wins it too.
    expect(page).toContain(
      "requested === null && plansOnSale() && isSingleMatchIntent(plan)",
    );
    expect(page).toContain("? SINGLE_MATCH_HREF");
  });

  test("the sign-in after the email remembers it, and both onboarding exits take it back", () => {
    expect(read("src/app/(auth)/confirm/actions.ts")).toContain(
      "await rememberPlanIntent(link.next);",
    );
    expect(read("src/app/(auth)/callback/route.ts")).toContain(
      "await rememberPlanIntent(next);",
    );
    const onboarding = read("src/app/onboarding/actions.ts");
    expect(onboarding.match(/await takePlanIntentHref\(\)/g)).toHaveLength(2);
    // A referral is saved before the stamp, and lands after a landing-site
    // plan but before the persona's own start, on both exits.
    expect(onboarding.match(/await referralPlanHref\(user\)/g)).toHaveLength(2);
    expect(onboarding.match(/await clearReferral\(\)/g)).toHaveLength(2);
    expect(onboarding).toContain(
      "(await takePlanIntentHref()) ??\n      referralHref ??\n      resolveDestination(",
    );
    expect(onboarding).toContain(
      '(await takePlanIntentHref()) ?? referralHref ?? "/dashboard"',
    );
    expect(onboarding.indexOf("await referralPlanHref(user)")).toBeLessThan(
      onboarding.indexOf("onboarded_at: new Date().toISOString()"),
    );

    const server = read("src/lib/billing/plan-intent-server.ts");
    // Read once, cleared either way, and nothing before plans are on sale.
    expect(server).toContain(
      'store.set(PLAN_INTENT_COOKIE, "", { path: "/", maxAge: 0 });',
    );
    expect(server).toContain("if (!plansOnSale()) return null;");
    expect(server).toContain("return intent ? planIntentHref(intent) : null;");
    // The single-match link is remembered by its own word.
    expect(server).toContain(
      "if (raw === SINGLE_MATCH_PLAN) return SINGLE_MATCH_HREF;",
    );
  });

  test("the Plan page validates the query itself and drops it from the URL", () => {
    const page = read("src/app/dashboard/settings/plan/page.tsx");
    expect(page).toContain("parsePlanIntent(query.plan, query.period)");
    expect(page).toContain("dialogForIntent(intent, plan, billing.period)");
    // On sale, or the viewer already holds a paid plan.
    expect(page).toContain("plansOnSale() || isPaidPlan(context.viewer.plan)");
    expect(
      read("src/components/dashboard/settings/plan-settings.tsx"),
    ).toContain('window.history.replaceState(null, "", PLAN_SETTINGS_PATH);');
  });
});

test("the landing site's single-match link lands on the wizard with Verify on", () => {
  expect(isSingleMatchIntent("single-match")).toBe(true);
  expect(isSingleMatchIntent(["single-match", "player"])).toBe(true);
  for (const plan of ["player", "free", "single", "", undefined, null, 7]) {
    expect(isSingleMatchIntent(plan), String(plan)).toBe(false);
  }
  // It is no plan to check out: the plan parser still drops it.
  expect(parsePlanIntent("single-match", "monthly")).toBeNull();
  expect(SINGLE_MATCH_HREF).toBe("/dashboard/matches/new?verify=1");
});
