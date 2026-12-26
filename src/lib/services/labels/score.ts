/**
 * The labelling console's scoreboard (the score before each point and the games
 * before each game) as a pure derivation over the session's points. Nothing
 * here is stored: everything is read off each point's `set_number`,
 * `game_number`, `server` and `winner` in `point_index` order, so a corrected
 * winner or a moved point redraws the whole column at once.
 *
 * - `game_number` is match-cumulative in the vendor's data, so each game also
 *   gets `gameInSet`, its rank among the set's distinct games in point order.
 * - Not every row is a point: a replayed let, a `not_a_point` row, a tombstone
 *   and a point whose winner is still blank do not move the score.
 * - Each game's band carries its `outcome` once every point is in: settled,
 *   left unfinished, or settled with rows still past its end. The set totals
 *   (`set-scores.ts`) and the game band read it; `winner` stays the last
 *   counted point's for the readers that name a game by it.
 * - A session whose video starts after the first point carries a
 *   `LabelStartScore`: the first game in point order opens at its `points`
 *   with its `server`, and that game's set opens at its `games`. With none
 *   (null) everything counts from 0–0, as before the column existed.
 */

import {
  LABEL_GAME_TYPES,
  isLabelGameType,
  isNonPointEnding,
  opponent,
  type LabelEnding,
  type LabelGameType,
  type LabelPointStatus,
  type LabelSide,
  type LabelStartScore,
} from "./session";

// `label_points.game_type`'s vocabulary lives in session.ts with the row
// types (this module imports from there, so it cannot be the home); re-exported
// here because the scoreboard is where the type is read.
export { LABEL_GAME_TYPES, isLabelGameType };
export type { LabelGameType };

/** What the scoreboard reads of a point. A `LabelPoint` satisfies it. */
export interface ScorablePoint {
  id: string;
  status: LabelPointStatus;
  setNumber: number | null;
  gameNumber: number | null;
  server: LabelSide | null;
  winner: LabelSide | null;
  ending: LabelEnding | null;
  /** Missing or null means an ordinary `game`. */
  gameType?: LabelGameType | null;
}

export interface LabelPointScore {
  /** 1-based rank of the point's game in its set; null with no set or game. */
  gameInSet: number | null;
  /**
   * The score before the point, the point's server first: "30–15",
   * "40–Ad"; in a tiebreak the raw count, player 1's first ("3–2"). "Game–30" once the game is
   * already decided by the points before it — the tell that a game boundary
   * is in the wrong place. Null when the point has no game.
   */
  scoreBefore: string | null;
}

/**
 * How a game's points leave it. `decided`: the points settle it, the score
 * the winner's points first ("4–2"; in a tiebreak the raw count, player 1's
 * first, "5–7").
 * `unfinished`: they stop short of settling it, the score the server's
 * points first as the call reads ("30–40", "5–4") — or no counted point at
 * all ("0–0"). `overflow`: settled, with `extra` live rows still sitting
 * past the row that settled it (the "Game–30" case `game-shift.ts` moves on).
 */
export type LabelGameOutcome =
  | { kind: "decided"; winner: LabelSide; score: string }
  | { kind: "unfinished"; score: string }
  | { kind: "overflow"; winner: LabelSide; score: string; extra: number };

export interface LabelGameBand {
  setNumber: number;
  /** `shownSetNumber`, when it is not `setNumber`. */
  setShown?: number;
  gameNumber: number;
  gameInSet: number;
  /** The game's first live point's type speaks for the whole game. */
  gameType: LabelGameType;
  /** Games already won in this set before this one, p1 first: "2–0". */
  gamesBefore: string;
  /**
   * The game's first server: its first live point's that names one — or,
   * for the first game of a video that starts mid-match, the start's
   * `server`. Null while no row names one.
   */
  server: LabelSide | null;
  /**
   * Who won the game: the winner of its last counted point, or null while
   * no point of it counts. Every games tally reads this one (`gamesBefore`,
   * `set-scores.ts`), never `outcome`: one point missing or won by the wrong
   * player leaves a game short or over, and its last point still says who
   * took it. Over 67 analysed matches as first published, the last point
   * made 84 of 135 entered set scores and counting to four made 44
   * (2026-12-23). `outcome` still says whether the game adds up.
   */
  winner: LabelSide | null;
  /** Every counted point of the game, by who won it — leftovers included. */
  points: Record<LabelSide, number>;
  /**
   * Who the points settled an ordinary game for, once they have; null for a
   * game they have not, and always for a tiebreak (whose "Game" call is not
   * drawn).
   */
  decidedBy: LabelSide | null;
  outcome: LabelGameOutcome;
}

