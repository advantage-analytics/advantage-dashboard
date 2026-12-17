import { expect, test } from "@playwright/test";

import { matchKeptFromViewer } from "@/lib/workspace/players-match-access";

import { createLoader } from "./fixtures/vm-modules";

/**
 * Which matches a team keeps from its players, and the Matches list's read of
 * them, offline.
 *
 * A held match (`match_player_settings.held_from_players`) is kept from the
 * team's players. Row security does it (20261217120000); the loaders state the
 * same rule in TypeScript. So this asserts the rule itself
 * (`players-match-access.ts`) and what the real `loadMatchesListRows` returns
 * over an in-memory client, for a player and for staff. The match page's half
 * is in `match-detail-player-gating.spec.ts`. (A team "only their own
 * matches" scope existed briefly and was removed on 2026-12-17.)
 */

const PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const VIEWER = "91a7e500-0000-4000-8000-000000000003";
const VIEWER_PROFILE = "00000000-0000-4000-8000-0000000000c1";
const TEAMMATE = "00000000-0000-4000-8000-0000000000c2";

type Row = Record<string, unknown>;
type Role = "owner" | "coach" | "staff" | "player";

test.describe("matchKeptFromViewer", () => {
  const facts = (over: Partial<Parameters<typeof matchKeptFromViewer>[0]>) =>
    matchKeptFromViewer({
      matchProgramId: PROGRAM_ID,
      role: "player",
      held: false,
      ...over,
    });

  test("a player: only a held match is kept", () => {
    expect(facts({})).toBe(false);
    expect(facts({ held: true })).toBe(true);
    expect(facts({ held: null })).toBe(false);
  });

  test("staff, a non-member and a personal match are never kept out", () => {
    for (const role of ["owner", "coach", "staff", null, undefined] as const) {
      expect(facts({ role, held: true })).toBe(false);
    }
    expect(facts({ matchProgramId: null, held: true })).toBe(false);
  });
});

/** One stored team row, as the list's select returns it. */
function row(id: string, over: Row = {}): Row {
  return {
    id,
    program_id: PROGRAM_ID,
    created_by: TEAMMATE,
    player1_id: TEAMMATE,
    player2_id: null,
    player1_name: "Avery Lane",
    player2_name: "Sam Ellis",
    tournament_name: null,
    round: null,
    date: "2026-12-01T00:00:00Z",
    score: { player1: [6, 6], player2: [4, 3] },
    result: null,
    match_type: "Dual",
    scouting: false,
    court_type: null,
    verified: null,
    verified_at: null,
    duration: null,
    source_provider: "swingvision",
    ...over,
  };
}

const HELD = { held_from_players: true };

/** The team's six matches. */
function teamRows(): Row[] {
  return [
    row("teammate", { player_settings: null }),
    row("mine-by-profile", {
      player1_id: VIEWER_PROFILE,
      // A row that exists and does not hold.
      player_settings: { held_from_players: false },
    }),
    row("mine-seat-two", { player2_id: VIEWER }),
    row("held-teammate", { player_settings: HELD }),
    row("held-mine", { player1_id: VIEWER, player_settings: [HELD] }),
    row("uploaded-for-teammate", { created_by: VIEWER }),
  ];
}

interface Calls {
  selected: string[];
  filters: string[];
}

