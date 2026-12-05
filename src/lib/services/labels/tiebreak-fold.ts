/**
 * The tiebreak the vendor never saw: it has no idea a set went to one, so it
 * reads the serve changing hands every two points as new games and cuts the
 * tiebreak into several. The console offers to put that right in one go
 * (`tiebreakFolds`, then `planTiebreakFold`), in two shapes:
 *
 * - **the set tiebreak** (`tiebreak`): once a set's labelled games reach
 *   6–6 — or the level its entered score puts the tiebreak at, 7–7 for an
 *   8-game pro set entered 8–7 (set-scores.ts `setTiebreakGames`) — the game
 *   after it becomes a tiebreak and the points after it are folded in, game
 *   after game, until a player is first to 7 and two clear;
 * - **the match tiebreak** (`match_tiebreak`): the deciding set the entered
 *   score spells as a 10-point match tiebreak (set-scores.ts
 *   `matchTiebreakSet` — a 1–0 / 0–1 set with its tiebreak points entered,
 *   the wizard's convention) whose
 *   games are still ordinary ones. Its first game becomes the match tiebreak
 *   and every live point of the set folds in, until a player is first to 10
 *   and two clear. A session seeded after seed.ts learnt the convention is
 *   typed already and is not offered.
 *
 * Either way, with no deciding point yet, every point left in the set goes
 * in — the estimate is the end of the set — and who serves follows the
 * tiebreak's order (game-operations.ts `rotateServers`): the first server
 * serves one point, then two each in turn. A point whose strokes contradict
 * its new server switches players as a whole (player-swap.ts
 * `planPlayerSwap`), as a server change does.
 *
 * The players also change ends after every six points of a tiebreak (and at
 * its end). `tiebreakEndsSwapped` says, for a point of the tiebreak, whether
 * the players stand at the other ends from where they started it.
 *
 * Pure: game-operations-session.ts writes the plan, the console runs it.
 */

import { livePointStatusAfter } from "./edit";
import {
  gameFirstServer,
  rotateServers,
  type GameServerPoint,
} from "./game-operations";
import type { GameShiftWrite } from "./game-shift";
import type { LabelGame } from "./operations";
import { planPlayerSwap, type ShotSwapWrite } from "./player-swap";
import {
  isCountedPoint,
  labelScores,
  tiebreakDecided,
  type ScorablePoint,
} from "./score";
import type { LabelGameType, LabelSide, LabelStartScore } from "./session";
import { setTiebreakGames } from "./set-scores";

/** The two tiebreaks a fold can make. */
export type TiebreakFoldType = Exclude<LabelGameType, "game">;

export interface TiebreakFold {
  /** A set's tiebreak, or the deciding set's match tiebreak. */
  type: TiebreakFoldType;
  setNumber: number;
  /** The games all a set tiebreak comes at (6, or 7 in an 8-game pro set); 0 for a match tiebreak. */
  level: number;
  /** The game the tiebreak takes: the first one after `level`-all, or the set's first. */
  game: LabelGame;
  /** Every game it folds, in order, the tiebreak's own first. */
  games: LabelGame[];
  /** The live points it folds, in point order. */
  pointIds: string[];
  /** The count the folded points make, player 1 first. */
  points: Record<LabelSide, number>;
  /** Who those points give the tiebreak to; null when nobody has won it yet. */
  winner: LabelSide | null;
}

type FoldPoint = ScorablePoint & { id: string; pointIndex: number };

/** The slot's question for a fold: "Match tiebreak?" or "Tiebreak at 7–7?". */
export function tiebreakFoldTitle(fold: TiebreakFold): string {
  return fold.type === "match_tiebreak"
    ? "Match tiebreak?"
    : `Tiebreak at ${fold.level}–${fold.level}?`;
}

/**
 * Each set that has reached its tiebreak level (6–6, or what `entered` puts it
 * at: `setTiebreakGames`) with its next game still an ordinary one, and
 * the tiebreak the points after it make — plus, with `matchTiebreakSet`, the
 * deciding set the entered score spells as a match tiebreak while its games
 * are all still ordinary ones, folded whole. A set whose next game is already
 * a tiebreak — the labeller has said so — is not offered again, and the
 * match-tiebreak set is never also read for a 6–6. With a `start` (the video
 * starts mid-match) the first set on the video counts its games from
 * `start.games`.
 */
