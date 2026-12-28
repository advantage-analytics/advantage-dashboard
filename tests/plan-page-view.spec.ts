import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import type { PlanBilling } from "@/lib/billing/plan-fields";
import {
  buildPlanPage,
  endingNote,
  hoursResetDay,
  type PlanPageInput,
} from "@/lib/billing/plan-page-view";
import { planHoursSeconds } from "@/lib/billing/plans";
import { UNLIMITED_CAP_SECONDS } from "@/lib/data/usage-format";

/**
 * Settings › Plan once plans are on sale: the Video hours figure and its one
 * line, and which rows the Plan card carries for each plan.
 */

const H = 3600;
const M = 60;

const NEVER: PlanBilling = {
  plan: "free",
  periodStart: null,
  period: null,
  status: null,
  periodEnd: null,
  everSubscribed: false,
  accountCreatedAt: "2026-06-01T12:00:00Z",
};

const ACTIVE: PlanBilling = {
  plan: "player",
  periodStart: "2027-01-14T08:00:00Z",
  period: "monthly",
  status: "active",
  periodEnd: "2027-02-14T08:00:00Z",
  everSubscribed: true,
  accountCreatedAt: "2026-06-01T12:00:00Z",
};

const FREE: PlanPageInput = {
  plan: "free",
  billing: NEVER,
  allowanceKind: "none",
  capSeconds: 0,
  planLeftSeconds: 0,
  extraSeconds: 0,
  nextExtraExpiresAt: null,
  resetsOn: null,
  freeEnds: "Dec 31, 2026",
};

const PLAYER: PlanPageInput = {
  plan: "player",
  billing: ACTIVE,
  allowanceKind: "plan",
  capSeconds: planHoursSeconds("player"),
  planLeftSeconds: 3 * H + 12 * M,
  extraSeconds: 1 * H,
  nextExtraExpiresAt: "2028-01-05T00:00:00Z",
  resetsOn: "Feb 14",
  freeEnds: "Dec 31, 2026",
};

const rows = (input: PlanPageInput) =>
  buildPlanPage(input).rows.map((row) => [
    row.id,
    row.label,
    row.action?.label,
  ]);

test.describe("Video hours", () => {
  test("a Free player with nothing", () => {
    expect(buildPlanPage(FREE).hours).toEqual({
      figure: "0h",
      unit: "left this month",
      line: "No plan hours or extra hours yet",
    });
  });

  test("a subscriber: the total, then the split and the reset day", () => {
    expect(buildPlanPage(PLAYER).hours).toEqual({
      figure: "4h 12m",
      unit: "left this month",
      line: "3h 12m of Player this month + 1h extra · Resets Feb 14",
    });
    expect(buildPlanPage({ ...PLAYER, extraSeconds: 0 }).hours.line).toBe(
      "3h 12m of Player this month · Resets Feb 14",
    );
    expect(
      buildPlanPage({ ...PLAYER, planLeftSeconds: 0, extraSeconds: 0 }).hours,
    ).toMatchObject({
      figure: "0h",
      line: "0h of Player this month · Resets Feb 14",
    });
  });

  test("a Free player holding extra hours sees them, not a month", () => {
    expect(
      buildPlanPage({
        ...FREE,
        extraSeconds: 2 * H,
        nextExtraExpiresAt: "2028-01-05T00:00:00Z",
      }).hours,
    ).toEqual({
      figure: "2h",
      unit: "left",
      line: "2h of extra hours · Next to expire Jan 5, 2028",
    });
  });

  test("the beta's free hours, while they last, say when they end", () => {
    expect(
      buildPlanPage({
        ...FREE,
        allowanceKind: "beta",
        capSeconds: 2 * H,
        planLeftSeconds: 1 * H + 36 * M,
        resetsOn: "Jan 1",
      }).hours,
    ).toEqual({
      figure: "1h 36m",
      unit: "left this month",
      line: "1h 36m free this month · Free hours end Dec 31, 2026",
    });
  });

  test("an admin has no cap and nothing to buy", () => {
    const page = buildPlanPage({
      ...FREE,
      allowanceKind: "unlimited",
      capSeconds: UNLIMITED_CAP_SECONDS,
    });
    expect(page.hours).toEqual({
      figure: "Unlimited",
      unit: "",
      line: "Admin accounts have no monthly cap.",
    });
    expect(page.rows.map((row) => row.id)).toEqual(["plan"]);
  });
});

