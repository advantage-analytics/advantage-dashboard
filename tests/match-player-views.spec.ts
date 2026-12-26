import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { createLoader } from "./fixtures/vm-modules";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import {
  insightAccessForViewer,
  overrideFor,
  playerViewAccess,
  PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
} from "@/lib/workspace/players-see-insights";
import {
  lockedReportViews,
  memberReportViews,
} from "@/components/dashboard/matches/match-detail/report-view";

/**
 * T24: the per-match override of "Players see Statistics and
 * Visualizations", offline, in three parts.
 *
 * 1. The decision (`insightAccessForViewer`), for the four combinations of
 *    team and match setting (and "no override"), as staff and as a player.
 * 2. The rail, through the real `MatchReportViewSwitcher` over the real
 *    report providers (`fixtures/report-player-views-harness.tsx`), built
 *    from that decision the way `page.tsx` builds it: staff's quiet eye
 *    (board 4), a player's lock (board 7), and no row when the team hides
 *    the view (board 7b).
 * 3. The write, `setMatchPlayerView`, run for real from its file with only
 *    its request-bound imports stubbed: a player never reaches the RPC, and
 *    staff send back the values they did not change.
 */

const MATCH_ID = "11111111-2222-4333-8444-555555555555";
const PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000001";

type Setting = boolean | null;

// ── 1. The decision ─────────────────────────────────────────────────────────

test.describe("the decision", () => {
  // team, match → what a player gets of the view.
  const TABLE: Array<[boolean, Setting, "open" | "locked" | "absent"]> = [
    [true, null, "open"],
    [true, true, "open"],
    [true, false, "locked"],
    [false, null, "absent"],
    [false, false, "absent"],
    [false, true, "open"],
  ];

  for (const [team, match, expected] of TABLE) {
    test(`team ${team ? "shows" : "hides"}, match ${
      match === null ? "follows" : match ? "shows" : "hides"
    }: a player gets ${expected}, staff open`, () => {
      expect(playerViewAccess(team, match)).toBe(expected);

      for (const view of ["statistics", "visualizations"] as const) {
        const overrides = {
          statistics: null,
          visualizations: null,
          [view]: match,
        };
        const player = insightAccessForViewer({
          matchProgramId: PROGRAM_ID,
          role: "player",
          playersSeeInsights: team,
          overrides,
        });
        expect(player[view]).toBe(expected);
        // The other view follows the team.
        const other = view === "statistics" ? "visualizations" : "statistics";
        expect(player[other]).toBe(team ? "open" : "absent");

        for (const role of ["owner", "coach", "staff"] as const) {
          expect(
            insightAccessForViewer({
              matchProgramId: PROGRAM_ID,
              role,
              playersSeeInsights: team,
              overrides,
            }),
          ).toEqual({ statistics: "open", visualizations: "open" });
        }
      }
    });
  }

  test("only open views are offered; only locked ones are drawn locked", () => {
    const access = { statistics: "locked", visualizations: "absent" } as const;
    expect(memberReportViews(access)).toEqual(["film"]);
    expect(lockedReportViews(access)).toEqual(["statistics"]);
  });

  test("staff's change stores null when it is what the team does anyway", () => {
    expect(overrideFor(true, true)).toBeNull();
    expect(overrideFor(true, false)).toBe(false);
    expect(overrideFor(false, false)).toBeNull();
    expect(overrideFor(false, true)).toBe(true);
  });
});

// ── 2. The rail ─────────────────────────────────────────────────────────────

let origin: string;
let close: () => Promise<void>;

