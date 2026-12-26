/**
 * A point nobody can see on the video (grey picture, camera off the court):
 * `playedOffVideo` — a winner, no strokes and no ending. That is how a publish
 * already writes a point the film misses (`publishEnding`'s `off_video`), so
 * its shots leave the statistics and its result stays.
 *
 * One rule for Check match (`film/clean/clean-unseen.ts`) and the label
 * console, whose writes are unseen-session.ts.
 *
 * Pure, no I/O, safe on the client.
 */

import { deriveEnding, endingPatchTo } from "./ending-derived";
import { applyLabelPointPatch } from "./edit";
import { applyShotDelete, applyShotRestore } from "./operations";
import { isCountedPoint } from "./score";
import {
  isLetServe,
  isNonPointEnding,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "./session";

/** The stroke a point's ending is read off: its last, lets aside. */
export const lastPlayed = (
  point: Pick<LabelPoint, "shots">,
): LabelShot | null =>
  liveShotsInOrder(point, false)
    .filter((s) => !isLetServe(s))
    .at(-1) ?? null;

/**
 * A point the score says was played, with no stroke on the video. There is
 * nothing to read an ending off, so none is asked for: it is checked, and
 * saved, with its winner alone, as a label publish writes it.
 */
export function playedOffVideo(
  point: Pick<LabelPoint, "shots" | "ending" | "winner">,
): boolean {
  return (
    point.ending === null && point.winner !== null && lastPlayed(point) === null
  );
}

/**
 * A point that counts, with a winner and nothing to see of it. Said so (it is
 * checked), or with no stroke at all: one whose last stroke was just deleted,
 * to add the right one, keeps its shots open.
 */
export function isUnseen(point: LabelPoint): boolean {
  return (
    point.status !== "deleted" &&
    playedOffVideo(point) &&
    (point.checkedAt !== null || point.shots.length === 0)
  );
}

/** Every point of the game that counts can't be seen. */
export function isUnseenGame(points: readonly LabelPoint[]): boolean {
  const counted = points.filter(isCountedPoint);
  return counted.length > 0 && counted.every(isUnseen);
}

/** The point's strokes left out, its winner kept, and the point checked. */
export function unseenPoint(
  point: LabelPoint,
  winner: LabelSide,
  at: string,
): LabelPoint {
  return {
    ...point,
    winner,
    ending: null,
    endedBy: null,
    errorKind: null,
    status: point.status === "added" ? "added" : "edited",
    checkedAt: point.checkedAt ?? at,
    shots: point.shots.map((shot) => applyShotDelete(shot, "other")),
  };
}

/**
 * Who won each point of a game nobody can see. One with no winner goes the way
 * of the game's last counted point, and failing that its server's, until
 * somebody says otherwise. `points` are the game's live rows, in order.
 */
export function unseenWinner(
  points: readonly LabelPoint[],
): (point: LabelPoint) => LabelSide {
  const last = points.filter(isCountedPoint).at(-1);
  return (point) => point.winner ?? last?.winner ?? point.server ?? "p1";
}

/** "Can't see this point" / "Can't see this game", on the rows handed in. */
export function planUnseen(
  points: readonly LabelPoint[],
  at: string,
): LabelPoint[] {
  const winnerOf = unseenWinner(points);
  return points.map((point) =>
    // A let stays a let: it counts for nothing already.
    isNonPointEnding(point.ending)
      ? { ...point, checkedAt: point.checkedAt ?? at }
      : unseenPoint(point, winnerOf(point), at),
  );
}

/**
 * The mark taken off again: the strokes left out with it (`other`) come back,
 * the ending is read off them and the point is to check once more. A stroke
 * deleted for another reason stays deleted. A point that is not unseen, or has
 * no stroke to bring back, is handed back as it was.
 */
export function planSeen(
  points: readonly LabelPoint[],
  ghosts: boolean,
): LabelPoint[] {
  return points.map((point) => {
    if (!isUnseen(point) || !canSeePoint(point)) return point;
    const back = {
      ...point,
      checkedAt: null,
      shots: point.shots.map((shot) =>
        leftOut(shot) ? applyShotRestore(shot) : shot,
      ),
    };
    const derived = deriveEnding(back, ghosts);
    const patch = derived ? endingPatchTo(back, derived) : null;
    return patch ? applyLabelPointPatch(back, patch) : back;
  });
}

const leftOut = (shot: LabelShot) =>
  shot.status === "deleted" &&
  shot.deleteReason === "other" &&
  shot.siteRemoval === null;

/** Whether `planSeen` has a stroke to bring back. */
export function canSeePoint(point: Pick<LabelPoint, "shots">): boolean {
  return point.shots.some(leftOut);
}
