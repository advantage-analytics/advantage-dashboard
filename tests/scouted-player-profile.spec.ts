import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  loadScoutedSeason,
  loadScoutedSeasonCourts,
  readScoutedMatchSides,
  readScoutedPlayer,
  scoutedOpponentCount,
  scoutedPlayerIn,
  scoutedSeat,
  type DbScoutedMatchRow,
  OPPONENT_FOLD_COLUMNS,
} from "@/lib/data/scouted-player-server";
import {
  opponentRecord,
  opponentSides,
} from "@/lib/data/opponent-profile-server";
import { countedSides } from "@/lib/data/player-profile-server";

/**
 * The scouting profile (`/dashboard/opponents/[playerId]`, plan step F2)
 * against a fake Supabase client — no database, no session.
 *
 * What it pins:
 *   - the SEAT: a scouted player is seat one through `scouted_player1_id`
 *     and seat two through `scouted_player2_id`, and the season is folded
 *     from that seat's statistics row and side of the points;
 *   - the BOUNDARY: the team's `scouted_players` row is read through
 *     `scouted_player()` and no table, and no row is null, which the page turns into `notFound()`.
 *
 * Sterling is the scouted player. The film:
 *
 *   s-1  Sterling seat ONE vs Okoro    (winners: seat one 11, seat two 21)
 *   s-2  Sterling seat TWO vs Varga    (winners: seat one 12, seat two 22)
 *   s-3  Okoro vs Varga — scouting, but not Sterling's
 *   t-1  an ordinary team match naming Sterling as its opponent: not scouting
 */

type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { message: string } | null };

/** A query that filters like PostgREST, as far as these loaders ask. */
class FakeQuery implements PromiseLike<Answer> {
  private readonly filters: ((row: Row) => boolean)[] = [];
  private slice: [number, number] | null = null;
  private one = false;

  constructor(
    private readonly table: string,
    private readonly rows: Row[] | Error,
    private readonly log: string[],
  ) {}