test.describe("the rail", () => {
  test.beforeAll(async () => {
    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/report-player-views-harness.tsx",
      {
        alias: {
          "@/lib/supabase/client$": resolve(
            "tests/fixtures/match-playlists-client-browser-mock.ts",
          ),
        },
      },
    ));
  });

  test.afterAll(async () => {
    await close?.();
  });

  async function open(
    page: Page,
    q: {
      role: "coach" | "player";
      team: boolean;
      stats?: Setting;
      viz?: Setting;
      tab?: string;
    },
  ): Promise<string[]> {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    const query = new URLSearchParams({
      role: q.role,
      team: q.team ? "on" : "off",
      stats: String(q.stats ?? null),
      viz: String(q.viz ?? null),
      tab: q.tab ?? "film",
    });
    await page.goto(`${origin}/?${query}`);
    await expect(page.getByRole("tab", { name: "Video" })).toBeVisible();
    return errors;
  }

  const tabs = (page: Page) => page.getByRole("tablist").getByRole("tab");
  const tabNames = (page: Page) => tabs(page).allTextContents();
  const eye = (page: Page, view: "statistics" | "visualizations") =>
    page.locator(`[data-player-view="${view}"]`).getByRole("switch");
  const note = (page: Page) => page.locator("[data-player-view-note]");
  const calls = (page: Page) =>
    page.evaluate(() => window.__playerViewCalls ?? []);

  const PLAYLIST_CAPTION =
    "Players always get the video and every point. A playlist stays hidden until you turn its eye on.";

  test.describe("as a player", () => {
    test("team shows, match follows: every row, nothing locked, no line", async ({
      page,
    }) => {
      const errors = await open(page, { role: "player", team: true });
      expect(await tabNames(page)).toEqual([
        "Statistics",
        "Visualizations",
        "Video",
      ]);
      await expect(page.locator("[data-locked-view]")).toHaveCount(0);
      await expect(page.getByRole("switch")).toHaveCount(0);
      await expect(note(page)).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test("team shows, match shows: every row open", async ({ page }) => {
      await open(page, { role: "player", team: true, stats: true, viz: true });
      expect(await tabNames(page)).toEqual([
        "Statistics",
        "Visualizations",
        "Video",
      ]);
      await expect(page.locator("[data-locked-view]")).toHaveCount(0);
    });

    test("team shows, match hides: the row is locked and says why (board 7)", async ({
      page,
    }) => {
      const errors = await open(page, {
        role: "player",
        team: true,
        viz: false,
      });
      expect(await tabNames(page)).toEqual([
        "Statistics",
        "Visualizations",
        "Video",
      ]);
      const locked = page.locator('[data-locked-view="shots"]');
      await expect(locked).toHaveAttribute("aria-disabled", "true");
      await expect(locked).toHaveAttribute("aria-selected", "false");
      await expect(locked.locator("svg")).toHaveCount(2); // its icon and the lock
      expect(
        Number(await locked.evaluate((el) => getComputedStyle(el).opacity)),
      ).toBeCloseTo(0.5);
      await expect(note(page)).toHaveText(
        "Your coach has hidden Visualizations for this match.",
      );

      // It goes nowhere, and `?tab=shots` cannot open it either.
      // `force`: Playwright will not click an `aria-disabled` control.
      await locked.click({ force: true });
      await expect(page.getByRole("tab", { name: "Video" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await open(page, {
        role: "player",
        team: true,
        viz: false,
        tab: "shots",
      });
      await expect(page.getByRole("tab", { name: "Video" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(errors).toEqual([]);
    });

    test("both hidden on this match: both locked, one line", async ({
      page,
    }) => {
      await open(page, {
        role: "player",
        team: true,
        stats: false,
        viz: false,
      });
      await expect(page.locator("[data-locked-view]")).toHaveCount(2);
      await expect(note(page)).toHaveText(
        "Your coach has hidden Statistics and Visualizations for this match.",
      );
    });

    test("team hides, match follows: no rows but Video (board 7b)", async ({
      page,
    }) => {
      await open(page, { role: "player", team: false });
      expect(await tabNames(page)).toEqual(["Video"]);
      await expect(page.locator("[data-locked-view]")).toHaveCount(0);
      await expect(note(page)).toHaveCount(0);
    });

    test("team hides, match hides: no rows but Video, no lock", async ({
      page,
    }) => {
      await open(page, {
        role: "player",
        team: false,
        stats: false,
        viz: false,
      });
      expect(await tabNames(page)).toEqual(["Video"]);
      await expect(page.locator("[data-locked-view]")).toHaveCount(0);
      await expect(note(page)).toHaveCount(0);
    });

    test("team hides, match shows: that row is back", async ({ page }) => {
      await open(page, { role: "player", team: false, viz: true });
      expect(await tabNames(page)).toEqual(["Visualizations", "Video"]);
      await expect(page.locator("[data-locked-view]")).toHaveCount(0);
      await page.getByRole("tab", { name: "Visualizations" }).click();
      await expect(
        page.getByRole("tab", { name: "Visualizations" }),
      ).toHaveAttribute("aria-selected", "true");
    });
  });

  test.describe("as staff", () => {
    test("team shows, match follows: both eyes open, quiet until pointed at", async ({
      page,
    }) => {
      const errors = await open(page, { role: "coach", team: true });
      expect(await tabNames(page)).toEqual([
        "Statistics",
        "Visualizations",
        "Video",
      ]);
      for (const view of ["statistics", "visualizations"] as const) {
        await expect(eye(page, view)).toHaveAttribute("aria-checked", "true");
      }
      await expect(eye(page, "statistics")).toHaveAccessibleName(
        "Show Statistics to players",
      );
      // At rest the open eye is out of sight; under the pointer it shows.
      const opacity = () =>
        eye(page, "statistics").evaluate((el) => getComputedStyle(el).opacity);
      await page.mouse.move(900, 800);
      await expect.poll(opacity).toBe("0");
      await page.getByRole("tab", { name: "Statistics" }).hover();
      await expect.poll(opacity).toBe("1");
      await expect(note(page)).toHaveCount(0);
      // No line of its own: the playlist caption stays.
      await expect(page.getByText(PLAYLIST_CAPTION)).toBeVisible();
      expect(errors).toEqual([]);
    });

    test("team shows, match hides: the struck eye stays in sight and the line says so (board 4)", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: true, viz: false });
      await expect(eye(page, "visualizations")).toHaveAttribute(
        "aria-checked",
        "false",
      );
      await page.mouse.move(900, 800);
      await expect
        .poll(() =>
          eye(page, "visualizations").evaluate(
            (el) => getComputedStyle(el).opacity,
          ),
        )
        .toBe("1");
      await expect(note(page)).toHaveText(
        "Visualizations is hidden on this match only. Your team setting shows it. Point at a row to change it.",
      );
      // The line takes the playlist caption's place.
      await expect(page.getByText(PLAYLIST_CAPTION)).toHaveCount(0);
      // Staff still open the view.
      await page.getByRole("tab", { name: "Visualizations" }).click();
      await expect(
        page.getByRole("tab", { name: "Visualizations" }),
      ).toHaveAttribute("aria-selected", "true");
    });

    test("team hides, match follows: both eyes struck, no line", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: false });
      for (const view of ["statistics", "visualizations"] as const) {
        await expect(eye(page, view)).toHaveAttribute("aria-checked", "false");
      }
      await expect(note(page)).toHaveCount(0);
    });

    test("team hides, match shows: open eye, and the line says it differs", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: false, stats: true });
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(note(page)).toHaveText(
        "Statistics is shown on this match only. Your team setting hides it. Point at a row to change it.",
      );
    });

    test("an override equal to the team is the team's own answer", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: true, stats: true });
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(note(page)).toHaveCount(0);
    });

    test("hiding a view on this match writes false and shows the line", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: true });
      await page.getByRole("tab", { name: "Statistics" }).hover();
      await eye(page, "statistics").click();
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "false",
      );
      await expect
        .poll(() => calls(page))
        .toEqual([[MATCH_ID, "statistics", false]]);
      await expect(note(page)).toHaveText(
        "Statistics is hidden on this match only. Your team setting shows it. Point at a row to change it.",
      );
      // The tab itself was not chosen by the eye.
      await expect(page.getByRole("tab", { name: "Video" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    test("showing it again writes null: back to following the team", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: true, viz: false });
      await eye(page, "visualizations").click();
      await expect(eye(page, "visualizations")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect
        .poll(() => calls(page))
        .toEqual([[MATCH_ID, "visualizations", null]]);
      await expect(note(page)).toHaveCount(0);
    });

    test("showing a view the team hides writes true", async ({ page }) => {
      await open(page, { role: "coach", team: false });
      await eye(page, "visualizations").click();
      await expect
        .poll(() => calls(page))
        .toEqual([[MATCH_ID, "visualizations", true]]);
      await expect(note(page)).toHaveText(
        "Visualizations is shown on this match only. Your team setting hides it. Point at a row to change it.",
      );
    });

    test("an eye answers while another change is still saving", async ({
      page,
    }) => {
      await open(page, { role: "coach", team: true });
      await page.evaluate(() => {
        window.__playerViewHold = true;
      });
      for (const view of ["statistics", "visualizations"] as const) {
        await eye(page, view).click();
        await expect(eye(page, view)).toHaveAttribute("aria-checked", "false");
      }
      await eye(page, "statistics").click();
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      // One at a time, in the order they were pressed.
      expect(await calls(page)).toHaveLength(1);
      await page.evaluate(() => {
        window.__playerViewHold = false;
      });
      await expect
        .poll(() => calls(page))
        .toEqual([
          [MATCH_ID, "statistics", false],
          [MATCH_ID, "visualizations", false],
          [MATCH_ID, "statistics", null],
        ]);
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(eye(page, "visualizations")).toHaveAttribute(
        "aria-checked",
        "false",
      );
    });

    test("a refusal steps the eye back and says why", async ({ page }) => {
      const errors = await open(page, { role: "coach", team: true });
      await page.evaluate((sentence) => {
        window.__playerViewRefusal = sentence;
      }, PLAYERS_SEE_INSIGHTS_STAFF_ONLY);
      await page.getByRole("tab", { name: "Statistics" }).hover();
      await eye(page, "statistics").click();
      await expect(page.getByRole("alert")).toHaveText(
        PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
      );
      await expect(eye(page, "statistics")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(note(page)).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });
});

