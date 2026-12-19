/**
 * Clean match (prototype): the court card's readings of a shot in clean mode
 * — its call, direction and depth, read off its positions, never typed. The
 * edits themselves are the label console's (`use-clean-session.ts`).
 *
 * Pure, no I/O, safe on the client.
 */

import type { MatchShot } from "@/lib/data/match-points-server";

import { NET_Y_M } from "../film-court";

export type CleanCall = "In" | "Out" | "Net";

/** A position on the court, database frame (metres; x across, y 0–23.77). */
export interface CourtPoint {
  x: number;
  y: number;
}

const isServe = (stroke: string | null | undefined) =>
  stroke === "First Serve" || stroke === "Second Serve";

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
  if (isServe(shot.shotType)) {
    return across < 1.4 ? "T" : across > 2.9 ? "Wide" : "Body";
  }
  if (across < 1.2) return "Middle";
  if (shot.contactX == null || Math.abs(shot.contactX) < 1.2) return "Angled";
  return Math.sign(shot.contactX) === Math.sign(shot.landingX)
    ? "Down the line"
    : "Cross court";
}

/** How deep it landed, from the net. */
export function shotDepth(shot: MatchShot): string | null {
  if (shot.landingY == null) return null;
  const fromNet = Math.abs(shot.landingY - NET_Y_M);
  if (isServe(shot.shotType)) return fromNet <= 6.4 ? "In the box" : "Long";
  return fromNet < 6.4 ? "Short" : fromNet < 9.4 ? "Mid" : "Deep";
}

/**
 * Which end of the court the shot's hitter stands at, as the court is drawn:
 * true for the top half. Read off where the shot was hit; with no hit placed
 * yet, off the same player's other hits in the point, else off the other
 * player's (they stand across the net). Null when the point places nobody.
 *
 * `topOf` says whether a database position draws in the top half
 * (`toCourtPercent`'s y under 50).
 */
export function hitterAtTop(
  shot: Pick<MatchShot, "id" | "isPlayer1" | "contactX" | "contactY">,
  pointShots: readonly Pick<
    MatchShot,
    "id" | "isPlayer1" | "contactX" | "contactY"
  >[],
  topOf: (x: number, y: number) => boolean,
): boolean | null {
  const top = (s: Pick<MatchShot, "contactX" | "contactY">) =>
    s.contactX == null || s.contactY == null
      ? null
      : topOf(s.contactX, s.contactY);
  const own = top(shot);
  if (own !== null) return own;
  let same = 0;
  let across = 0;
  for (const other of pointShots) {
    if (other.id === shot.id) continue;
    const at = top(other);
    if (at === null) continue;
    // The other player's hit at the top puts this hitter at the bottom.
    const votesTop = other.isPlayer1 === shot.isPlayer1 ? at : !at;
    if (votesTop) same += 1;
    else across += 1;
  }
  return same === across ? null : same > across;
}

/**
 * What a click on the court places: the hit on the hitter's own half, the
 * landing on the other, since that is where each can be. `flip` (Shift) asks
 * for the other one: a ball into the net comes down on the hitter's side.
 * With the hitter's end unknown, `fallback`.
 */
export function courtClickEnd(
  clickedTop: boolean,
  hitterTop: boolean | null,
  flip: boolean,
  fallback: "contact" | "landing",
): "contact" | "landing" {
  if (hitterTop === null) return fallback;
  const own = clickedTop === hitterTop;
  return own !== flip ? "contact" : "landing";
}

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
