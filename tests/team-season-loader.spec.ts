import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  loadPlayerSeason,
  loadPlayerSeasonCourts,
  type PlayerSeasonDeps,
} from "@/lib/data/player-season-server";
import type { DbPlayerMatchRow } from "@/lib/data/player-profile-server";
import {
  readTeamMatchSides,
  teamSeasonSummary,
} from "@/lib/data/team-season-server";

/**
 * The team season loader (`lib/data/team-season-server.ts`) against a fake
 * Supabase client and a fake ball-paths reader — no database, no storage, no
 * session.
 *
 * The season read and the fold are `player-season-server.ts`'s, pinned in
 * `tests/player-season-loader.spec.ts`. This spec pins what is the team's:
 * which matches are asked for, that every one is folded from seat one, what
 * is never read, and the summary's counts.
 *
 * The program is `prog-1`. Its roster: Ada (`p-ada`, claimed by `u-ada`), Bo
 * (`p-bo`) and a coach (`u-coach`). The rows:
 *
 *   m-ada       Ada, seat one, SwingVision, points — a win      → analyzed
 *   m-bo        Bo, seat one, video, points, a file — a loss    → analyzed
 *   m-old       Ada under her LOGIN, hand-entered — a win       → played only
 *   m-unscored  Bo, no score, nothing published                 → played only
 *   m-mates     Ada v Bo by seat two's roster id, typed Singles → never read
 *   m-mates-op  Ada v Bo by `opponent_player_id`                → never read
 *   m-practice  a practice session, with stats and points       → never read
 *   m-scout     a scouting film                                 → never read
 *   m-doubles   a doubles line                                  → never read
 *   m-coach     the coach's own id in seat one                  → left out
 *   m-other     another program's match
 */

/* ── A fake client that filters like PostgREST and logs what is asked ────── */

type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { message: string } | null };

class FakeQuery implements PromiseLike<Answer> {
  private readonly filters: ((row: Row) => boolean)[] = [];
  private slice: [number, number] | null = null;

  constructor(
    private readonly table: string,
    private readonly rows: Row[] | Error,
    private readonly log: string[],
  ) {}

  select() {
    this.log.push(`${this.table}.select`);
    return this;
  }
  eq(column: string, value: unknown) {
    this.log.push(`${this.table}.eq(${column}=${String(value)})`);
    this.filters.push((row) => row[column] === value);
    return this;
  }
  is(column: string, value: unknown) {
    this.log.push(`${this.table}.is(${column}=${String(value)})`);
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.log.push(
      `${this.table}.in(${column}=${values.map(String).sort().join(",")})`,
    );
    this.filters.push((row) => values.includes(row[column]));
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
    return { data, error: null };
  }
}