// ── 3. The write ────────────────────────────────────────────────────────────

type Role = "owner" | "coach" | "staff" | "player";
type Call = { name: string; args: Record<string, unknown> };

/** `player-view-actions.ts`, run with the caller holding `role` on the match's team. */
function actionAs(
  role: Role | null,
  opts: {
    programId?: string | null;
    current?: Record<string, unknown> | null;
  } = {},
) {
  const calls: Call[] = [];
  const refreshed: unknown[] = [];
  const programId = opts.programId === undefined ? PROGRAM_ID : opts.programId;
  const client = {
    from(table: string) {
      const data =
        table === "matches"
          ? { program_id: programId }
          : table === "match_player_settings"
            ? (opts.current ?? null)
            : undefined;
      if (data === undefined) throw new Error(`unexpected table: ${table}`);
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data, error: null }),
      };
      return query;
    },
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return { data: null, error: null };
    },
  };
  // What `getWorkspaceContext()` resolves: the match's team with this role,
  // or no membership. The active workspace is elsewhere on purpose.
  const context = {
    viewer: { id: "viewer" },
    active: { kind: "personal", id: "viewer", role: "owner" },
    available: [
      { kind: "personal", id: "viewer", role: "owner" },
      ...(role === null ? [] : [{ kind: "team", id: PROGRAM_ID, role }]),
    ],
  };
  const mod = createLoader({
    stubs: {
      "next/cache": {
        revalidatePath: (...args: unknown[]) => refreshed.push(args),
      },
      "@/lib/supabase/server": { createClient: async () => client },
      "@/lib/workspace/active-workspace-server": {
        getWorkspaceContext: async () => context,
      },
    },
  }).load(
    "src/app/dashboard/matches/(detail)/[matchId]/player-view-actions.ts",
  ) as {
    setMatchPlayerView: (
      matchId: string,
      view: string,
      value: boolean | null,
    ) => Promise<unknown>;
  };
  return { setMatchPlayerView: mod.setMatchPlayerView, calls, refreshed };
}