  select() {
    this.log.push(`from:${this.table}`);
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  /** `a.eq.x,b.eq.x` — the seat filter, applied as PostgREST would. */
  or(expression: string) {
    this.log.push(`${this.table}.or(${expression})`);
    const arms = expression.split(",").map((arm) => {
      const [column, , ...value] = arm.split(".");
      return [column, value.join(".")] as const;
    });
    this.filters.push((row) =>
      arms.some(([column, value]) => row[column] === value),
    );
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  range(from: number, to: number) {
    this.slice = [from, to];
    return this;
  }
  maybeSingle() {
    this.one = true;
    return this;
  }
  single() {
    this.one = true;
    return this;
  }

  then<R1 = Answer, R2 = never>(
    onfulfilled?: ((value: Answer) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return Promise.resolve(this.answer()).then(onfulfilled, onrejected);
  }

  private answer(): Answer {
    if (this.rows instanceof Error) {
      return { data: null, error: { message: this.rows.message } };
    }
    let data = this.rows.filter((row) =>
      this.filters.every((keep) => keep(row)),
    );
    if (this.slice) data = data.slice(this.slice[0], this.slice[1] + 1);
    return { data: this.one ? (data[0] ?? null) : data, error: null };
  }
}

function fakeClient(
  tables: Record<string, Row[] | Error>,
  rpcs: Record<string, unknown> = {},
) {
  const log: string[] = [];
  const client = {
    from(table: string) {
      return new FakeQuery(table, tables[table] ?? [], log);
    },
    rpc(name: string, args?: Record<string, unknown>) {
      log.push(`rpc:${name}(${JSON.stringify(args ?? {})})`);
      const answer = rpcs[name];
      if (answer instanceof Error) {
        return Promise.resolve({
          data: null,
          error: { message: answer.message },
        });
      }
      return Promise.resolve({ data: answer ?? null, error: null });
    },
    // The public crest bucket: the URL is a function of the key.
    storage: {
      from(bucket: string) {
        return {
          getPublicUrl(key: string) {
            log.push(`storage:${bucket}/${key}`);
            return { data: { publicUrl: `https://cdn.test/${bucket}/${key}` } };
          },
        };
      },
    },
  } as unknown as SupabaseClient;
  return { client, log };
}

/* ── Fixtures ────────────────────────────────────────────────────────────── */

const PROGRAM = "prog-1";
const STERLING = "11111111-1111-4111-8111-111111111111";
const OKORO = "22222222-2222-4222-8222-222222222222";
const VARGA = "33333333-3333-4333-8333-333333333333";

const REGISTRY_ROW = {
  id: STERLING,
  first_name: "Jake",
  last_name: "Sterling",
  hand: "right",
  backhand: "two-handed",
  lineup_spot: 1,
  // The lineup's own date, and the row's: a hand recorded later moved
  // `updated_at` and not the lineup.
  lineup_as_of: "2026-11-21T15:00:00Z",
  updated_at: "2026-11-27T09:00:00Z",
  // The scouting team that owns the row, then the player's school.
  program_id: PROGRAM,
  school_program_id: "prog-osu",
  school_name: "Ohio State University",
  school_abbrev: "OSU",
  conference: "Big Ten",
  crest_path: null,
  can_set_lineup: true,
};

function matchRow(overrides: Partial<DbScoutedMatchRow> & { id: string }): Row {
  return {
    program_id: PROGRAM,
    player1_id: null,
    player2_id: null,
    player1_name: "Jake Sterling",
    player2_name: "Tobe Okoro",
    score: { player1: [6, 6], player2: [3, 4] },
    date: "2026-11-14T00:00:00+00:00",
    tournament_name: null,
    event_entry_id: null,
    round: null,
    result: null,
    match_type: "Tournament",
    court_type: "hard",
    verified: null,
    verified_at: null,
    errors_judged_at: null,
    duration: null,
    source_provider: "swing-vision",
    created_by: "u-coach",
    opponent_player_id: null,
    player_hand: null,
    opponent_hand: null,
    scouting: true,
    scouted_player1_id: null,
    scouted_player2_id: null,
    ...overrides,
  };
}

const MATCHES = [
  matchRow({
    id: "s-1",
    scouted_player1_id: STERLING,
    scouted_player2_id: OKORO,
  }),
  matchRow({
    id: "s-2",
    player1_name: "Mate Varga",
    player2_name: "Jake Sterling",
    scouted_player1_id: VARGA,
    scouted_player2_id: STERLING,
    date: "2026-11-21T00:00:00+00:00",
  }),
  matchRow({
    id: "s-3",
    player1_name: "Tobe Okoro",
    player2_name: "Mate Varga",
    scouted_player1_id: OKORO,
    scouted_player2_id: VARGA,
  }),
  // Our own player against Sterling: names him, but is not scouting film.
  matchRow({
    id: "t-1",
    scouting: false,
    player1_id: "p-ours",
    player1_name: "Our Player",
    player2_name: "Jake Sterling",
    opponent_player_id: STERLING,
  }),
];

function statRow(matchId: string, isPlayer1: boolean, winners: number): Row {
  return {
    match_id: matchId,
    is_player1: isPlayer1,
    winners,
    unforced_errors: 10,
    forced_errors: null,
    aces: 3,
    double_faults: 2,
    total_points: 100,
    total_points_won: isPlayer1 ? 55 : 45,
    first_serves: 50,
    first_serves_in: 30,
    first_serve_points_won: 20,
  };
}

const STATS = [
  statRow("s-1", true, 11),
  statRow("s-1", false, 21),
  statRow("s-2", true, 12),
  statRow("s-2", false, 22),
  statRow("s-3", true, 13),
  statRow("s-3", false, 23),
  statRow("t-1", true, 14),
  statRow("t-1", false, 24),
];

function pointRows(matchId: string, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${matchId}-p${i + 1}`,
    match_id: matchId,
    point_number: i + 1,
    set_number: 1,
    game_number: 1,
    set_score: "0-0",
    game_score: "0-0",
    point_score: "0-0",
    result_type: "Winner",
    flags: null,
    won_by_player1: true,
    server_is_player1: true,
    is_break_point: false,
    is_set_point: false,
    is_match_point: false,
    rally_length: 3,
    duration: null,
    video_time: 10 * (i + 1),
  }));
}

const POINTS = [
  ...pointRows("s-1", 4),
  ...pointRows("s-2", 6),
  ...pointRows("s-3", 2),
  ...pointRows("t-1", 2),
];

const SHOTS = POINTS.map((point) => ({
  id: `${point.id}-s1`,
  point_id: point.id,
  match_id: point.match_id,
  shot_number: 1,
  is_player1: true,
  shot_type: "Serve",
  spin_type: null,
  speed_mph: null,
  video_time: (point.video_time as number) + 0.5,
  bounce_video_time: null,
  zone: null,
  result: "In",
  contact_x: 0,
  contact_y: 0,
  landing_x: 0,
  landing_y: 18,
}));

const TABLES = {
  matches: MATCHES,
  match_stats_with_percentages: STATS,
  points: POINTS,
  shots: SHOTS,
};

/* ── The opponent profile: meetings and film ────────────────────────────── */

const OPPONENT = {
  matchIds: ["t-1"],
  scoutingMatchIds: ["s-2", "s-1"],
  scoutingSeats: { "s-1": 1, "s-2": 2 } as Record<string, 1 | 2>,
};

const ROWS = MATCHES as unknown as DbScoutedMatchRow[];

test("an opponent sits in seat two of a meeting, and where the film says otherwise", () => {
  const sides = opponentSides(ROWS, OPPONENT);
  expect(sides.map((s) => [s.match.id, s.isPlayer1])).toEqual([
    ["s-1", true],
    ["s-2", false],
    ["t-1", false],
  ]);
});

test("a match whose seat is not known throws rather than guess one", () => {
  expect(() => opponentSides(ROWS, { ...OPPONENT, scoutingSeats: {} })).toThrow(
    /No seat/,
  );
  // Film listed as a meeting is still film, and a meeting listed as film.
  expect(() =>
    opponentSides(ROWS, {
      matchIds: ["s-1"],
      scoutingMatchIds: [],
      scoutingSeats: {},
    }),
  ).toThrow(/No seat/);
  expect(() =>
    opponentSides(ROWS, {
      matchIds: [],
      scoutingMatchIds: ["t-1"],
      scoutingSeats: { "t-1": 1 },
    }),
  ).toThrow(/No seat/);
});

test("the record is theirs, and film is in none of it", () => {
  // The one meeting is 6-3, 6-4 to our player in seat one.
  const { wins, losses, form } = opponentRecord(opponentSides(ROWS, OPPONENT));
  expect([wins, losses]).toEqual([0, 1]);
  expect(form).toHaveLength(1);
  expect(form[0].result).toBe("loss");
  expect(form[0].match.person).toBe("vs Our Player");
  expect(form[0].match.sets[0]).toMatchObject({ player1: 3, player2: 6 });
});

test("the season is folded from their seat in every match, meeting included", async () => {
  const { client } = fakeClient(TABLES);
  const season = await loadScoutedSeason(client, opponentSides(ROWS, OPPONENT));
  expect(season.analyzed).toBe(3);
  const meeting = season.perMatch.find((m) => m.matchId === "t-1");
  expect(meeting?.isPlayer1).toBe(false);
  expect(meeting?.opponent).toBe("Our Player");
  expect(meeting?.won).toBe(false);
});

test("the one read carries every column a fold of a match reads", () => {
  const load = readFileSync("src/lib/data/opponents-load.ts", "utf8");
  const listed = `${/PERSONAL_MATCH_COLUMNS =\s*"([^"]+)"/.exec(load)![1]}, ${
    /TEAM_MATCH_COLUMNS = `\$\{PERSONAL_MATCH_COLUMNS\}([^`]+)`/.exec(load)![1]
  }, ${OPPONENT_FOLD_COLUMNS}`;
  const scouted = /SCOUTED_MATCH_COLUMNS =\s*"([^"]+)"/.exec(LOADER)![1];
  for (const column of scouted.replace(/\w+:programs![^)]*\)/g, "").split(","))
    if (column.trim()) expect(listed).toContain(column.trim());
});

