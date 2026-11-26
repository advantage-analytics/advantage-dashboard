import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { seatCrestUrls } from "@/lib/data/match-crests";
import { programSide } from "@/lib/data/program-side";
import { playerSeat, viewerSide, youSeat } from "@/lib/data/viewer-side";
import { createMcpUserReads } from "@/lib/services/mcp/user-reads";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T8 (plan step B3): a scouting match has no viewer side, offline.
 *
 * A scouting row is two null ids and a creator (`matches_scouting_shape`),
 * which is the exact shape the uploader fallback reads as "the creator is
 * player one". Every case below therefore asks as the coach who CREATED the
 * row, and sets the same row beside its non-scouting twin so the test fails if
 * the fixture stops being the dangerous one.
 *
 * The match-detail and share answers come from the real
 * `transformDbMatchToMatch` and `getSharedMatchData`, run against a fake
 * service-role client as in `match-share-practice.spec.ts`.
 */

const PROGRAM = "prog-uploader";
const COACH = "user-coach"; // created the row; the viewer and the sharer
const ROSTER_PLAYER = "pp-ours";

/** The dangerous row: scouting, both ids null, created by the viewer. */
const SCOUTING = {
  player1_id: null,
  player2_id: null,
  event_entry_id: null,
  scouting: true,
} as const;
const UNASSIGNED = { ...SCOUTING, scouting: false } as const;

test.describe("the seat resolvers", () => {
  test("viewerSide: no side, even for the creator of a both-null row", () => {
    // The twin first: this is the fallback a scouting row must not reach.
    expect(viewerSide(UNASSIGNED, [COACH], COACH, COACH)).toBe("player1");
    expect(viewerSide(UNASSIGNED, [COACH], COACH)).toBe("player1");

    expect(viewerSide(SCOUTING, [COACH], COACH, COACH)).toBeNull();
    // No `createdBy` passed reads as "the viewer created it".
    expect(viewerSide(SCOUTING, [COACH], COACH)).toBeNull();
    expect(viewerSide(SCOUTING, [], COACH, COACH)).toBeNull();
  });

  test("viewerSide and playerSeat: a stray id on a scouting row seats nobody", () => {
    const stray = { ...SCOUTING, player1_id: COACH, player2_id: ROSTER_PLAYER };
    expect(viewerSide(stray, [COACH], COACH, COACH)).toBeNull();
    expect(playerSeat(stray, [COACH])).toBeNull();
    expect(playerSeat(stray, [ROSTER_PLAYER])).toBeNull();
    expect(playerSeat({ ...stray, scouting: false }, [COACH])).toBe("player1");
  });

  test("youSeat: pinned to seat one, not the seat-two fallback", () => {
    expect(youSeat(UNASSIGNED, [COACH], [])).toBe("player2");
    expect(youSeat(SCOUTING, [COACH], [])).toBe("player1");
    expect(youSeat(SCOUTING, [], [ROSTER_PLAYER])).toBe("player1");
    expect(
      youSeat({ ...SCOUTING, player2_id: COACH }, [COACH], [ROSTER_PLAYER]),
    ).toBe("player1");
  });

  test("programSide: no side, whatever else the row carries", () => {
    const roster = new Set([ROSTER_PLAYER]);
    expect(programSide(SCOUTING, roster)).toBeNull();
    const dressed = {
      ...SCOUTING,
      player1_id: ROSTER_PLAYER,
      event_entry_id: "entry-1",
    };
    expect(programSide(dressed, roster)).toBeNull();
    expect(programSide({ ...dressed, scouting: false }, roster)).toBe(
      "player1",
    );
  });

  test("a row whose select left `scouting` out reads as not scouting", () => {
    expect(
      viewerSide({ player1_id: null, player2_id: null }, [COACH], COACH, COACH),
    ).toBe("player1");
  });
});

test.describe("seat one's crest", () => {
  const url = (path: string) => `https://crests/${path}`;
  const embeds = {
    program: { crest_path: "uploader.png" },
    opponent_program: { crest_path: "seat-two.png" },
    player1_program: { crest_path: "seat-one.png" },
  };

  test("a scouting match reads player1_program, never the uploading program", () => {
    expect(seatCrestUrls({ ...embeds, scouting: true }, url)).toEqual({
      player1: "https://crests/seat-one.png",
      player2: "https://crests/seat-two.png",
    });
  });

  test("a scouted school the directory does not hold leaves seat one bare", () => {
    expect(
      seatCrestUrls({ ...embeds, player1_program: null, scouting: true }, url),
    ).toEqual({ player1: null, player2: "https://crests/seat-two.png" });
    expect(
      seatCrestUrls(
        { ...embeds, player1_program: [{ crest_path: null }], scouting: true },
        url,
      ).player1,
    ).toBeNull();
  });

  test("any other match keeps its own program in seat one", () => {
    expect(seatCrestUrls({ ...embeds, scouting: false }, url).player1).toBe(
      "https://crests/uploader.png",
    );
    expect(seatCrestUrls(embeds, url).player1).toBe(
      "https://crests/uploader.png",
    );
  });
});

