/**
 * How many games of an analysed match visibly don't add up: the count on the
 * Video tab's Clean match flag (prototype, Match Cleaning canvas board D).
 *
 * A game is flagged when its points cannot be one finished game under tennis
 * scoring: it never reaches a won game, it runs on past the point that won it,
 * or a point in it has no winner. On top of that, every game the entered score
 * says was played but the points don't have (or the other way round) counts
 * once. A game left unfinished at the very start or end of the film is the
 * video's edge, not an error, and is not counted.
 *
 * Measured 2026-11-20 on the 22 new-model jobs: median 3 flagged games per team
 * match, and about 9 in 10 flagged games really held a wrong point. It finds
 * only about a quarter of the games that hold one, so 0 never means "clean".
 *
 * Pure: no I/O, safe on the client.
 */

export interface GamePoint {
  setNumber: number;
  gameNumber: number;
  /** Null when the analysis could not tell who won the point. */
  wonByPlayer1: boolean | null;
}

export interface EnteredSet {
  player1: number | null;
  player2: number | null;
}

type GameKind = "game" | "tiebreak" | "match_tiebreak";

/** Whether `a`–`b` points win a game of this kind. */
function closes(a: number, b: number, kind: GameKind, ad: boolean): boolean {
  const hi = Math.max(a, b);
  const lead = Math.abs(a - b);
  if (kind === "match_tiebreak") return hi >= 10 && lead >= 2;
  if (kind === "tiebreak") return hi >= 7 && lead >= 2;
  return ad ? hi >= 4 && lead >= 2 : hi >= 4;
}

interface GameRun {
  setNumber: number;
  gameNumber: number;
  points: GamePoint[];
}

/** The match's games in point order, one run per (set, game). */
function gameRuns(points: readonly GamePoint[]): GameRun[] {
  const runs: GameRun[] = [];
  for (const point of points) {
    const last = runs[runs.length - 1];
    if (
      last &&
      last.setNumber === point.setNumber &&
      last.gameNumber === point.gameNumber
    ) {
      last.points.push(point);
    } else {
      runs.push({
        setNumber: point.setNumber,
        gameNumber: point.gameNumber,
        points: [point],
      });
    }
  }
  return runs;
}

/** The point (index into the run) that won the game, or -1. */
function wonAt(run: GameRun, kind: GameKind, ad: boolean): number {
  let a = 0;
  let b = 0;
  for (let i = 0; i < run.points.length; i++) {
    const won = run.points[i].wonByPlayer1;
    if (won === null) continue;
    if (won) a++;
    else b++;
    if (closes(a, b, kind, ad)) return i;
  }
  return -1;
}

/**
 * Where the game was won. With `ad` null (the client cannot tell the format),
 * whichever rule closes the game on its last point wins, so neither an ad nor
 * a no-ad match is flagged for the rule it did not use.
 */
function settledAt(run: GameRun, kind: GameKind, ad: boolean | null): number {
  if (ad !== null) return wonAt(run, kind, ad);
  const withAd = wonAt(run, kind, true);
  const noAd = wonAt(run, kind, false);
  const last = run.points.length - 1;
  if (withAd === last || noAd === last) return last;
  return withAd >= 0 ? withAd : noAd;
}

/** Why a game doesn't add up, in the cleaning list's words; null when it does. */
export type GameProblem = "runs_over" | "missing_winner" | "unfinished";

export interface GameVerdict {
  setNumber: number;
  gameNumber: number;
  /** Whether player1 won it, when its points close it. */
  wonByPlayer1: boolean | null;
  problem: GameProblem | null;
}

/** Each game of the match in order, with whether its points add up. */
export function gameVerdicts(
  points: readonly GamePoint[],
  adScoring: boolean | null,
): GameVerdict[] {
  const runs = gameRuns(points);
  const gamesInSet = new Map<number, number>();
  for (const run of runs) {
    gamesInSet.set(run.setNumber, (gamesInSet.get(run.setNumber) ?? 0) + 1);
  }
  return runs.map((run, index) => {
    const kind: GameKind =
      gamesInSet.get(run.setNumber) === 1 && run.setNumber >= 2
        ? "match_tiebreak"
        : run.gameNumber === 13
          ? "tiebreak"
          : "game";
    const at = settledAt(run, kind, adScoring);
    const missingWinner = run.points.some((p) => p.wonByPlayer1 === null);
    const unfinished = at < 0;
    const runsOver = at >= 0 && at < run.points.length - 1;
    // The film starting or stopping mid-game is not the analysis's error.
    const atEdge = index === 0 || index === runs.length - 1;
    const problem: GameProblem | null = missingWinner
      ? "missing_winner"
      : runsOver
        ? "runs_over"
        : unfinished && !atEdge
          ? "unfinished"
          : null;
    return {
      setNumber: run.setNumber,
      gameNumber: run.gameNumber,
      wonByPlayer1: at >= 0 ? run.points[at].wonByPlayer1 : null,
      problem,
    };
  });
}

export function gamesNeedingLook(
  points: readonly GamePoint[],
  opts: {
    /** True ad, false no-ad, null when the client cannot tell (accepts either). */
    adScoring: boolean | null;
    /** The entered score's sets, player1-first; empty when none was entered. */
    enteredSets: readonly EnteredSet[];
  },
): number {
  if (points.length === 0) return 0;
  const runs = gameRuns(points);

  let flagged = gameVerdicts(points, opts.adScoring).filter(
    (v) => v.problem !== null,
  ).length;

  const entered = opts.enteredSets.reduce(
    (sum, set) => sum + (set.player1 ?? 0) + (set.player2 ?? 0),
    0,
  );
  if (entered > 0) flagged += Math.abs(entered - runs.length);

  return flagged;
}