/* ── The seat ────────────────────────────────────────────────────────────── */

test("the seat is the scouted id's column, and only on a scouting match", () => {
  const row = (over: Partial<DbScoutedMatchRow>) => ({
    scouting: true,
    scouted_player1_id: null,
    scouted_player2_id: null,
    opponent_player_id: null,
    ...over,
  });
  expect(scoutedSeat(row({ scouted_player1_id: STERLING }), STERLING)).toBe(
    true,
  );
  expect(scoutedSeat(row({ scouted_player2_id: STERLING }), STERLING)).toBe(
    false,
  );
  // `opponent_player_id` is a played match's column: it seats nobody on film.
  expect(
    scoutedSeat(row({ opponent_player_id: STERLING }), STERLING),
  ).toBeNull();
  expect(scoutedSeat(row({ scouted_player1_id: OKORO }), STERLING)).toBeNull();
  // An ordinary match that names the player as its opponent seats nobody here.
  expect(
    scoutedSeat(
      row({ scouting: false, opponent_player_id: STERLING }),
      STERLING,
    ),
  ).toBeNull();
});

test("the matches read keeps this player's scouting film and sides each row", async () => {
  const { client, log } = fakeClient(TABLES);
  const sides = await readScoutedMatchSides(client, PROGRAM, STERLING);

  expect(sides.map((s) => [s.match.id, s.isPlayer1])).toEqual([
    ["s-1", true],
    ["s-2", false],
  ]);
  expect(log.find((entry) => entry.startsWith("matches.or("))).toBe(
    `matches.or(scouted_player1_id.eq.${STERLING},scouted_player2_id.eq.${STERLING})`,
  );
  // Okoro in s-1, Varga in s-2.
  expect(scoutedOpponentCount(sides)).toBe(2);
});