// ── The match-detail and share read paths ──────────────────────────────────

type Row = Record<string, unknown>;

const SCOUTING_ROW: Row = {
  id: "m-scout",
  program_id: PROGRAM,
  created_by: COACH,
  player1_id: null,
  player2_id: null,
  player1_name: "Rival One",
  player2_name: "Rival Two",
  tournament_name: null,
  round: null,
  date: "2026-11-20T00:00:00+00:00",
  score: { player1: [6, 6], player2: [4, 3] },
  result: null,
  match_type: "Dual Match",
  scouting: true,
  opponent_player_id: null,
  court_type: "Hard",
  event_entry_id: null,
  verified: false,
  verified_at: null,
  errors_judged_at: null,
  duration: 3_600_000,
  source_provider: "splitstep",
  player_hand: null,
  player_backhand: null,
  opponent_hand: null,
  opponent_backhand: null,
  key_moments: null,
  insights: null,
  program: { crest_path: "uploader.png" },
  opponent_program: { crest_path: "seat-two.png" },
  player1_program: { crest_path: "seat-one.png" },
};

/** As `match-share-practice.spec.ts`: filters narrow `tables`. */
function fakeAdmin(row: Row, token: string) {
  const tables: Record<string, Row[]> = {
    match_share_links: [
      {
        token,
        match_id: row.id,
        created_by: COACH,
        created_at: "2026-11-21T12:00:00Z",
        include_visualizations: false,
        include_video: false,
        video_shared_by: null,
      },
    ],
    matches: [row],
    program_players: [{ id: ROSTER_PLAYER, program_id: PROGRAM }],
    users: [],
  };
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      is: () => builder,
      not: () => builder,
      eq: (col: string, value: unknown) => {
        rows = rows.filter((r) => r[col] === value);
        return builder;
      },
      in: (col: string, values: unknown[]) => {
        rows = rows.filter((r) => values.includes(r[col]));
        return builder;
      },
      single: async () =>
        rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { code: "PGRST116" } },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: rows, error: null }),
    };
    return builder;
  };
  return {
    from,
    rpc: async () => ({ data: [], error: null }),
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://crests/${path}` },
        }),
      }),
    },
  };
}

let currentAdmin: ReturnType<typeof fakeAdmin> | null = null;

const loader = createLoader({
  stubs: {
    "@/lib/supabase/server": { createClient: async () => null },
    "@/lib/supabase/admin": {
      createAdminClient: () => currentAdmin,
      lazyAdminClient: () => currentAdmin,
    },
    "@/lib/data/match-stats-server": {
      getMatchStatisticsFromSupabase: async () => null,
      getMatchKpiHistory: async () => null,
    },
    "@/lib/data/match-points-server": {
      getMatchPointsFromSupabase: async () => [],
    },
    "@/lib/data/player-identity-server": {
      getMyPlayerIds: async () => [],
      isMe: () => false,
    },
    "@/lib/data/teams-server": { PROGRAM_CRESTS_BUCKET: "crests" },
    "@/components/dashboard/matches/match-detail/use-match-sides": {
      getMatchSides: () => ({
        pick: () => null,
        you: { name: "" },
        opp: { name: "" },
      }),
    },
    "@/lib/data/member-avatars-server": {
      getMemberAvatarUrls: async () => ({}),
    },
    "@/lib/workspace/active-workspace-server": {
      getWorkspaceContext: async () => null,
    },
    "@/lib/data/match-analysis-server": {
      analysisFor: () => ({ status: "complete" }),
      loadMatchAnalysis: async () => new Map(),
    },
    "@/lib/data/match-analysis": {
      matchPageKind: () => "report",
      withStatsPublished: (status: unknown) => status,
    },
  },
});

type Seat = "player1" | "player2";
interface OrientedMatch {
  isUserPlayer1: boolean;
  viewerIsYou: boolean;
  player1: { crestUrl?: string | null };
  player2: { crestUrl?: string | null };
}

const { transformDbMatchToMatch, MATCH_DETAIL_COLUMNS } = loader.load(
  "src/lib/data/match-detail-server.ts",
) as {
  transformDbMatchToMatch: (
    row: Row,
    playerIds: readonly string[],
    profiles: Map<string, unknown>,
    rosterIds: readonly string[],
    pinnedSeat?: Seat,
  ) => OrientedMatch;
  MATCH_DETAIL_COLUMNS: string;
};
const { getSharedMatchData } = loader.load(
  "src/lib/data/match-share-server.ts",
) as {
  getSharedMatchData: (
    token: string,
  ) => Promise<{ match: OrientedMatch } | null>;
};

