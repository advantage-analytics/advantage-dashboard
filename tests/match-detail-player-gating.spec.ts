import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * What the match report's loader hands a signed-in reader, offline, when the
 * match's team has "Players see Statistics and Visualizations" off
 * (`programs.players_see_insights`).
 *
 * Hiding is on the player's screen only (design Decision 6), and the loader
 * is the one place it is more than a missing rail row: for a player of the
 * match's team the statistics never leave the server. So this asserts the
 * payload itself, through the real `loadMatchDetailForViewer` and the real
 * `getMatchDetailData` over an in-memory client, for a player, for staff, for
 * a personal match and for the service-role read that has no viewer.
 */

const MATCH_ID = "11111111-2222-4333-8444-555555555555";
const PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000002";
const VIEWER = "91a7e500-0000-4000-8000-000000000003";
const ROSTER_PLAYER = "00000000-0000-4000-8000-0000000000c1";

type Row = Record<string, unknown>;
type Role = "owner" | "coach" | "staff" | "player";

const STATS = {
  player1Name: "Avery Lane",
  player2Name: "Sam Ellis",
  statistics: { player1Stats: { aces: 4 }, player2Stats: { aces: 1 } },
};
const INSIGHTS = {
  player1: { summary: "You won 71% of first-serve points." },
};
const KEY_MOMENTS = [{ moment: "Early Break", description: "Broke at 1-0." }];
const KPI_HISTORY = { matches: [{ id: "earlier" }] };
const POINTS = [
  { id: "p1", player: "player1", shots: [{ id: "s1" }, { id: "s2" }] },
  { id: "p2", player: "player2", shots: [{ id: "s3" }] },
  { id: "let", player: "player1", letReplayed: true, shots: [] },
];

function matchRow(over: Row = {}): Row {
  return {
    id: MATCH_ID,
    program_id: PROGRAM_ID,
    created_by: VIEWER,
    player1_id: ROSTER_PLAYER,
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
    opponent_player_id: null,
    court_type: null,
    event_entry_id: null,
    // Verified and imported: no label-state read, no processing-job read.
    verified: true,
    verified_at: "2026-12-02T00:00:00Z",
    errors_judged_at: null,
    duration: 3_600_000,
    source_provider: "swingvision",
    player_hand: null,
    player_backhand: null,
    opponent_hand: null,
    opponent_backhand: null,
    key_moments: KEY_MOMENTS,
    insights: INSIGHTS,
    program: { crest_path: null, players_see_insights: false },
    opponent_program: null,
    player1_program: null,
    ...over,
  };
}

/** A PostgREST-shaped client holding one match and its roster seat. */
function fakeClient(row: Row | null, selected: string[] = []) {
  const tables: Record<string, Row[]> = {
    matches: row ? [row] : [],
    program_players: [{ id: ROSTER_PLAYER, program_id: PROGRAM_ID }],
    users: [],
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: VIEWER } } }) },
    from(table: string) {
      let kept = tables[table];
      if (!kept) throw new Error(`unexpected table: ${table}`);
      const query = {
        select(columns: string) {
          if (table === "matches") selected.push(columns);
          return query;
        },
        eq(column: string, value: unknown) {
          kept = kept.filter((r) => r[column] === value);
          return query;
        },
        in(column: string, values: unknown[]) {
          kept = kept.filter((r) => values.includes(r[column]));
          return query;
        },
        single: async () =>
          kept[0]
            ? { data: kept[0], error: null }
            : { data: null, error: { code: "PGRST116" } },
        maybeSingle: async () => ({ data: kept[0] ?? null, error: null }),
        then: (
          resolve: (result: { data: Row[]; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve({ data: kept, error: null }).then(resolve, reject),
      };
      return query;
    },
    rpc: async () => ({ data: [], error: null }),
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://crests.example.com/${path}` },
        }),
      }),
    },
  };
}

