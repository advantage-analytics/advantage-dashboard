import type { MatchPoint } from "@/lib/data/match-points-server";

/**
 * What a cleaner's "not a point" call reads as on a film point. Its own file,
 * free of the cleaning model: the film tab and the points list ask this of
 * every viewer's points, and must not pull Check match into their chunk to
 * do it (`clean-kit.ts`).
 */
export const NOT_A_POINT = "Not a point";

/** A point the cleaner called "not a point": greyed, and gone once done. */
export function isNotAPoint(point: Pick<MatchPoint, "resultType">): boolean {
  return point.resultType === NOT_A_POINT;
}