test.describe("the match report", () => {
  test("match detail: seat one, and nobody is you — the creator included", () => {
    for (const viewerIds of [[COACH], [], ["someone-else"]]) {
      const match = transformDbMatchToMatch(
        SCOUTING_ROW,
        viewerIds,
        new Map(),
        [],
      );
      expect(match.isUserPlayer1).toBe(true);
      expect(match.viewerIsYou).toBe(false);
    }
  });

  test("match detail: an id on the row cannot make a scouting match yours", () => {
    // The CHECK forbids these ids; the reader must not depend on it.
    for (const ids of [
      { player1_id: COACH, player2_id: null },
      { player1_id: null, player2_id: COACH },
    ]) {
      const row = { ...SCOUTING_ROW, ...ids };
      const match = transformDbMatchToMatch(row, [COACH], new Map(), [COACH]);
      expect(match.isUserPlayer1).toBe(true);
      expect(match.viewerIsYou).toBe(false);
      // The twin: the same ids on an ordinary match ARE the viewer's seat.
      expect(
        transformDbMatchToMatch(
          { ...row, scouting: false },
          [COACH],
          new Map(),
          [],
        ).viewerIsYou,
      ).toBe(true);
    }
  });

  test("match detail: a pinned seat is still nobody's", () => {
    const match = transformDbMatchToMatch(
      SCOUTING_ROW,
      [COACH],
      new Map(),
      [],
      "player1",
    );
    expect(match.viewerIsYou).toBe(false);
  });

  test("the share link: seat one, not you, and seat one's own school crest", async () => {
    currentAdmin = fakeAdmin(SCOUTING_ROW, "tok-scout");
    const data = await getSharedMatchData("tok-scout");
    if (!data) throw new Error("fixture did not load");
    expect(data.match.isUserPlayer1).toBe(true);
    expect(data.match.viewerIsYou).toBe(false);
    expect(data.match.player1.crestUrl).toBe("https://crests/seat-one.png");
    expect(data.match.player2.crestUrl).toBe("https://crests/seat-two.png");
  });

  test("both loaders select the flag and seat one's program", () => {
    expect(MATCH_DETAIL_COLUMNS).toMatch(/(^|, )scouting(,|$)/);
    expect(MATCH_DETAIL_COLUMNS).toContain(
      "player1_program:programs!matches_player1_program_id_fkey(crest_path)",
    );
  });
});

// ── The MCP read path ──────────────────────────────────────────────────────

const MATCH_ID = "3f1c2a9e-6b7d-4c1a-9e55-0a1b2c3d4e5f";

function fakeMcpClient(match: Row, myPlayerIds: string[]) {
  const answers: Record<string, { data: unknown; error: unknown }> = {
    matches: { data: match, error: null },
    match_share_links: { data: null, error: null },
    my_player_ids: { data: myPlayerIds, error: null },
    program_roster_full: {
      data: [{ player_id: ROSTER_PLAYER }],
      error: null,
    },
  };
  const rpcs: string[] = [];
  const selects: Record<string, string> = {};
  const chain = (table: string) => {
    const self: Record<string, unknown> = {};
    self.eq = () => self;
    self.maybeSingle = async () => answers[table];
    return self;
  };
  const client = {
    from: (table: string) => ({
      select: (columns: string) => {
        selects[table] = columns;
        return chain(table);
      },
    }),
    rpc: async (fn: string) => {
      rpcs.push(fn);
      return answers[fn] ?? { data: [], error: null };
    },
  } as unknown as SupabaseClient;
  return { client, rpcs, selects };
}

test.describe("MCP matchReport()", () => {
  const row = (extra: Row): Row => ({
    id: MATCH_ID,
    program_id: PROGRAM,
    player1_id: null,
    player2_id: null,
    created_by: COACH,
    insights: null,
    key_moments: null,
    ...extra,
  });

  test("a scouting match the caller created: seat one, never the caller's", async () => {
    const { client, rpcs, selects } = fakeMcpClient(row({ scouting: true }), [
      COACH,
    ]);
    const report = await createMcpUserReads(client, COACH).matchReport(
      MATCH_ID,
    );
    expect(report).toMatchObject({ seat: "player1", viewerIsYou: false });
    // No roster read either: a scouting match has no roster player to find.
    expect(rpcs).toEqual(["my_player_ids"]);
    expect(selects.matches.split(", ")).toContain("scouting");
  });

  test("the same row without the flag is the uploader's own", async () => {
    const { client } = fakeMcpClient(row({ scouting: false }), [COACH]);
    expect(
      await createMcpUserReads(client, COACH).matchReport(MATCH_ID),
    ).toMatchObject({ seat: "player1", viewerIsYou: true });
  });

  test("a scouting row with stray ids still seats nobody", async () => {
    const { client, rpcs } = fakeMcpClient(
      row({ scouting: true, player2_id: COACH, player1_id: ROSTER_PLAYER }),
      [COACH],
    );
    expect(
      await createMcpUserReads(client, COACH).matchReport(MATCH_ID),
    ).toMatchObject({ seat: "player1", viewerIsYou: false });
    expect(rpcs).toEqual(["my_player_ids"]);
  });
});