export function tiebreakFolds(
  points: readonly FoldPoint[],
  adScoring: boolean,
  matchTiebreakSet: number | null = null,
  start: LabelStartScore | null = null,
  /** `enteredScore(finalScore, matchScore)`: where each set's tiebreak comes. */
  entered: readonly (readonly number[])[] | null = null,
): TiebreakFold[] {
  const { games } = labelScores(points, adScoring, start);
  const folds: TiebreakFold[] = [];
  const sets = [...new Set(games.map((game) => game.setNumber))];
  for (const setNumber of sets) {
    const inSet = games.filter((game) => game.setNumber === setNumber);
    if (setNumber === matchTiebreakSet) {
      if (inSet.every((game) => game.gameType === "game")) {
        folds.push(
          foldFrom(points, setNumber, inSet[0].gameNumber, "match_tiebreak", 0),
        );
      }
      continue;
    }
    const won =
      start !== null && setNumber === games[0]?.setNumber
        ? { p1: start.games[0], p2: start.games[1] }
        : { p1: 0, p2: 0 };
    const level = setTiebreakGames(entered, setNumber);
    for (let i = 0; i < inSet.length; i += 1) {
      const { outcome } = inSet[i];
      if (outcome.kind !== "unfinished") won[outcome.winner] += 1;
      if (won.p1 !== level || won.p2 !== level) continue;
      const next = inSet[i + 1];
      if (next && next.gameType === "game") {
        folds.push(
          foldFrom(points, setNumber, next.gameNumber, "tiebreak", level),
        );
      }
      break;
    }
  }
  return folds;
}

/** The fold that starts at game `gameNumber` of set `setNumber`. */
function foldFrom(
  points: readonly FoldPoint[],
  setNumber: number,
  gameNumber: number,
  type: TiebreakFoldType,
  level: number,
): TiebreakFold {
  // From the game's first row on, in row order: a game number is a key, not
  // an order (a game started mid-set takes the highest number plus one), so
  // "the games after" are the rows after, never the numbers above.
  const start = Math.min(
    ...points
      .filter(
        (point) =>
          point.status !== "deleted" &&
          point.setNumber === setNumber &&
          point.gameNumber === gameNumber,
      )
      .map((point) => point.pointIndex),
  );
  const after = points
    .filter(
      (point) =>
        point.status !== "deleted" &&
        point.setNumber === setNumber &&
        point.gameNumber !== null &&
        point.pointIndex >= start,
    )
    .sort((a, b) => a.pointIndex - b.pointIndex);
  const count = { p1: 0, p2: 0 };
  let winner: LabelSide | null = null;
  const folded: FoldPoint[] = [];
  for (const point of after) {
    folded.push(point);
    if (!isCountedPoint(point)) continue;
    count[point.winner] += 1;
    if (tiebreakDecided(count, type)) {
      winner = count.p1 > count.p2 ? "p1" : "p2";
      break;
    }
  }
  const games = [...new Set(folded.map((point) => point.gameNumber!))].map(
    (number) => ({ setNumber, gameNumber: number }),
  );
  return {
    type,
    setNumber,
    level,
    game: { setNumber, gameNumber },
    games,
    pointIds: folded.map((point) => point.id),
    points: count,
    winner,
  };
}

/**
 * The writes that make `fold` a tiebreak of its `type`: every folded point
 * moves to the tiebreak's game, takes `game_type: fold.type` and the server
 * the tiebreak's order gives it from the first folded point's server; a
 * point whose strokes contradict that server switches players. Refused when
 * no folded point names a server — there is no one to start the order from.
 */
export type PlannedTiebreakFold =
  | { ok: true; writes: GameShiftWrite[]; shots: ShotSwapWrite[] }
  | { error: string };

export function planTiebreakFold(
  points: readonly GameServerPoint[],
  fold: Pick<TiebreakFold, "game" | "pointIds"> &
    Partial<Pick<TiebreakFold, "type">>,
): PlannedTiebreakFold {
  const type: TiebreakFoldType = fold.type ?? "tiebreak";
  const ids = new Set(fold.pointIds);
  const live = points
    .filter((point) => ids.has(point.id) && point.status !== "deleted")
    .sort((a, b) => a.pointIndex - b.pointIndex);
  if (live.length === 0) return { error: "The tiebreak has no live points." };
  const first = gameFirstServer(live);
  if (!first) {
    return { error: "Set who serves the tiebreak's first point first." };
  }
  const servers = rotateServers(live, type, first);
  const shots: ShotSwapWrite[] = [];
  const writes = live.map((point, i): GameShiftWrite => {
    const server = servers[i];
    const swap = planPlayerSwap(point, server);
    if (swap) shots.push(...swap.shots);
    const moves = point.gameNumber !== fold.game.gameNumber;
    const change = {
      server,
      ...(moves ? { game_number: fold.game.gameNumber } : {}),
      ...swap?.point,
    };
    const status = livePointStatusAfter(point, change);
    return {
      id: point.id,
      set_number: fold.game.setNumber,
      game_number: fold.game.gameNumber,
      server,
      game_type: type,
      status,
      ...(swap
        ? { winner: swap.point.winner, ended_by: swap.point.ended_by }
        : {}),
    };
  });
  return { ok: true, writes, shots };
}

/**
 * Whether, at a tiebreak point with `played` points before it, the players
 * stand at the other ends from where the tiebreak began: they change after
 * every six points, so at 3–3, 6–6, 9–9 … the ends have just swapped.
 */
export function tiebreakEndsSwapped(played: number): boolean {
  return Math.floor(played / 6) % 2 === 1;
}
