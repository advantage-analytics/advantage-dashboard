/**
 * Which match points stand behind the marks on an opened card — the
 * lightbox's Points list, its "matched / total" count and "Watch these N
 * points". Pure; it only reads `VizDot`s `computeViz` already produced.
 *
 * A mark is a shot, not a point: a return card can draw two marks for one
 * point, and a FIRST serve that went out is a fault, not a point — the rally
 * carries on with the second serve (canvas S07: "A fault isn't a point, so
 * there is no clip"). A missed SECOND serve is a double fault, which ends
 * the point, so it is one. The list is the distinct `meta.pointId`s of the
 * marks, in match order, leaving out first-serve marks that missed.
 */

import type { MatchPoint } from "@/lib/data/match-points-server";
import {
  isFirstServeShotType,
  type Cut,
  type VizMark,
  type VizResult,
} from "./viz-model";

/**
 * The mark stands for a point you could play: anything but a missed first
 * serve. A missed second serve is a double fault, and that is a point.
 */
export function markIsPoint(cut: Cut, dot: VizMark): boolean {
  if (cut !== "serve" || dot.outcome !== "miss") return true;
  return !isFirstServeShotType(dot.meta?.shotType);
}

/**
 * Every mark a result stands for: the drawn dots, then the Approaches cut's
 * counted approaches with no landing (`VizResult.undrawn`), which a list
 * names though the court cannot draw them. Every other cut: its dots.
 */
export function resultMarks(result: VizResult): VizMark[] {
  return result.undrawn?.length
    ? [...result.dots, ...result.undrawn]
    : result.dots;
}

/**
 * The points behind `dots`, distinct and in the match's own order (the
 * order `points` holds them in). A dot without a `pointId` is skipped.
 */
export function pointsBehind(
  cut: Cut,
  dots: readonly VizMark[],
  points: readonly MatchPoint[],
): MatchPoint[] {
  const ids = new Set<string>();
  for (const dot of dots) {
    const id = dot.meta?.pointId;
    if (id && markIsPoint(cut, dot)) ids.add(id);
  }
  return points.filter((p) => ids.has(p.id));
}

/** A point with a clip in the match video. */
export function isPlayable(point: MatchPoint): boolean {
  return point.videoTime !== null && Number.isFinite(point.videoTime);
}

/**
 * The lightbox legend's one choice (canvas S06/S07): Won · Lost · Out · Ace.
 * It narrows the drawn marks by the outcome fields `computeViz` already set —
 * no new data. Won includes aces (an ace is a point won); Out is a miss, in
 * the net or past a line.
 */
export type LegendPick = "won" | "lost" | "out" | "ace";

export const LEGEND_PICKS: { key: LegendPick; label: string }[] = [
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
  { key: "out", label: "Out" },
  { key: "ace", label: "Ace" },
];

export function dotMatchesPick(dot: VizMark, pick: LegendPick): boolean {
  if (pick === "ace") return dot.shape === "star";
  if (pick === "out") return dot.outcome === "miss";
  return dot.outcome === pick;
}

/**
 * The legend's other choice: the stroke a mark's SHAPE says (`VizDot.shape`).
 * A backhand draws as a triangle; every other stroke is a circle, the same
 * reading the legend's own words give ("Forehand", or "Forehand, serve or
 * other" on Errors). It narrows beside the outcome pick, never instead of it.
 */
export type StrokePick = "forehand" | "backhand";

export function dotMatchesStroke(dot: VizMark, pick: StrokePick): boolean {
  return pick === "backhand"
    ? dot.shape === "triangle"
    : dot.shape === "circle";
}

/** How many marks each stroke key would keep. */
export function strokeCounts(
  dots: readonly VizMark[],
): Record<StrokePick, number> {
  const backhand = dots.filter((d) => dotMatchesStroke(d, "backhand")).length;
  const forehand = dots.filter((d) => dotMatchesStroke(d, "forehand")).length;
  return { forehand, backhand };
}

/** How many marks each legend key would keep. */
export function legendCounts(
  dots: readonly VizMark[],
): Record<LegendPick, number> {
  const counts: Record<LegendPick, number> = {
    won: 0,
    lost: 0,
    out: 0,
    ace: 0,
  };
  for (const dot of dots)
    for (const { key } of LEGEND_PICKS)
      if (dotMatchesPick(dot, key)) counts[key]++;
  return counts;
}