export interface LabelScores {
  /** Every live point, by id. */
  points: Map<string, LabelPointScore>;
  /** One per distinct `(set_number, game_number)` with a live point, in point order. */
  games: LabelGameBand[];
}

export function isCountedPoint(
  point: Pick<ScorablePoint, "status" | "winner" | "ending">,
): point is typeof point & { winner: LabelSide } {
  return (
    point.status !== "deleted" &&
    point.winner !== null &&
    !isNonPointEnding(point.ending)
  );
}

interface GameAccumulator {
  setNumber: number;
  gameNumber: number;
  /** The game's first live point's type speaks for the whole game. */
  gameType: LabelGameType;
  points: Record<LabelSide, number>;
  /** The game's first server: its first live point's that names one. */
  server: LabelSide | null;
  /** Who won the game: the winner of its last counted point so far. */
  winner: LabelSide | null;
  /**
   * Who the points settled the game for, by its own rule — an ordinary
   * game's or a tiebreak's — and the tally as it stood then. Sticky: a stray
   * point after that keeps reading "Game". What `outcome` reads; `extra`
   * counts the live rows after that one.
   */
  won: { by: LabelSide; points: Record<LabelSide, number> } | null;
  extra: number;
}

/** `"{set}·{game}"`: the one key a point's game goes by in every map. */
export function gameKey(point: {
  setNumber: number | null;
  gameNumber: number | null;
}): string {
  return `${point.setNumber}·${point.gameNumber}`;
}

/**
 * Each game's band, keyed by the id of the first live point of that game in
 * `points` — where the console draws it, once: a point moved out of order
 * never repeats it, and a tombstone never carries one.
 */
export function bandsBeforePoints(
  points: readonly ScorablePoint[],
  games: readonly LabelGameBand[],
): ReadonlyMap<string, LabelGameBand> {
  const bandByGame = new Map(games.map((band) => [gameKey(band), band]));
  const bandBefore = new Map<string, LabelGameBand>();
  for (const point of points) {
    if (point.status === "deleted") continue;
    const key = gameKey(point);
    const band = bandByGame.get(key);
    if (!band) continue;
    bandBefore.set(point.id, band);
    bandByGame.delete(key);
  }
  return bandBefore;
}

/**
 * The set a stored set number reads as. The rows count sets from the video's
 * first, so a video that starts with sets already won (`start.sets`) shows
 * its opening set as the one after them: at 1–0 it is Set 2. Words only: the
 * rows, the match record and the publish keep the stored number. A practice
 * copy of a later set already stores the match's own number and is left as
 * it is.
 */
export function shownSetNumber(
  setNumber: number,
  /** The video's first set, as stored; undefined with no game. */
  opening: number | undefined,
  start: LabelStartScore | null,
): number {
  if (!start || opening === undefined) return setNumber;
  const played = start.sets[0] + start.sets[1];
  return setNumber + Math.max(0, played + 1 - opening);
}

/** `setShown` to spread into a row that names a set; empty when it is stored. */
export function setShownField(
  setNumber: number,
  opening: number | undefined,
  start: LabelStartScore | null,
): { setShown?: number } {
  const setShown = shownSetNumber(setNumber, opening, start);
  return setShown === setNumber ? {} : { setShown };
}

/**
 * Score the session. `points` are the session's rows in `point_index`
 * order; `adScoring` is whether a game at 40–40 goes to Ad (true) or ends on
 * the next point (false, "no-ad"); `start` is where the video starts in the
 * match (null: at the beginning), which seeds the first game and its set.
 */
