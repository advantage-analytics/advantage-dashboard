import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * What a public link returns (`getSharedMatchData`), offline, for the three
 * things its maker and the match's staff decide:
 *
 *  - statistics on: the report as before;
 *  - statistics off (`include_statistics`): no statistics and no summary in
 *    the result at all;
 *  - a link with the video: the match's playlists whose eye is on, and the
 *    notes its staff wrote.
 *
 * The page is read signed out through the service role, so the loader is the
 * access rule. The real loader runs here over an in-memory client that holds
 * rows it must NOT return (a hidden playlist, a player's reply, another
 * match's rows), and applies the loader's own filters, so a filter that goes
 * missing fails the spec.
 */

const TOKEN = "share-token";
const MATCH_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_MATCH_ID = "99999999-2222-4333-8444-555555555555";
const PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_PROGRAM_ID = "aaaaaaaa-0000-4000-8000-000000000002";
const COACH = "c0ac4000-0000-4000-8000-000000000001";
const OWNER = "0e2e5000-0000-4000-8000-000000000002";
const PLAYER = "91a7e500-0000-4000-8000-000000000003";
const OUTSIDER = "0075de50-0000-4000-8000-000000000004";
const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const FOREIGN_POINT = "00000000-0000-4000-8000-0000000000b1";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** `a.b` on a row: an embedded table's column, as PostgREST filters it. */
function read(row: Row, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (value as Row | null | undefined)?.[key],
      row,
    );
}

/**
 * A PostgREST-shaped client over in-memory rows; filters really filter,
 * except on the columns in `ignore` (a query that forgot to ask).
 */
function fakeAdmin(tables: Tables, ignore: string[] = []) {
  return {
    from(table: string) {
      let kept = tables[table];
      if (!kept) throw new Error(`unexpected table: ${table}`);
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          if (ignore.includes(column)) return query;
          kept = kept.filter((row) => read(row, column) === value);
          return query;
        },
        in(column: string, values: unknown[]) {
          if (ignore.includes(column)) return query;
          kept = kept.filter((row) => values.includes(read(row, column)));
          return query;
        },
        is(column: string, value: unknown) {
          kept = kept.filter((row) => (read(row, column) ?? null) === value);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: kept[0] ?? null, error: null }),
        then: (
          resolve: (result: { data: Row[]; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve({ data: kept, error: null }).then(resolve, reject),
      };
      return query;
    },
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://avatars.example.com/${path}` },
        }),
      }),
    },
  };
}

const STATS = {
  statistics: { player1Stats: { aces: 4 }, player2Stats: { aces: 1 } },
};
const SUMMARY = "Avery won 71% of first-serve points.";

interface Scenario {
  link?: Row;
  match?: Row;
  /** Columns whose filters the client drops. */
  ignore?: string[];
}

