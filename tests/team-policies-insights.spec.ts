import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import {
  boundaryErrors,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";
import {
  PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
  playersSeeInsightsRefusal,
} from "@/lib/workspace/players-see-insights";
import type { ProgramRole } from "@/lib/workspace/types";

/**
 * Settings › Teams › Policies: "Players see Statistics and Visualizations",
 * the switch over `programs.players_see_insights`, and "Which matches players
 * can open", the menu over `programs.players_match_scope`.
 *
 * Two halves, both offline. The card is bundled with the team actions mocked
 * (`team-policies-card-harness.tsx`) and driven on and off. The action,
 * `setPlayersSeeInsights` / `setPlayersMatchScope`, runs for real from `team-actions.ts`, transpiled
 * into a fresh context with only its request-bound imports stubbed (the
 * `admin-team-member-roster-actions.spec.ts` pattern), so "a player never
 * reaches the RPC" is asserted on a recording of the calls, not on a database.
 */

const SWITCH = "Players see Statistics and Visualizations";
const SCOPE = "Which matches players can open";
const PROGRAM = "11111111-1111-4111-8111-111111111111";

// ── The card ────────────────────────────────────────────────────────────────

test.describe("the Policies card's switch", () => {
  let harness: Awaited<ReturnType<typeof serveHarness>>;

  test.beforeAll(async () => {
    harness = await serveHarness(
      "tests/fixtures/team-policies-card-harness.tsx",
    );
  });

  test.afterAll(async () => {
    await harness?.close();
  });

  const calls = (page: import("@playwright/test").Page) =>
    page.evaluate(
      () =>
        (window as unknown as { __insightsCalls?: Array<[string, boolean]> })
          .__insightsCalls ?? [],
    );

  test("on: the row reads the team's setting and turning it off saves false", async ({
    page,
  }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors);

    await expect(page.getByText(SWITCH, { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "The default for every match. A coach can change one match from its rail.",
      ),
    ).toBeVisible();
    const toggle = page.getByRole("switch", { name: SWITCH });
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect.poll(() => calls(page)).toEqual([[PROGRAM, false]]);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await boundaryErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("off: the row reads the team's setting and turning it on saves true", async ({
    page,
  }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors, "/?insights=off");

    const toggle = page.getByRole("switch", { name: SWITCH });
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => calls(page)).toEqual([[PROGRAM, true]]);
    expect(errors).toEqual([]);
  });

  test("a refusal steps the switch back and says why", async ({ page }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors);
    await page.evaluate((sentence) => {
      (window as unknown as { __insightsRefusal?: string }).__insightsRefusal =
        sentence;
    }, PLAYERS_SEE_INSIGHTS_STAFF_ONLY);

    const toggle = page.getByRole("switch", { name: SWITCH });
    await toggle.click();

    await expect(page.getByRole("alert")).toHaveText(
      PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
    );
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(await boundaryErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe("the Policies card's match scope menu", () => {
  let harness: Awaited<ReturnType<typeof serveHarness>>;

  test.beforeAll(async () => {
    harness = await serveHarness(
      "tests/fixtures/team-policies-card-harness.tsx",
    );
  });

  test.afterAll(async () => {
    await harness?.close();
  });

  const calls = (page: import("@playwright/test").Page) =>
    page.evaluate(
      () =>
        (window as unknown as { __matchScopeCalls?: Array<[string, string]> })
          .__matchScopeCalls ?? [],
    );

  const choose = async (
    page: import("@playwright/test").Page,
    name: string,
  ) => {
    await page.getByRole("button", { name: SCOPE }).click();
    await page
      .getByRole("menuitemradio", { name: new RegExp(`^${name}`) })
      .click();
  };

  test("all: the row sits after events, reads every match, and saves own", async ({
    page,
  }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors);

    await expect(page.getByText(SCOPE, { exact: true })).toBeVisible();
    await expect(
      page.getByText("Their own matches are always theirs to open."),
    ).toBeVisible();
    // Board 10's order: the two ladders, then this row, then the switches.
    const labels = await page
      .getByText(
        /^(Who can create events|Which matches players can open|Players see Statistics and Visualizations)$/,
      )
      .allTextContents();
    expect(labels).toEqual(["Who can create events", SCOPE, SWITCH]);

    const trigger = page.getByRole("button", { name: SCOPE });
    await expect(trigger).toHaveText("Every team match");

    await choose(page, "Only their own");
    await expect(trigger).toHaveText("Only their own");
    await expect.poll(() => calls(page)).toEqual([[PROGRAM, "own"]]);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await boundaryErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("own: the row reads their own and saves every match", async ({
    page,
  }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors, "/?scope=own");

    const trigger = page.getByRole("button", { name: SCOPE });
    await expect(trigger).toHaveText("Only their own");

    await choose(page, "Every team match");
    await expect(trigger).toHaveText("Every team match");
    await expect.poll(() => calls(page)).toEqual([[PROGRAM, "all"]]);
    expect(errors).toEqual([]);
  });

  test("a refusal steps the menu back and says why", async ({ page }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors);
    await page.evaluate((sentence) => {
      (
        window as unknown as { __matchScopeRefusal?: string }
      ).__matchScopeRefusal = sentence;
    }, PLAYERS_SEE_INSIGHTS_STAFF_ONLY);

    await choose(page, "Only their own");

    await expect(page.getByRole("alert")).toHaveText(
      PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
    );
    await expect(page.getByRole("button", { name: SCOPE })).toHaveText(
      "Every team match",
    );
    expect(await boundaryErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── The action ──────────────────────────────────────────────────────────────

type Call = { name: string; args: Record<string, unknown> };

/** `team-actions.ts`, run with the caller holding `role` on PROGRAM. */
function actionsAs(role: ProgramRole | null) {
  const calls: Call[] = [];
  const refreshed: unknown[] = [];
  const client = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return { data: null, error: null };
    },
  };
  // What `getWorkspaceContext()` resolves from the caller's `program_members`
  // rows: PROGRAM with the given role, or no membership at all.
  const context = {
    viewer: { id: "viewer" },
    active: { kind: "personal", id: "viewer" },
    available: role === null ? [] : [{ kind: "team", id: PROGRAM, role }],
  };

  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const code = ts.transpileModule(
    readFileSync("src/components/dashboard/settings/team-actions.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;

  runInNewContext(code, {
    exports,
    console,
    require(name: string) {
      if (name === "next/cache")
        return {
          revalidatePath: (...args: unknown[]) => refreshed.push(args),
        };
      if (name === "@/lib/supabase/server")
        return { createClient: async () => client };
      if (name === "@/lib/workspace/active-workspace-server")
        return { getWorkspaceContext: async () => context };
      // The real rule, not a stand-in: the spec is about this function being
      // asked before the RPC.
      if (name === "@/lib/workspace/players-see-insights")
        return { playersSeeInsightsRefusal };
      // Nothing else is reached by the action under test.
      return {};
    },
  });

  return {
    setPlayersSeeInsights: exports.setPlayersSeeInsights,
    setPlayersMatchScope: exports.setPlayersMatchScope,
    calls,
    refreshed,
  };
}

test("the rule: owner, coach and staff may move it; a player may not", () => {
  expect(playersSeeInsightsRefusal("owner")).toBeNull();
  expect(playersSeeInsightsRefusal("coach")).toBeNull();
  expect(playersSeeInsightsRefusal("staff")).toBeNull();
  expect(playersSeeInsightsRefusal("player")).toBe(
    PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
  );
  expect(playersSeeInsightsRefusal(null)).toBe(PLAYERS_SEE_INSIGHTS_STAFF_ONLY);
});

test("the action refuses a player and never reaches the RPC", async () => {
  for (const next of [true, false]) {
    const run = actionsAs("player");
    expect(typeof run.setPlayersSeeInsights).toBe("function");
    expect(await run.setPlayersSeeInsights(PROGRAM, next)).toEqual({
      ok: false,
      error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
    });
    expect(run.calls).toEqual([]);
    expect(run.refreshed).toEqual([]);
  }
});

test("the action refuses a caller who is not on the program", async () => {
  const run = actionsAs(null);
  expect(await run.setPlayersSeeInsights(PROGRAM, false)).toEqual({
    ok: false,
    error: "You're not on that program.",
  });
  expect(run.calls).toEqual([]);
});

test("staff reach the setter with the program and the value", async () => {
  for (const role of ["owner", "coach", "staff"] as const) {
    const run = actionsAs(role);
    expect(await run.setPlayersSeeInsights(PROGRAM, false), role).toEqual({
      ok: true,
    });
    expect(run.calls, role).toEqual([
      {
        name: "set_program_players_see_insights",
        args: { p_program_id: PROGRAM, p_enabled: false },
      },
    ]);
    expect(run.refreshed, role).toEqual([
      ["/dashboard/settings/teams", "layout"],
    ]);
  }
});

test("the scope action refuses a player and never reaches the RPC", async () => {
  for (const next of ["all", "own"]) {
    const run = actionsAs("player");
    expect(typeof run.setPlayersMatchScope).toBe("function");
    expect(await run.setPlayersMatchScope(PROGRAM, next)).toEqual({
      ok: false,
      error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
    });
    expect(run.calls).toEqual([]);
    expect(run.refreshed).toEqual([]);
  }
});

test("the scope action refuses a caller who is not on the program", async () => {
  const run = actionsAs(null);
  expect(await run.setPlayersMatchScope(PROGRAM, "own")).toEqual({
    ok: false,
    error: "You're not on that program.",
  });
  expect(run.calls).toEqual([]);
});

test("the scope action refuses a value that is not a scope", async () => {
  const run = actionsAs("owner");
  expect(await run.setPlayersMatchScope(PROGRAM, "some")).toEqual({
    ok: false,
    error: "Couldn't change that setting.",
  });
  expect(run.calls).toEqual([]);
});

test("staff reach the scope setter with the program and the value", async () => {
  for (const role of ["owner", "coach", "staff"] as const) {
    for (const scope of ["all", "own"]) {
      const run = actionsAs(role);
      expect(await run.setPlayersMatchScope(PROGRAM, scope), role).toEqual({
        ok: true,
      });
      expect(run.calls, role).toEqual([
        {
          name: "set_program_players_match_scope",
          args: { p_program_id: PROGRAM, p_scope: scope },
        },
      ]);
      expect(run.refreshed, role).toEqual([
        ["/dashboard/settings/teams", "layout"],
      ]);
    }
  }
});
