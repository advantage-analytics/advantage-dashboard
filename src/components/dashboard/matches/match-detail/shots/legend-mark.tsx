import { cn } from "@/lib/utils";
import { starPoints, trianglePointsFor } from "./court-geometry";
import type { LegendItem } from "./viz-labels";

// The ace remains distinct without dominating the 8px ordinary legend keys.
const LEGEND_GLYPH_R = 3.6;
// Forehand/Backhand's ring: 1px stroke, so a smaller radius keeps its outer
// edge (3.3 + 0.5) on the filled dots' own (3.6 + 0.2) instead of spilling
// past the 8px box, where the clip flattened it into a rounded square.
const LEGEND_RING_R = 3.3;
const LEGEND_TRIANGLE_SIZE = 2.2;
const LEGEND_STAR_OUTER_R = 4.2;
/** Inter's capital height, as a share of its size (1490 / 2048 units). */
const INTER_CAP_HEIGHT = 0.727;

/**
 * Points re-centred on their box. The court's triangle and star sit on their
 * centroid, which puts their ink high (an apex up, a flat base or two short
 * points down): in a legend that reads as the key floating above the dots
 * and the text's middle. Shifting by the box's own offset centres the ink.
 */
function boxCentered(points: string, cy: number): string {
  const pairs = points.split(" ").map((p) => p.split(",").map(Number));
  const ys = pairs.map(([, y]) => y);
  const dy = cy - (Math.min(...ys) + Math.max(...ys)) / 2;
  return pairs.map(([x, y]) => `${x},${y + dy}`).join(" ");
}

/**
 * One legend key — circle, triangle or star, reusing `court-art.tsx`'s own
 * point maths (`trianglePointsFor`/`starPoints`) so a glyph here is drawn
 * exactly the way the court draws it, not a hand-rolled near-miss.
 * `item.outline` (Forehand/Backhand) skips the fill and draws a neutral ink
 * stroke instead of the court's 0.4px black hairline — these encode STROKE,
 * not an outcome colour, so they shouldn't look like a fourth outcome dot.
 */
export function LegendMark({
  item,
  glyphOnly = false,
}: {
  item: LegendItem;
  /** Just the glyph — a caller that sets its own label beside it. */
  glyphOnly?: boolean;
}) {
  const fill = item.outline ? "none" : item.color;
  const stroke = item.outline ? item.color : "#000";
  const strokeWidth = item.outline ? 1 : 0.4;
  const isStar = item.glyph === "star";
  const glyphSize = isStar ? 10 : 8;
  const glyphCenter = glyphSize / 2;
  return (
    // Baseline-aligned, then lifted to the cap height's middle: a label's
    // capital and its count's digits are what the eye centres a key on, and
    // the line box's middle sits lower than them (the descender space), so
    // an `items-center` mark read as dropped below its word. A flex item svg
    // takes its bottom edge as its baseline; the transform moves its centre
    // from `glyphSize / 2` above the baseline to half Inter's cap height
    // (0.727em) above it, at whatever size the text is set.
    // With its own label the key sets the label's size on itself, so the
    // glyph's `em` is the label's and not the surrounding text's.
    <span
      className={cn(
        "inline-flex items-baseline gap-[6px]",
        !glyphOnly && "text-micro",
      )}
    >
      <svg
        aria-hidden="true"
        width={glyphSize}
        height={glyphSize}
        viewBox={`0 0 ${glyphSize} ${glyphSize}`}
        className="shrink-0"
        style={{
          transform: `translateY(calc(${glyphCenter}px - ${INTER_CAP_HEIGHT / 2}em))`,
        }}
      >
        {item.glyph === "circle" && (
          <circle
            cx={glyphCenter}
            cy={glyphCenter}
            r={item.outline ? LEGEND_RING_R : LEGEND_GLYPH_R}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
          />
        )}
        {item.glyph === "triangle" && (
          <polygon
            points={boxCentered(
              trianglePointsFor(
                "serve",
                glyphCenter,
                glyphCenter,
                LEGEND_TRIANGLE_SIZE,
              ),
              glyphCenter,
            )}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
          />
        )}
        {item.glyph === "star" && (
          <polygon
            points={boxCentered(
              starPoints(glyphCenter, glyphCenter, LEGEND_STAR_OUTER_R),
              glyphCenter,
            )}
            fill={item.color}
            stroke="#000"
            strokeWidth={0.4}
          />
        )}
      </svg>
      {!glyphOnly && (
        <span style={{ color: "var(--ink-600)" }}>{item.label}</span>
      )}
    </span>
  );
}

// G3b (P2i): the heat chart's legend — a micro "Fewer" caption, four 22x8
// swatches drawn as one joined pill (no gap between them, rounded only at
// the outer ends via the wrapping span's own `overflow-hidden` pill), then
// micro "More" — replacing the outcome legend entirely (`legendItemsFor`
// returns exactly this one item for `chart === "heat"`).
const HEAT_RAMP_SWATCH_W = 22;
const HEAT_RAMP_SWATCH_H = 8;

/**
 * The four heatmap swatches alone (`var(--viz-heatmap-0..3)`), with no
 * wrapping caption or pill — `viz-fullscreen.tsx`'s `DarkLegend` renders the
 * same ramp on its own dark chrome and imports this rather than keeping a
 * second copy of the swatch loop.
 */
export function HeatRampSwatches() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          style={{
            width: HEAT_RAMP_SWATCH_W,
            height: HEAT_RAMP_SWATCH_H,
            backgroundColor: `var(--viz-heatmap-${i})`,
          }}
        />
      ))}
    </>
  );
}

export function HeatRampLegend() {
  return (
    <span className="inline-flex items-center gap-[6px]">
      <span className="text-micro" style={{ color: "var(--ink-600)" }}>
        Fewer
      </span>
      <span
        className="inline-flex shrink-0 overflow-hidden"
        style={{ borderRadius: "var(--radius-pill)" }}
        aria-hidden="true"
      >
        <HeatRampSwatches />
      </span>
      <span className="text-micro" style={{ color: "var(--ink-600)" }}>
        More
      </span>
    </span>
  );
}
