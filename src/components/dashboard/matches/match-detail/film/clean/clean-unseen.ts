/**
 * Clean match: what a person knows that the film does not show. A point or a
 * whole game that can't be seen (grey picture, camera off the court), and who
 * won a point or a game, said outright.
 *
 * Nothing here types a score. A point keeps its winner, a game goes to the
 * winner of its last counted point (`labelScores`), and the count follows.
 *
 * A point that can't be seen is `playedOffVideo`: a winner, a server, no
 * strokes and no ending. That is how a label publish already writes a point
 * the film misses, so its shots leave the statistics and its result stays.
 *
 * Pure, no I/O, safe on the client.
 */

import {
  applyLabelPointPatch,
  applyLabelShotPatch,
} from "@/lib/services/labels/edit";
import {
  deriveEnding,
  endingPatchTo,
  winnerVouched,
} from "@/lib/services/labels/ending-derived";
import {
  applyShotDelete,
  applyShotRestore,
} from "@/lib/services/labels/operations";
import {
  applyInsertedPoint,
  draftInsertedPoint,
  planInsertedPoint,
  withdrawInsertedPoint,
} from "@/lib/services/labels/point-insert";
import { gameKey, isCountedPoint } from "@/lib/services/labels/score";
import {
  isMissedResult,
  isNonPointEnding,
  isWithdrawnAdd,
  type LabelPoint,
  type LabelSide,
} from "@/lib/services/labels/session";
import {
  applyDismiss,
  GAME_RIGHT_KEY,
} from "@/lib/services/labels/suggestions";

import { lastPlayed, playedOffVideo } from "./clean-checks";
import { landingForCall } from "./clean-direction";
import { NO_HANDS } from "@/components/admin/labels/label-format";

export const replace = (
  rows: readonly LabelPoint[],
  id: string,
  next: (point: LabelPoint) => LabelPoint,
): LabelPoint[] => rows.map((p) => (p.id === id ? next(p) : p));

/** A game's points, the deleted ones left out. */
export const liveIn = (rows: readonly LabelPoint[], key: string) =>
  rows.filter((p) => p.status !== "deleted" && gameKey(p) === key);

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

/** Every point of the game that counts can't be seen: it folds to one row. */
export function isUnseenGame(points: readonly LabelPoint[]): boolean {
  const counted = points.filter(isCountedPoint);
  return counted.length > 0 && counted.every(isUnseen);
}

/**
 * The point `winGameRows` adds: a game's last point, which nobody saw. Only
 * until it is saved; after that it is a point that can't be seen like others.
 */
const isStandIn = (point: LabelPoint) =>
  point.status === "added" && point.shots.length === 0 && isUnseen(point);

/** The point's strokes left out, its winner kept, and the point checked. */
function unseen(point: LabelPoint, winner: LabelSide, at: string): LabelPoint {
  return {
    ...point,
    winner,
    ending: null,
    endedBy: null,
    errorKind: null,
    status: point.status === "added" ? "added" : "edited",
    checkedAt: point.checkedAt ?? at,
    shots: point.shots
      .map((shot) => applyShotDelete(shot, "other"))
      .filter((shot) => !isWithdrawnAdd(shot)),
  };
}

/** "Can't see this point". */
export function cantSeePointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  at: string,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point) return { error: "That point is not in this match." };
  const { winner } = point;
  if (winner === null) return { error: "Say who won this point first." };
  return replace(rows, pointId, (p) => unseen(p, winner, at));
}

/**
 * "Can't see this game": every point of it, and nothing more to ask about
 * whether it adds up. A let in it stays a let.
 */
export function cantSeeGameRows(
  rows: readonly LabelPoint[],
  key: string,
  at: string,
): LabelPoint[] {
  const live = liveIn(rows, key);
  const last = live.filter(isCountedPoint).at(-1);
  // A point with no winner is the server's until somebody says otherwise.
  const winnerOf = (p: LabelPoint) =>
    p.winner ?? last?.winner ?? p.server ?? "p1";
  const ids = new Set(live.map((p) => p.id));
  return settled(
    rows.map((p) =>
      !ids.has(p.id)
        ? p
        : isNonPointEnding(p.ending)
          ? { ...p, checkedAt: p.checkedAt ?? at }
          : unseen(p, winnerOf(p), at),
    ),
    key,
  );
}

/** Whether `seeRows` has strokes to bring back: none once a save dropped them. */
export function canSeeAgain(points: readonly LabelPoint[]): boolean {
  return points.some((p) => isUnseen(p) && p.shots.length > 0);
}

/** Whether both hold the same strokes, whatever was done to them. */
function sameStrokes(a: LabelPoint, b: LabelPoint): boolean {
  const ids = new Set(a.shots.map((s) => s.id));
  return (
    a.shots.length === b.shots.length && b.shots.every((s) => ids.has(s.id))
  );
}

