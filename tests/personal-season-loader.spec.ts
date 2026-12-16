import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  loadPersonalSeason,
  personalSeasonSummary,
  readPersonalMatchSides,
} from "@/lib/data/personal-season-server";
import {
  loadPlayerSeasonCourts,
  type PlayerSeasonDeps,
} from "@/lib/data/player-season-server";
import type { DbPlayerMatchRow } from "@/lib/data/player-profile-server";

/**
 * The personal season loader (`lib/data/personal-season-server.ts`) against a
 * fake Supabase client and a fake ball-paths reader — no database, no
 * storage, no session.
 *
 * The season read and the fold are `player-season-server.ts`'s, pinned in
 * `tests/player-season-loader.spec.ts`. This spec pins what is personal:
 * which matches are asked for, whose seat each is folded from, what is never
 * read, and that a failed matches read is not an empty season.
 *
 * The viewer is `u-me`, who has also claimed the profile `p-me`. The rows:
 *
 *   m-1         seat one (as `u-me`), SwingVision, points      → analyzed
 *   m-2         seat TWO (as `p-me`), video, points, a file    → analyzed
 *   m-3         seat one, hand-entered: no stats, no points    → played only
 *   m-practice  a practice session, with stats and points      → never read
 *   m-scout     a scouting film (no seat is the viewer's)      → never read
 *   m-stranger  theirs to see, somebody else's ids in the seats → left out
 *   m-team      the viewer's upload into a program
 *   m-theirs    another user's personal match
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

const VIEWER = "u-me";
/** `my_player_ids()`: the login and the profile the viewer claimed. */
const MY_IDS = [VIEWER, "p-me"];

function matchRow(
  overrides: Partial<DbPlayerMatchRow> & { id: string } & {
    program_id?: string | null;
  },
): Row {
  return {
    program_id: null,
    player1_id: VIEWER,
    player2_id: null,
    player1_name: "Mel Ito",
    player2_name: "Ana Castillo",
    score: { player1: [6, 6], player2: [3, 4] },
    date: "2026-09-14T00:00:00+00:00",
    tournament_name: null,
    event_entry_id: null,
    round: null,
    result: null,
    match_type: "singles",
    scouting: false,
    court_type: "hard",
    verified: null,
    verified_at: null,
    errors_judged_at: null,
    duration: null,
    source_provider: "swing-vision",
    created_by: VIEWER,
    opponent_player_id: null,
    player_hand: null,
    opponent_hand: null,
    ...overrides,
  };
}