interface Detail {
  match: { id: string; score: { finalScore: string } };
  statsResult: typeof STATS | null;
  points: Array<{ id: string; shots: unknown[] }> | null;
  letPoints: Array<{ id: string }>;
  keyMoments: unknown[];
  insights: unknown;
  kpiHistory: unknown;
  statsPublished?: boolean;
  insightAccess?: { statistics: string; visualizations: string };
  playerViewSettings?: unknown;
}

const ALL_OPEN = { statistics: "open", visualizations: "open" };
const TEAM_HIDES = { statistics: "absent", visualizations: "absent" };

interface Options {
  myPlayerIds: () => Promise<readonly string[]>;
  kpiHistory: boolean;
  viewerRoleOn?: (programId: string) => Promise<Role | null>;
  viewerId?: string | null;
}

/** The real loader, with every read beside the `matches` row stubbed. */
function load(scenario: {
  row?: Row | null;
  /** What `getWorkspaceContext()` answers, for `getMatchDetailData`. */
  context?: unknown;
}) {
  const calls = { kpiHistory: 0, statistics: 0, selected: [] as string[] };
  const row = scenario.row === undefined ? matchRow() : scenario.row;
  const client = fakeClient(row, calls.selected);
  const loader = createLoader({
    stubs: {
      react: { cache: (fn: unknown) => fn },
      "@/lib/supabase/server": { createClient: async () => client },
      "@/lib/supabase/admin": {
        createAdminClient: () => {
          throw new Error("no service-role read expected");
        },
      },
      "@/lib/data/match-stats-server": {
        getMatchStatisticsFromSupabase: async () => {
          calls.statistics += 1;
          return STATS;
        },
        getMatchKpiHistory: async () => {
          calls.kpiHistory += 1;
          return KPI_HISTORY;
        },
      },
      "@/lib/data/match-points-server": {
        getMatchPointsFromSupabase: async () => POINTS,
      },
      "@/lib/data/player-identity-server": {
        getMyPlayerIds: async () => [VIEWER],
        isMe: (id: string | null, ids: readonly string[]) =>
          id != null && ids.includes(id),
      },
      "@/lib/data/match-verification-server": {
        loadVerificationPending: async () => new Set<string>(),
      },
      "@/lib/data/match-analysis-server": {
        loadMatchAnalysis: async () => new Map(),
      },
      "@/lib/data/teams-server": { PROGRAM_CRESTS_BUCKET: "crests" },
      "@/lib/workspace/active-workspace-server": {
        getWorkspaceContext: async () => scenario.context ?? null,
      },
    },
  });
  const mod = loader.load("src/lib/data/match-detail-server.ts") as {
    loadMatchDetail: (
      supabase: unknown,
      matchId: string,
      options: Options,
    ) => Promise<Detail | null>;
    loadMatchDetailForViewer: (
      supabase: unknown,
      matchId: string,
      options: Options,
    ) => Promise<Detail | null>;
    getMatchDetailData: (matchId: string) => Promise<Detail | null>;
  };
  return { ...mod, client, calls };
}

function forViewer(
  role: Role | null,
  row?: Row,
): Promise<{ detail: Detail; calls: ReturnType<typeof load>["calls"] }> {
  const { loadMatchDetailForViewer, client, calls } = load({ row });
  return loadMatchDetailForViewer(client, MATCH_ID, {
    myPlayerIds: async () => [VIEWER],
    kpiHistory: true,
    viewerRoleOn: async () => role,
  }).then((detail) => {
    if (!detail) throw new Error("the match did not load");
    return { detail, calls };
  });
}

/** Everything the Video view runs on, which no setting withholds. */
function expectVideoWhole(detail: Detail) {
  expect(detail.match.id).toBe(MATCH_ID);
  expect(detail.match.score.finalScore).toBe("6-4, 6-3");
  expect(detail.points?.map((point) => point.id)).toEqual(["p1", "p2"]);
  expect(detail.points?.map((point) => point.shots.length)).toEqual([2, 1]);
  expect(detail.letPoints.map((point) => point.id)).toEqual(["let"]);
}