/** The mark taken off again: each point as it was read, to check once more. */
export function seeRows(
  rows: readonly LabelPoint[],
  pointIds: readonly string[],
  seeded: readonly LabelPoint[],
): LabelPoint[] {
  const ids = new Set(pointIds);
  const was = new Map(seeded.map((p) => [p.id, p]));
  let next = rows.map((p) => {
    if (!ids.has(p.id) || !isUnseen(p) || p.shots.length === 0) return p;
    const before = was.get(p.id);
    // As the analysis read it, in the game it is in now. Not where its server
    // changed since: its strokes would be the wrong way round. Nor where it
    // took strokes in or gave them away (combined, split): those would be lost
    // or be in two points.
    if (before && before.server === p.server && sameStrokes(before, p)) {
      return {
        ...before,
        pointIndex: p.pointIndex,
        setNumber: p.setNumber,
        gameNumber: p.gameNumber,
        gameType: p.gameType,
        gameStartLocked: p.gameStartLocked,
        dismissed: p.dismissed.filter((k) => k !== GAME_RIGHT_KEY),
        checkedAt: null,
      };
    }
    return settlePointEnding({
      ...p,
      shots: p.shots.map(applyShotRestore),
      dismissed: p.dismissed.filter((k) => k !== GAME_RIGHT_KEY),
      checkedAt: null,
    });
  });
  for (const p of rows) {
    if (ids.has(p.id) && isStandIn(p)) next = withdrawInsertedPoint(next, p.id);
  }
  return next;
}

/** A point's ending, ended-by and winner as its strokes now read (`deriveEnding`). */
export function settlePointEnding(point: LabelPoint): LabelPoint {
  const now = deriveEnding(point, false);
  const patch = now ? endingPatchTo(point, now) : null;
  return patch ? applyLabelPointPatch(point, patch) : point;
}

/**
 * "Kim won this point". A point that can't be seen takes the winner alone.
 * Otherwise its last shot is called to agree, since a point's ending is read
 * off that shot: in where its hitter won, out where the other player did.
 */
export function winPointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  side: LabelSide,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point) return { error: "That point is not in this match." };
  // Theirs already, and somebody's word: nothing to say. One the analysis only
  // estimated takes the call below, so that saying it settles it.
  const stands = point.winner === side && point.ending !== null;
  if (
    (stands && winnerVouched(point)) ||
    (point.winner === side && isUnseen(point))
  ) {
    return rows as LabelPoint[];
  }
  const last = lastPlayed(point);
  if (last === null || last.hitter === null) {
    return replace(rows, pointId, (p) =>
      applyLabelPointPatch(p, { winner: side }),
    );
  }
  const result =
    last.hitter === side
      ? "in"
      : isMissedResult(last.result)
        ? last.result
        : "out";
  const called = point.shots.map((shot) => {
    if (shot.id !== last.id) return shot;
    const next = applyLabelShotPatch(shot, { result, result_called: true });
    if (stands && shot.result === result) return next;
    // A landing nobody measured goes where the call puts it.
    const landing = landingForCall(next, NO_HANDS);
    return landing ? applyLabelShotPatch(next, landing) : next;
  });
  const won = settlePointEnding({ ...point, shots: called });
  // A first serve alone: missed, it is a fault and no point at all.
  if (won.winner !== side) {
    return {
      error:
        "Only a first serve is here. Add the missing shot, or choose “Can’t see this point”.",
    };
  }
  return replace(rows, pointId, () => won);
}

/**
 * "Kim won this game". A game goes to whoever won its last point, so:
 *
 * - the last point is theirs already: the game is right as it stands;
 * - the last point can't be seen: it was theirs;
 * - the last point was seen and the other player won it: then the point that
 *   ended the game is not here. It is added, as one that can't be seen, and
 *   no point anybody saw is changed.
 *
 * Said the other way again, the added point goes. Either way the game is
 * settled: nothing asks whether it adds up any more.
 */
export function winGameRows(
  rows: readonly LabelPoint[],
  key: string,
  side: LabelSide,
  newId: string,
  at: string,
): LabelPoint[] | { error: string } {
  let now = rows as LabelPoint[];
  const lastCounted = () => liveIn(now, key).filter(isCountedPoint).at(-1);
  let last = lastCounted();
  if (last && isStandIn(last) && last.winner !== side) {
    now = withdrawInsertedPoint(now, last.id);
    last = lastCounted();
  }
  if (last?.winner !== side) {
    if (last && playedOffVideo(last)) {
      now = replace(now, last.id, (p) => ({ ...p, winner: side }));
    } else {
      const end = liveIn(now, key).at(-1);
      if (!end) return { error: "That game is not in this match." };
      const plan = planInsertedPoint(now, end.id, "after");
      if ("error" in plan) return plan;
      const draft = draftInsertedPoint(plan.write.insert, newId);
      now = applyInsertedPoint(now, { ...draft, winner: side, checkedAt: at });
    }
  }
  return settled(now, key);
}

/** The game is right as it stands: "It's right", on its first point. */
function settled(rows: readonly LabelPoint[], key: string): LabelPoint[] {
  const first = liveIn(rows, key)[0];
  return first && !first.dismissed.includes(GAME_RIGHT_KEY)
    ? replace(rows, first.id, (p) => applyDismiss(p, GAME_RIGHT_KEY))
    : (rows as LabelPoint[]);
}
