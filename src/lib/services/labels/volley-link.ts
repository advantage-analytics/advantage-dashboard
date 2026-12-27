/**
 * A ball taken out of the air has no bounce between two strokes: where the
 * previous stroke's ball "landed" is where the volley (or the overhead) met it,
 * so the labeller sets that place once. Pure; the console plans each of the
 * labeller's own shot writes through it (`patchShot`) and saves them together.
 *
 * A stroke with no landing stored, or still holding the vendor's own bounce
 * (`vendorBounce`: predicted, since the ball never came down), reads the next
 * air stroke's contact (`filledLanding`) wherever a landing is read on the
 * console: the rail and the court. Nothing is written, so a vendor row stays as
 * seeded and the fill keeps up with the contact by itself. It never decides In / Out: a ball volleyed was
 * played (`playedOnResult`). A stroke called out or net gets none: it never
 * reached anyone, so what follows is a dead ball. The publish takes the
 * placement of a ball met in the air but no landing, since it never bounced.
 *
 * Stored ends are linked while they agree. The writes that keep them so:
 *
 * - The stroke changed to an air stroke: the previous stroke's stored landing
 *   becomes its contact or, when it has no contact, its contact becomes that
 *   landing.
 * - The same change after a ball the vendor's bounce reads out or net (a lob
 *   before an overhead): that ball was played, so its landing goes to the
 *   contact and its call to In. A miss the labeller called is left alone.
 * - An air stroke's contact was set: the previous stroke's stored landing
 *   follows it, unless the two were already apart.
 * - A landing was set and the next stroke is an air stroke: that stroke's
 *   contact follows it, unless the two were already apart or the labeller
 *   asked to move the landing alone (`landingOnly`).
 *
 * "Previous" and "next" are the nearest live strokes of the point: never a
 * tombstone, nor a ghost while the session draws ghosts (`ghosts`). A serve is
 * never linked: its landing is a bounce, since a return cannot be volleyed. Nor
 * is a stroke followed by the same player's: nothing says who met that ball.
 * Clearing a coordinate clears nothing else, and no write goes out when the two
 * already agree. The follower's patch is coordinates only: its In / Out / Net is
 * left as stored, since a ball met in the air was played wherever the hitter
 * stood.
 */

import type { LabelShotPatch } from "./edit";
import {
  isMissedResult,
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LiveOrderableShot,
} from "./session";
import {
  deriveShotResult,
  labellerCall,
  landingAsSeeded,
} from "./shot-derived";

/** A volley or an overhead: the ball is hit before it bounces. */
export function isAirStroke(stroke: LabelShot["stroke"] | undefined): boolean {
  return (
    stroke === "forehand_volley" ||
    stroke === "backhand_volley" ||
    stroke === "overhead"
  );
}

/** One follower write: the stroke it goes to, and its patch. */
export interface VolleyLinkWrite {
  shotId: string;
  patch: LabelShotPatch;
}

type End = "contact" | "landing";
type Place = { x: number; y: number };
type ShotEnds = Pick<
  LabelShot,
  "contactX" | "contactY" | "landingX" | "landingY"
>;
/** What says whether anybody placed a landing (`vendorBounce`). */
type SeedRead = Partial<Pick<LabelShot, "seed" | "vendorSeed">>;
/** What the link reads of the stroke whose landing it is. */
type LinkShot = ShotEnds &
  Pick<LabelShot, "stroke" | "result" | "hitter"> &
  SeedRead;
/** What the link reads of the stroke after it. */
type NextShot = ShotEnds & Pick<LabelShot, "stroke" | "hitter">;

/** The end's place, or null unless BOTH of its coordinates are set. */
function placeOf(shot: ShotEnds, end: End): Place | null {
  const x = end === "contact" ? shot.contactX : shot.landingX;
  const y = end === "contact" ? shot.contactY : shot.landingY;
  return x === null || y === null ? null : { x, y };
}