test.describe("Plan rows", () => {
  test("Free: choose a plan, or buy AI hours by the hour", () => {
    // Free has its first match, then a plan, extra hours or a verified match.
    expect(rows(FREE)).toEqual([
      ["plan", "Free", "Choose a plan"],
      ["extra", "Extra hours", "Buy hours"],
    ]);
    expect(buildPlanPage(FREE).rows[1].description).toBe(
      "$5 an hour (about $9 per extra match) · Last 12 months",
    );
    const [plan] = buildPlanPage(FREE).rows;
    expect(plan.description).toBe(
      "Free for SwingVision users · 20 Ask questions a month",
    );
    expect(plan.action).toEqual({
      kind: "dialog",
      label: "Choose a plan",
      tone: "primary",
      mode: { kind: "choose" },
    });
  });

  test("the Free row is one line, with no price or offer on it", () => {
    // The Choose a plan button and the dialog carry the offer, so the row
    // reads the same to a returning player as to a new one.
    expect(
      buildPlanPage({
        ...FREE,
        billing: { ...NEVER, status: "canceled", everSubscribed: true },
      }).rows[0].description,
    ).toBe("Free for SwingVision users · 20 Ask questions a month");
  });

  test("Player: upgrade, buy hours, manage billing", () => {
    expect(rows(PLAYER)).toEqual([
      ["plan", "Player", "Upgrade to Player Verified"],
      ["yearly", "Pay yearly", "Switch to yearly"],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
      ["cancel", "Cancel plan", "Cancel plan"],
    ]);
    const [plan, , extra, billing] = buildPlanPage(PLAYER).rows;
    expect(plan.pill).toBe("Monthly");
    expect(plan.description).toBe(
      "About 5 matches a month · 10 hours of match video",
    );
    expect(plan.action).toMatchObject({
      tone: "primary",
      mode: { kind: "upgrade" },
    });
    expect(extra.description).toBe(
      "$5 an hour (about $9 per extra match) · Last 12 months · Used after your plan's hours",
    );
    // The renewal is the Billing row's line: the plan row has no room for it.
    expect(billing.description).toBe("Renews Feb 14 at $49");

    // The same line, by what Stripe says of the period's end.
    const said = (over: Partial<PlanPageInput>) => {
      const view = buildPlanPage({ ...PLAYER, ...over }).rows;
      return view.find((row) => row.id === "billing")?.description;
    };
    expect(said({ renewal: { kind: "renews" } })).toBe("Renews Feb 14 at $49");
    // The subscription's own price where Stripe gave it: a founding price,
    // or a code still running, never the list price.
    expect(said({ renewal: { kind: "renews", amountCents: 3900 } })).toBe(
      "Renews Feb 14 at $39",
    );
    expect(said({ renewal: { kind: "renews", amountCents: 4410 } })).toBe(
      "Renews Feb 14 at $44.10",
    );
    expect(said({ renewal: { kind: "ends", on: null } })).toBe("Ends Feb 14");
    expect(
      said({ renewal: { kind: "ends", on: "2027-02-10T08:00:00Z" } }),
    ).toBe("Ends Feb 10");
    expect(said({ renewal: { kind: "unknown" } })).toBe(
      "Current period ends Feb 14",
    );
    expect(billing.action).toEqual({
      kind: "portal",
      label: "Manage billing",
      tone: "outline",
      arrow: true,
    });
  });

  test("Player Verified has no upgrade", () => {
    const input: PlanPageInput = {
      ...PLAYER,
      plan: "player-pro",
      billing: { ...ACTIVE, plan: "player-pro" },
      capSeconds: planHoursSeconds("player-pro"),
    };
    expect(rows(input)).toEqual([
      ["plan", "Player Verified", undefined],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
      ["cancel", "Cancel plan", "Cancel plan"],
    ]);
    const [plan, extra, billing] = buildPlanPage(input).rows;
    expect(extra.description).toBe(
      "$35 an hour, verified (about $60 per extra match) · Last 12 months · Used after your plan's hours",
    );
    expect(plan.pill).toBe("Monthly");
    expect(plan.description).toBe(
      "About 5 verified matches a month · 10 hours of match video",
    );
    expect(billing.description).toBe("Renews Feb 14 at $299");
    // No renewal day on record: the row says what the portal holds.
    expect(
      buildPlanPage({
        ...input,
        billing: { ...input.billing, periodEnd: null },
      }).rows[2].description,
    ).toBe("Card, receipts and cancelling.");
  });

  test("a yearly Player: the Yearly pill, a renewal far enough off to need its year, and no upgrade to a monthly-only plan", () => {
    const input: PlanPageInput = {
      ...PLAYER,
      billing: { ...ACTIVE, period: "yearly" },
    };
    expect(rows(input)).toEqual([
      ["plan", "Player", undefined],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
      ["cancel", "Cancel plan", "Cancel plan"],
    ]);
    const [plan, , billing] = buildPlanPage(input).rows;
    expect(plan.pill).toBe("Yearly");
    expect(plan.description).toBe(
      "About 5 matches a month · 10 hours of match video",
    );
    expect(billing.description).toBe("Renews Feb 14, 2027 at $490");
    expect(
      buildPlanPage({
        ...input,
        billing: { ...input.billing, periodEnd: "2028-01-14T00:00:00Z" },
      }).rows[2].description,
    ).toBe("Renews Jan 14, 2028 at $490");
  });

  test("Pay yearly: a monthly subscriber's own plan, a year at a time", () => {
    const yearly = buildPlanPage(PLAYER).rows[1];
    expect(yearly).toEqual({
      id: "yearly",
      label: "Pay yearly",
      description: "$490 a year. 2 months free.",
      action: {
        kind: "dialog",
        label: "Switch to yearly",
        tone: "outline",
        mode: { kind: "yearly" },
      },
    });
    // Player Verified is monthly only: no Pay yearly row, whoever asks.
    const pro: PlanPageInput = {
      ...PLAYER,
      plan: "player-pro",
      billing: { ...ACTIVE, plan: "player-pro" },
    };
    expect(rows(pro)).toEqual([
      ["plan", "Player Verified", undefined],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
      ["cancel", "Cancel plan", "Cancel plan"],
    ]);
    // Nobody already paying yearly, and nobody without a plan.
    for (const input of [
      FREE,
      { ...PLAYER, billing: { ...ACTIVE, period: "yearly" as const } },
      { ...PLAYER, billing: { ...ACTIVE, period: null } },
    ]) {
      expect(rows(input).map(([id]) => id)).not.toContain("yearly");
    }
  });

  test("a failed payment: the plan stays, the row says so and its action is Update card", () => {
    const pastDue: PlanPageInput = {
      ...PLAYER,
      billing: { ...ACTIVE, status: "past_due" },
      // What the resolver answers for the unpaid window.
      capSeconds: 0,
      planLeftSeconds: 0,
      resetsOn: null,
    };
    const view = buildPlanPage(pastDue);
    // No upgrade and no Pay yearly until the card is fixed.
    expect(rows(pastDue)).toEqual([
      ["plan", "Player", "Update card"],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
    ]);
    const [plan] = view.rows;
    expect(plan.pill).toBe("Monthly");
    expect(plan.description).toBe(
      "Payment failed. Update your card to get this month's hours.",
    );
    // No renewal is promised while the payment has failed.
    expect(view.rows[2].description).toBe("Card, receipts and cancelling.");
    // The same portal call Manage billing makes.
    expect(plan.action).toEqual({
      kind: "portal",
      label: "Update card",
      tone: "primary",
    });
    // The Video hours line says the same where the reset day was; the extra
    // hour is still theirs to spend.
    expect(view.hours).toEqual({
      figure: "1h",
      unit: "left this month",
      line: "Payment failed. Update your card to get this month's hours.",
    });
    // Player Verified the same, with no upgrade to lose.
    expect(
      rows({
        ...pastDue,
        plan: "player-pro",
        billing: { ...ACTIVE, plan: "player-pro", status: "past_due" },
      })[0],
    ).toEqual(["plan", "Player Verified", "Update card"]);
    // A Free account whose old subscription ended past due is just Free.
    expect(
      rows({ ...FREE, billing: { ...NEVER, status: "past_due" } })[0],
    ).toEqual(["plan", "Free", "Choose a plan"]);
  });

  test("Cancel plan: the last row, and what its question says", () => {
    const cancel = buildPlanPage(PLAYER).rows.at(-1);
    expect(cancel).toEqual({
      id: "cancel",
      label: "Cancel plan",
      description: "You keep Player until Feb 14.",
      action: {
        kind: "cancel",
        label: "Cancel plan",
        copy: {
          title: "Cancel Player?",
          contract: "Player ends Feb 14 and you won't be charged again.",
          keep: "Keep Player",
          until: {
            lead: "Until then nothing changes, and you keep ",
            hours: "3h 12m",
            rest: " of video hours.",
          },
          after: "SwingVision uploads and 20 Ask questions a month.",
        },
      },
    });
    const until = (over: Partial<PlanPageInput>) => {
      const action = buildPlanPage({ ...PLAYER, ...over }).rows.at(-1)?.action;
      return action?.kind === "cancel" ? action.copy.until : null;
    };
    const plain = {
      lead: "Until then nothing changes.",
      hours: null,
      rest: "",
    };
    // Nothing left, hours that are not the plan's, or a year of months.
    expect(until({ planLeftSeconds: 0 })).toEqual(plain);
    expect(until({ allowanceKind: "override" })).toEqual(plain);
    expect(until({ billing: { ...ACTIVE, period: "yearly" } })).toEqual(plain);
    // Stripe did not answer, or the day is not on record: still offered.
    expect(
      buildPlanPage({ ...PLAYER, renewal: { kind: "unknown" } }).rows.at(-1)
        ?.id,
    ).toBe("cancel");
    expect(
      buildPlanPage({
        ...PLAYER,
        billing: { ...ACTIVE, periodEnd: null },
      }).rows.at(-1),
    ).toMatchObject({
      id: "cancel",
      description: "You keep Player for the time you've paid for.",
    });
    // Nobody without a plan has one to cancel.
    expect(rows(FREE).map(([id]) => id)).not.toContain("cancel");
    // The page itself is never blocked by unlimited hours.
    expect(
      rows({ ...PLAYER, capSeconds: UNLIMITED_CAP_SECONDS }).at(-1)?.[0],
    ).toBe("cancel");
  });

  test("a canceled plan: the day it ends, Keep, and no Cancel, upgrade or yearly", () => {
    const ending: PlanPageInput = {
      ...PLAYER,
      renewal: { kind: "ends", on: "2027-02-14T08:00:00Z" },
    };
    expect(rows(ending)).toEqual([
      ["plan", "Player", "Keep Player"],
      ["extra", "Extra hours", "Buy hours"],
      ["billing", "Billing", "Manage billing"],
    ]);
    const { rows: view, hours } = buildPlanPage(ending);
    expect(view[0]).toMatchObject({
      pill: "Ends Feb 14",
      description: "Then you move to Free. Your matches and extra hours stay.",
      action: { kind: "keep", label: "Keep Player" },
    });
    // No reset is promised on the day the plan ends.
    expect(hours.line).toBe(
      "3h 12m of Player this month + 1h extra · Ends Feb 14",
    );
    // A yearly plan's months still reset until its year is up.
    expect(
      buildPlanPage({
        ...ending,
        billing: { ...ACTIVE, period: "yearly" },
        renewal: { kind: "ends", on: "2028-01-14T08:00:00Z" },
      }).hours.line,
    ).toBe("3h 12m of Player this month + 1h extra · Resets Feb 14");
    // Until its last one, whose reset day is the day it ends.
    expect(
      buildPlanPage({
        ...ending,
        billing: { ...ACTIVE, period: "yearly" },
        renewal: { kind: "ends", on: "2028-01-14T08:00:00Z" },
        resetsOn: "Jan 14",
      }).hours.line,
    ).toBe("3h 12m of Player this month + 1h extra · Ends Jan 14");

    // Nor in the dialog the page opens.
    expect(hoursResetDay(ending)).toBeNull();
    expect(hoursResetDay(PLAYER)).toBe("Feb 14");
    expect(hoursResetDay({ ...PLAYER, resetsOn: null })).toBeNull();

    expect(endingNote(ending)).toEqual({
      lead: "Player ends Feb 14.",
      rest: "You won't be charged again.",
    });
    expect(endingNote(PLAYER)).toBeNull();
    expect(endingNote({ ...FREE, renewal: ending.renewal })).toBeNull();
  });

  test("the real page offers no downgrade and nothing at renewal", () => {
    for (const input of [FREE, PLAYER]) {
      const view = buildPlanPage(input);
      const labels = view.rows.flatMap((row) => [
        row.label,
        row.description,
        row.action?.label ?? "",
      ]);
      expect(labels.join(" ")).not.toMatch(
        /downgrade|change plan|move down|moves to/i,
      );
      // Nothing but the real kinds of action: a dialog, the portal, or cancel.
      for (const row of view.rows) {
        expect(["dialog", "portal", "cancel", undefined]).toContain(
          row.action?.kind,
        );
        if (row.action?.kind === "dialog") {
          expect(row.action.mode.kind).not.toBe("change");
        }
      }
    }
  });

  test("MOCK: a change at renewal is drawn only from the mock field", () => {
    const pro: PlanPageInput = {
      ...PLAYER,
      plan: "player-pro",
      billing: { ...ACTIVE, plan: "player-pro" },
    };
    const change = {
      to: { plan: "player", period: "monthly" },
      effectiveOn: "2027-02-14",
    } as const;

    const offered = buildPlanPage({
      ...pro,
      mock: { kind: "change-plan", change },
    }).rows[0];
    expect(offered.description).toBe(
      "About 5 verified matches a month · 10 hours of match video",
    );
    expect(offered.action).toEqual({
      kind: "quiet",
      label: "Change plan",
      mode: { kind: "change", change },
    });

    const scheduled = buildPlanPage({
      ...pro,
      mock: { kind: "scheduled", change },
    });
    expect(scheduled.rows[0].description).toBe("Moves to Player on Feb 14");
    expect(scheduled.rows[0].action).toEqual({
      kind: "quiet",
      label: "Keep Player Verified",
    });
    // A plan on its way down is not also offered a year.
    expect(scheduled.rows.map((row) => row.id)).toEqual([
      "plan",
      "extra",
      "billing",
    ]);
    // Nor told it renews at the price it is leaving.
    expect(scheduled.rows[2].description).toBe(
      "Card, receipts and cancelling.",
    );
  });
});

