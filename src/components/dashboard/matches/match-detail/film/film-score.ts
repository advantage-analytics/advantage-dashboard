import type { MatchPoint } from "@/lib/data/match-points-server";
import { pointScoreLabel, type ScoreLineSet } from "@/lib/ui/score-format";

/**
 * The scoreboard's numbers, oriented you-first.
 *
 * `points.set_score` / `game_score` / `point_score` are SERVER-FIRST strings
 * ("30-40" is server 30, returner 40 — `process-match/index.ts` for imports,
 * `derivation/scores.ts` for video). The board has a fixed row order (you on
 * top, opponent below), so every string is absolutized through
 * `serverIsPlayer1` first and oriented through `youIsPlayer1` second. Neither
 * step may be skipped or merged: skipping the first makes a change of server
 * look like a change of score, and skipping the second is guardrails §4.
 *
 * Settled sets come from the ENTERED score (`sides.sets`, already you-first),
 * because a set that is over has a final that the vendor's running count may
 * disagree with. Only the set in play reads from the running `game_score`.
 */

export interface ScorePair {
  player1: string;
  player2: string;
}

/** "30-40" with the server as player1 → { player1: "30", player2: "40" }. */
export function absolutize(
  serverFirst: string | null | undefined,
  serverIsPlayer1: boolean,
): ScorePair | null {
  if (!serverFirst) return null;
  const parts = serverFirst.split("-").map((p) => p.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [server, returner] = parts;
  return serverIsPlayer1
    ? { player1: server, player2: returner }
    : { player1: returner, player2: server };
}

/**
 * A point score read the way the umpire calls it: the server's number first,
 * whoever is serving. "30-40" stays "30–40" when either player serves — the
 * stored string is already server-first, so this only validates and dashes it.
 * Rows and board cells that sit under a player's name are the ones that
 * orient by player; a lone score string never does.
 */
export function serverFirstScore(
  serverFirst: string | null | undefined,
): string | null {
  const pair = absolutize(serverFirst, true);
  return pair ? `${pair.player1}\u2013${pair.player2}` : null;
}

/** "Giacomo Revelli" → "G. Revelli"; a single word is left alone. */
export function initialSurname(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return name.trim();
  return `${parts[0][0].toUpperCase()}. ${parts[parts.length - 1]}`;
}

export interface BoardRow {
  /** "G. Revelli" */
  name: string;
  serving: boolean;
  /** One entry per set column; null renders blank, never 0. */
  sets: (number | null)[];
  /** The live game score cell ("30", "Ad"); null renders blank. */
  game: string | null;
}

export interface Board {
  /** You first, then the opponent. */
  rows: [BoardRow, BoardRow];
  /** Index into `sets` of the column currently in play. */
  liveSet: number;
  /** The game the board is showing, 1-based within its set — what the foot names between points. */
  gameNumber: number;
  /** "30–40", SERVER-first like tennis calls it, for the point line; null when unknown. */
  pointLine: string | null;
}

export interface BoardSides {
  youIsPlayer1: boolean;
  youName: string;
  oppName: string;
  /** Entered sets, you-first (`useMatchSides().sets`). */
  sets: ScoreLineSet[];
}

export interface BoardColumns {
  /** Whether the match's `game_score` column carries real values. */
  hasGameScore: boolean;
  /** Whether the match's `point_score` column carries real values. */
  hasPointScore: boolean;
}

/** A server-first pair read you-first, for a board row or a list column. */
export function youFirst(
  pair: ScorePair,
  youIsPlayer1: boolean,
): [string, string] {
  return youIsPlayer1
    ? [pair.player1, pair.player2]
    : [pair.player2, pair.player1];
}

/**
 * A server-first score string read you-first, en-dashed, for a game header
 * that sits under the viewer's name — the room's panel and the report's list
 * both draw it, so it lives here rather than in either. Null when the string
 * is not a score.
 */
export function youFirstScore(
  serverFirst: string,
  serverIsPlayer1: boolean,
  youIsPlayer1: boolean,
): string | null {
  const pair = absolutize(serverFirst, serverIsPlayer1);
  if (!pair) return null;
  const [you, opp] = youFirst(pair, youIsPlayer1);
  return `${you}–${opp}`;
}

/**
 * A point's game / point score as the database holds it: the raw column where
 * the loader carried one, the defaulted string otherwise. Null is a score the
 * vendor's stream never read (`score_frozen`) — not a "0-0" — so the board
 * leaves those cells blank and the list draws "—".
 */
export function readGameScore(
  point: Pick<MatchPoint, "gameScore" | "gameScoreRaw">,
): string | null {
  return point.gameScoreRaw !== undefined
    ? point.gameScoreRaw
    : point.gameScore;
}

/**
 * A point's games read you-first ("2–1"), for a line that names a player beside
 * them. Null when the score stream never read them.
 */
export function gamesYouFirst(
  point: Pick<MatchPoint, "gameScore" | "gameScoreRaw" | "serverIsPlayer1">,
  youIsPlayer1: boolean,
): string | null {
  const stored = readGameScore(point);
  return stored
    ? youFirstScore(stored, point.serverIsPlayer1, youIsPlayer1)
    : null;
}

export function readPointScore(
  point: Pick<MatchPoint, "pointScore" | "pointScoreRaw">,
): string | null {
  return point.pointScoreRaw !== undefined
    ? point.pointScoreRaw
    : point.pointScore;
}

/** What a list draws in place of a score the stream never read. */
export const UNREAD_SCORE = "\u2014";

function asGames(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** The board as it stood when `point` began. */
export function boardAt(
  point: MatchPoint,
  sides: BoardSides,
  columns: BoardColumns,
): Board {
  const liveSet = Math.max(0, point.setNumber - 1);
  const youSets: (number | null)[] = [];
  const oppSets: (number | null)[] = [];

  for (let i = 0; i < liveSet; i += 1) {
    const entered = sides.sets[i];
    youSets.push(entered ? entered.player1 : null);
    oppSets.push(entered ? entered.player2 : null);
  }

  const games = columns.hasGameScore
    ? absolutize(readGameScore(point), point.serverIsPlayer1)
    : null;
  if (games) {
    const [you, opp] = youFirst(games, sides.youIsPlayer1);
    youSets.push(asGames(you));
    oppSets.push(asGames(opp));
  } else {
    youSets.push(null);
    oppSets.push(null);
  }

  const pointScore = readPointScore(point);
  const pointLabel = pointScore === null ? null : pointScoreLabel(pointScore);
  const pts = columns.hasPointScore
    ? absolutize(pointLabel, point.serverIsPlayer1)
    : null;
  const [youPts, oppPts] = pts
    ? youFirst(pts, sides.youIsPlayer1)
    : [null, null];

  const youServing = point.serverIsPlayer1 === sides.youIsPlayer1;

  return {
    rows: [
      {
        name: initialSurname(sides.youName),
        serving: youServing,
        sets: youSets,
        game: youPts,
      },
      {
        name: initialSurname(sides.oppName),
        serving: !youServing,
        sets: oppSets,
        game: oppPts,
      },
    ],
    liveSet,
    gameNumber: point.gameNumber,
    pointLine: pts ? serverFirstScore(pointLabel) : null,
  };
}

/** Whether a set column reads as won or lost (`C1-FilmBoard.html`, `renderVals`). */
export type SetTrackTone = "won" | "lost";

/**
 * A set column's tone on the board: full white where the column is ahead, 42%
 * white everywhere else. The frame's comparison is a strict greater-than, so a
 * tie, a blank column and the set still in play all read "lost" — nothing but
 * being ahead is drawn as won.
 */
export function setTrackTone(
  mine: number | null,
  theirs: number | null,
): SetTrackTone {
  return Number(mine) > Number(theirs) ? "won" : "lost";
}

/** The state the board is showing, for a foot with no point to name. */
export interface BoardGameState {
  /** 1-based set. */
  set: number;
  /** 1-based game within that set. */
  game: number;
  /** Whoever is serving, named the way the board's rows name them. */
  serverName: string;
}

/**
 * The point's name with who took it: "Backhand Winner · Lee". The film board
 * has no other mark for the winner, and the analysis's names ("Forehand
 * Error") never say whose shot it was. With no point, or no winner, the name
 * is returned as it came.
 */
export function pointWithWinner(
  pointName: string | null,
  winnerName: string | null,
): string | null {
  const named = pointName?.trim();
  if (!named || !winnerName) return pointName;
  return `${named} · ${winnerName}`;
}

/**
 * The board's foot line.
 *
 * A named point wins, gaining "· saved" when the workspace has bookmarked it.
 * Between points (R7) it falls back to the game the board is showing rather
 * than to a placeholder sentence, so the foot is never empty and the pill
 * never sits over dead space.
 */
export function footLine(
  pointName: string | null,
  saved: boolean,
  state: BoardGameState,
): string {
  const named = pointName?.trim();
  if (!named) {
    return `Set ${state.set} · Game ${state.game} · ${state.serverName} serving`;
  }
  return saved ? `${named} · Saved` : named;
}

/**
 * Whether a score column is real on this match.
 *
 * `match-points-server.ts` coerces a null column to "0-0", and a derivation
 * that never wrote the column leaves every row at exactly that. Printing
 * "0-0" on every row would be a fabricated score in the one place a player
 * reads as fact, so a column that is "0-0" from end to end is treated as
 * absent. A real match escapes the test on its second game.
 */
export function scoreColumns(points: MatchPoint[]): BoardColumns {
  const has = (read: (p: MatchPoint) => string) =>
    points.length > 0 && points.some((p) => read(p) !== "0-0");
  return {
    hasGameScore: has((p) => p.gameScore),
    hasPointScore: has((p) => p.pointScore),
  };
}