const MATCHES: Row[] = [
  matchRow({ id: "m-1" }),
  // The viewer in seat two, under their claimed profile's id; the same
  // opponent as m-1, typed differently, in seat one.
  matchRow({
    id: "m-2",
    player1_id: null,
    player2_id: "p-me",
    player1_name: "ANA  castillo",
    player2_name: "Mel Ito",
    date: "2026-09-21T00:00:00+00:00",
    source_provider: "splitstep",
  }),
  matchRow({
    id: "m-3",
    player2_name: "Cleo Marsh",
    date: "2026-09-28T00:00:00+00:00",
    source_provider: null,
  }),
  matchRow({
    id: "m-practice",
    player2_name: "Pat Drill",
    match_type: " Practice ",
    date: "2026-10-02T00:00:00+00:00",
  }),
  matchRow({
    id: "m-scout",
    player1_id: null,
    player2_id: null,
    player1_name: "Scouted One",
    player2_name: "Scouted Two",
    scouting: true,
    source_provider: "splitstep",
    date: "2026-10-05T00:00:00+00:00",
  }),
  matchRow({
    id: "m-stranger",
    player1_id: "u-else",
    player1_name: "Somebody Else",
    player2_name: "Zed Quill",
  }),
  matchRow({ id: "m-team", program_id: "prog-1" }),
  matchRow({ id: "m-theirs", created_by: "u-else", player1_id: "u-else" }),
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

const WITH_POINTS = ["m-1", "m-2", "m-practice", "m-scout", "m-stranger"];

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

function fullTables(overrides: Record<string, Row[] | Error> = {}) {
  return {
    matches: MATCHES,
    match_stats_with_percentages: STATS,
    points: POINTS,
    shots: SHOTS,
    ...overrides,
  };
}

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

test("the one matches read asks for the viewer's own rows in no program, and sides each by viewerSide", async () => {
  const { client, log } = fakeClient(fullTables());

  const sides = await readPersonalMatchSides(client, VIEWER, MY_IDS);

  expect(log).toEqual([
    "matches.select",
    `matches.eq(created_by=${VIEWER})`,
    "matches.is(program_id=null)",
  ]);
  // The team upload and the other user's match never arrive; the scouting
  // film and the stranger's row arrive and have no seat for the viewer.
  expect(sides.map((s) => [s.match.id, s.isPlayer1])).toEqual([
    ["m-1", true],
    ["m-2", false],
    ["m-3", true],
    ["m-practice", true],
  ]);
});

test("a failed matches read throws rather than answering an empty season", async () => {
  const { client } = fakeClient(fullTables({ matches: new Error("boom") }));

  await expect(readPersonalMatchSides(client, VIEWER, MY_IDS)).rejects.toThrow(
    "Could not read the viewer's personal matches",
  );
});

/* ── The season over those sides ─────────────────────────────────────────── */

test("a match the viewer sat in seat two of is folded from seat two", async () => {
  const { client } = fakeClient(fullTables());
  const sides = await readPersonalMatchSides(client, VIEWER, MY_IDS);
  const { deps } = fakeBallPaths();

  const season = await loadPersonalSeason(client, sides, deps);

  expect(season.perMatch.map((m) => [m.matchId, m.isPlayer1])).toEqual([
    ["m-1", true],
    ["m-2", false],
  ]);
  const m2 = season.perMatch.find((m) => m.matchId === "m-2");
  // Their row is `is_player1 = false`, their opponent is seat one's name, and
  // the result is read from seat two: this score is a loss from there.
  expect(m2?.youStats?.winners).toBe(21);
  expect(m2?.oppStats?.winners).toBe(11);
  expect(m2?.opponent).toBe("ANA  castillo");
  expect(m2?.won).toBe(false);

  expect(season.analyzed).toBe(2);
  expect(season.matchesPlayed).toBe(3);
  expect(season.opponentsCount).toBe(2);

  // The courts loader folds the same seats.
  const courts = await loadPlayerSeasonCourts(client, sides);
  expect(courts.perMatch.map((m) => [m.matchId, m.isPlayer1])).toEqual([
    ["m-1", true],
    ["m-2", false],
  ]);
  expect(courts.matchesPlayed).toBe(3);
});

test("a practice row and a scouting row trigger no points, stats or file read", async () => {
  const { client, log } = fakeClient(fullTables());
  const sides = await readPersonalMatchSides(client, VIEWER, MY_IDS);
  const { deps, asked } = fakeBallPaths();
  log.length = 0;

  await loadPersonalSeason(client, sides, deps);
  await loadPlayerSeasonCourts(client, sides);

  const read = idsReadFor(log);
  // The season did read points — for the matches it folds.
  expect(read).toContain("points.eq(match_id=m-1)");
  expect(read).toContain("points.eq(match_id=m-2)");
  // And named neither row in any read: jobs, stats, points, shots.
  for (const id of ["m-practice", "m-scout", "m-stranger", "m-team"]) {
    expect(read, id).not.toContain(id);
  }
  // The service-role reader is asked only about a derived match the viewer's
  // own matches read returned and the season counts.
  expect(asked).toEqual(["m-2"]);
});

/* ── The summary ─────────────────────────────────────────────────────────── */

test("the summary counts matches, practice and opponents from the sides alone", async () => {
  const { client, log } = fakeClient(fullTables());
  const sides = await readPersonalMatchSides(client, VIEWER, MY_IDS);
  log.length = 0;

  expect(personalSeasonSummary(sides)).toEqual({
    // m-1, m-2, m-3 — not the practice session.
    matchesPlayed: 3,
    practiceCount: 1,
    // Ana Castillo (seat two of m-1, seat one of m-2) and Cleo Marsh; the
    // practice partner is nobody faced.
    opponentsCount: 2,
  });
  // Nothing was read to say so.
  expect(log).toEqual([]);
});