const REFUSED = { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };

test.describe("setMatchPlayerView", () => {
  test("refuses a player of the match's team and never reaches the RPC", async () => {
    for (const value of [true, false, null]) {
      const run = actionAs("player");
      expect(
        await run.setMatchPlayerView(MATCH_ID, "statistics", value),
      ).toEqual(REFUSED);
      expect(run.calls).toEqual([]);
      expect(run.refreshed).toEqual([]);
    }
  });

  test("refuses a caller who is not on the match's team", async () => {
    const run = actionAs(null);
    expect(
      await run.setMatchPlayerView(MATCH_ID, "visualizations", false),
    ).toEqual(REFUSED);
    expect(run.calls).toEqual([]);
  });

  test("refuses a personal match, a bad id and a view that is not one", async () => {
    const personal = actionAs("coach", { programId: null });
    expect(
      await personal.setMatchPlayerView(MATCH_ID, "statistics", false),
    ).toEqual(REFUSED);
    expect(personal.calls).toEqual([]);

    const run = actionAs("coach");
    expect(await run.setMatchPlayerView("nope", "statistics", false)).toEqual(
      REFUSED,
    );
    expect(await run.setMatchPlayerView(MATCH_ID, "film", false)).toEqual(
      REFUSED,
    );
    expect(run.calls).toEqual([]);
  });

  test("staff write the one view and send back the others unchanged", async () => {
    for (const role of ["owner", "coach", "staff"] as const) {
      const run = actionAs(role, {
        current: {
          players_see_statistics: true,
          players_see_visualizations: null,
          held_from_players: true,
        },
      });
      expect(
        await run.setMatchPlayerView(MATCH_ID, "visualizations", false),
        role,
      ).toEqual({ ok: true });
      expect(run.calls, role).toEqual([
        {
          // Only the view that changed: the hold and the other view are
          // kept by the database, under the row's lock.
          name: "patch_match_player_settings",
          args: { p_match_id: MATCH_ID, p_patch: { visualizations: false } },
        },
      ]);
      expect(run.refreshed, role).toEqual([
        ["/dashboard/matches/(detail)/[matchId]", "page"],
      ]);
    }
  });

  test("following the team is sent as a value, and nothing else is", async () => {
    const run = actionAs("coach", { current: null });
    expect(await run.setMatchPlayerView(MATCH_ID, "statistics", null)).toEqual({
      ok: true,
    });
    expect(run.calls).toEqual([
      {
        name: "patch_match_player_settings",
        args: { p_match_id: MATCH_ID, p_patch: { statistics: null } },
      },
    ]);
  });
});