test.describe("loadMatchDetailForViewer, team setting off", () => {
  test("a player is sent no statistics, summary, key moments or history", async () => {
    const { detail, calls } = await forViewer("player");

    expect(detail.insightAccess).toEqual(TEAM_HIDES);
    expect(detail.playerViewSettings).toBeNull();
    expect(detail.statsResult).toBeNull();
    expect(detail.insights).toBeNull();
    expect(detail.keyMoments).toEqual([]);
    expect(detail.kpiHistory).toBeNull();
    // Not read and dropped: never read.
    expect(calls.kpiHistory).toBe(0);
    // Nothing of the statistics survives anywhere in what the page receives.
    const payload = JSON.stringify(detail);
    expect(payload).not.toContain("player1Stats");
    expect(payload).not.toContain("aces");
    expect(payload).not.toContain("71%");
    expect(payload).not.toContain("Early Break");
  });

  test("the player keeps the match, every point with its shots, and the lets", async () => {
    const { detail } = await forViewer("player");
    expectVideoWhole(detail);
  });

  test("the page still learns that statistics were published", async () => {
    // `statsPublished` decides the analysis gate; hiding the view must not
    // turn a finished match into a "timeline" one for the player.
    const { detail } = await forViewer("player");
    expect(detail.statsPublished).toBe(true);
  });

  for (const role of ["owner", "coach", "staff"] as const) {
    test(`${role} is sent everything`, async () => {
      const { detail, calls } = await forViewer(role);

      expect(detail.insightAccess).toEqual(ALL_OPEN);
      // Staff are sent what the rail's per-match control shows.
      expect(detail.playerViewSettings).toEqual({
        teamShows: false,
        overrides: { statistics: null, visualizations: null },
      });
      expect(detail.statsResult).toEqual(STATS);
      expect(detail.insights).toEqual(INSIGHTS);
      expect(detail.keyMoments).toEqual(KEY_MOMENTS);
      expect(detail.kpiHistory).toMatchObject(KPI_HISTORY);
      expect(calls.kpiHistory).toBe(1);
      expect(detail.statsPublished).toBe(true);
      expectVideoWhole(detail);
    });
  }

  test("a reader who is not a member of the team is not one of its players", async () => {
    const { detail } = await forViewer(null);
    expect(detail.insightAccess).toEqual(ALL_OPEN);
    expect(detail.playerViewSettings).toBeNull();
    expect(detail.statsResult).toEqual(STATS);
  });
});

