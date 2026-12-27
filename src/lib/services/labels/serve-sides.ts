import {
  BASELINE_M,
  serveCourtSide,
} from "@/lib/services/splitstep/derivation/court";
import { SIDE_DEAD_ZONE_M } from "@/lib/services/splitstep/derivation/flags";
import type { LabelPoint, LabelServeSide } from "./session";

/**
 * The side each point's opening serve was hit from, read off where the
 * analysis placed the server: what the console's marks take from the vendor
 * file as `LabelMarks.serveSides`, so "Wrong side for the score" and "Same
 * side twice" fire in the room too. Label contacts sit `BASELINE_M` up the
 * length from the vendor's frame, and a contact inside the centre mark's dead
 * zone says nothing (`serveCourtSide`, as the console reads a placed serve).
 */
export function serveSidesOf(
  rows: readonly LabelPoint[],
): Record<string, LabelServeSide> {
  const out: Record<string, LabelServeSide> = {};
  for (const point of rows) {
    const serve = point.shots.find(
      (s) =>
        s.status !== "deleted" &&
        (s.stroke === "first_serve" || s.stroke === "second_serve"),
    );
    if (!serve || serve.contactX === null || serve.contactY === null) continue;
    if (Math.abs(serve.contactX) < SIDE_DEAD_ZONE_M) continue;
    const side = serveCourtSide(serve.contactX, serve.contactY - BASELINE_M);
    if (side) out[point.id] = side;
  }
  return out;
}
