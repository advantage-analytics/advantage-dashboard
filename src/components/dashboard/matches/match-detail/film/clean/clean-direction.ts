/**
 * Clean match (prototype): a shot's direction as a menu. The direction is
 * never stored — it is read off where the ball was hit and where it landed
 * (`placementLabel`) — so picking one moves the landing across the court to
 * the nearest place that reads as it, at the same depth, and keeps the call.
 *
 * Pure, no I/O, safe on the client.
 */

import {
  placementLabel,
  type SideHands,
} from "@/components/admin/labels/label-format";
import {
  applyLabelShotPatch,
  labelShotValues,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import { isServeStroke, type LabelShot } from "@/lib/services/labels/session";
import { positionPatch } from "@/lib/services/labels/shot-derived";

/** The net, from either baseline (metres). */
const NET_M = 11.885;
/** The widest landing tried: well past the doubles line. */
const REACH_M = 6.4;
const STEP_M = 0.05;
/** How far inside a direction's band the landing is put, where it fits. */
const INSIDE_M = 0.3;

interface Try {
  x: number;
  direction: string;
  /** The landing calls the ball as it was called before. */
  keepsCall: boolean;
}

/** Where a landing can go across: its own depth, or the middle of the far court. */
function depthOf(shot: LabelShot): number | null {
  if (shot.landingY !== null) return shot.landingY;
  if (shot.contactY === null) return null;
  const deep = isServeStroke(shot.stroke) ? 4.5 : 7;
  return shot.contactY > NET_M ? NET_M - deep : NET_M + deep;
}

function tries(shot: LabelShot, hands: SideHands): Try[] {
  const y = depthOf(shot);
  if (y === null || shot.contactX === null) return [];
  const out: Try[] = [];
  for (let i = -REACH_M / STEP_M; i <= REACH_M / STEP_M; i += 1) {
    const x = Math.round(i * STEP_M * 100) / 100;
    const patch = positionPatch(labelShotValues(shot), "landing", { x, y });
    const moved = applyLabelShotPatch(shot, patch);
    const direction = placementLabel(moved, hands);
    if (!direction) continue;
    out.push({
      x,
      direction,
      keepsCall: shot.result === null || moved.result === shot.result,
    });
  }
  return out;
}

/**
 * The directions this ball could have gone, in the order they cross the court.
 * Every one, whatever its call: a ball called wide may have been read wide of
 * where it went, and `directionPatch` keeps the call either way.
 */
export function directionOptions(shot: LabelShot, hands: SideHands): string[] {
  const seen = new Set(tries(shot, hands).map((t) => t.direction));
  const now = placementLabel(shot, hands);
  if (now) seen.add(now);
  return [...seen];
}

/** The write that makes `shot` read as `direction`; null when it already does. */
export function directionPatch(
  shot: LabelShot,
  direction: string,
  hands: SideHands,
): LabelShotPatch | null {
  if (placementLabel(shot, hands) === direction) return null;
  const y = depthOf(shot);
  const all = tries(shot, hands).filter((t) => t.direction === direction);
  const pool = all.some((t) => t.keepsCall)
    ? all.filter((t) => t.keepsCall)
    : all;
  if (y === null || pool.length === 0) return null;
  const from = shot.landingX ?? 0;
  const nearest = pool.reduce((best, t) =>
    Math.abs(t.x - from) < Math.abs(best.x - from) ? t : best,
  );
  // A little way into the band, so a rounding never tips it back out.
  const inward = nearest.x + Math.sign(nearest.x - from) * INSIDE_M;
  const x = pool.some((t) => Math.abs(t.x - inward) < STEP_M / 2)
    ? Math.round(inward * 100) / 100
    : nearest.x;
  const patch = positionPatch(labelShotValues(shot), "landing", { x, y });
  // The ball went elsewhere, but it was still in, out or in the net.
  return shot.result !== null &&
    "result" in patch &&
    patch.result !== shot.result
    ? { ...patch, result: shot.result, result_called: true }
    : patch;
}
