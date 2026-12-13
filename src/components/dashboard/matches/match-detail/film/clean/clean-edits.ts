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