test("players across the net are told apart by school, and ours are not counted", async () => {
  const OSU = { id: "prog-osu", school_name: "Ohio State University" };
  const { client } = fakeClient({
    matches: [
      { scouted_player2_id: OKORO, opponent_school: "Duke" },
      // The recorded Okoro again, unrecorded on this film.
      { opponent_school: " duke " },
      // The same name at two other schools, one typed and picked.
      { opponent_school: "UNC" },
      { opponent_program_id: OSU.id, opponent_program: OSU },
      { opponent_school: "Ohio State University" },
      // One of the scouting team's own players.
      { player2_name: "Our Player", opponent_program_id: PROGRAM },
    ].map((over, i) =>
      matchRow({ id: `c-${i}`, scouted_player1_id: STERLING, ...over }),
    ),
  });
  const sides = await readScoutedMatchSides(client, PROGRAM, STERLING);
  expect(sides).toHaveLength(6);
  // Duke, UNC, Ohio State.
  expect(scoutedOpponentCount(sides)).toBe(3);
});

test("a player in seat two gets seat two's statistics, and seat one's as the opponent", async () => {
  const { client } = fakeClient(TABLES);
  const sides = await readScoutedMatchSides(client, PROGRAM, STERLING);
  const season = await loadScoutedSeason(client, sides);

  expect(season.matchesPlayed).toBe(2);
  expect(season.analyzed).toBe(2);
  expect(season.opponentsCount).toBe(2);

  const byId = new Map(season.perMatch.map((m) => [m.matchId, m]));

  // s-2: Sterling sat in seat two.
  const seatTwo = byId.get("s-2");
  expect(seatTwo?.isPlayer1).toBe(false);
  expect(seatTwo?.youStats?.winners).toBe(22);
  expect(seatTwo?.oppStats?.winners).toBe(12);
  expect(seatTwo?.opponent).toBe("Mate Varga");
  // Seat one won 6-3 6-4, so the player in seat two lost it.
  expect(seatTwo?.won).toBe(false);

  // s-1: seat one, read from seat one.
  const seatOne = byId.get("s-1");
  expect(seatOne?.isPlayer1).toBe(true);
  expect(seatOne?.youStats?.winners).toBe(11);
  expect(seatOne?.oppStats?.winners).toBe(21);
  expect(seatOne?.opponent).toBe("Tobe Okoro");
  expect(seatOne?.won).toBe(true);

  // No ball-paths file is read here, so lobs are unknown on every match.
  expect(season.perMatch.every((m) => m.lobKeys === null)).toBe(true);
});

