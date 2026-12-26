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
import {
  isServeStroke,
  type LabelPoint,
  type LabelShot,
} from "@/lib/services/labels/session";
import { positionPatch } from "@/lib/services/labels/shot-derived";
import {
  BASELINE_M,
  MAX_PLAUSIBLE_X_M,
  MAX_PLAUSIBLE_Y_M,
  SERVICE_LINE_M,
  SINGLES_HALF_WIDTH_M,
} from "@/lib/services/splitstep/derivation/court";

/** The net, from either baseline (metres). */
const NET_M = BASELINE_M;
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
  /** The side the score puts the server on for this point (`serveSideByOrder`). */
  serveSide?: "deuce" | "ad" | null;
  /**
   * Whether the hitter is at the far end, as the game so far has it
   * (`hitterFarAt`). Left out or null, the point's own shots are asked.
   */
  hitterFar?: boolean | null;
}

/** How far from the centre mark a worked-out serve is hit. */
const SERVE_FROM_CENTRE_M = 1.2;

/**
 * The side a point is served from, by its place in its game: the first point
 * from the deuce court, the next from the ad, and so on, in a tiebreak too.
 * Points that were no point (a let replayed, not a point, deleted) are not
 * counted. Null when the point is not in the rows.
 */
export function serveSideByOrder(
  rows: readonly Pick<
    LabelPoint,
    "id" | "setNumber" | "gameNumber" | "status" | "ending"
  >[],
  pointId: string,
): "deuce" | "ad" | null {
  const point = rows.find((row) => row.id === pointId);
  if (!point) return null;
  let played = 0;
  for (const row of rows) {
    if (row.id === pointId) return played % 2 === 0 ? "deuce" : "ad";
    if (
      row.setNumber === point.setNumber &&
      row.gameNumber === point.gameNumber &&
      row.status !== "deleted" &&
      row.ending !== "not_a_point" &&
      row.ending !== "let_replayed"
    ) {
      played += 1;
    }
  }
  return null;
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
 * serve from its hitter's baseline, on the side of the centre mark the score
 * says (a second serve, from where the first was hit). A shot with no ball
 * before it, from the middle of the baseline. Null when the point places
 * nobody.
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
  const baseline =
    guess.hitterFar == null
      ? hitterBaseline(shot, live, before)
      : guess.hitterFar
        ? FAR_BASELINE_M
        : 0;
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
    // From the near end the deuce court is to the right (+x); the far end
    // mirrors it (`serveCourtSide`).
    if (baseline !== null && guess.serveSide) {
      const right = guess.serveSide === "deuce" ? 1 : -1;
      const facing = baseline === 0 ? 1 : -1;
      return {
        x: right * facing * SERVE_FROM_CENTRE_M,
        y: baseline,
        assumed: true,
      };
    }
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

/** How far past a line a ball called out is put, and how far short of the net one in it. */
const PAST_LINE_M = 0.7;
const SHORT_OF_NET_M = 0.4;

/**
 * A landing nobody measured: the shot is the cleaner's own (added), or its
 * landing is missing or outside the fence. Its depth is then the call's to
 * say; a measured landing keeps the depth it has.
 */
function unmeasured(shot: LabelShot): boolean {
  return (
    shot.status === "added" ||
    shot.seed === null ||
    !believable(shot.landingX, shot.landingY)
  );
}

/**
 * How far down the court a landing goes. A measured one stays at its depth.
 * One worked out follows the call: in, the middle of the box (a serve) or of
 * the far court; out, just past the service line or the baseline, except a
 * serve called wide, which is out past the sideline at the box's depth; in
 * the net, just short of it on the hitter's own side.
 */
function depthFor(shot: LabelShot, direction: string | null): number | null {
  if (!unmeasured(shot)) return shot.landingY;
  if (shot.contactY === null) return shot.landingY;
  const toward = shot.contactY > NET_M ? -1 : 1;
  if (shot.result === "net") return NET_M - toward * SHORT_OF_NET_M;
  const serve = isServeStroke(shot.stroke);
  const out = shot.result === "out";
  if (serve) {
    return out && direction !== "Wide"
      ? NET_M + toward * (SERVICE_LINE_M + PAST_LINE_M)
      : NET_M + toward * 4.5;
  }
  return out ? NET_M + toward * (NET_M + PAST_LINE_M) : NET_M + toward * 7;
}

/**
 * Across the court, where a worked-out landing is aimed before the nearest
 * place that reads right is taken: a serve into the box diagonal to where it
 * was hit (near the T, the middle, or the sideline; past the sideline when
 * called wide and out); a rally ball from the centre.
 */
function aim(shot: LabelShot, direction: string): number {
  if (!unmeasured(shot)) return shot.landingX ?? 0;
  if (!isServeStroke(shot.stroke) || !shot.contactX) return 0;
  const box = -Math.sign(shot.contactX);
  const from =
    direction === "T"
      ? 0.6
      : direction === "Body"
        ? 2
        : shot.result === "out"
          ? SINGLES_HALF_WIDTH_M + PAST_LINE_M
          : 3.4;
  return box * from;
}

function tries(shot: LabelShot, hands: SideHands, y: number | null): Try[] {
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
  stored: LabelShot,
  hands: SideHands,
  guess?: HitGuess,
): string[] {
  const shot = placed(stored, guess);
  // Read at the depth a ball in play lands at, so every direction is offered
  // whatever the call.
  const y = unmeasured(shot)
    ? depthFor({ ...shot, result: "in" }, null)
    : depthFor(shot, null);
  const seen = new Set(tries(shot, hands, y).map((t) => t.direction));
  const now = placementLabel(stored, hands);
  if (now) seen.add(now);
  return [...seen];
}

/** The landing that makes `shot` read as `direction`, at the call's depth. */
function landingFor(
  shot: LabelShot,
  direction: string,
  hands: SideHands,
): LabelShotPatch | null {
  const y = depthFor(shot, direction);
  const all = tries(shot, hands, y).filter((t) => t.direction === direction);
  const pool = all.some((t) => t.keepsCall)
    ? all.filter((t) => t.keepsCall)
    : all;
  if (y === null || pool.length === 0) return null;
  const from = aim(shot, direction);
  const reach = Math.abs(from) <= REACH_M ? from : 0;
  const nearest = pool.reduce((best, t) =>
    Math.abs(t.x - reach) < Math.abs(best.x - reach) ? t : best,
  );
  // A little way into the band, so a rounding never tips it back out.
  const inward = nearest.x + Math.sign(nearest.x - reach) * INSIDE_M;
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

/** The write that makes `shot` read as `direction`; null when it already does. */
export function directionPatch(
  stored: LabelShot,
  direction: string,
  hands: SideHands,
  guess?: HitGuess,
): LabelShotPatch | null {
  if (placementLabel(stored, hands) === direction) return null;
  const shot = placed(stored, guess);
  const landing = landingFor(shot, direction, hands);
  if (!landing) return null;
  // The hit worked out for it is written with the landing it gives.
  return shot === stored
    ? landing
    : { contact_x: shot.contactX, contact_y: shot.contactY, ...landing };
}

/**
 * A call changed on a shot whose landing nobody measured: the landing moves
 * to where that call puts it, in the direction it already reads (in, back
 * inside the lines; out, past them; net, short of the net). Null for a
 * measured landing, which is where the ball was seen to land whatever it was
 * called, and for a shot with no direction yet.
 */
export function landingForCall(
  shot: LabelShot,
  hands: SideHands,
): LabelShotPatch | null {
  if (!unmeasured(shot) || shot.contactX === null || shot.contactY === null) {
    return null;
  }
  const direction = placementLabel(shot, hands);
  const landing = direction ? landingFor(shot, direction, hands) : null;
  if (!landing) return null;
  return {
    landing_x: landing.landing_x,
    landing_y: landing.landing_y,
  };
}
