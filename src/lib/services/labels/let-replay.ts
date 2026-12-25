import { combineNeighbour, crossesGame } from "./point-combine";
import { labelledServeSide } from "./score-marks";
import {
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelServeSide,
} from "./session";

/** Seconds: a serve this long after a let is not that let played again. */
const REPLAY_MAX_GAP = 60;

/**
 * The point that plays `shotId` again once the labeller marks it a let, or
 * null. A let is always replayed, so when the serve is its point's last live
 * stroke the next point IS the rest of this one, and the console combines
 * the two in the let's own write.
 *
 * Only when the next live point is plainly that replay: the same game and
 * server, opening on that player's serve from the same side, within
 * `REPLAY_MAX_GAP`. A side nothing says is no answer: the replay may be
 * missing from the rows, and joining the next point would lose one.
 */
export function letReplayPoint(
  points: readonly LabelPoint[],
  shotId: string,
  serveSides: Readonly<Record<string, LabelServeSide>>,
): LabelPoint | null {
  const point = points.find((p) => p.shots.some((s) => s.id === shotId));
  if (!point || point.status === "deleted") return null;
  const serve = liveShotsInOrder(point, true).at(-1);
  if (serve?.id !== shotId || !isServeStroke(serve.stroke)) return null;
  const next = combineNeighbour(points, point.id, "below");
  if (!next || crossesGame(point, next)) return null;
  if (point.server === null || next.server !== point.server) return null;
  const again = liveShotsInOrder(next, true)[0];
  if (!again || !isServeStroke(again.stroke)) return null;
  if (again.hitter !== serve.hitter) return null;
  if (
    serve.videoTime !== null &&
    again.videoTime !== null &&
    again.videoTime - serve.videoTime > REPLAY_MAX_GAP
  ) {
    return null;
  }
  // A point the score skips stands on its own.
  if (
    [point, next].some(
      (p) => p.ending === "not_a_point" || p.ending === "let_replayed",
    )
  ) {
    return null;
  }
  const side = (p: LabelPoint) =>
    labelledServeSide(p) ?? serveSides[p.id] ?? null;
  return side(point) !== null && side(point) === side(next) ? next : null;
}
