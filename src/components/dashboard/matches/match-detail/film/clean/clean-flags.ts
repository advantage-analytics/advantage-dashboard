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
  type LabelPoint,
  type LabelSide,
  type MatchScore,
} from "@/lib/services/labels/session";
import { sessionScoreMismatch } from "@/lib/services/labels/set-scores";

import { checkQuestion, endingCheck } from "./clean-checks";
import type { CleanSession } from "./use-clean-session";

export type CleanFlagInput = Pick<
  CleanSession,
  "rows" | "scores" | "marks" | "adScoring" | "startScore" | "calls"
>;

export function cleanFlagStops(
  { rows, scores, marks, adScoring, startScore, calls }: CleanFlagInput,
  matchScore: MatchScore | null,
  names: Record<LabelSide, string>,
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
  // First: they say what to look at, where a score flag only says a game.
  const endings = rows.flatMap((p) => {
    if (p.status === "deleted" || answered(p.id)) return [];
    const check = endingCheck(p, calls);
    return check
      ? [
          {
            pointId: p.id,
            pointNumber: p.pointIndex + 1,
            label: checkQuestion(check, names),
          },
        ]
      : [];
  });
  return [
    ...endings,
    ...openFlags(rows, marks).filter((f) => !f.data && !answered(f.pointId)),
    ...(set && !answered(set.pointId) ? [set] : []),
    ...slots,
  ];
}

/** What the bar says: points, each once, however many questions it carries. */
export function pointsToCheck(stops: readonly FlagStop[]): number {
  return new Set(stops.map((stop) => stop.pointId)).size;
}