function fakeClient(tables: Record<string, Row[] | Error>) {
  const log: string[] = [];
  const client = {
    from(table: string) {
      return new FakeQuery(table, tables[table] ?? [], log);
    },
    // `season_points` answers nothing an array, which the points reader takes
    // as "no such function" and reads each match on its own — so every match
    // whose points are asked for shows up in the log either way.
    rpc(name: string, args?: { p_match_ids?: string[] }) {
      log.push(
        `rpc:${name}(${[...(args?.p_match_ids ?? [])].sort().join(",")})`,
      );
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as SupabaseClient;
  return { client, log };
}

/* ── Fixtures ────────────────────────────────────────────────────────────── */

const PROGRAM = "prog-1";

const ROSTER: Row[] = [
  { player_id: "p-ada", user_id: "u-ada", role: "player" },
  { player_id: "p-bo", user_id: null, role: "player" },
  { player_id: "u-coach", user_id: "u-coach", role: "coach" },
];

function matchRow(
  overrides: Partial<DbPlayerMatchRow> & { id: string } & {
    program_id?: string | null;
  },
): Row {
  return {
    program_id: PROGRAM,
    player1_id: "p-ada",
    player2_id: null,
    player1_name: "Ada Lin",
    player2_name: "Ana Castillo",
    // Seat one takes it.
    score: { player1: [6, 6], player2: [3, 4] },
    date: "2026-09-14T00:00:00+00:00",
    tournament_name: null,
    event_entry_id: null,
    round: null,
    result: null,
    match_type: "Singles",
    scouting: false,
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
    ...overrides,
  };
}

const LOSS = { player1: [4, 3], player2: [6, 6] };

const MATCHES: Row[] = [
  matchRow({ id: "m-ada" }),
  // A different roster player in seat one, against the same opponent typed
  // differently; seat one lost it.
  matchRow({
    id: "m-bo",
    player1_id: "p-bo",
    player1_name: "Bo Reyes",
    player2_name: "ANA  castillo",
    score: LOSS,
    date: "2026-09-21T00:00:00+00:00",
    source_provider: "splitstep",
  }),
  // A claimed player's older row, under her login.
  matchRow({
    id: "m-old",
    player1_id: "u-ada",
    player2_name: "Cleo Marsh",
    date: "2026-08-30T00:00:00+00:00",
    source_provider: null,
  }),
  matchRow({
    id: "m-unscored",
    player1_id: "p-bo",
    player1_name: "Bo Reyes",
    player2_name: "Dee Okafor",
    score: null,
    date: "2026-08-20T00:00:00+00:00",
    source_provider: null,
  }),
  matchRow({
    id: "m-mates",
    player2_id: "p-bo",
    player2_name: "Bo Reyes",
    date: "2026-10-01T00:00:00+00:00",
  }),
  matchRow({
    id: "m-mates-op",
    player1_id: "p-bo",
    player1_name: "Bo Reyes",
    player2_name: "Ada Lin",
    // Her login: a claimed player's two ids are both her.
    opponent_player_id: "u-ada",
    match_type: "Dual Match",
    date: "2026-10-02T00:00:00+00:00",
  }),
  matchRow({
    id: "m-practice",
    player2_name: "Pat Drill",
    match_type: " Practice ",
    date: "2026-10-03T00:00:00+00:00",
  }),
  matchRow({
    id: "m-scout",
    player1_id: null,
    player1_name: "Scouted One",
    player2_name: "Scouted Two",
    scouting: true,
    source_provider: "splitstep",
    date: "2026-10-05T00:00:00+00:00",
  }),
  matchRow({
    id: "m-doubles",
    player1_name: "Lin / Reyes",
    player2_name: "Castillo / Marsh",
    match_type: "Doubles",
    date: "2026-10-06T00:00:00+00:00",
  }),
  matchRow({
    id: "m-coach",
    player1_id: "u-coach",
    player1_name: "Coach Vale",
    player2_name: "Zed Quill",
    date: "2026-10-07T00:00:00+00:00",
  }),
  matchRow({ id: "m-other", program_id: "prog-2" }),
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

const WITH_POINTS = [
  "m-ada",
  "m-bo",
  "m-mates",
  "m-mates-op",
  "m-practice",
  "m-scout",
  "m-doubles",
  "m-coach",
  "m-other",
];

const STATS = WITH_POINTS.flatMap((id, i) => [
  statRow(id, true, 10 + i),
  statRow(id, false, 20 + i),
]);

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
    result_type: i % 2 === 0 ? "Winner" : "Unforced Error",
    flags: null,
    won_by_player1: i % 2 === 0,
    server_is_player1: true,
    is_break_point: false,
    is_set_point: false,
    is_match_point: false,
    rally_length: 3 + i,
    duration: null,
    video_time: 10 * (i + 1),
  }));
}