test.describe("the page holds what the dialog needs", () => {
  const source = readFileSync(
    "src/components/dashboard/settings/plan-settings.tsx",
    "utf8",
  );

  test("a payment that has not shown up: the dialog knows, the buttons wait, the page re-reads", () => {
    expect(source).toContain("paymentPending={paymentPending}");
    expect(source).toContain("disabled={refreshing || paymentPending}");
    expect(source).toMatch(
      /onPaymentPending=\{\(\) => \{\s*setPendingAt\(figures\);\s*startRefresh\(\(\) => router\.refresh\(\)\);/,
    );
    // Over when the page's own figures move.
    expect(source).toContain("const paymentPending = pendingAt === figures;");
  });

  test("back from the portal, the button is not left Opening…", () => {
    expect(source).toContain(
      'if (event.persisted) setPortal({ state: "idle" });',
    );
    expect(source).toContain('window.addEventListener("pageshow", onShow)');
  });

  test("the renewal is read on the server, for a paid plan only", () => {
    const page = readFileSync(
      "src/app/dashboard/settings/plan/page.tsx",
      "utf8",
    );
    expect(page).toMatch(
      /plan === "free"\s*\? undefined\s*: readPlanRenewal\(/,
    );
    expect(page).toContain("renewal={renewal}");
  });
});