function fakeClient(rows: Row[], calls: Calls, error: unknown = null) {
  return {
    from(table: string) {
      if (table !== "matches") throw new Error(`unexpected table: ${table}`);
      let kept = rows;
      const query = {
        select(columns: string) {
          calls.selected.push(columns);
          return query;
        },
        order: () => query,
        eq(column: string, value: unknown) {
          calls.filters.push(`${column}=${String(value)}`);
          kept = kept.filter((r) => r[column] === value);
          return query;
        },
        is(column: string, value: unknown) {
          calls.filters.push(`${column} is ${String(value)}`);
          kept = kept.filter((r) => (r[column] ?? null) === value);
          return query;
        },
        then: (
          resolve: (result: { data: Row[] | null; error: unknown }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) =>
          Promise.resolve({ data: error ? null : kept, error }).then(
            resolve,
            reject,
          ),
      };
      return query;
    },
  };
}

function list(
  rows: Row[],
  scope: { programId: string | null; role: Role | null },
  options: { error?: unknown } = {},
) {
  const calls: Calls = { selected: [], filters: [] };
  const loader = createLoader({
    stubs: {
      "@/lib/services/splitstep/reconcile": {
        reconcileBeforePageRead: async () => undefined,
      },
      "@/lib/data/match-analysis-server": {
        analysisFor: () => undefined,
        loadMatchAnalysis: async () => new Map(),
      },
      "@/lib/data/player-identity-server": {
        getMyPlayerIds: async () => [VIEWER],
        getMyPlayerIdsOrThrow: async () => [VIEWER],
      },
    },
  });
  const { loadMatchesListRows } = loader.load(
    "src/lib/data/matches-page-server.ts",
  ) as {
    loadMatchesListRows: (
      supabase: unknown,
      scope: { programId: string | null; role: Role | null; viewerId: string },
    ) => Promise<Row[]>;
  };
  return loadMatchesListRows(fakeClient(rows, calls, options.error), {
    ...scope,
    viewerId: VIEWER,
  }).then((result) => ({ ids: result.map((r) => r.id), rows: result, calls }));
}

const TEAM_PLAYER = { programId: PROGRAM_ID, role: "player" as const };

test.describe("loadMatchesListRows", () => {
  test("a player: every match but the held ones, uploads for teammates included", async () => {
    const { ids, rows, calls } = await list(teamRows(), TEAM_PLAYER);
    expect(ids).toEqual([
      "teammate",
      "mine-by-profile",
      "mine-seat-two",
      "uploaded-for-teammate",
    ]);
    // One request, with the hold embedded and nothing about a scope.
    expect(calls.selected).toHaveLength(1);
    expect(calls.selected[0]).toContain(
      "player_settings:match_player_settings(held_from_players)",
    );
    expect(calls.selected[0]).not.toContain("players_match_scope");
    expect(calls.filters).toEqual([`program_id=${PROGRAM_ID}`]);
    // The fact is the loader's, not the list's: it does not travel on.
    for (const r of rows) expect(r).not.toHaveProperty("player_settings");
  });

  for (const role of ["owner", "coach", "staff"] as const) {
    test(`${role} gets every match, held ones included`, async () => {
      const { ids, calls } = await list(teamRows(), {
        programId: PROGRAM_ID,
        role,
      });
      expect(ids).toEqual([
        "teammate",
        "mine-by-profile",
        "mine-seat-two",
        "held-teammate",
        "held-mine",
        "uploaded-for-teammate",
      ]);
      // Staff's read does not ask for what it will not use.
      expect(calls.selected[0]).not.toContain("match_player_settings");
    });
  }

  test("the personal list is the viewer's own uploads with no program, unfiltered", async () => {
    const personal = [
      row("personal", { program_id: null, created_by: VIEWER }),
      row("someone-elses", { program_id: null }),
      ...teamRows(),
    ];
    // A personal workspace's role is always owner; a stray 'player' with no
    // program must not filter either.
    for (const role of ["owner", "player"] as const) {
      const { ids, calls } = await list(personal, { programId: null, role });
      expect(ids).toEqual(["personal"]);
      expect(calls.filters).toEqual([
        `created_by=${VIEWER}`,
        "program_id is null",
      ]);
      expect(calls.selected[0]).not.toContain("match_player_settings");
    }
  });

  test("a failed read throws for the route's error boundary", async () => {
    await expect(
      list(teamRows(), TEAM_PLAYER, { error: { message: "boom" } }),
    ).rejects.toThrow("Could not load matches");
  });
});

test("the page reads its rows through the loader, and both surfaces share one rule", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(
    "src/app/dashboard/matches/(list)/page.tsx",
    "utf8",
  );
  expect(page).toContain("loadMatchesListRows(supabase, {");
  expect(page).not.toContain('.from("matches")');
  for (const file of [
    "src/lib/data/matches-page-server.ts",
    "src/lib/data/match-detail-server.ts",
  ]) {
    const source = readFileSync(file, "utf8");
    expect(source).toContain("matchKeptFromViewer({");
    expect(source).not.toContain("players_match_scope");
  }
});
