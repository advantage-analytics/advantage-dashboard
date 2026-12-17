/**
 * Clean match (prototype): the points a reviewer is asked to look at. The
 * console's score flags — the flags on points, the entered score against the
 * rows, and the slots between rows — less what the reviewer already answered
 * by ticking the point, or by calling it a let or not a point.
 *
 * Pure, no I/O, safe on the client.
 */

import {
  consoleSlotStops,
  openFlags,
  scoreStop,
  type FlagStop,
} from "@/lib/services/labels/flag-nav";
import {
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type MatchScore,
} from "@/lib/services/labels/session";
import { sessionScoreMismatch } from "@/lib/services/labels/set-scores";
import { hintDismissKey } from "@/lib/services/labels/suggestions";

import type { CleanSession } from "./use-clean-session";

export const LAST_BALL_OUT = "Was the last ball out?";

/** The court in the labels' frame: singles, baseline to baseline. */
const HALF_WIDTH_M = 4.115;
const LENGTH_M = 23.77;
/** How far out a landing must be to be asked about: nearer is a close call. */
const WELL_OUT_M = 1;

/**
 * The last ball, when it is called in but landed well out. On the labelled
 * matches the analysts called 65 of 102 such balls out or net and left 16 in:
 * worth a question, not a change.
 */
export function lastBallOut(
  point: Pick<LabelPoint, "shots" | "dismissed" | "ending">,
): { shotId: string; by: number } | null {
  if (isNonPointEnding(point.ending)) return null;
  if (point.dismissed.includes(hintDismissKey("last_call_overruled"))) {
    return null;
  }
  const last = liveShotsInOrder(point, false).at(-1);
  if (!last || last.result !== "in" || last.resultCalled) return null;
  if (isServeStroke(last.stroke)) return null;
  if (last.landingX === null || last.landingY === null) return null;
  const by = Math.max(
    Math.abs(last.landingX) - HALF_WIDTH_M,
    last.landingY - LENGTH_M,
    -last.landingY,
  );
  return by >= WELL_OUT_M ? { shotId: last.id, by } : null;
}

export type CleanFlagInput = Pick<
  CleanSession,
  "rows" | "scores" | "marks" | "adScoring" | "startScore"
>;

export function cleanFlagStops(
  { rows, scores, marks, adScoring, startScore }: CleanFlagInput,
  matchScore: MatchScore | null,
): FlagStop[] {
  const byId = new Map(rows.map((p) => [p.id, p]));
  const answered = (id: string, let_ = false) => {
    const point: LabelPoint | undefined = byId.get(id);
    if (!point) return false;
    return point.checkedAt !== null || (let_ && isNonPointEnding(point.ending));
  };
  const slots = consoleSlotStops(
    {
      points: rows,
      games: scores.games,
      finalScore: null,
      matchScore,
      videoEndsEarly: null,
      startScore,
      adScoring,
      matchTiebreakSet: null,
    },
    false,
  ).filter((stop) => !answered(stop.pointId, true));
  const set = scoreStop(
    sessionScoreMismatch({
      points: rows,
      games: scores.games,
      finalScore: null,
      matchScore,
      videoEndsEarly: null,
      startScore,
    }),
    rows,
  );
  const out = rows.flatMap((p) =>
    p.status !== "deleted" && !answered(p.id) && lastBallOut(p)
      ? [{ pointId: p.id, pointNumber: p.pointIndex + 1, label: LAST_BALL_OUT }]
      : [],
  );
  return [
    ...openFlags(rows, marks).filter((f) => !f.data && !answered(f.pointId)),
    ...(set && !answered(set.pointId) ? [set] : []),
    ...slots,
    ...out,
  ];
}

/** What the bar says: points, each once, however many questions it carries. */
export function pointsToCheck(stops: readonly FlagStop[]): number {
  return new Set(stops.map((stop) => stop.pointId)).size;
}