test("the courts loader carries the same seats", async () => {
  const { client } = fakeClient(TABLES);
  const sides = await readScoutedMatchSides(client, PROGRAM, STERLING);
  const courts = await loadScoutedSeasonCourts(client, sides);

  expect(courts.perMatch.map((m) => [m.matchId, m.isPlayer1])).toEqual([
    ["s-1", true],
    ["s-2", false],
  ]);
  expect(courts.perMatch.find((m) => m.matchId === "s-2")?.points).toHaveLength(
    6,
  );
});

test("the scouting season does not depend on the test for 'counts as ours'", async () => {
  const { client } = fakeClient(TABLES);
  const sides = await readScoutedMatchSides(client, PROGRAM, STERLING);
  // Whatever `countedSides` keeps today or tomorrow, the loader reads every
  // scouting side it was handed.
  const season = await loadScoutedSeason(client, sides);
  expect(season.matchesPlayed).toBe(sides.length);
  expect(countedSides(sides).length).toBeLessThanOrEqual(sides.length);
});

/* ── The boundary and the not-found path ─────────────────────────────────── */

test("the player is read through scouted_player() and no table", async () => {
  const { client, log } = fakeClient(TABLES, {
    scouted_player: [REGISTRY_ROW],
  });
  const player = await readScoutedPlayer(client, STERLING);

  expect(log).toEqual([`rpc:scouted_player({"p_player_id":"${STERLING}"})`]);
  // The row is the team's own; the school is not what owns it.
  expect(player?.playerId).toBe(STERLING);
  expect(player).toEqual({
    playerId: STERLING,
    programId: PROGRAM,
    name: "Jake Sterling",
    firstName: "Jake",
    hand: "right",
    backhand: "two-handed",
    lineupSpot: 1,
    // `lineup_as_of`, the date the Lineup last changed — not `updated_at`.
    lineupAsOf: "2026-11-21T15:00:00Z",
    schoolName: "Ohio State University",
    schoolAbbrev: "OSU",
    conference: "Big Ten",
    crestUrl: null,
    canSetLineup: true,
  });
});

test("the school's crest is a public URL from the program-crests bucket", async () => {
  const { client, log } = fakeClient(TABLES, {
    scouted_player: [{ ...REGISTRY_ROW, crest_path: "crests/osu.png" }],
  });
  const player = await readScoutedPlayer(client, STERLING);
  expect(player?.crestUrl).toBe(
    "https://cdn.test/program-crests/crests/osu.png",
  );
  expect(log).toContain("storage:program-crests/crests/osu.png");

  // No crest, no URL and no call: a typed school, or a custom organisation
  // whose fields the function withheld.
  const none = fakeClient(TABLES, { scouted_player: [REGISTRY_ROW] });
  expect((await readScoutedPlayer(none.client, STERLING))?.crestUrl).toBeNull();
  expect(none.log.some((entry) => entry.startsWith("storage:"))).toBe(false);
});

test("a lineup that was never set has no date, and a single-token name reads whole", async () => {
  const { client } = fakeClient(TABLES, {
    scouted_player: [
      {
        ...REGISTRY_ROW,
        first_name: null,
        last_name: "Kim",
        lineup_spot: null,
        lineup_as_of: null,
        school_program_id: null,
        school_name: "Somewhere State",
        school_abbrev: null,
        conference: null,
      },
    ],
  });
  expect(await readScoutedPlayer(client, STERLING)).toMatchObject({
    name: "Kim",
    firstName: "Kim",
    lineupSpot: null,
    lineupAsOf: null,
    schoolName: "Somewhere State",
    schoolAbbrev: null,
  });
});

test("no row from scouted_player() is null: what a player on the same program gets", async () => {
  // The function returns no row to anyone but owner, coach and staff of the
  // team that scouted the player; the loader has nothing else to fall back on.
  const { client, log } = fakeClient(TABLES, { scouted_player: [] });
  expect(await readScoutedPlayer(client, STERLING)).toBeNull();
  expect(log.filter((entry) => entry.startsWith("from:"))).toEqual([]);
});

test("an id that is not a uuid is null without asking the database", async () => {
  const { client, log } = fakeClient(TABLES, {
    scouted_player: [REGISTRY_ROW],
  });
  expect(await readScoutedPlayer(client, "not-a-uuid")).toBeNull();
  expect(
    await readScoutedMatchSides(client, PROGRAM, "x,scouting.eq.true"),
  ).toEqual([]);
  expect(log).toEqual([]);
});