function touches(patch: LabelShotPatch, end: End): boolean {
  return end === "contact"
    ? "contact_x" in patch || "contact_y" in patch
    : "landing_x" in patch || "landing_y" in patch;
}

const samePlace = (a: Place, b: Place) => a.x === b.x && a.y === b.y;

/**
 * Whether the stored landing is still exactly where the seed put it, so nobody
 * placed it: linked by default (the user, 2026-12-27), where one a labeller
 * placed stays apart. A label session's rows alone (`vendorSeed`): Check
 * match's seed from the saved report, drafts kept in a browser included.
 */
function vendorBounce(shot: ShotEnds & SeedRead): boolean {
  return shot.vendorSeed === true && landingAsSeeded(shot);
}

/**
 * Whether `next` is an air stroke that met the ball `shot` hit. A serve bounces,
 * a stroke called out or net reached nobody, and a player does not return their
 * own ball: the same hitter twice means a stroke is missing between them.
 */
function linked(
  shot: Pick<LinkShot, "stroke" | "result" | "hitter">,
  next: Pick<NextShot, "stroke" | "hitter">,
): boolean {
  return (
    isAirStroke(next.stroke) &&
    !isServeStroke(shot.stroke) &&
    !isMissedResult(shot.result) &&
    (shot.hitter === null || shot.hitter !== next.hitter)
  );
}

/**
 * The two ends a link joins: null when none applies or `next` has no contact.
 * A vendor's bounce away from the contact counts as no landing.
 */
function linkEnds(
  shot: LinkShot,
  next: NextShot | null | undefined,
): { contact: Place; landing: Place | null } | null {
  if (!next || !linked(shot, next)) return null;
  const contact = placeOf(next, "contact");
  if (!contact) return null;
  const landing = placeOf(shot, "landing");
  const stored =
    landing && (samePlace(landing, contact) || !vendorBounce(shot));
  return { contact, landing: stored ? landing : null };
}

/**
 * Where `shot`'s landing reads from when nobody placed one: `next`'s contact,
 * for the stroke before an air stroke. Null when one was placed, or nothing
 * fills it.
 */
export function filledLanding(
  shot: LinkShot,
  next: NextShot | null | undefined,
): Place | null {
  const ends = linkEnds(shot, next);
  return ends && !ends.landing ? ends.contact : null;
}

/** `shot` with its filled landing in the landing's place, if it has one. */
export function withFilledLanding<T extends LinkShot>(
  shot: T,
  next: NextShot | null | undefined,
): T {
  const place = filledLanding(shot, next);
  return place ? { ...shot, landingX: place.x, landingY: place.y } : shot;
}

/**
 * The live stroke after `shotId` in rally order. Null for the last, and for a
 * stroke that is not live, which has no place in the rally.
 */
export function nextLiveStroke<T extends LiveOrderableShot>(
  point: { shots: readonly T[] },
  shotId: string,
  ghosts = true,
): T | null {
  const live = liveShotsInOrder(point, ghosts);
  const at = live.findIndex((shot) => shot.id === shotId);
  return at === -1 ? null : (live[at + 1] ?? null);
}

/**
 * The point's shots, in their stored order, each live one with its filled
 * landing: what a reader draws. A tombstone or a ghost is left as it is.
 */
export function withFilledLandings(
  point: { shots: readonly LabelShot[] },
  ghosts = true,
): LabelShot[] {
  const live = liveShotsInOrder(point, ghosts);
  const nextOf = new Map(live.map((shot, i) => [shot.id, live[i + 1]]));
  return point.shots.map((shot) =>
    withFilledLanding(shot, nextOf.get(shot.id)),
  );
}

/**
 * How `shot`'s landing stands to `next`'s contact: `filled` reads from it,
 * `agrees` is stored at the same place, `apart` is stored elsewhere. Null when
 * no link applies, or `next` has no contact to read.
 */
