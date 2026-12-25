import {
  LAST_BALL_QUESTIONS,
  pointHints,
} from "@/components/admin/labels/label-black-mark";
import {
  replayWindow,
  type ReplayWindow,
} from "@/lib/services/labels/review-flow";
import {
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
} from "@/lib/services/labels/session";

import { endingCheck, playedOffVideo } from "./clean-checks";
import type { CleanFlagInput } from "./clean-flags";

/**
 * How many shots before the one asked about the film starts. The question
 * names the wrong shot often enough that starting on it hides the real
 * ending: over 25 hand-labelled matches the point ended on that shot 66% of
 * the time, and from two before it 97% (2026-12-24).
 */
export const SHOTS_BEFORE = 2;

/**
 * The film a question about how the point ended plays, on the shots' own
 * clock: from two shots before the one asked about, never before the serve
 * in play, to just after the point's last shot. "Double fault?" plays from
 * its second serve. Null for a point with no such question, which plays
 * whole.
 */
export function checkWindow(
  { rows, marks, calls }: Pick<CleanFlagInput, "rows" | "marks" | "calls">,
  pointId: string,
): ReplayWindow | null {
  const point = rows.find((p) => p.id === pointId);
  if (!point || point.status === "deleted" || point.checkedAt !== null) {
    return null;
  }
  if (playedOffVideo(point)) return null;
  const live = liveShotsInOrder(point, false);
  const asked = askedShot(point, marks, calls);
  const at = live.findIndex((shot) => shot.id === asked?.shotId);
  if (!asked || at === -1) return null;
  const serve = live.findLastIndex(
    (shot, i) => i <= at && isServeStroke(shot.stroke),
  );
  const first = asked.fromIt ? at : Math.max(at - SHOTS_BEFORE, serve, 0);
  const from =
    live.slice(0, first + 1).findLast((shot) => shot.videoTime !== null) ??
    live[first];
  const to = live.findLast((shot) => shot.videoTime !== null) ?? live[at];
  return replayWindow(
    point,
    { fromShotId: from.id, toShotId: to.id },
    rows,
    false,
  );
}

/** The shot the point's ending is asked of; `fromIt`: the film starts there. */
function askedShot(
  point: LabelPoint,
  marks: CleanFlagInput["marks"],
  calls: CleanFlagInput["calls"],
): { shotId: string; fromIt: boolean } | null {
  const check = endingCheck(point, calls);
  if (check) {
    return { shotId: check.shotId, fromIt: check.kind === "double_fault" };
  }
  // The console's own last-ball questions, which the room asks as well.
  const hint = pointHints(point, marks, { p1: "", p2: "" }).find((h) =>
    LAST_BALL_QUESTIONS.has(h.code),
  );
  return hint?.afterShotId ? { shotId: hint.afterShotId, fromIt: false } : null;
}
