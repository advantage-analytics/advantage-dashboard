import { expect, test } from "@playwright/test";

import {
  matchKeptFromViewer,
  playedInMatch,
  playersMatchScope,
} from "@/lib/workspace/players-match-access";

import { createLoader } from "./fixtures/vm-modules";

/**
 * Which matches a team keeps from its players, and the Matches list's read of
 * them, offline.
 *
 * Row security lets every member of a team read all of its matches; a held
 * match (`match_player_settings.held_from_players`) and, under
 * `programs.players_match_scope = 'own'`, a teammate's match are left out by
 * the loaders (design Decision 6). So this asserts the rule itself
 * (`players-match-access.ts`) and what the real `loadMatchesListRows` returns
 * over an in-memory client, for a player and for staff. The match page's half
 * is in `match-detail-player-gating.spec.ts`.
 */

const PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const VIEWER = "91a7e500-0000-4000-8000-000000000003";
const VIEWER_PROFILE = "00000000-0000-4000-8000-0000000000c1";
const TEAMMATE = "00000000-0000-4000-8000-0000000000c2";
const MY_IDS = [VIEWER, VIEWER_PROFILE];

type Row = Record<string, unknown>;
type Role = "owner" | "coach" | "staff" | "player";

test.describe("playedInMatch", () => {
  const seats = (
    player1_id: string | null,
    player2_id: string | null,
    over: Row = {},
  ) => ({ player1_id, player2_id, created_by: TEAMMATE, ...over });

  test("a seat holding any id that names the viewer, login or claimed profile", () => {
    expect(playedInMatch(seats(VIEWER, null), MY_IDS, VIEWER)).toBe(true);
    expect(playedInMatch(seats(VIEWER_PROFILE, null), MY_IDS, VIEWER)).toBe(
      true,
    );
    expect(playedInMatch(seats(TEAMMATE, VIEWER_PROFILE), MY_IDS, VIEWER)).toBe(
      true,
    );
    // The login alone does not find a match recorded against the profile.
    expect(playedInMatch(seats(VIEWER_PROFILE, null), [VIEWER], VIEWER)).toBe(
      false,
    );
  });

  test("uploading a teammate's match is not playing in it", () => {
    expect(
      playedInMatch(
        seats(TEAMMATE, null, { created_by: VIEWER }),
        MY_IDS,
        VIEWER,
      ),
    ).toBe(false);
  });

  test("a row with neither seat is its uploader's, and nobody's without one", () => {
    expect(
      playedInMatch(seats(null, null, { created_by: VIEWER }), MY_IDS, VIEWER),
    ).toBe(true);
    expect(playedInMatch(seats(null, null), MY_IDS, VIEWER)).toBe(false);
    expect(
      playedInMatch(seats(null, null, { created_by: null }), MY_IDS, VIEWER),
    ).toBe(false);
    expect(playedInMatch(seats(null, null, { created_by: null }), [], "")).toBe(
      false,
    );
  });

  test("nobody played in a scouting match", () => {
    expect(
      playedInMatch(
        seats(null, null, { created_by: VIEWER, scouting: true }),
        MY_IDS,
        VIEWER,
      ),
    ).toBe(false);
    expect(
      playedInMatch(seats(VIEWER, null, { scouting: true }), MY_IDS, VIEWER),
    ).toBe(false);
  });
});

