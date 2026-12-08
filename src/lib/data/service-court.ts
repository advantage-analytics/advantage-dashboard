/**
 * Which service court a point was served from, read off the serve itself —
 * pure, no React, no database.
 *
 * The score cannot say. Under no-ad scoring (college tennis) the RETURNER
 * picks the side at 40-40, so the deciding point is served from either court;
 * and wherever the record is missing or repeats a point, the score's parity
 * is off for the rest of that game. Where the server stood is the fact.
 *
 * This is the twin of `ask_private.point_courts()`
 * (20261208034833_point_service_courts.sql), which states the rule and its
 * reasons at length. Change one and you must change the other:
 * `tests/service-court.spec.ts` and `tests/database/point-courts.test.mjs`
 * hold both to the same cases.
 */

export type ServiceCourt = "deuce" | "ad";

/** What decided a point's court. `score` is the fallback. */
export type ServiceCourtSource = "contact" | "landing" | "score";

/** A serve closer to the centre mark than this, in metres, decides nothing. */
export const SERVICE_COURT_DEAD_BAND = 0.2;

const NET_Y = 11.885;
const SERVICE_LINE_YS = [5.485, 18.285] as const;
/** `ask.shots.landing_pinned`: a bounce this close to a service line is imputed. */
const PINNED_WITHIN = 0.05;

/** The fields of a shot the court is read from (`MatchShot` has them all). */
export interface ServiceCourtShot {
  shotNumber: number;
  shotType: string | null;
  result: string | null;
  contactX: number | null;
  contactY: number | null;
  landingX: number | null;
  landingY: number | null;
}

/**
 * A serve's two readings across the court in the SERVER's frame: metres from
 * the centre line, positive to the server's right as they face the net.
 *
 * The stored frame is fixed for the match and does not follow end changes
 * (`MatchShot`), so the server's end is read off the serve: struck below the
 * net line they are at the low end and x is already theirs; above it, x is
 * mirrored. With no contact the bounce says which end, since a serve lands on
 * the far half.
 */
function serverFrame(shot: ServiceCourtShot): {
  contact: number | null;
  landing: number | null;
} {
  const { contactX, contactY, landingX, landingY } = shot;
  // Exactly on the centre line or the net line is the "not measured" mark.
  const hasContact =
    contactX !== null &&
    contactY !== null &&
    contactX !== 0 &&
    contactY !== NET_Y;
  const lowByContact = hasContact ? contactY < NET_Y : null;
  const contact = hasContact ? (lowByContact ? contactX : -contactX) : null;

  const hasLanding =
    landingX !== null &&
    landingY !== null &&
    landingX !== 0 &&
    landingY !== NET_Y &&
    // Only a serve that landed in: a fault can bounce in the other box.
    (shot.result ?? "").trim().toLowerCase() === "in" &&
    !SERVICE_LINE_YS.some((y) => Math.abs(landingY - y) < PINNED_WITHIN);
  if (!hasLanding) return { contact, landing: null };

  const landsHigh = landingY > NET_Y;
  // A bounce on the server's own half is not a serve's bounce.
  if (lowByContact !== null && lowByContact !== landsHigh) {
    return { contact, landing: null };
  }
  const serverLow = lowByContact ?? landsHigh;
  return { contact, landing: serverLow ? landingX : -landingX };
}

const decides = (x: number | null): x is number =>
  x !== null && Math.abs(x) > SERVICE_COURT_DEAD_BAND;

/**
 * The court a point's serves say it was played from, or null when they say
 * nothing (no serve row, no coordinates, or everything within
 * {@link SERVICE_COURT_DEAD_BAND} of the centre).
 *
 * Contact first: right of the centre mark is deuce, left is ad. Then the
 * bounce of a serve that landed IN: a deuce serve lands in the box on the
 * server's LEFT, an ad serve on their right. A fault's bounce is never read —
 * an ad-court serve long and wide can land in the deuce box. Each reading asks
 * the serve that was played (the second when there was one; the higher shot
 * number when a first serve is stored twice) and then the fault before it —
 * the server stands on the same side for both.
 */
export function positionCourtOf(
  shots: readonly ServiceCourtShot[] | null | undefined,
): {
  court: ServiceCourt;
  source: Exclude<ServiceCourtSource, "score">;
} | null {
  if (!shots || shots.length === 0) return null;
  const serves = shots
    .map((shot, index) => ({ shot, index }))
    .filter(
      ({ shot }) =>
        (shot.shotType === "First Serve" || shot.shotType === "Second Serve") &&
        shot.result !== "Let",
    )
    .sort(
      (a, b) =>
        Number(b.shot.shotType === "Second Serve") -
          Number(a.shot.shotType === "Second Serve") ||
        b.shot.shotNumber - a.shot.shotNumber ||
        b.index - a.index,
    )
    .map(({ shot }) => serverFrame(shot));

  const contact = serves.map((s) => s.contact).find(decides);
  if (contact !== undefined) {
    return { court: contact > 0 ? "deuce" : "ad", source: "contact" };
  }
  const landing = serves.map((s) => s.landing).find(decides);
  if (landing !== undefined) {
    return { court: landing < 0 ? "deuce" : "ad", source: "landing" };
  }
  return null;
}

/**
 * Whether a match's serve positions can be believed at all. `comparable` is
 * its points with both a position and a readable score that is not 40-40;
 * `agreeing` how many of those name the same court. Ten or more with half or
 * fewer agreeing means the stored frame is not the one read here (a mirrored
 * x) or the positions are noise, and the whole match keeps the score rule.
 */
export function positionsTrusted(
  comparable: number,
  agreeing: number,
): boolean {
  return !(comparable >= 10 && agreeing * 2 <= comparable);
}
