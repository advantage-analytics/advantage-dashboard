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
 * (20261208034833_point_service_courts.sql states the rule and its reasons
 * at length; the latest migration to restate the function is the rule).
 * Change one and you must change the other:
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
/**
 * A service box with 0.2 m of slack, about the net and the centre line: the
 * singles sideline is 4.115 m out, the service line 6.4 m from the net.
 */
const SERVICE_BOX_HALF_WIDTH = 4.315;
const SERVICE_BOX_DEPTH = 6.6;

/** The fields of a shot the court is read from (`MatchShot` has them all). */
export interface ServiceCourtShot {
  /** The shot's id, when the caller has one: the last tie-break between two
   *  serves of one type and number, as the SQL twin orders them. */
  id?: string;
  shotNumber: number;
  shotType: string | null;
  result: string | null;
  contactX: number | null;
  contactY: number | null;
  landingX: number | null;
  landingY: number | null;
}

const resultOf = (shot: ServiceCourtShot): string =>
  (shot.result ?? "").trim().toLowerCase();

const isServe = (shot: ServiceCourtShot): boolean =>
  shot.shotType === "First Serve" || shot.shotType === "Second Serve";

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
function serverFrame(
  shot: ServiceCourtShot,
  /** The serve landed in: see {@link positionCourtOf}. */
  landedIn: boolean,
): {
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
    // Only a serve that landed in: a fault can bounce in the other box. A
    // ball that hit the net has no bounce, whatever followed it.
    landedIn &&
    resultOf(shot) !== "net" &&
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

/**
 * The bounce lies inside one of the four service boxes (with slack). What a
 * returned serve must show before its bounce is believed without an In label:
 * a returner often hits a fault back, and a fault's bounce can be anywhere.
 */
function bouncedInAServiceBox(shot: ServiceCourtShot): boolean {
  const { landingX, landingY } = shot;
  return (
    landingX !== null &&
    landingY !== null &&
    Math.abs(landingX) <= SERVICE_BOX_HALF_WIDTH &&
    Math.abs(landingY - NET_Y) <= SERVICE_BOX_DEPTH
  );
}

/** Higher id first, as Postgres orders a uuid; 0 when either is unknown. */
function byIdDescending(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined || a === b) return 0;
  return a > b ? -1 : 1;
}

const decides = (x: number | null): x is number =>
  x !== null && Math.abs(x) > SERVICE_COURT_DEAD_BAND;

/**
 * The court a point's serves say it was played from, or null when they say
 * nothing (no serve row, no coordinates, or everything within
 * {@link SERVICE_COURT_DEAD_BAND} of the centre).
 *
 * First the bounce of a serve that landed IN: it can only have landed in the
 * box diagonal to the server, so a bounce on the server's LEFT is deuce and
 * one on their right is ad — and it outranks the contact, which the trackers
 * misplace across the centre mark more often than they misplace a bounce
 * (SwingVision above all: where the two disagreed, the score sided with the
 * bounce on 28 points of 31). Then the contact: right of the centre mark is
 * deuce, left is ad.
 *
 * A serve landed in when it is labelled In; or when it is the serve that was
 * played, a stroke follows it in the point AND its bounce lies inside a
 * service box — the label is missing on serves that were plainly good. The
 * stroke alone is not enough: returners hit faults back, and 188 such serves
 * bounced outside every box. A fault's bounce is otherwise never read: an
 * ad-court serve long and wide can land beyond the deuce box.
 *
 * Each reading asks the serve that was played (the second when there was
 * one; the higher shot number when a first serve is stored twice) and then
 * the fault before it — the server stands on the same side for both.
 */
export function positionCourtOf(
  shots: readonly ServiceCourtShot[] | null | undefined,
): {
  court: ServiceCourt;
  source: Exclude<ServiceCourtSource, "score">;
} | null {
  if (!shots || shots.length === 0) return null;
  const ordered = shots
    .map((shot, index) => ({ shot, index }))
    .filter(({ shot }) => isServe(shot) && shot.result !== "Let")
    .sort(
      (a, b) =>
        Number(b.shot.shotType === "Second Serve") -
          Number(a.shot.shotType === "Second Serve") ||
        b.shot.shotNumber - a.shot.shotNumber ||
        byIdDescending(a.shot.id, b.shot.id) ||
        b.index - a.index,
    )
    .map(({ shot }) => shot);
  const played = ordered[0];
  if (!played) return null;
  const strokeFollows = shots.some(
    (shot) =>
      shot.shotNumber > played.shotNumber &&
      !isServe(shot) &&
      shot.shotType !== "Feed",
  );
  const serves = ordered.map((shot) =>
    serverFrame(
      shot,
      resultOf(shot) === "in" ||
        (shot === played && strokeFollows && bouncedInAServiceBox(shot)),
    ),
  );

  const landing = serves.map((s) => s.landing).find(decides);
  if (landing !== undefined) {
    return { court: landing < 0 ? "deuce" : "ad", source: "landing" };
  }
  const contact = serves.map((s) => s.contact).find(decides);
  if (contact !== undefined) {
    return { court: contact > 0 ? "deuce" : "ad", source: "contact" };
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
