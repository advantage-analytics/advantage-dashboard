/**
 * The approach shots of a labelled point: for each side that came to the net,
 * the stroke the match report's Approaches card plots for it. The card counts
 * every approach and draws only those with a placement, naming the rest under
 * its count ("2 not drawn: no landing recorded"); the labeller's "Shot
 * placement" asks for those strokes (marks-state.ts
 * `approachPlacementMissing`) so the published match draws them all.
 *
 * A port of the card's own rule onto label strokes — `isNetShot` (match-filters
 * `model.ts`), `netEntryOf` and `netApproachShotOf` (`net-game.ts`) — because
 * the labeller reads rows, not published `MatchShot`s. The label frame is the
 * published one in metres (the net at `BASELINE_M` along y), so the depths
 * carry over unchanged. `tests/label-approach-placement.spec.ts` pins the
 * constants to the card's.
 */

import { BASELINE_M } from "../splitstep/derivation/court";
import { isServeStroke, type LabelShot } from "./session";

const NET_Y = BASELINE_M;

/** `NET_ZONE_DEPTH_M` (match-filters `model.ts`): a net shot's contact depth. */
export const APPROACH_NET_ZONE_DEPTH_M = 6.4;

/** `NET_OVERHEAD_DEPTH_M` (match-filters `model.ts`). */
export const APPROACH_NET_OVERHEAD_DEPTH_M = 8;

/** `DRAWN_IN_DEPTH_M` (`net-game.ts`). */
export const APPROACH_DRAWN_IN_DEPTH_M = 3.2;

/** `DRAWN_IN_RUN_IN_M` (`net-game.ts`). */
export const APPROACH_DRAWN_IN_RUN_IN_M = 3;

type ApproachReadableShot = Pick<
  LabelShot,
  "id" | "hitter" | "stroke" | "contactY" | "landingY"
>;

const isVolley = (stroke: LabelShot["stroke"] | undefined) =>
  stroke === "forehand_volley" || stroke === "backhand_volley";

/** A volley or an overhead: struck out of the air, so the ball before it never bounced. */
export const isAirStroke = (stroke: LabelShot["stroke"] | undefined) =>
  isVolley(stroke) || stroke === "overhead";

/**
 * `isNetShot` on a label stroke at `index` of the live rally (lets left out),
 * `serveAt` the counted serve's index: a volley, an overhead from up the
 * court, or a groundstroke from the third shot on struck inside the service
 * line. Never a serve.
 */
function isNetStroke(
  shot: ApproachReadableShot,
  index: number,
  serveAt: number,
): boolean {
  if (shot.stroke === null || isServeStroke(shot.stroke)) return false;
  const depth = shot.contactY === null ? null : Math.abs(shot.contactY - NET_Y);
  if (isVolley(shot.stroke)) return true;
  if (shot.stroke === "overhead") {
    return depth === null || depth <= APPROACH_NET_OVERHEAD_DEPTH_M;
  }
  // Shot 3 on: neither the serve nor the return.
  const third = (serveAt === -1 ? 0 : serveAt) + 2;
  return index >= third && depth !== null && depth <= APPROACH_NET_ZONE_DEPTH_M;
}

/**
 * The indices into `live` (the point's live strokes in video order, lets left
 * out) of each side's approach shot, in video order: at most one per side, and
 * none for a side that never came in. As `netApproachShotOf`: the side's own
 * last stroke before its first net shot N (the approach shot, or the serve of
 * a serve and volley), or N itself when N is a groundstroke that ran onto the
 * opponent's ball dying short on the side's own half (drawn in).
 */
export function approachShotIndices(
  live: readonly ApproachReadableShot[],
): number[] {
  const serveAt = live.findLastIndex((shot) => isServeStroke(shot.stroke));
  const found = new Set<number>();
  for (const side of ["p1", "p2"] as const) {
    const n = live.findIndex(
      (shot, i) => shot.hitter === side && isNetStroke(shot, i, serveAt),
    );
    if (n < 0) continue;
    const net = live[n];
    const ownBefore = live
      .slice(0, n)
      .flatMap((shot, i) => (shot.hitter === side ? [i] : []));
    const approachShot = ownBefore.at(-1) ?? n;
    if (isAirStroke(net.stroke)) {
      found.add(approachShot);
      continue;
    }
    const answered = live
      .slice(0, n)
      .findLast((shot) => shot.hitter !== null && shot.hitter !== side);
    const bounce = answered?.landingY ?? null;
    const contact = net.contactY;
    if (bounce !== null && contact !== null) {
      const bounceFromNet = bounce - NET_Y;
      const onOwnHalf = bounceFromNet * (contact - NET_Y) > 0;
      if (
        onOwnHalf &&
        Math.abs(bounceFromNet) <= APPROACH_DRAWN_IN_DEPTH_M &&
        Math.abs(contact - bounce) <= APPROACH_DRAWN_IN_RUN_IN_M
      ) {
        found.add(n);
        continue;
      }
    }
    found.add(approachShot);
  }
  return [...found].sort((a, b) => a - b);
}