test.describe("matchKeptFromViewer", () => {
  const facts = (over: Partial<Parameters<typeof matchKeptFromViewer>[0]>) =>
    matchKeptFromViewer({
      matchProgramId: PROGRAM_ID,
      role: "player",
      held: false,
      scope: "all",
      playedIn: false,
      ...over,
    });

  test("the column's value: only 'own' narrows", () => {
    expect(playersMatchScope("own")).toBe("own");
    expect(playersMatchScope("all")).toBe("all");
    expect(playersMatchScope(null)).toBe("all");
    expect(playersMatchScope(undefined)).toBe("all");
    expect(playersMatchScope("mine")).toBe("all");
  });

  test("a player: held is kept, played in or not; own keeps a teammate's", () => {
    expect(facts({})).toBe(false);
    expect(facts({ held: true })).toBe(true);
    expect(facts({ held: true, playedIn: true })).toBe(true);
    expect(facts({ scope: "own" })).toBe(true);
    expect(facts({ scope: "own", playedIn: true })).toBe(false);
    expect(facts({ held: null, scope: null })).toBe(false);
  });

  test("staff, a non-member and a personal match are never kept out", () => {
    for (const role of ["owner", "coach", "staff", null, undefined] as const) {
      expect(facts({ role, held: true, scope: "own" })).toBe(false);
    }
    expect(facts({ matchProgramId: null, held: true, scope: "own" })).toBe(
      false,
    );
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

/** The team's five matches; `scope` is the team's `players_match_scope`. */
function teamRows(scope: "all" | "own"): Row[] {
  const player_scope = { players_match_scope: scope };
  return [
    row("teammate", { player_scope, player_settings: null }),
    row("mine-by-profile", {
      player1_id: VIEWER_PROFILE,
      player_scope,
      // A row that exists and does not hold.
      player_settings: { held_from_players: false },
    }),
    row("mine-seat-two", { player2_id: VIEWER, player_scope: [player_scope] }),
    row("held-teammate", { player_scope, player_settings: HELD }),
    row("held-mine", {
      player1_id: VIEWER,
      player_scope,
      player_settings: [HELD],
    }),
    row("uploaded-for-teammate", { created_by: VIEWER, player_scope }),
  ];
}

interface Calls {
  selected: string[];
  filters: string[];
  playerIdReads: number;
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
  options: { ids?: () => Promise<readonly string[]>; error?: unknown } = {},
) {
  const calls: Calls = { selected: [], filters: [], playerIdReads: 0 };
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
        getMyPlayerIds: async () => MY_IDS,
        getMyPlayerIdsOrThrow: async () => {
          throw new Error("the spec passes its own ids");
        },
      },
    },
  });
  const { loadMatchesListRows } = loader.load(
    "src/lib/data/matches-page-server.ts",
  ) as {
    loadMatchesListRows: (
      supabase: unknown,
      scope: { programId: string | null; role: Role | null; viewerId: string },
      myPlayerIds?: () => Promise<readonly string[]>,
    ) => Promise<Row[]>;
  };
  const ids =
    options.ids ??
    (async () => {
      calls.playerIdReads += 1;
      return MY_IDS;
    });
  return loadMatchesListRows(
    fakeClient(rows, calls, options.error),
    { ...scope, viewerId: VIEWER },
    ids,
  ).then((result) => ({ ids: result.map((r) => r.id), rows: result, calls }));
}

const TEAM_PLAYER = { programId: PROGRAM_ID, role: "player" as const };

test.describe("loadMatchesListRows", () => {
  test("a player, scope all: every match but the held ones", async () => {
    const { ids, rows, calls } = await list(teamRows("all"), TEAM_PLAYER);
    expect(ids).toEqual([
      "teammate",
      "mine-by-profile",
      "mine-seat-two",
      "uploaded-for-teammate",
    ]);
    // One request, with the two facts embedded; no player-id read is needed.
    expect(calls.selected).toHaveLength(1);
    expect(calls.selected[0]).toContain(
      "player_settings:match_player_settings(held_from_players)",
    );
    expect(calls.selected[0]).toContain(
      "player_scope:programs!matches_program_id_fkey(players_match_scope)",
    );
    expect(calls.filters).toEqual([`program_id=${PROGRAM_ID}`]);
    expect(calls.playerIdReads).toBe(0);
    // The facts are the loader's, not the list's: they do not travel on.
    for (const r of rows) {
      expect(r).not.toHaveProperty("player_settings");
      expect(r).not.toHaveProperty("player_scope");
    }
  });

  test("a player, scope own: only the matches they played in, less the held ones", async () => {
    const { ids, calls } = await list(teamRows("own"), TEAM_PLAYER);
    // Not the teammate's, not the one they uploaded for a teammate, and not
    // their own held match.
    expect(ids).toEqual(["mine-by-profile", "mine-seat-two"]);
    expect(calls.selected).toHaveLength(1);
    expect(calls.playerIdReads).toBe(1);
  });

  test("a player, scope own: a failed read of their ids throws rather than list nothing", async () => {
    await expect(
      list(teamRows("own"), TEAM_PLAYER, {
        ids: async () => {
          throw new Error("Could not read the viewer's player ids");
        },
      }),
    ).rejects.toThrow("player ids");
  });

  for (const role of ["owner", "coach", "staff"] as const) {
    test(`${role} gets every match, held and teammates' included, under either scope`, async () => {
      for (const scope of ["all", "own"] as const) {
        const { ids, calls } = await list(teamRows(scope), {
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
        expect(calls.selected[0]).not.toContain("players_match_scope");
        expect(calls.playerIdReads).toBe(0);
      }
    });
  }

  test("the personal list is the viewer's own uploads with no program, unfiltered", async () => {
    const personal = [
      row("personal", { program_id: null, created_by: VIEWER }),
      row("someone-elses", { program_id: null }),
      ...teamRows("own"),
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
      list(teamRows("all"), TEAM_PLAYER, { error: { message: "boom" } }),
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
    expect(source).toContain("playedInMatch(");
  }
});