const POINTS = WITH_POINTS.flatMap((id) => pointRows(id, 4));
const SHOTS: Row[] = POINTS.map((point) => ({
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

function fakeTables(overrides: Record<string, Row[] | Error> = {}) {
  return {
    matches: MATCHES,
    match_stats_with_percentages: STATS,
    points: POINTS,
    shots: SHOTS,
    ...overrides,
  };
}

/** The roster read, as `getRosterRows` hands it in. */
const rosterRead = (rows: Row[] = ROSTER) =>
  Promise.resolve({ data: rows, error: null });

function fakeBallPaths() {
  const asked: string[] = [];
  const deps: PlayerSeasonDeps = {
    async loadBallPathsBody(matchId) {
      asked.push(matchId);
      return { ok: true, value: null };
    },
  };
  return { deps, asked };
}

/** Every match id a log names in a per-match read (anything but `matches`). */
function idsReadFor(log: readonly string[]): string {
  return log.filter((entry) => !entry.startsWith("matches.")).join("\n");
}

/* ── Which matches, whose seat ───────────────────────────────────────────── */

test("the one matches read asks for the program's rows, and every side is seat one", async () => {
  const { client, log } = fakeClient(fakeTables());

  const read = await readTeamMatchSides(client, PROGRAM, rosterRead());

  // The program filter and nothing else: who may see a row is RLS's answer.
  expect(log).toEqual(["matches.select", `matches.eq(program_id=${PROGRAM})`]);
  // Two different roster players' matches, a claimed player's older row
  // under her login, and an unscored one — all from seat one.
  expect(read.sides.map((s) => [s.match.id, s.isPlayer1])).toEqual([
    ["m-ada", true],
    ["m-bo", true],
    ["m-old", true],
    ["m-unscored", true],
  ]);
  expect(read.rosterPlayers).toBe(2);
});

test("without a roster read handed in, the roster RPC is asked for this program", async () => {
  const log: string[] = [];
  const client = {
    from: (table: string) => new FakeQuery(table, MATCHES, log),
    rpc(name: string, args: { p_program_id: string }) {
      log.push(`rpc:${name}(${args.p_program_id})`);
      return Promise.resolve({ data: ROSTER, error: null });
    },
  } as unknown as SupabaseClient;

  const read = await readTeamMatchSides(client, PROGRAM);

  expect(log).toContain(`rpc:program_roster_full(${PROGRAM})`);
  expect(read.sides).toHaveLength(4);
});

test("a failed matches read or roster read throws rather than answering an empty season", async () => {
  const { client } = fakeClient(fakeTables({ matches: new Error("boom") }));
  await expect(
    readTeamMatchSides(client, PROGRAM, rosterRead()),
  ).rejects.toThrow("Could not read the team's matches");

  const { client: ok } = fakeClient(fakeTables());
  await expect(
    readTeamMatchSides(
      ok,
      PROGRAM,
      Promise.resolve({ data: null, error: { message: "denied" } }),
    ),
  ).rejects.toThrow("Could not read the roster: denied");
});

/* ── The season over those sides ─────────────────────────────────────────── */

test("two different roster players' matches both fold with isPlayer1 true", async () => {
  const { client } = fakeClient(fakeTables());
  const { sides } = await readTeamMatchSides(client, PROGRAM, rosterRead());
  const { deps } = fakeBallPaths();

  const season = await loadPlayerSeason(client, sides, deps);

  expect(season.perMatch.map((m) => [m.matchId, m.isPlayer1])).toEqual([
    ["m-ada", true],
    ["m-bo", true],
  ]);
  // The team's row is seat one's on both, the opponent is seat two's name,
  // and the result is read from seat one.
  const ada = season.perMatch.find((m) => m.matchId === "m-ada");
  const bo = season.perMatch.find((m) => m.matchId === "m-bo");
  expect(ada?.youStats?.winners).toBe(10);
  expect(ada?.oppStats?.winners).toBe(20);
  expect(ada?.won).toBe(true);
  expect(bo?.youStats?.winners).toBe(11);
  expect(bo?.oppStats?.winners).toBe(21);
  expect(bo?.opponent).toBe("ANA  castillo");
  expect(bo?.won).toBe(false);

  expect(season.analyzed).toBe(2);
  expect(season.matchesPlayed).toBe(4);
  // The summary's number, by the same key.
  expect(season.opponentsCount).toBe(3);

  const courts = await loadPlayerSeasonCourts(client, sides);
  expect(courts.perMatch.map((m) => [m.matchId, m.isPlayer1])).toEqual([
    ["m-ada", true],
    ["m-bo", true],
  ]);
  expect(courts.matchesPlayed).toBe(4);
});

test("a teammate-v-teammate row, a practice row and a scouting row trigger no points, stats or file read", async () => {
  const { client, log } = fakeClient(fakeTables());
  const { sides } = await readTeamMatchSides(client, PROGRAM, rosterRead());
  const { deps, asked } = fakeBallPaths();
  log.length = 0;

  await loadPlayerSeason(client, sides, deps);
  await loadPlayerSeasonCourts(client, sides);

  const read = idsReadFor(log);
  // The season did read points — for the matches it folds.
  expect(read).toContain("points.eq(match_id=m-ada)");
  expect(read).toContain("points.eq(match_id=m-bo)");
  // And named none of these in any read: jobs, stats, points, shots.
  for (const id of [
    "m-mates",
    "m-mates-op",
    "m-practice",
    "m-scout",
    "m-doubles",
    "m-coach",
    "m-other",
  ]) {
    expect(read, id).not.toContain(id);
  }
  // The service-role reader is asked only about a derived match the viewer's
  // own matches read returned and the season counts — never the scouting
  // film, which is derived too.
  expect(asked).toEqual(["m-bo"]);
});

/* ── The summary ─────────────────────────────────────────────────────────── */

test("the summary's record, matches, players and opponents come from the sides alone", async () => {
  const { client, log } = fakeClient(fakeTables());
  const read = await readTeamMatchSides(client, PROGRAM, rosterRead());
  log.length = 0;

  expect(teamSeasonSummary(read)).toEqual({
    // m-ada and m-old won, m-bo lost; the unscored match is in neither, and
    // the intra-squad, practice, scouting and doubles results count nowhere.
    wins: 2,
    losses: 1,
    matchesPlayed: 4,
    // Ada and Bo; the coach is not a player.
    rosterPlayers: 2,
    // Ana Castillo (twice, typed two ways), Cleo Marsh and Dee Okafor — no
    // teammate, practice partner or scouted player.
    opponentsCount: 3,
  });
  // Nothing was read to say so.
  expect(log).toEqual([]);
});