function baseTables({ link, match }: Scenario): Tables {
  const user = (id: string, first: string, last: string, extra: Row = {}) => ({
    id,
    first_name: first,
    last_name: last,
    avatar_path: null,
    is_admin: false,
    ...extra,
  });
  const users = [
    user(COACH, "Casey", "Coach", { avatar_path: "coach.jpg" }),
    user(OWNER, "Olive", "Owner"),
    user(PLAYER, "Pat", "Player"),
    user(OUTSIDER, "Otto", "Outsider"),
  ];
  const byId = new Map(users.map((row) => [row.id, row]));
  const member = (userId: string, role: string, programId = PROGRAM_ID) => ({
    program_id: programId,
    user_id: userId,
    role,
    users: byId.get(userId),
  });
  const note = (
    id: string,
    pointId: string,
    authorId: string,
    body: string,
    matchId = MATCH_ID,
  ) => ({
    id,
    point_id: pointId,
    author_id: authorId,
    body,
    created_at: `2026-12-0${id.slice(-1)}T10:00:00Z`,
    edited_at: null,
    points: { match_id: matchId },
  });
  return {
    match_share_links: [
      {
        token: TOKEN,
        match_id: MATCH_ID,
        created_by: COACH,
        created_at: "2026-12-01T00:00:00Z",
        include_visualizations: false,
        include_video: false,
        include_statistics: true,
        video_shared_by: COACH,
        ...link,
      },
    ],
    matches: [
      {
        id: MATCH_ID,
        program_id: PROGRAM_ID,
        created_by: PLAYER,
        player1_id: null,
        player2_id: null,
        scouting: false,
        source_provider: "splitstep",
        tournament_name: "Fall Invite",
        score: null,
        insights: null,
        ...match,
      },
    ],
    users,
    programs: [{ id: PROGRAM_ID, players_can_share_video: false }],
    program_players: [],
    program_members: [
      member(COACH, "coach"),
      member(OWNER, "owner"),
      member(PLAYER, "player"),
      // Staff, but of a different program.
      member(OUTSIDER, "coach", OTHER_PROGRAM_ID),
    ],
    match_playlists: [
      {
        id: "pl-visible",
        match_id: MATCH_ID,
        name: "Second serves",
        note: "Watch the toss.",
        visible_to_players: true,
        created_by: COACH,
        created_at: "2026-12-02T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
        match_playlist_items: [
          { point_id: P1, added_by: COACH },
          { point_id: P2, added_by: OWNER },
          { point_id: FOREIGN_POINT, added_by: COACH },
        ],
      },
      {
        id: "pl-hidden",
        match_id: MATCH_ID,
        name: "HIDDEN staff only",
        note: "HIDDEN note",
        visible_to_players: false,
        created_by: COACH,
        created_at: "2026-12-03T00:00:00Z",
        updated_at: "2026-12-03T00:00:00Z",
        match_playlist_items: [{ point_id: P1, added_by: COACH }],
      },
      {
        id: "pl-other-match",
        match_id: OTHER_MATCH_ID,
        name: "OTHER MATCH playlist",
        note: null,
        visible_to_players: true,
        created_by: COACH,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        match_playlist_items: [{ point_id: FOREIGN_POINT, added_by: COACH }],
      },
    ],
    point_notes: [
      note("n1", P1, COACH, "Coach: split step late."),
      note("n2", P1, PLAYER, "PLAYER reply: felt rushed."),
      note("n3", P2, OWNER, "Owner: good depth."),
      note("n4", P2, OUTSIDER, "OUTSIDER note."),
      note("n5", FOREIGN_POINT, COACH, "OTHER MATCH note.", OTHER_MATCH_ID),
    ],
  };
}

interface Shared {
  statsResult: unknown;
  includesStatistics: boolean;
  summary: string | null;
  points: { id: string; shots?: unknown }[];
  playlists: {
    id: string;
    name: string;
    note: string | null;
    pointIds: string[];
  }[];
  staffNotes: {
    id: string;
    pointId: string;
    body: string;
    createdAt: string;
    author: { name: string | null; initials: string; avatarUrl: string | null };
  }[];
  videoShared: boolean;
  includesVisualizations: boolean;
}

