import {
  BASELINE_M,
  serveCourtSide,
} from "@/lib/services/splitstep/derivation/court";
import { SIDE_DEAD_ZONE_M } from "@/lib/services/splitstep/derivation/flags";
import type { LabelPoint, LabelServeSide } from "./session";

/**
 * The side a serve's contact was hit from. Label contacts sit `BASELINE_M` up
 * the length from the vendor's frame, and one inside the centre mark's dead
 * zone says nothing (`serveCourtSide`).
 */
export function contactSide(
  contactX: number,
  contactY: number,
): LabelServeSide | null {
  if (Math.abs(contactX) < SIDE_DEAD_ZONE_M) return null;
  return serveCourtSide(contactX, contactY - BASELINE_M);
}

/**
 * The side each point's opening serve was hit from, read off where the
 * analysis placed the server: what the console's marks take from the vendor
 * file as `LabelMarks.serveSides`, so "Wrong side for the score" and "Same
 * side twice" fire in the room too.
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
    const side = contactSide(serve.contactX, serve.contactY);
    if (side) out[point.id] = side;
  }
  return out;
}