export function labelScores(
  points: readonly ScorablePoint[],
  adScoring: boolean,
  start: LabelStartScore | null = null,
): LabelScores {
  const games: GameAccumulator[] = [];
  const gameByKey = new Map<string, GameAccumulator>();
  const rows: {
    id: string;
    game: GameAccumulator | null;
    scoreBefore: string | null;
  }[] = [];

  for (const point of points) {
    if (point.status === "deleted") continue;
    if (point.setNumber === null || point.gameNumber === null) {
      rows.push({ id: point.id, game: null, scoreBefore: null });
      continue;
    }
    const key = gameKey(point);
    let game = gameByKey.get(key);
    if (!game) {
      // The first game on the video opens where the start says it does.
      const opening = games.length === 0 ? start : null;
      game = {
        setNumber: point.setNumber,
        gameNumber: point.gameNumber,
        gameType: point.gameType ?? "game",
        server: opening?.server ?? null,
        points: opening
          ? { p1: opening.points[0], p2: opening.points[1] }
          : { p1: 0, p2: 0 },
        winner: null,
        won: null,
        extra: 0,
      };
      gameByKey.set(key, game);
      games.push(game);
    }
    if (game.server === null && point.server) game.server = point.server;
    rows.push({
      id: point.id,
      game,
      scoreBefore: formatScore(game, point.server ?? "p1"),
    });
    // A live row past the settling one is an extra, counted or not — the
    // same rows `game-shift.ts` lists as leftovers.
    if (game.won) game.extra += 1;
    if (isCountedPoint(point)) {
      game.points[point.winner] += 1;
      game.winner = point.winner;
      if (game.won === null && settled(game, adScoring)) {
        game.won = { by: point.winner, points: { ...game.points } };
      }
    }
  }

  // Rank each set's games and tally the games won before each, in the order
  // the games first appear. Winners are known only now, after every point.
  const gameInSet = new Map<GameAccumulator, number>();
  const bands: LabelGameBand[] = [];
  const perSet = new Map<
    number,
    { rank: number; won: Record<LabelSide, number> }
  >();
  for (const game of games) {
    let set = perSet.get(game.setNumber);
    if (!set) {
      // The first game's set — the first set on the video — opens at the
      // start's games; every later set at 0–0.
      const opening = game === games[0] ? start : null;
      set = {
        rank: 0,
        won: opening
          ? { p1: opening.games[0], p2: opening.games[1] }
          : { p1: 0, p2: 0 },
      };
      perSet.set(game.setNumber, set);
    }
    set.rank += 1;
    gameInSet.set(game, set.rank);
    bands.push({
      setNumber: game.setNumber,
      ...setShownField(game.setNumber, games[0]?.setNumber, start),
      gameNumber: game.gameNumber,
      gameInSet: set.rank,
      gameType: game.gameType,
      gamesBefore: `${set.won.p1}–${set.won.p2}`,
      server: game.server,
      winner: game.winner,
      points: { ...game.points },
      decidedBy: decidedBy(game),
      outcome: gameOutcome(game),
    });
    // By its last point, as the set totals do (`set-scores.ts`).
    if (game.winner) set.won[game.winner] += 1;
  }

  const pointScores = new Map<string, LabelPointScore>();
  for (const row of rows) {
    pointScores.set(row.id, {
      gameInSet: row.game ? (gameInSet.get(row.game) ?? null) : null,
      scoreBefore: row.scoreBefore,
    });
  }
  return { points: pointScores, games: bands };
}

/**
 * Whether a match may be counted from its first point: it opens at 0–0 in sets
 * and games (`first`, stored as "0-0" or not read at all), or somebody said
 * where it starts. A film that begins mid-match without a start would be
 * counted from nothing, over the scores the analysis read.
 */
export function countsFromFirstPoint(
  start: LabelStartScore | null,
  first: { setScore: unknown; gameScore: unknown } | undefined,
): boolean {
  const zero = (score: unknown) => !score || score === "0-0";
  return (
    start !== null ||
    (first !== undefined && zero(first.setScore) && zero(first.gameScore))
  );
}

// ── Formatting ──────────────────────────────────────────────────────────────

const CALLS = ["0", "15", "30", "40"] as const;

/**
 * Who the points have already settled an ordinary game for; null for a game
 * they have not, and always for a tiebreak (whose "Game" call is not drawn).
 */