async function loadShared(scenario: Scenario = {}): Promise<Shared | null> {
  const tables = baseTables(scenario);
  const admin = fakeAdmin(tables, scenario.ignore);
  const pass = <T>(value: T) => value;
  const { getSharedMatchData } = createLoader({
    stubs: {
      react: { cache: pass },
      "@/lib/supabase/admin": { lazyAdminClient: () => admin },
      "@/lib/supabase/server": { createClient: async () => ({}) },
      "@/lib/workspace/active-workspace-server": {},
      "@/lib/data/member-avatars-server": {},
      "@/lib/data/match-detail-server": {
        MATCH_DETAIL_COLUMNS: "*",
        opponentIsTeammate: () => false,
        resolveAnalysedWindowSeconds: async () => null,
        resolveOpponentPlayerOnRoster: async () => false,
        resolveRosterSeatIds: async () => [],
        setSeatCrests: () => {},
        transformDbMatchToMatch: (row: Row) => ({
          id: row.id,
          sourceProvider: row.source_provider,
          isUserPlayer1: true,
          verification: null,
        }),
      },
      "@/lib/data/match-stats-server": {
        getMatchStatisticsFromSupabase: async () => STATS,
      },
      "@/lib/data/match-points-server": {
        getMatchPointsFromSupabase: async () => [
          { id: P1, shots: [{ id: "s1" }] },
          { id: P2, shots: [{ id: "s2" }] },
        ],
      },
      "@/components/dashboard/matches/match-detail/use-match-sides": {
        getMatchSides: () => ({
          pick: pass,
          you: { name: "Avery" },
          opp: { name: "Blake" },
        }),
      },
      "@/lib/data/insight-voice": { insightSummaryFor: () => SUMMARY },
      "@/lib/data/match-analysis": {
        matchPageKind: () => "report",
        withStatsPublished: pass,
      },
      "@/lib/data/match-analysis-server": {
        analysisFor: () => ({ status: "completed" }),
        loadMatchAnalysis: async () => new Map(),
      },
      "@/lib/data/match-verification": {
        showsVerificationPending: () => false,
        // Verified: the label queue is never read.
        verificationFor: () => ({ verifiedAt: "2026-12-01T00:00:00Z" }),
        verificationPendingFor: () => false,
      },
      "@/lib/data/viz-bands": { DEFAULT_BANDS: {}, rowToBandSettings: pass },
      "@/lib/data/viz-bands-write": { BAND_COLUMNS: "*" },
      "@/lib/services/labels/video-seconds": { jobVideoSeconds: () => 0 },
      "@/lib/services/programs/invite-acceptance": {
        displayName: (first: string | null, last: string | null) =>
          [first, last].filter(Boolean).join(" "),
      },
      "@/lib/user/avatar": { USER_AVATARS_BUCKET: "avatars" },
    },
  }).load("src/lib/data/match-share-server.ts") as {
    getSharedMatchData: (token: string) => Promise<Shared | null>;
  };
  return getSharedMatchData(TOKEN);
}

/** Everything the page would be handed, as it is serialised. */
const wire = (data: unknown) => JSON.stringify(data);

const WITH_VIDEO = { link: { include_video: true } };

test("statistics on: the report's statistics and summary are returned", async () => {
  const data = await loadShared();
  expect(data).not.toBeNull();
  expect(data!.includesStatistics).toBe(true);
  expect(data!.statsResult).toEqual(STATS);
  expect(data!.summary).toBe(SUMMARY);
  // Points for the Statistics view, without their shots, as before.
  expect(data!.points).toEqual([
    { id: P1, shots: undefined },
    { id: P2, shots: undefined },
  ]);
  // No video on the link: nothing staff wrote on the film goes out.
  expect(data!.videoShared).toBe(false);
  expect(data!.playlists).toEqual([]);
  expect(data!.staffNotes).toEqual([]);
});

test("a link from before the column existed still shows statistics", async () => {
  const data = await loadShared({ link: { include_statistics: undefined } });
  expect(data!.includesStatistics).toBe(true);
  expect(data!.statsResult).toEqual(STATS);
});

test("statistics off: no statistics and no summary are in the result", async () => {
  const data = await loadShared({ link: { include_statistics: false } });
  expect(data).not.toBeNull();
  expect(data!.includesStatistics).toBe(false);
  expect(data!.statsResult).toBeNull();
  expect(data!.summary).toBeNull();
  // No view left on the link reads a point.
  expect(data!.points).toEqual([]);
  const sent = wire(data);
  expect(sent).not.toContain("player1Stats");
  expect(sent).not.toContain("aces");
  expect(sent).not.toContain("71%");
});

