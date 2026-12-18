/**
 * Clean match (prototype): a shot's direction as a menu. The direction is
 * never stored — it is read off where the ball was hit and where it landed
 * (`placementLabel`) — so picking one moves the landing across the court to
 * the nearest place that reads as it, at the same depth, and keeps the call.
 *
 * A shot with nowhere it was hit (one the cleaner added), or one hit from
 * outside the fence, still takes a direction: where it was hit is worked out
 * (`assumedHit`) from the ball's own track where there is one, and the pick
 * writes that place with the landing, both there to be dragged.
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
import {
  MAX_PLAUSIBLE_X_M,
  MAX_PLAUSIBLE_Y_M,
} from "@/lib/services/splitstep/derivation/court";

/** The net, from either baseline (metres). */
const NET_M = 11.885;
/** The widest landing tried: well past the doubles line. */
const REACH_M = 6.4;
const STEP_M = 0.05;
/** How far inside a direction's band the landing is put, where it fits. */
const INSIDE_M = 0.3;

/** The far baseline, in the database's frame (the near one is 0). */
const FAR_BASELINE_M = NET_M * 2;
/** How far behind a bounce a player usually meets the ball. */
const BEHIND_BOUNCE_M = 2;

interface At {
  x: number;
  y: number;
}

/** Inside the fence: the derivation's own bound, about the net. */
function believable(x: number | null, y: number | null): boolean {
  return (
    x !== null &&
    y !== null &&
    Math.abs(x) <= MAX_PLAUSIBLE_X_M &&
    Math.abs(y - NET_M) <= MAX_PLAUSIBLE_Y_M
  );
}

/** What working out a hit reads beside the shot itself. */
export interface HitGuess {
  /** The point's shots, in order. */
  pointShots: readonly LabelShot[];
  /** Where each shot's ball was last tracked (`ballEndsByShot`). */
  ballEnds?: ReadonlyMap<string, At>;
}

/** The baseline the shot's hitter plays from, or null when nothing says. */
function hitterBaseline(
  shot: LabelShot,
  live: readonly LabelShot[],
  before: LabelShot | undefined,
): number | null {
  let far = 0;
  let near = 0;
  for (const other of live) {
    if (other.id === shot.id || !believable(other.contactX, other.contactY)) {
      continue;
    }
    const atFar = other.contactY! > NET_M;
    // The other player's hit at one end puts this hitter at the other.
    if ((other.hitter === shot.hitter) === atFar) far += 1;
    else near += 1;
  }
  if (far !== near) return far > near ? FAR_BASELINE_M : 0;
  // The ball before came down on this hitter's side.
  if (before && believable(before.landingX, before.landingY)) {
    return before.landingY! > NET_M ? FAR_BASELINE_M : 0;
  }
  return null;
}

/**
 * Where the shot was hit: as stored when that is inside the fence, else
 * worked out (`assumed`). A rally shot was met where the ball before it was
 * last tracked; failing a track, a little behind where that ball landed. A
 * serve, or a shot with no ball before it, from the middle of its hitter's
 * baseline (a second serve, from where the first was hit). Null when the
 * point places nobody.
 */
export function assumedHit(
  shot: LabelShot,
  guess: HitGuess | undefined,
): (At & { assumed: boolean }) | null {
  if (believable(shot.contactX, shot.contactY)) {
    return { x: shot.contactX!, y: shot.contactY!, assumed: false };
  }
  if (!guess) return null;
  const live = guess.pointShots.filter((s) => s.status !== "deleted");
  const at = live.findIndex((s) => s.id === shot.id);
  const before = at > 0 ? live[at - 1] : undefined;
  const baseline = hitterBaseline(shot, live, before);
  const serve = isServeStroke(shot.stroke);
  if (serve) {
    const first = live.find(
      (s) =>
        s.id !== shot.id &&
        s.hitter === shot.hitter &&
        isServeStroke(s.stroke) &&
        believable(s.contactX, s.contactY),
    );
    if (first) return { x: first.contactX!, y: first.contactY!, assumed: true };
  }
  if (!serve && before) {
    const tracked = guess.ballEnds?.get(before.id);
    if (tracked && believable(tracked.x, tracked.y)) {
      return { ...tracked, assumed: true };
    }
    if (believable(before.landingX, before.landingY)) {
      const back =
        before.landingY! > NET_M ? BEHIND_BOUNCE_M : -BEHIND_BOUNCE_M;
      return {
        x: before.landingX!,
        y: Math.round((before.landingY! + back) * 100) / 100,
        assumed: true,
      };
    }
  }
  return baseline === null ? null : { x: 0, y: baseline, assumed: true };
}

/** The shot as the directions read it: hit where it was, or where worked out. */
function placed(shot: LabelShot, guess: HitGuess | undefined): LabelShot {
  const hit = assumedHit(shot, guess);
  return hit?.assumed ? { ...shot, contactX: hit.x, contactY: hit.y } : shot;
}

interface Try {
  x: number;
  direction: string;
  /** The landing calls the ball as it was called before. */
  keepsCall: boolean;
}

/** Where a landing can go across: its own depth, or the middle of the far court. */
function depthOf(shot: LabelShot): number | null {
  if (believable(shot.landingX ?? 0, shot.landingY)) return shot.landingY;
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
export function directionOptions(
  shot: LabelShot,
  hands: SideHands,
  guess?: HitGuess,
): string[] {
  const seen = new Set(
    tries(placed(shot, guess), hands).map((t) => t.direction),
  );
  const now = placementLabel(shot, hands);
  if (now) seen.add(now);
  return [...seen];
}

/** The write that makes `shot` read as `direction`; null when it already does. */
export function directionPatch(
  stored: LabelShot,
  direction: string,
  hands: SideHands,
  guess?: HitGuess,
): LabelShotPatch | null {
  if (placementLabel(stored, hands) === direction) return null;
  const shot = placed(stored, guess);
  // The hit worked out for it is written with the landing it gives.
  const hit: LabelShotPatch =
    shot === stored
      ? {}
      : { contact_x: shot.contactX, contact_y: shot.contactY };
  const y = depthOf(shot);
  const all = tries(shot, hands).filter((t) => t.direction === direction);
  const pool = all.some((t) => t.keepsCall)
    ? all.filter((t) => t.keepsCall)
    : all;
  if (y === null || pool.length === 0) return null;
  const from =
    shot.landingX !== null && Math.abs(shot.landingX) <= REACH_M
      ? shot.landingX
      : 0;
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
    ? { ...hit, ...patch, result: shot.result, result_called: true }
    : { ...hit, ...patch };
}