test.describe("loadMatchDetailForViewer, nothing to hide", () => {
  test("a player is sent everything while the team setting is on", async () => {
    for (const program of [
      { crest_path: null, players_see_insights: true },
      // The column is not null; a row read without it is the default, on.
      { crest_path: null },
      null,
    ]) {
      let asked = 0;
      const { loadMatchDetailForViewer, client } = load({
        row: matchRow({ program }),
      });
      const detail = await loadMatchDetailForViewer(client, MATCH_ID, {
        myPlayerIds: async () => [VIEWER],
        kpiHistory: true,
        viewerRoleOn: async () => {
          asked += 1;
          return "player";
        },
      });
      expect(detail?.insightAccess).toEqual(ALL_OPEN);
      expect(detail?.statsResult).toEqual(STATS);
      expect(detail?.kpiHistory).toMatchObject(KPI_HISTORY);
      // Asked once, from the request's cached workspace context: a match
      // override could hide a view even while the team shows it.
      expect(asked).toBe(1);
    }
  });

  test("a personal match never asks and never hides", async () => {
    let asked = 0;
    const { loadMatchDetailForViewer, client } = load({
      row: matchRow({ program_id: null, program: null, player1_id: VIEWER }),
    });
    const detail = await loadMatchDetailForViewer(client, MATCH_ID, {
      myPlayerIds: async () => [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async () => {
        asked += 1;
        return "player";
      },
    });
    expect(asked).toBe(0);
    expect(detail?.insightAccess).toEqual(ALL_OPEN);
    expect(detail?.playerViewSettings).toBeNull();
    expect(detail?.statsResult).toEqual(STATS);
    expect(detail?.insights).toEqual(INSIGHTS);
  });

  test("the role is asked about the match's own program", async () => {
    const asked: string[] = [];
    const { loadMatchDetailForViewer, client } = load({});
    await loadMatchDetailForViewer(client, MATCH_ID, {
      myPlayerIds: async () => [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async (programId) => {
        asked.push(programId);
        return "player";
      },
    });
    expect(asked).toEqual([PROGRAM_ID]);
  });

  test("the read with no viewer (admin console, sample build) withholds nothing", async () => {
    const { loadMatchDetail, client } = load({});
    const detail = await loadMatchDetail(client, MATCH_ID, {
      myPlayerIds: async () => [],
      kpiHistory: false,
    });
    expect(detail?.statsResult).toEqual(STATS);
    expect(detail?.insights).toEqual(INSIGHTS);
    expect(detail?.keyMoments).toEqual(KEY_MOMENTS);
    // The fixture's shape: the viewer's facts are not part of it.
    expect(detail).not.toHaveProperty("insightAccess");
    expect(detail).not.toHaveProperty("playerViewSettings");
    expect(detail).not.toHaveProperty("statsPublished");
  });

  test("the match row is read with the team's setting on it", async () => {
    const { loadMatchDetailForViewer, client, calls } = load({});
    await loadMatchDetailForViewer(client, MATCH_ID, {
      myPlayerIds: async () => [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async () => "player",
    });
    expect(calls.selected).toHaveLength(1);
    // The viewer read: the team's two policies ride on the one embed.
    expect(calls.selected[0]).toContain(
      "program:programs!matches_program_id_fkey(crest_path, players_see_insights, players_match_scope)",
    );
  });
});

test.describe("getMatchDetailData", () => {
  const workspace = (id: string, kind: "personal" | "team", role: Role) => ({
    id,
    kind,
    role,
  });
  const context = (active: unknown, available: unknown[]) => ({
    active,
    available,
    viewer: { id: VIEWER },
  });

  test("hides for a player of the match's team, whichever workspace is active", async () => {
    // Their switcher is on a team they coach; the match belongs to the team
    // they play for. The role that counts is the one on the match's team.
    const coached = workspace(OTHER_PROGRAM_ID, "team", "coach");
    const { getMatchDetailData } = load({
      context: context(coached, [
        workspace(VIEWER, "personal", "owner"),
        coached,
        workspace(PROGRAM_ID, "team", "player"),
      ]),
    });
    const detail = await getMatchDetailData(MATCH_ID);
    expect(detail?.insightAccess).toEqual(TEAM_HIDES);
    expect(detail?.statsResult).toBeNull();
    expect(detail?.points).toHaveLength(2);
  });

  test("shows for staff of the match's team who play elsewhere", async () => {
    const played = workspace(OTHER_PROGRAM_ID, "team", "player");
    const { getMatchDetailData } = load({
      context: context(played, [
        workspace(VIEWER, "personal", "owner"),
        played,
        workspace(PROGRAM_ID, "team", "staff"),
      ]),
    });
    const detail = await getMatchDetailData(MATCH_ID);
    expect(detail?.insightAccess).toEqual(ALL_OPEN);
    expect(detail?.statsResult).toEqual(STATS);
  });

  test("a personal workspace that shares an id with nothing is not a membership", async () => {
    const personal = workspace(PROGRAM_ID, "personal", "owner");
    const { getMatchDetailData } = load({
      context: context(personal, [personal]),
    });
    const detail = await getMatchDetailData(MATCH_ID);
    expect(detail?.insightAccess).toEqual(ALL_OPEN);
  });

  test("a match that does not exist is still null", async () => {
    const { getMatchDetailData } = load({ row: null });
    expect(await getMatchDetailData(MATCH_ID)).toBeNull();
  });
});

test.describe("insightAccessForViewer", () => {
  const { insightAccessForViewer } = createLoader().load(
    "src/lib/workspace/players-see-insights.ts",
  ) as {
    insightAccessForViewer: (facts: {
      matchProgramId: string | null | undefined;
      role: Role | null | undefined;
      playersSeeInsights: boolean | null | undefined;
      overrides?: {
        statistics?: boolean | null;
        visualizations?: boolean | null;
      } | null;
    }) => { statistics: string; visualizations: string };
  };

  test("a player of the match's team, with the switch off, gets neither", () => {
    expect(
      insightAccessForViewer({
        matchProgramId: PROGRAM_ID,
        role: "player",
        playersSeeInsights: false,
      }),
    ).toEqual(TEAM_HIDES);
  });

  test("staff always get both, whatever the team or the match says", () => {
    for (const role of ["owner", "coach", "staff"] as const) {
      expect(
        insightAccessForViewer({
          matchProgramId: PROGRAM_ID,
          role,
          playersSeeInsights: false,
          overrides: { statistics: false, visualizations: false },
        }),
      ).toEqual(ALL_OPEN);
    }
  });

  test("on, unset, a personal match and a non-member all open", () => {
    for (const playersSeeInsights of [true, null, undefined]) {
      expect(
        insightAccessForViewer({
          matchProgramId: PROGRAM_ID,
          role: "player",
          playersSeeInsights,
        }),
      ).toEqual(ALL_OPEN);
    }
    expect(
      insightAccessForViewer({
        matchProgramId: null,
        role: "player",
        playersSeeInsights: false,
      }),
    ).toEqual(ALL_OPEN);
    expect(
      insightAccessForViewer({
        matchProgramId: PROGRAM_ID,
        role: null,
        playersSeeInsights: false,
      }),
    ).toEqual(ALL_OPEN);
  });
});

test.describe("loadMatchDetailForViewer, this match's own setting", () => {
  const withOverride = (
    playersSeeInsights: boolean,
    settings: Row | null,
  ): Row =>
    matchRow({
      program: { crest_path: null, players_see_insights: playersSeeInsights },
      player_settings: settings,
    });

  test("the viewer read embeds the match's player settings; the no-viewer read does not", async () => {
    const viewer = load({});
    await viewer.loadMatchDetailForViewer(viewer.client, MATCH_ID, {
      myPlayerIds: async () => [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async () => "player",
    });
    expect(viewer.calls.selected[0]).toContain(
      "player_settings:match_player_settings(players_see_statistics, players_see_visualizations, held_from_players)",
    );

    const noViewer = load({});
    await noViewer.loadMatchDetail(noViewer.client, MATCH_ID, {
      myPlayerIds: async () => [],
      kpiHistory: false,
    });
    expect(noViewer.calls.selected[0]).not.toContain("match_player_settings");
  });

  test("hidden on this match while the team shows it: locked, and the statistics stay on the server", async () => {
    const { detail, calls } = await forViewer(
      "player",
      withOverride(true, {
        players_see_statistics: false,
        players_see_visualizations: null,
      }),
    );
    expect(detail.insightAccess).toEqual({
      statistics: "locked",
      visualizations: "open",
    });
    expect(detail.statsResult).toBeNull();
    expect(detail.insights).toBeNull();
    expect(detail.keyMoments).toEqual([]);
    expect(detail.kpiHistory).toBeNull();
    expect(calls.kpiHistory).toBe(0);
    expect(detail.statsPublished).toBe(true);
    expectVideoWhole(detail);
  });

  test("Visualizations hidden on this match alone leaves the statistics whole", async () => {
    const { detail } = await forViewer(
      "player",
      // An untyped client may hand a one-to-one embed back as an array.
      withOverride(true, [
        { players_see_statistics: null, players_see_visualizations: false },
      ] as unknown as Row),
    );
    expect(detail.insightAccess).toEqual({
      statistics: "open",
      visualizations: "locked",
    });
    expect(detail.statsResult).toEqual(STATS);
    expect(detail.insights).toEqual(INSIGHTS);
  });

  test("shown on this match while the team hides it: open", async () => {
    const { detail } = await forViewer(
      "player",
      withOverride(false, {
        players_see_statistics: true,
        players_see_visualizations: null,
      }),
    );
    expect(detail.insightAccess).toEqual({
      statistics: "open",
      visualizations: "absent",
    });
    expect(detail.statsResult).toEqual(STATS);
  });

  test("staff get both views and the settings behind the control", async () => {
    const { detail } = await forViewer(
      "coach",
      withOverride(true, {
        players_see_statistics: null,
        players_see_visualizations: false,
      }),
    );
    expect(detail.insightAccess).toEqual(ALL_OPEN);
    expect(detail.playerViewSettings).toEqual({
      teamShows: true,
      overrides: { statistics: null, visualizations: false },
    });
    expect(detail.statsResult).toEqual(STATS);
  });

  test("no row is follow the team", async () => {
    const { detail } = await forViewer("player", withOverride(true, null));
    expect(detail.insightAccess).toEqual(ALL_OPEN);
  });
});

/**
 * A match its team keeps from its players is not found for a player: the
 * loader answers the same null it answers for a row that does not exist, and
 * `layout.tsx` and `page.tsx` (which share this read) call `notFound()` on
 * it. Staff, a non-member and the no-viewer read still get the match.
 */
test.describe("loadMatchDetailForViewer, a match kept from players", () => {
  const TEAMMATE = "00000000-0000-4000-8000-0000000000c2";
  const HELD = { held_from_players: true };
  const OWN = {
    crest_path: null,
    players_see_insights: true,
    players_match_scope: "own",
  };

  function read(
    role: Role | null,
    row: Row,
    viewer: { ids?: string[]; viewerId?: string | null } = {},
  ) {
    const { loadMatchDetailForViewer, client, calls } = load({ row });
    return loadMatchDetailForViewer(client, MATCH_ID, {
      myPlayerIds: async () => viewer.ids ?? [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async () => role,
      viewerId: viewer.viewerId === undefined ? VIEWER : viewer.viewerId,
    }).then((detail) => ({ detail, calls }));
  }

  test("the viewer read asks for the hold and the team's match scope", async () => {
    const viewer = load({});
    await viewer.loadMatchDetailForViewer(viewer.client, MATCH_ID, {
      myPlayerIds: async () => [VIEWER],
      kpiHistory: true,
      viewerRoleOn: async () => "player",
    });
    expect(viewer.calls.selected[0]).toContain("held_from_players");
    expect(viewer.calls.selected[0]).toContain(
      "program:programs!matches_program_id_fkey(crest_path, players_see_insights, players_match_scope)",
    );
    // The share loader's and the no-viewer read's string is as it was.
    const noViewer = load({});
    await noViewer.loadMatchDetail(noViewer.client, MATCH_ID, {
      myPlayerIds: async () => [],
      kpiHistory: false,
    });
    expect(noViewer.calls.selected[0]).toContain(
      "program:programs!matches_program_id_fkey(crest_path, players_see_insights),",
    );
    expect(noViewer.calls.selected[0]).not.toContain("players_match_scope");
  });

  test("a held match is not found for a player, and nothing of it is read", async () => {
    const { detail, calls } = await read(
      "player",
      matchRow({ player_settings: HELD }),
    );
    expect(detail).toBeNull();
    expect(calls.statistics).toBe(0);
    expect(calls.kpiHistory).toBe(0);
  });

  test("a held match is not found even for the player who played in it", async () => {
    const { detail } = await read(
      "player",
      matchRow({ player_settings: [HELD] }),
      { ids: [VIEWER, ROSTER_PLAYER] },
    );
    expect(detail).toBeNull();
  });

  for (const role of ["owner", "coach", "staff"] as const) {
    test(`a held match opens for ${role}`, async () => {
      const { detail } = await read(
        role,
        matchRow({ player_settings: HELD, program: OWN }),
      );
      expect(detail?.match.id).toBe(MATCH_ID);
      expect(detail?.statsResult).toEqual(STATS);
    });
  }

  test("under scope own, a teammate's match is not found for a player", async () => {
    const { detail, calls } = await read(
      "player",
      // Seat one is a teammate's roster id. The viewer uploaded it, which is
      // not playing in it.
      matchRow({ player1_id: TEAMMATE, program: OWN }),
    );
    expect(detail).toBeNull();
    expect(calls.statistics).toBe(0);
  });

  test("under scope own, the player's own match opens, by login or by claimed roster id, in either seat", async () => {
    const byProfile = await read("player", matchRow({ program: OWN }), {
      ids: [VIEWER, ROSTER_PLAYER],
    });
    expect(byProfile.detail?.match.id).toBe(MATCH_ID);

    const seatTwoByLogin = await read(
      "player",
      matchRow({
        player1_id: TEAMMATE,
        player2_id: VIEWER,
        program: [OWN],
      }),
    );
    expect(seatTwoByLogin.detail?.match.id).toBe(MATCH_ID);
  });

  test("under scope own, an unseated row is the uploader's and nobody else's", async () => {
    const unseated = matchRow({
      player1_id: null,
      player2_id: null,
      program: OWN,
    });
    expect((await read("player", unseated)).detail?.match.id).toBe(MATCH_ID);
    expect(
      (await read("player", { ...unseated, created_by: TEAMMATE })).detail,
    ).toBeNull();
    // No creator on the row and no viewer id: nobody played in it.
    expect(
      (
        await read(
          "player",
          { ...unseated, created_by: null },
          { viewerId: null },
        )
      ).detail,
    ).toBeNull();
  });

  test("scope all (the default) keeps a teammate's match open for a player", async () => {
    const explicit = await read(
      "player",
      matchRow({
        player1_id: TEAMMATE,
        program: { ...OWN, players_match_scope: "all" },
      }),
    );
    expect(explicit.detail?.match.id).toBe(MATCH_ID);
    const noEmbed = await read("player", matchRow({ player1_id: TEAMMATE }));
    expect(noEmbed.detail?.match.id).toBe(MATCH_ID);
  });

  test("a reader who is not a member of the team is unchanged", async () => {
    const { detail } = await read(
      null,
      matchRow({ player_settings: HELD, program: OWN }),
    );
    expect(detail?.match.id).toBe(MATCH_ID);
  });

  test("a personal match is unchanged", async () => {
    const { detail } = await read(
      "player",
      matchRow({
        program_id: null,
        player_settings: HELD,
        program: OWN,
      }),
    );
    expect(detail?.match.id).toBe(MATCH_ID);
  });

  test("the no-viewer read (admin console, sample build) is unchanged", async () => {
    const { loadMatchDetail, client } = load({
      row: matchRow({ player_settings: HELD, program: OWN }),
    });
    const detail = await loadMatchDetail(client, MATCH_ID, {
      myPlayerIds: async () => [],
      kpiHistory: false,
    });
    expect(detail?.match.id).toBe(MATCH_ID);
  });

  test("getMatchDetailData: the layout and the page get null for a player, the match for a coach", async () => {
    const context = (role: Role) => ({
      available: [{ kind: "team", id: PROGRAM_ID, role }],
    });
    const row = matchRow({
      player1_id: TEAMMATE,
      player_settings: HELD,
      program: OWN,
    });
    const asPlayer = load({ row, context: context("player") });
    expect(await asPlayer.getMatchDetailData(MATCH_ID)).toBeNull();

    const ownOnly = load({
      row: matchRow({ player1_id: TEAMMATE, program: OWN }),
      context: context("player"),
    });
    expect(await ownOnly.getMatchDetailData(MATCH_ID)).toBeNull();

    const asCoach = load({ row, context: context("coach") });
    expect((await asCoach.getMatchDetailData(MATCH_ID))?.match.id).toBe(
      MATCH_ID,
    );
  });
});