test("statistics off with the video: the film keeps its points, still no statistics", async () => {
  const data = await loadShared({
    link: { include_statistics: false, include_video: true },
  });
  expect(data!.videoShared).toBe(true);
  expect(data!.statsResult).toBeNull();
  expect(data!.summary).toBeNull();
  expect(data!.points.map((point) => point.id)).toEqual([P1, P2]);
  expect(data!.playlists.map((playlist) => playlist.id)).toEqual([
    "pl-visible",
  ]);
  expect(wire(data)).not.toContain("player1Stats");
});

test("with the video: the visible playlist, its note and its points", async () => {
  const data = await loadShared(WITH_VIDEO);
  expect(data!.videoShared).toBe(true);
  expect(data!.statsResult).toEqual(STATS);
  // Exactly these fields; a point of another match is not listed.
  expect(data!.playlists).toEqual([
    {
      id: "pl-visible",
      name: "Second serves",
      note: "Watch the toss.",
      pointIds: [P1, P2],
    },
  ]);
  const sent = wire(data);
  expect(sent).not.toContain("HIDDEN");
  expect(sent).not.toContain("pl-hidden");
  expect(sent).not.toContain("OTHER MATCH");
});

test("with the video: staff notes only, never a player's reply", async () => {
  const data = await loadShared(WITH_VIDEO);
  // Exactly these fields: no author id, no edit time.
  expect(data!.staffNotes).toEqual([
    {
      id: "n1",
      pointId: P1,
      body: "Coach: split step late.",
      createdAt: "2026-12-01T10:00:00Z",
      author: {
        name: "Casey Coach",
        initials: "CC",
        avatarUrl: "https://avatars.example.com/coach.jpg",
      },
    },
    {
      id: "n3",
      pointId: P2,
      body: "Owner: good depth.",
      createdAt: "2026-12-03T10:00:00Z",
      author: { name: "Olive Owner", initials: "OO", avatarUrl: null },
    },
  ]);
  const sent = wire({
    playlists: data!.playlists,
    staffNotes: data!.staffNotes,
  });
  expect(sent).not.toContain("PLAYER reply");
  expect(sent).not.toContain("OUTSIDER");
  expect(sent).not.toContain("OTHER MATCH");
  // No user id of any kind rides along.
  for (const userId of [COACH, OWNER, PLAYER, OUTSIDER]) {
    expect(sent).not.toContain(userId);
  }
});

test("a filter the query forgot is still applied to the rows", async () => {
  // The client drops the eye and the role filters: the hidden playlist and
  // the player's membership reach the loader, and must stop there.
  const data = await loadShared({
    ...WITH_VIDEO,
    ignore: ["visible_to_players", "role"],
  });
  expect(data!.playlists.map((playlist) => playlist.id)).toEqual([
    "pl-visible",
  ]);
  expect(data!.staffNotes.map((note) => note.id)).toEqual(["n1", "n3"]);
  expect(wire(data)).not.toContain("HIDDEN");
});

test("a personal match: only its creator's notes are staff notes", async () => {
  const data = await loadShared({
    link: { include_video: true, created_by: PLAYER, video_shared_by: PLAYER },
    match: { program_id: null, created_by: PLAYER },
  });
  expect(data!.videoShared).toBe(true);
  expect(data!.staffNotes.map((note) => note.id)).toEqual(["n2"]);
  expect(data!.staffNotes[0].author.name).toBe("Pat Player");
});

test("scouting film: no playlists on its link, staff notes stay", async () => {
  const data = await loadShared({
    ...WITH_VIDEO,
    match: { scouting: true, created_by: COACH },
  });
  expect(data!.videoShared).toBe(true);
  expect(data!.playlists).toEqual([]);
  expect(data!.staffNotes.map((note) => note.id)).toEqual(["n1", "n3"]);
});

test("a video its sharer may no longer share takes the playlists and notes with it", async () => {
  // Added by a player, on a program that does not let players share video.
  const data = await loadShared({
    link: { include_video: true, video_shared_by: PLAYER },
  });
  expect(data!.videoShared).toBe(false);
  expect(data!.playlists).toEqual([]);
  expect(data!.staffNotes).toEqual([]);
});