export function landingLink(
  shot: LinkShot,
  next: NextShot | null | undefined,
): "filled" | "agrees" | "apart" | null {
  const ends = linkEnds(shot, next);
  if (!ends) return null;
  if (!ends.landing) return "filled";
  return samePlace(ends.landing, ends.contact) ? "agrees" : "apart";
}

/**
 * A court click's patch to `shot`, with a derived out or net taken off when the
 * next stroke met the ball at a place that reads the same: that ball was played
 * and a stored miss would remove the strokes after it. A click that reads a miss
 * the next stroke's contact does not is the labeller saying the ball missed and
 * nothing met it, so it stands. A contact placed while the landing reads the
 * next stroke's says nothing of where the ball went: the miss would come from
 * the vendor's bounce, which the console no longer draws.
 */
export function playedOnPatch(
  patch: LabelShotPatch,
  shot: LinkShot,
  next: NextShot | null | undefined,
): LabelShotPatch {
  const ends = linkEnds(shot, next);
  if (!ends || !isMissedResult(patch.result)) return patch;
  const metReads = deriveShotResult({
    stroke: patch.stroke ?? shot.stroke,
    contact_x: "contact_x" in patch ? (patch.contact_x ?? null) : shot.contactX,
    contact_y: "contact_y" in patch ? (patch.contact_y ?? null) : shot.contactY,
    landing_x: ends.contact.x,
    landing_y: ends.contact.y,
  });
  const fromVendor = !ends.landing && !touches(patch, "landing");
  if (metReads !== patch.result && !fromVendor) return patch;
  // The stored call stays, so whose call it is stays too: `positionPatch`'s
  // `result_called: false` belongs to the result it no longer writes.
  const { result: _result, result_called: _called, ...rest } = patch;
  return rest;
}

/**
 * Writes saved in order, each answered: the first to fail stops the rest, which
 * answer its error, so a follower never moves without the edit it follows.
 */
export async function saveInOrder<W, R extends object>(
  writes: readonly W[],
  save: (write: W) => Promise<R | { error: string }>,
): Promise<(R | { error: string })[]> {
  const answers: (R | { error: string })[] = [];
  let failed: { error: string } | null = null;
  for (const write of writes) {
    const answer: R | { error: string } = failed ?? (await save(write));
    if ("error" in answer) failed = { error: answer.error as string };
    answers.push(answer);
  }
  return answers;
}

/** A follower's answer as the labeller should read it, beside its edit's. */
export function followerAnswer<R extends object>(
  own: R | { error: string },
  follower: R | { error: string },
): R | { error: string } {
  return "error" in follower && !("error" in own)
    ? {
        error: `The linked end did not move, so the two are now apart · ${follower.error}`,
      }
    : follower;
}

/** Whether placing `shot`'s landing now takes `next`'s contact with it. */
export function landingTakesContact(
  shot: LinkShot,
  next: NextShot | null | undefined,
  landingOnly: boolean,
): boolean {
  if (landingOnly) return false;
  const link = landingLink(shot, next);
  return link === "filled" || link === "agrees";
}

/**
 * What the court's link toggle does: ends apart go back to reading the contact
 * (`clearLanding`); otherwise it arms or disarms moving the landing alone.
 */
export function landingLinkToggle(
  shot: LinkShot,
  next: NextShot | null | undefined,
  landingOnly: boolean,
): { clearLanding: true } | { landingOnly: boolean } {
  return landingLink(shot, next) === "apart"
    ? { clearLanding: true }
    : { landingOnly: !landingOnly };
}

/** Metres between a stored landing and the next stroke's contact. */
export function landingGapMetres(
  shot: ShotEnds,
  next: ShotEnds,
): number | null {
  const landing = placeOf(shot, "landing");
  const contact = placeOf(next, "contact");
  if (!landing || !contact) return null;
  return Math.hypot(landing.x - contact.x, landing.y - contact.y);
}