function decidedBy(game: GameAccumulator): LabelSide | null {
  return game.gameType === "game" ? (game.won?.by ?? null) : null;
}

function formatScore(game: GameAccumulator, server: LabelSide): string {
  // A tiebreak's serve changes every two points, so its count is read the one
  // way that holds still: player 1's points first.
  if (game.gameType !== "game") return tiebreakScore(game.points);
  return ordinaryGameScore(game.points, decidedBy(game), server);
}

/** A tiebreak's count, player 1's points first: "5–3". */
function tiebreakScore(points: Record<LabelSide, number>): string {
  return `${points.p1}–${points.p2}`;
}

/**
 * An ordinary game's score as the scoreboard calls it, `server` first: the
 * decided side says "Game", an open game its call. Exported for the scorecard,
 * which names the games that end undecided or run past their end.
 */
export function ordinaryGameScore(
  points: Record<LabelSide, number>,
  decidedBy: LabelSide | null,
  server: LabelSide,
): string {
  const receiver = opponent(server);
  if (decidedBy) {
    const call = (side: LabelSide) =>
      side === decidedBy ? "Game" : CALLS[Math.min(points[side], 3)];
    return `${call(server)}–${call(receiver)}`;
  }
  return gameCall(points[server], points[receiver]);
}

/**
 * An ordinary, still-open game's call, server's points first. Past 40–40 the
 * leader has Ad, or the score is back to 40–40. A decided game is handled
 * before this is reached: the winner's side reads "Game", because a point
 * still sitting in a decided game is the labeller's cue, not the
 * scoreboard's to hide.
 */
function gameCall(s: number, r: number): string {
  if (s >= 3 && r >= 3) {
    if (s === r) return "40–40";
    return s > r ? "Ad–40" : "40–Ad";
  }
  return `${CALLS[Math.min(s, 3)]}–${CALLS[Math.min(r, 3)]}`;
}

/**
 * Whether the points so far have settled an ordinary game: four points and
 * two clear with ad scoring; four points at all without it, since the point
 * at 40–40 decides. Exported for `game-shift.ts`, which finds the points
 * sitting past a game's end by the same rule the "Game–30" call reads by.
 */
export function gameDecided(
  points: Record<LabelSide, number>,
  adScoring: boolean,
): boolean {
  const { p1, p2 } = points;
  if (Math.max(p1, p2) < 4) return false;
  return adScoring ? Math.abs(p1 - p2) >= 2 : true;
}

/** A tiebreak's target: first to 7, a match tiebreak's first to 10. */
export const TIEBREAK_TARGET: Record<Exclude<LabelGameType, "game">, number> = {
  tiebreak: 7,
  match_tiebreak: 10,
};

/**
 * Whether the points so far have settled a tiebreak: its target reached and
 * two clear.
 */
export function tiebreakDecided(
  points: Record<LabelSide, number>,
  type: Exclude<LabelGameType, "game">,
): boolean {
  const { p1, p2 } = points;
  return Math.max(p1, p2) >= TIEBREAK_TARGET[type] && Math.abs(p1 - p2) >= 2;
}

/** Whether the game's points settle it, by its own type's rule. */
function settled(game: GameAccumulator, adScoring: boolean): boolean {
  return game.gameType === "game"
    ? gameDecided(game.points, adScoring)
    : tiebreakDecided(game.points, game.gameType);
}

/**
 * The game's outcome once every point is in. A settled game's score is the
 * tally when it was settled, the winner's points first; an unfinished one's
 * is the call as it stands, the game's first server's points first (p1's
 * when no row names a server).
 */
function gameOutcome(game: GameAccumulator): LabelGameOutcome {
  if (game.won === null) {
    return {
      kind: "unfinished",
      score: formatScore(game, game.server ?? "p1"),
    };
  }
  const { by, points } = game.won;
  const score =
    game.gameType === "game"
      ? `${points[by]}–${points[opponent(by)]}`
      : tiebreakScore(points);
  if (game.extra > 0) {
    return { kind: "overflow", winner: by, score, extra: game.extra };
  }
  return { kind: "decided", winner: by, score };
}
