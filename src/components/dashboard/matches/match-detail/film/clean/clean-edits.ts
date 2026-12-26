/**
 * Clean match (prototype): the court card's readings of a shot in clean mode
 * — its call, direction and depth, read off its positions, never typed. The
 * edits themselves are the label console's (`use-clean-session.ts`).
 *
 * Pure, no I/O, safe on the client.
 */

import type { MatchShot } from "@/lib/data/match-points-server";

import { isServeShotType } from "@/lib/data/serve-return-shots";

export type CleanCall = "In" | "Out" | "Net";

/** A position on the court, database frame (metres; x across, y 0–23.77). */
export interface CourtPoint {
  x: number;
  y: number;
}

/** The shot's call, whatever the vendor's casing; null when it has none. */
export function cleanCallOf(result: string | null): CleanCall | null {
  const r = result?.trim().toLowerCase();
  if (r === "in") return "In";
  if (r === "out") return "Out";
  if (r === "net") return "Net";
  return null;
}

/** Where the ball went, read from its positions. */
export function shotDirection(shot: MatchShot): string | null {
  if (shot.landingX == null || shot.landingY == null) return null;
  const across = Math.abs(shot.landingX);
  if (isServeShotType(shot.shotType)) {
    return across < 1.4 ? "T" : across > 2.9 ? "Wide" : "Body";
  }
  if (across < 1.2) return "Middle";
  if (shot.contactX == null || Math.abs(shot.contactX) < 1.2) return "Angled";
  return Math.sign(shot.contactX) === Math.sign(shot.landingX)
    ? "Down the line"
    : "Cross court";
}

/**
 * What a click on the court places: the hit on the hitter's own half, the
 * landing on the other, since that is where each can be. `flip` (Shift) asks
 * for the other one: a ball into the net comes down on the hitter's side.
 * With the hitter's end unknown, `fallback`, and Shift the other of the two.
 */
export function courtClickEnd(
  clickedTop: boolean,
  hitterTop: boolean | null,
  flip: boolean,
  fallback: "contact" | "landing",
): "contact" | "landing" {
  if (hitterTop === null) return flip ? otherEnd(fallback) : fallback;
  const own = clickedTop === hitterTop;
  return own !== flip ? "contact" : "landing";
}

export const otherEnd = (end: "contact" | "landing") =>
  end === "contact" ? ("landing" as const) : ("contact" as const);

/**
 * What making a shot a serve also writes, in cleaning: the serve is the
 * server's. A shot added after a first serve is given to the other player
 * (a rally alternates), so making it the second serve would leave it the
 * receiver's and the console would ask about a "Serve by the receiver".
 * Empty for any other stroke, and for a serve already the server's.
 */
export function serveHitterPatch(
  stroke: string | null | undefined,
  hitter: "p1" | "p2" | null,
  server: "p1" | "p2" | null,
): { hitter?: "p1" | "p2" } {
  const serve = stroke === "first_serve" || stroke === "second_serve";
  return serve && server !== null && hitter !== server
    ? { hitter: server }
    : {};
}
