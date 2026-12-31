import type { HeatTone } from "./heat-field";
import type { VizDot } from "./viz-model";

/**
 * Every colour the visualization courts are drawn in, on the cards and in the
 * opened chart alike: a hard court, blue on green with white lines. The one
 * place in the product with a court's own colours.
 */

export const APRON_FILL = "#86AC91";
export const COURT_FILL = "#6092CE";
export const LINE_COLOR = "#FFFFFF";
/** The words on a court. */
export const WORD_INK = "#FFFFFF";
/** What marks a place out for a moment: the ring on a chosen shot, the dashed
 *  line to its other end, the dashed edge of a hovered zone. */
export const MARKER_INK = "#FFFFFF";

/** A zone's wash: more shots, more of it (`zoneShade`), so the busiest zone is
 *  the darkest. */
export const ZONE_WASH = "#1F4688";
/** A zone's wash as one solid colour, for a zone that runs off the court: its
 *  shade then means the same behind the baseline as inside it. */
export function zoneFill(shade: number): string {
  return `color-mix(in srgb, ${ZONE_WASH} ${shade * 100}%, ${COURT_FILL})`;
}
/** A ball that went out or into the net, on every chart: nobody's winner. */
export const MISS_FILL = "#C9CBCE";

/** Won, lost, or missed (`MISS_FILL`). */
export function outcomeColor(outcome: VizDot["outcome"]): string {
  if (outcome === "won") return "var(--viz-good)";
  if (outcome === "lost") return "var(--viz-bad)";
  return MISS_FILL;
}

export const HEAT_COLORS: Record<HeatTone, string> = {
  won: "var(--viz-good)",
  even: "var(--viz-opp-light)",
  lost: "var(--viz-bad)",
};
/** How much of its colour each step of the heat map takes, faintest first. */
const HEAT_STRENGTH = [38, 52, 66, 82, 100] as const;

/** How solid each step is: the faintest let the court show through. */
export const HEAT_SOLID = [0.72, 0.82, 0.92, 1, 1] as const;

/** One step of the heat map. */
export function heatFill(tone: HeatTone, step: number): string {
  return `color-mix(in srgb, ${HEAT_COLORS[tone]} ${HEAT_STRENGTH[step]}%, var(--surface-card))`;
}