/** `shot`'s `end` moved to `place` — or nothing when it is already there. */
function follow(shot: LabelShot, end: End, place: Place): VolleyLinkWrite[] {
  const now = placeOf(shot, end);
  if (now && now.x === place.x && now.y === place.y) return [];
  return [
    {
      shotId: shot.id,
      patch:
        end === "contact"
          ? { contact_x: place.x, contact_y: place.y }
          : { landing_x: place.x, landing_y: place.y },
    },
  ];
}

/**
 * The follower writes the labeller's `patch` to stroke `shotId` asks for.
 *
 * `before` is that stroke before the patch; `point` is its point AFTER the
 * patch (the updated rows). `landingOnly` leaves the next stroke's contact where
 * it is. `always` moves the other end even when the two were already apart:
 * Check match, where the analysis stores a predicted bounce and a measured hit
 * that never agree, and placing either end means both. Empty when nothing
 * follows.
 */
export function volleyLinkWrites({
  point,
  shotId,
  before,
  patch,
  ghosts = true,
  landingOnly = false,
  always = false,
}: {
  point: Pick<LabelPoint, "shots">;
  shotId: string;
  before: ShotEnds & Pick<LabelShot, "stroke"> & SeedRead;
  patch: LabelShotPatch;
  ghosts?: boolean;
  landingOnly?: boolean;
  always?: boolean;
}): VolleyLinkWrite[] {
  const live = liveShotsInOrder(point, ghosts);
  const at = live.findIndex((shot) => shot.id === shotId);
  // Not a live stroke of this point: a tombstone's values link to nothing.
  if (at === -1) return [];
  const shot = live[at];
  const previous = at > 0 ? live[at - 1] : null;
  const next = live[at + 1] ?? null;
  const writes: VolleyLinkWrite[] = [];

  if (previous && linked(previous, shot)) {
    const contact = placeOf(shot, "contact");
    const landing = placeOf(previous, "landing");
    if (touches(patch, "contact")) {
      const was = placeOf(before, "contact");
      // A cleared (or half-set) contact leaves the landing where it is; an
      // empty landing reads the contact without a write; ends already apart
      // stay apart.
      if (contact && landing && (always || !was || samePlace(was, landing))) {
        writes.push(...follow(previous, "landing", contact));
      }
    } else if ("stroke" in patch && !isAirStroke(before.stroke)) {
      if (contact && landing)
        writes.push(...follow(previous, "landing", contact));
      else if (landing) writes.push(...follow(shot, "contact", landing));
    }
  }

  // The stroke became an air stroke and the ball before it is stored out or
  // in the net by the vendor's bounce — the usual case before an overhead,
  // whose lob never bounced, so the bounce the vendor predicted lies past the
  // baseline. That ball was met in the air: its landing goes to the contact
  // and its call to In, as one follower write, and the two are linked from
  // then on. A miss the labeller called stands (`labellerCall`): they said
  // the ball reached nobody.
  if (
    previous &&
    "stroke" in patch &&
    isAirStroke(shot.stroke) &&
    !isAirStroke(before.stroke) &&
    !isServeStroke(previous.stroke) &&
    isMissedResult(previous.result) &&
    !labellerCall(previous) &&
    (previous.hitter === null || previous.hitter !== shot.hitter)
  ) {
    const contact = placeOf(shot, "contact");
    if (contact) {
      writes.push({
        shotId: previous.id,
        patch: {
          landing_x: contact.x,
          landing_y: contact.y,
          result: "in",
          result_called: false,
        },
      });
    }
  }

  if (touches(patch, "landing") && !landingOnly && next && linked(shot, next)) {
    const landing = placeOf(shot, "landing");
    const contact = placeOf(next, "contact");
    const was = placeOf(before, "landing");
    const together =
      !contact || !was || samePlace(was, contact) || vendorBounce(before);
    if (landing && (always || together)) {
      writes.push(...follow(next, "contact", landing));
    }
  }

  return writes;
}