test("a failed scouted_player() call throws rather than reading as not found", async () => {
  const { client } = fakeClient(TABLES, {
    scouted_player: new Error("boom"),
  });
  await expect(readScoutedPlayer(client, STERLING)).rejects.toThrow(/boom/);
});

/* ── The page and the loader file ────────────────────────────────────────── */

const PAGE = readFileSync(
  "src/app/dashboard/opponents/[playerId]/page.tsx",
  "utf8",
);
const LOADER = readFileSync("src/lib/data/scouted-player-server.ts", "utf8");
const PROFILE_LOADER = readFileSync(
  "src/lib/data/opponent-profile-server.ts",
  "utf8",
);

test("the page 404s when nobody the viewer may see answers to the id", () => {
  expect(PAGE).toMatch(/if \(!profile\) notFound\(\);/);
  expect(PAGE).toContain('from "next/navigation"');
});

test("a player another of the viewer's teams owns is nobody in this workspace", async () => {
  // Staff at two teams: `scouted_player()` answers for the OWNING program,
  // whichever workspace is open.
  const { client } = fakeClient(TABLES, { scouted_player: [REGISTRY_ROW] });
  const player = await readScoutedPlayer(client, STERLING);
  expect(player?.programId).toBe(PROGRAM);

  expect(scoutedPlayerIn(player, PROGRAM)).toBe(player);
  expect(scoutedPlayerIn(player, "prog-2")).toBeNull();
  expect(scoutedPlayerIn(null, PROGRAM)).toBeNull();
  // A row that names no owner is nobody's, never everybody's.
  expect(scoutedPlayerIn({ ...player!, programId: null }, PROGRAM)).toBeNull();
});

test("the page and its metadata both read the opponent for the active program", () => {
  expect(LOADER).toMatch(
    /scoutedPlayerIn\(\s*await readScoutedPlayer\(supabase, playerId\),\s*programId,?\s*\)/,
  );
  // Every call names the workspace; none reads by id alone.
  expect(PAGE).toMatch(
    /getOpponentProfile\(\s*workspace\.active\.id,\s*workspace\.viewer\.id,\s*playerId,?\s*\)/,
  );
  expect(PAGE).toMatch(
    /getOpponentProfile\(active\.id, viewer\.id, playerId\)/,
  );
  // Personal or team is the active workspace's own kind, never the address's.
  expect(PAGE).toContain('const team = active.kind === "team"');
  expect(PROFILE_LOADER).toMatch(/getScoutedPlayer\(programId, scoutedId\)/);
});

test("the page is the roster profile's layout, part for part", () => {
  const roster = readFileSync(
    "src/app/dashboard/team/roster/[playerId]/page.tsx",
    "utf8",
  );
  for (const part of [
    "<ProfileHeaderSlot",
    "<MatchReportFrame>",
    "<MatchReportPane>",
    "<MatchReportTitleRow>",
    "<ProfileTitle",
    "<MatchReportTitleActions>",
    "<SeasonFacts",
    "<SeasonMatchScope",
    "<ProfileBodySlot",
    "<ProfileStatisticsView",
    "<ProfileVisualizationsView",
  ]) {
    expect(PAGE, part).toContain(part);
    expect(roster, part).toContain(part);
  }
  expect(PAGE).toContain(
    "badge={profile.scoutingOnly ? <ScoutingBadge /> : null}",
  );
  expect(PAGE).toMatch(/label: "Opponents"/);
});

test("neither the page nor the loaders reach for the service role", () => {
  for (const source of [PAGE, LOADER, PROFILE_LOADER]) {
    expect(source).not.toMatch(/supabase\/admin|lazyAdminClient|service_role/);
  }
  // Neither the shared registry nor the team's own table is read directly:
  // the function is what adds the school and applies the custom-organisation
  // rule.
  expect(LOADER).not.toMatch(/from\("program_players"\)/);
  expect(LOADER).not.toMatch(/from\("scouted_players"\)/);
});

test("MAP.md lists the route", () => {
  expect(readFileSync("MAP.md", "utf8")).toContain(
    "`/dashboard/opponents/[playerId]`",
  );
});
