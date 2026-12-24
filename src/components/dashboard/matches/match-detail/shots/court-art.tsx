import { cn } from "@/lib/utils";
import { useId, useMemo } from "react";
import {
  CourtBandLabels,
  CourtBandZones,
  COURT_LABEL_OPACITY,
  COURT_SIDE_LABEL_OPACITY,
} from "./viz-bands-overlay";
import { HexLayer } from "./hex-layer";
import { buildHexField } from "./hexagons";
import { courtSpotProps } from "./court-spot";
import {
  ZONES,
  ZONE_NAME,
  type ZoneKey,
  type ZoneStats,
} from "@/lib/data/serve-zones";
import {
  SERVE_COURT,
  SERVE_BACKGROUND_PATH,
  SERVE_COURT_THROUGH_NET,
  SERVE_THROUGH_NET_BACKGROUND_PATH,
  RETURN_COURT,
  RETURN_BACKGROUND_PATH,
  RETURN_DOT_R,
  returnCardBounds,
  returnCardViewBox,
  projectServeMetricDot,
  projectReturnDot,
  netGutterFor,
  zoneCellX,
  zoneShade,
  trianglePointsFor,
  type TriangleKind,
  starPoints,
  FULL_COURT_VERTICAL,
  projectApproachPair,
} from "./court-geometry";
import { laneOf } from "../match-filters/approach";
import type { Hand } from "../match-filters/shot-geometry";
import { isPlacementCut } from "./cut-kinds";
import {
  type Chart,
  type Cut,
  type VizDot,
  type VizBandZones,
} from "./viz-model";
import { nextMarkIndex } from "./viz-mark-roving";

/**
 * The recoloured court SVG for one cut — the wall tile's art and the focused
 * view's court alike (`viz-focused.tsx` reuses this here, not a second copy).
 *
 * Geometry only, drawn straight from `court-geometry.ts`'s constants — those
 * are copied verbatim from the design handoff's own SVG markup (F4, frame
 * P1a: see `.superpowers/sdd/2026-09-19-visualizations-tab-phase-1/
 * design-court-frames.md`), padded inside a green apron rather than the
 * cropped half-courts an earlier plan drew.
 *
 * Serve draws inside the design's `<g transform="translate(260,117)
 * scale(0.85) translate(-260,-125)">`; the two return cuts share the design's
 * landscape full-court frame (`<g rotate(90) …><g scale(1.02) …>`), clipped
 * to the viewBox — `returnPlacement` additionally sets `style="transform:
 * rotate(180deg)"` on the `<svg>` itself, exactly as the design does.
 */

// Exported so `court-tile.tsx` can give the art box the same apron colour
// as its background (Defect 2 fix), rather than introducing a second
// `#86AC91` literal in a file the design-drift checker doesn't allowlist.
export const APRON_FILL = "#86AC91";
// Exported for the fullscreen viewer's court (`viz-fullscreen-court.tsx`),
// which draws the SAME two-tone court in `VIEWER_COURT`'s own frame — sharing
// the constants rather than repeating the literals in a second file the
// design-drift checker would have to allowlist separately.
export const COURT_FILL = "#6092CE";
export const LINE_COLOR = "#FFFFFF";
const DOT_STROKE = "#000";
const DOT_STROKE_W = 0.4;

/**
 * The viewer's own "miss" fill (f4b-report P2b: "`--pt-miss` in the VIEWER is
 * the literal `#C9CBCE`, not `--ink-300` as in-shell") — a grey picked to sit
 * on the viewer's darker, unlit stage rather than on a white card. Declared
 * here, beside the other court literals, so `scripts/check-design-drift.mjs`
 * keeps ONE allowlisted file for the court palette.
 */
export const VIEWER_MISS_FILL = "#C9CBCE";

/** A zone's wash: the court's own blue, darkened. More shots, more of it
 *  (`zoneShade`), so the busiest zone is the darkest. */
export const ZONE_WASH = "#16305C";
/** A hexagon's colour, points lost to points won: the outcome red and green
 *  at the ends, a cool near-white for about even. */
export const HEX_COLORS = [
  "#E51837",
  "#E46B81",
  "#E2E8F0",
  "#92D892",
  "#5DCD54",
] as const;

// Serve marks are 2.54 radius, return marks 2.4 (`RETURN_DOT_R`, imported
// from `court-geometry.ts` — fix round 5: that module's own `RETURN_COURT`
// viewBox clearance and `netGutterFor` need the SAME radius a net-gutter
// mark actually draws at, so it's the one source now rather than a second
// copy here that could silently drift from it).
const SERVE_DOT_R = 2.54;

// G2b: the ace star's fill, regardless of outcome colour (an ace is always
// won, but the star communicates "ace" first — see `ACE_STAR_FILL`'s use
// below, which skips `colorFor` entirely for star dots). Allowlisted in
// `scripts/check-design-drift.mjs` next to this file's other two court
// literals. Exported so `viz-labels.tsx`'s `legendItemsFor` can match the
// legend's Ace glyph to the court's own fill exactly, instead of a second
// `#F8C84F` literal the checker would flag again.
export const ACE_STAR_FILL = "#F8C84F";
// Aces should read as a distinct shape without overpowering nearby dots.
// Shared with the fullscreen court so both views use the same relative scale.
export const ACE_STAR_RADIUS_RATIO = 1.4;
const ACE_STAR_OUTER_R = SERVE_DOT_R * ACE_STAR_RADIUS_RATIO;

export interface CourtMarkInteraction {
  activeId: string | null;
  focusedId: string | null;
  selectedId: string | null;
  rovingId: string | null;
  labelFor: (dot: VizDot) => string;
  onActivate: (
    id: string,
    mark: SVGGElement,
    source: "hover" | "focus",
    focusVisible?: boolean,
  ) => void;
  onDeactivate: (id: string, source: "hover" | "focus") => void;
  onRove: (id: string) => void;
  onSelect: (id: string, mark: SVGGElement) => void;
}

/** Focused Zones inspection: a cell answers hover, and a tap pins it. */
export interface CourtZoneInteraction {
  activeKey: ZoneKey | null;
  onHover: (key: ZoneKey | null, cell: SVGGElement | null) => void;
  onPin: (key: ZoneKey, cell: SVGGElement) => void;
}

function CourtMark({
  dot,
  cut,
  cx,
  cy,
  radius,
  index,
  count,
  interaction,
  triangleKind,
}: {
  dot: VizDot;
  cut: Cut;
  /** Overrides the cut's own triangle orientation — the Approaches frame
   *  draws in unrotated screen space, so its backhands point up ("serve"). */
  triangleKind?: TriangleKind;
  cx: number;
  cy: number;
  radius: number;
  index: number;
  count: number;
  interaction?: CourtMarkInteraction;
}) {
  const color = colorFor(dot.outcome);
  const shape =
    dot.shape === "star" ? (
      <polygon
        points={starPoints(cx, cy, ACE_STAR_OUTER_R)}
        fill={ACE_STAR_FILL}
        stroke={DOT_STROKE}
        strokeWidth={DOT_STROKE_W}
        vectorEffect="non-scaling-stroke"
      />
    ) : dot.shape === "triangle" ? (
      <polygon
        points={trianglePointsFor(
          triangleKind ??
            (cut === "serve"
              ? "serve"
              : isPlacementCut(cut)
                ? "placement"
                : "contact"),
          cx,
          cy,
          radius,
        )}
        fill={color}
        stroke={DOT_STROKE}
        strokeWidth={DOT_STROKE_W}
        vectorEffect="non-scaling-stroke"
      />
    ) : (
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill={color}
        stroke={DOT_STROKE}
        strokeWidth={DOT_STROKE_W}
        vectorEffect="non-scaling-stroke"
      />
    );

  return (
    <g
      data-viz-mark={interaction ? dot.id : undefined}
      role={interaction ? "button" : undefined}
      tabIndex={
        interaction
          ? interaction.rovingId === dot.id ||
            (interaction.rovingId === null && index === 0)
            ? 0
            : -1
          : undefined
      }
      aria-label={interaction?.labelFor(dot)}
      aria-pressed={interaction ? interaction.selectedId === dot.id : undefined}
      // A mark that joins the court (a card switching players, a filter let
      // go) fades in; one already drawn keeps its node, keyed by id.
      className={cn(
        "animate-[fadeIn_var(--duration-hover)_var(--ease-chart)]",
        interaction && "cursor-pointer outline-none",
      )}
      onMouseEnter={
        interaction
          ? (event) =>
              interaction.onActivate(dot.id, event.currentTarget, "hover")
          : undefined
      }
      onMouseLeave={
        interaction
          ? () => interaction.onDeactivate(dot.id, "hover")
          : undefined
      }
      onFocus={
        interaction
          ? (event) =>
              interaction.onActivate(
                dot.id,
                event.currentTarget,
                "focus",
                event.currentTarget.matches(":focus-visible"),
              )
          : undefined
      }
      onBlur={
        interaction
          ? () => interaction.onDeactivate(dot.id, "focus")
          : undefined
      }
      onClick={
        interaction
          ? (event) => {
              event.stopPropagation();
              interaction.onSelect(dot.id, event.currentTarget);
            }
          : undefined
      }
      onKeyDown={
        interaction
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                interaction.onSelect(dot.id, event.currentTarget);
                return;
              }
              const next = nextMarkIndex(index, count, event.key);
              if (next === null) {
                if (
                  event.key.startsWith("Arrow") ||
                  event.key === "Home" ||
                  event.key === "End"
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                }
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              const target = event.currentTarget
                .closest("svg")
                ?.querySelectorAll<SVGGElement>("[data-viz-mark]")[next];
              if (target) {
                interaction.onRove(target.dataset.vizMark!);
                target.focus();
              }
            }
          : undefined
      }
    >
      {interaction?.activeId === dot.id && (
        <circle
          cx={cx}
          cy={cy}
          r={radius + 3}
          fill="none"
          stroke={LINE_COLOR}
          strokeWidth={1.5}
          pointerEvents="none"
        />
      )}
      {interaction?.focusedId === dot.id && (
        <circle
          cx={cx}
          cy={cy}
          r={radius + 5.5}
          fill="none"
          stroke={LINE_COLOR}
          strokeWidth={1.5}
          pointerEvents="none"
        />
      )}
      {shape}
      {interaction && <circle cx={cx} cy={cy} r={9} fill="transparent" />}
    </g>
  );
}

/**
 * The won/lost/neutral colour for a dot's outcome — the one piece this
 * file's `colorFor` and `viz-fullscreen-court.tsx`'s `fillFor` agree on.
 * Each caller supplies its own neutral: a light-card token here, a literal
 * grey in the fullscreen viewer, whose stage is not a white card.
 */
export function outcomeColor(
  outcome: VizDot["outcome"],
  missFill: string,
): string {
  if (outcome === "won") return "var(--viz-good)";
  if (outcome === "lost") return "var(--viz-bad)";
  return missFill;
}

function colorFor(outcome: VizDot["outcome"]): string {
  return outcomeColor(outcome, "var(--ink-300)");
}

/**
 * Fix round 4A: a dot's `atNet` position fact, resolved into the {cx, cy}
 * it actually draws at — `netGutterFor(cut)`'s fixed position when true
 * (falling back to the normal projection on whichever axis the gutter
 * doesn't fix — `cx` for the return frame, `cy` for serve), the normal
 * projection unchanged otherwise. Pulled out once so both frames below
 * resolve position identically rather than each re-deriving the
 * gutter-vs-projection merge.
 */
function atNetPosition(
  atNet: boolean,
  cut: Cut,
  projected: { cx: number; cy: number },
): { cx: number; cy: number } {
  if (!atNet) return projected;
  const gutter = netGutterFor(cut);
  return {
    cx: gutter.cx ?? projected.cx,
    cy: gutter.cy ?? projected.cy,
  };
}

const CUT_NOUN: Record<Cut, string> = {
  serve: "serve placement",
  returnPlacement: "return placement",
  returnContact: "return contact",
  rallyPosition: "rally position",
  rallyPlacement: "rally placement",
  errors: "errors",
  approaches: "approaches",
};

// Heat mode's aria-label reads "Serve placement heat map, 63 serves" — a
// capitalised cut name (this file doesn't import `viz-labels.tsx`'s
// `CUT_LABEL`: that module already imports `ACE_STAR_FILL` from here, and a
// second import back would reopen the circular-import trap that file's own
// doc comment warns about) plus the same noun `VizResult.noun` uses.
const HEAT_CUT_LABEL: Record<Cut, string> = {
  serve: "Serve placement",
  returnPlacement: "Return placement",
  returnContact: "Return contact",
  rallyPosition: "Rally position",
  rallyPlacement: "Rally placement",
  errors: "Errors",
  approaches: "Approaches",
};
const HEAT_NOUN: Record<
  Cut,
  "serves" | "returns" | "shots" | "errors" | "approaches"
> = {
  serve: "serves",
  returnPlacement: "returns",
  returnContact: "returns",
  rallyPosition: "shots",
  rallyPlacement: "shots",
  errors: "errors",
  approaches: "approaches",
};

/** A serve mark that lands past the wall card's zoomed window, pinned ON
 *  the window's edge (in the serve group's own units): the frame cuts it in
 *  half, which reads as "beyond here" rather than as a landing spot. */
function pinToServeWindowEdge(p: { cx: number; cy: number }): {
  cx: number;
  cy: number;
} {
  const edge = SERVE_COURT_THROUGH_NET.edgeGroup;
  return {
    cx: Math.min(Math.max(p.cx, edge.left), edge.right),
    cy: Math.max(p.cy, edge.top),
  };
}

/** The same for the half courts beside it (`returnCardBounds`). */
function pinToReturnWindowEdge(
  kind: "placement" | "contact",
  p: { cx: number; cy: number },
): { cx: number; cy: number } {
  const edge = returnCardBounds(kind);
  return {
    cx: Math.min(Math.max(p.cx, edge.xMin), edge.xMax),
    cy: Math.min(Math.max(p.cy, edge.yMin), edge.yMax),
  };
}

const projectServe = (d: VizDot) =>
  projectServeMetricDot({ lateralM: d.lateralM, depthPastNetM: d.depthM });
const projectReturnPlacement = (d: VizDot) =>
  projectReturnDot("placement", { lateralM: d.lateralM, depthM: d.depthM });
const projectReturnContact = (d: VizDot) =>
  projectReturnDot("contact", { lateralM: d.lateralM, depthM: d.depthM });

/** The opened court's 11px names, a step smaller for a card's court, in the
 *  serve group's own units. */
const SERVE_CARD_LABEL_SIZE = 8.1;

/** The landscape full court's two surface rects (doubles, then singles), in
 *  `RETURN_COURT` units — shared by the return frames and, turned upright,
 *  the Approaches frame. */
function ReturnCourtSurface({ fill }: { fill: string }) {
  return (
    <>
      <rect
        x={RETURN_COURT.farBaselineX}
        y={RETURN_COURT.doublesTop}
        width={RETURN_COURT.nearBaselineX - RETURN_COURT.farBaselineX}
        height={RETURN_COURT.doublesBottom - RETURN_COURT.doublesTop}
        fill={fill}
      />
      <rect
        x={RETURN_COURT.farBaselineX}
        y={RETURN_COURT.singlesTop}
        width={RETURN_COURT.nearBaselineX - RETURN_COURT.farBaselineX}
        height={RETURN_COURT.singlesBottom - RETURN_COURT.singlesTop}
        fill={fill}
      />
    </>
  );
}

/** The landscape full court's lines and net, in `RETURN_COURT` units. */
function ReturnCourtLines() {
  const lines: [number, number, number, number][] = [
    // Doubles and singles sidelines.
    [
      RETURN_COURT.farBaselineX,
      RETURN_COURT.doublesTop,
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.doublesTop,
    ],
    [
      RETURN_COURT.farBaselineX,
      RETURN_COURT.doublesBottom,
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.doublesBottom,
    ],
    [
      RETURN_COURT.farBaselineX,
      RETURN_COURT.singlesTop,
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.singlesTop,
    ],
    [
      RETURN_COURT.farBaselineX,
      RETURN_COURT.singlesBottom,
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.singlesBottom,
    ],
    // Baselines.
    [
      RETURN_COURT.farBaselineX,
      RETURN_COURT.doublesTop,
      RETURN_COURT.farBaselineX,
      RETURN_COURT.doublesBottom,
    ],
    [
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.doublesTop,
      RETURN_COURT.nearBaselineX,
      RETURN_COURT.doublesBottom,
    ],
    // Service lines and the centre service line.
    [
      RETURN_COURT.serviceLineFarX,
      RETURN_COURT.singlesTop,
      RETURN_COURT.serviceLineFarX,
      RETURN_COURT.singlesBottom,
    ],
    [
      RETURN_COURT.serviceLineNearX,
      RETURN_COURT.singlesTop,
      RETURN_COURT.serviceLineNearX,
      RETURN_COURT.singlesBottom,
    ],
    [
      RETURN_COURT.serviceLineFarX,
      RETURN_COURT.centerY,
      RETURN_COURT.serviceLineNearX,
      RETURN_COURT.centerY,
    ],
  ];
  return (
    <g pointerEvents="none">
      {lines.map(([x1, y1, x2, y2]) => (
        <line
          key={`${x1},${y1},${x2},${y2}`}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={LINE_COLOR}
          strokeWidth={RETURN_COURT.lineWidth}
        />
      ))}
      {/* Net. */}
      <line
        x1={RETURN_COURT.netX}
        y1={RETURN_COURT.netTopY}
        x2={RETURN_COURT.netX}
        y2={RETURN_COURT.netBottomY}
        stroke={LINE_COLOR}
        strokeWidth={RETURN_COURT.netStrokeWidth}
      />
    </g>
  );
}

// Apron labels on the Approaches frame (`approach-map-v9.html`): Roboto Mono,
// capitals, in the court's own white — the same ink as the depth bands'
// "DEEP · 0–13 FT" labels beside them, so every word on the green reads as
// one family. The apron is the same green in both themes, so white holds in
// dark mode too. Exported for the opened court (`lightbox-court.tsx`), which
// draws the same words on its own `VIEWER_COURT` apron.
export const APPROACH_LABEL_INK = LINE_COLOR;
export const APPROACH_SIDE_LABEL_SIZE = 7.4;
export const APPROACH_SIDE_LABEL_OPACITY = 0.72;
export const APPROACH_LANE_LABEL_SIZE = 6.8;
export const APPROACH_LANE_LABEL_OPACITY = 0.5;
export const APPROACH_LABEL_TRACKING = 1.05;

/**
 * The words over each hitter's-view third, left to right: the opponent's
 * wing when one hand sides the apron (`true`: their forehand on the left, a
 * right-hander), or the hitter's own sides when none does (`null`).
 */
export function approachLaneText(leftIsForehand: boolean | null) {
  if (leftIsForehand === null)
    return { left: "Left", middle: "Middle", right: "Right" } as const;
  return {
    left: leftIsForehand ? "Their FH" : "Their BH",
    middle: "Middle",
    right: leftIsForehand ? "Their BH" : "Their FH",
  } as const;
}

/**
 * The opponent's hand behind one dot: its own `opponentHand`, else read off
 * a wing worked out from a KNOWN hand (`handAssumed: false`) whose placement
 * sits in an outer third. `null` is an assumed hand; `undefined`, a dot that
 * cannot say (a hand-built dot in the middle third, or one with no meta).
 */
function dotOpponentHand(d: VizDot): Hand | null | undefined {
  const meta = d.meta;
  if (!meta) return undefined;
  if (meta.handAssumed === true) return null;
  if (meta.opponentHand !== undefined) return meta.opponentHand;
  const wing = meta.wing;
  if (meta.handAssumed !== false || !wing || wing === "middle")
    return undefined;
  const lane = laneOf(d.lateralM);
  if (lane === "middle") return undefined;
  return (lane === "left") === (wing === "forehand") ? "right" : "left";
}

/**
 * Which way the apron's thirds are named, read off the dots — for a court
 * over several opponents (the season's), which has no one hand to pass.
 * Every dot from one KNOWN hand: `true` for a right-hander (their forehand
 * is the hitter's left third, `wingOf`), `false` for a left-hander. Dots
 * that do not share one known hand — two hands, any hand assumed — or no
 * dot that says: `null`, and the thirds read "Left · Middle · Right" from
 * the hitter's side. So an empty court names the hitter's sides too.
 */
export function approachLeftLaneSide(dots: VizDot[]): boolean | null {
  let shared: Hand | undefined;
  for (const d of dots) {
    const hand = dotOpponentHand(d);
    if (hand === undefined) continue;
    if (hand === null) return null;
    if (shared !== undefined && shared !== hand) return null;
    shared = hand;
  }
  return shared === undefined ? null : shared === "right";
}

/** Keeps a mark inside the wall card's tighter window, one radius in, so a
 *  wild placement or a deep contact sits on the card's edge rather than off
 *  it (`projectApproachPair` only clamps to the opened view). */
function clampToCard(p: { x: number; y: number }): { x: number; y: number } {
  const vb = FULL_COURT_VERTICAL.cardViewBox;
  const m = RETURN_DOT_R;
  return {
    x: Math.min(Math.max(p.x, vb.minX + m), vb.minX + vb.w - m),
    y: Math.min(Math.max(p.y, vb.minY + m), vb.minY + vb.h - m),
  };
}

/**
 * The Approaches cut: `FULL_COURT_VERTICAL`, the landscape court turned
 * upright with the subject at the bottom, and each dot drawn as a PAIR — its
 * contact (`pair`) in the near half and its placement in the far half, two
 * marks with the same id and nothing joining them. A dot without `pair` draws
 * its placement alone. Marks are drawn in screen space, outside the rotated
 * group, so a backhand triangle keeps its apex up.
 *
 * `labels` is the opened view: the roomier viewBox and, on the apron only,
 * "Placement" above the far baseline, "Contact" below the near one and the
 * opponent's wing over each third (`approachLeftLaneSide`). Without it (the
 * wall card) the viewBox is the tighter `cardViewBox` and no text is drawn.
 */
function ApproachCourtArt({
  dots,
  chart,
  className,
  fill,
  labels,
  ariaLabel,
  markInteraction,
}: {
  dots: VizDot[];
  chart: Chart;
  className?: string;
  fill?: boolean;
  labels?: boolean;
  ariaLabel: string;
  markInteraction?: CourtMarkInteraction;
}) {
  const box = labels
    ? FULL_COURT_VERTICAL.viewBox
    : FULL_COURT_VERTICAL.cardViewBox;
  const laneText = approachLaneText(approachLeftLaneSide(dots));
  const place = labels ? (p: { x: number; y: number }) => p : clampToCard;
  return (
    <svg
      viewBox={`${box.minX} ${box.minY} ${box.w} ${box.h}`}
      data-approach-frame={labels ? "opened" : "card"}
      {...(fill ? { height: "100%" } : {})}
      width="100%"
      preserveAspectRatio="xMidYMid meet"
      role={markInteraction ? "group" : "img"}
      aria-label={ariaLabel}
      className={className}
    >
      <rect
        x={box.minX}
        y={box.minY}
        width={box.w}
        height={box.h}
        fill={APRON_FILL}
      />
      <g transform={FULL_COURT_VERTICAL.groupTransform}>
        <ReturnCourtSurface fill={COURT_FILL} />
        <ReturnCourtLines />
      </g>
      {chart === "scatter" &&
        dots.map((d, index) => {
          const projected = projectApproachPair(d);
          const placement = place(projected.placement);
          const contact = projected.contact ? place(projected.contact) : null;
          return (
            <g key={d.id} data-approach-pair={d.id}>
              {contact && (
                <g data-approach-mark={d.id} data-approach-part="contact">
                  <CourtMark
                    dot={d}
                    cut="approaches"
                    triangleKind="serve"
                    cx={contact.x}
                    cy={contact.y}
                    radius={RETURN_DOT_R}
                    index={index}
                    count={dots.length}
                  />
                </g>
              )}
              {/* Only the placement takes the focused-inspection handlers,
                  so keyboard roving keeps one stop per dot. */}
              <g data-approach-mark={d.id} data-approach-part="placement">
                <CourtMark
                  dot={d}
                  cut="approaches"
                  triangleKind="serve"
                  cx={placement.x}
                  cy={placement.y}
                  radius={RETURN_DOT_R}
                  index={index}
                  count={dots.length}
                  interaction={markInteraction}
                />
              </g>
            </g>
          );
        })}
      {labels && (
        <g
          data-approach-labels=""
          aria-hidden="true"
          fill={APPROACH_LABEL_INK}
          fontFamily="var(--font-mono)"
          letterSpacing={APPROACH_LABEL_TRACKING}
          textAnchor="middle"
          style={{ textTransform: "uppercase" }}
        >
          <text
            x={FULL_COURT_VERTICAL.labels.placement.x}
            y={FULL_COURT_VERTICAL.labels.placement.y}
            fontSize={APPROACH_SIDE_LABEL_SIZE}
            fillOpacity={APPROACH_SIDE_LABEL_OPACITY}
          >
            Placement
          </text>
          <text
            x={FULL_COURT_VERTICAL.labels.contact.x}
            y={FULL_COURT_VERTICAL.labels.contact.y}
            fontSize={APPROACH_SIDE_LABEL_SIZE}
            fillOpacity={APPROACH_SIDE_LABEL_OPACITY}
          >
            Contact
          </text>
          {(["left", "middle", "right"] as const).map((lane) => (
            <text
              key={lane}
              data-approach-lane={lane}
              x={FULL_COURT_VERTICAL.labels.lanes[lane].x}
              y={FULL_COURT_VERTICAL.labels.lanes[lane].y}
              fontSize={APPROACH_LANE_LABEL_SIZE}
              fillOpacity={APPROACH_LANE_LABEL_OPACITY}
            >
              {laneText[lane]}
            </text>
          ))}
        </g>
      )}
    </svg>
  );
}

export function CourtArt({
  cut,
  dots,
  zones,
  bandZones,
  chart = "scatter",
  className,
  fill,
  labels,
  draft = false,
  markInteraction,
  zoneInteraction,
  card = false,
}: {
  cut: Cut;
  dots: VizDot[];
  /**
   * Serve · Zones overlay (Task 5): when present, draws the six service-box
   * cells shaded by each zone's share of serves and skips the dots — the
   * cells ARE the chart, per `computeViz`'s `zoneStats`. Ignored off the
   * serve cut; other cuts use their depth/contact bands.
   */
  zones?: Record<ZoneKey, ZoneStats>;
  bandZones?: VizBandZones | null;
  /**
   * `"heat"` draws the hexagons (`hexagons.ts`) instead of the
   * outcome-coloured marks, off the SAME `dots` every other chart draws.
   */
  chart?: Chart;
  className?: string;
  /**
   * "Fill the box" sizing — `width:100%; height:100%` with no presentation
   * `width` attribute, so the svg fills whatever fixed-aspect-ratio box a
   * caller gives it (the wall tile's uniform art box) instead of sizing off
   * its own intrinsic viewBox aspect ratio. `preserveAspectRatio` still
   * letterboxes the court inside that box.
   */
  fill?: boolean;
  /**
   * Names each zone, in the opened court's own labels: on a serve court the
   * zone inside its cell, elsewhere the band beside the court.
   */
  labels?: boolean;
  /**
   * G4: the "Create view" draft prompt — `dots` is already emptied by the
   * caller (`viz-focused.tsx`), but the default aria-label would still read
   * "… court, 0 points shown" off that empty array, which reads as "no data
   * yet found" rather than "nothing chosen yet". This only swaps the
   * announced label to reflect the actual state.
   */
  draft?: boolean;
  /** Focused scatter inspection. Preview courts omit it and remain static. */
  markInteraction?: CourtMarkInteraction;
  /** The same for the Zones chart. */
  zoneInteraction?: CourtZoneInteraction;
  /**
   * The wall card's window (`CARD_ART`): every half court at one depth, its
   * baseline and net level with the cards beside it, a mark past the window's
   * edge pinned on the edge. Its zones and hexagons say what they hold when
   * pointed at (`courtSpotProps`).
   */
  card?: boolean;
}) {
  const clipId = useId();
  const showHeat = chart === "heat";
  const showZones = chart === "zones" && cut === "serve" && zones != null;
  const maxZonePct = zones
    ? Math.max(...ZONES.map((z) => zones[z.key].pct))
    : 0;
  const dotNoun =
    cut === "errors"
      ? "error"
      : cut === "rallyPosition" || cut === "rallyPlacement"
        ? "shot"
        : "point";
  const ariaLabel = draft
    ? "Empty court — pick what to plot"
    : showHeat
      ? `${HEAT_CUT_LABEL[cut]} heat map, ${dots.length} ${HEAT_NOUN[cut]}`
      : chart === "zones" && cut !== "serve"
        ? `${CUT_NOUN[cut]} by ${bandZones?.kind ?? (isPlacementCut(cut) ? "depth" : "contact")} bands${bandZones ? "" : " — no bands selected"}`
        : showZones
          ? "Serve placement by zone: six service-box zones shaded by serve frequency"
          : `${CUT_NOUN[cut]} court, ${dots.length} ${dotNoun}${dots.length === 1 ? "" : "s"} shown`;
  // Approaches draws its own frame below, whatever the chart.
  const hexField = useMemo(
    () =>
      showHeat && cut !== "approaches"
        ? buildHexField(
            cut,
            dots,
            "card",
            cut === "serve"
              ? projectServe
              : isPlacementCut(cut)
                ? projectReturnPlacement
                : projectReturnContact,
          )
        : null,
    [showHeat, cut, dots],
  );

  if (cut === "serve") {
    const serveBox = card
      ? SERVE_COURT_THROUGH_NET.viewBox
      : SERVE_COURT.viewBox;
    const backgroundPath = card
      ? SERVE_THROUGH_NET_BACKGROUND_PATH
      : SERVE_BACKGROUND_PATH;
    // How far down the court surface and its sidelines run: the net on the
    // half court, the crop past the near service line through the net.
    const courtBottomY = card
      ? SERVE_COURT_THROUGH_NET.cropY
      : SERVE_COURT.netY;
    return (
      <svg
        viewBox={`${serveBox.minX} ${serveBox.minY} ${serveBox.w} ${serveBox.h}`}
        data-court-card={card ? "" : undefined}
        {...(fill ? { height: "100%" } : {})}
        width="100%"
        preserveAspectRatio="xMidYMid meet"
        role={markInteraction || zoneInteraction ? "group" : "img"}
        aria-label={ariaLabel}
        className={className}
      >
        <path d={backgroundPath} fill={APRON_FILL} />
        <clipPath id={clipId}>
          <path d={backgroundPath} />
        </clipPath>
        {/* Clipped to the background path — the heat filter's own margin
            (`heatFilterRegionFor`) would otherwise bleed past the rounded
            corners `SERVE_BACKGROUND_PATH` cuts into the frame. */}
        <g clipPath={`url(#${clipId})`}>
          <g transform={SERVE_COURT.groupTransform}>
            <rect
              x={SERVE_COURT.doublesLeft}
              y={SERVE_COURT.baselineY}
              width={SERVE_COURT.doublesRight - SERVE_COURT.doublesLeft}
              height={courtBottomY - SERVE_COURT.baselineY}
              fill={COURT_FILL}
            />
            <rect
              x={SERVE_COURT.singlesLeft}
              y={SERVE_COURT.baselineY}
              width={SERVE_COURT.singlesRight - SERVE_COURT.singlesLeft}
              height={courtBottomY - SERVE_COURT.baselineY}
              fill={COURT_FILL}
            />

            {/* Zone cells span the service line down to the net, same as the
              service boxes: the court's own blue, darker for more serves. */}
            {showZones &&
              zones &&
              ZONES.map((z, i) => {
                const zs = zones[z.key];
                const cell = zoneCellX(i);
                const cellCx = (cell.x1 + cell.x2) / 2;
                // A serve zone is read against its own court, as it is on
                // the opened one and in Statistics.
                const side = z.key.startsWith("ad-") ? "ad" : "deuce";
                const court = ZONES.filter((other) =>
                  other.key.startsWith(`${side}-`),
                ).map((other) => zones[other.key]);
                return (
                  <g
                    key={z.key}
                    data-serve-zone={z.key}
                    {...(zoneInteraction
                      ? {
                          role: "img",
                          "aria-label": `${ZONE_NAME[z.key]}: ${zs.count} serves, ${zs.winPct}% points won`,
                          onMouseEnter: (
                            event: React.MouseEvent<SVGGElement>,
                          ) =>
                            zoneInteraction.onHover(z.key, event.currentTarget),
                          onMouseLeave: () =>
                            zoneInteraction.onHover(null, null),
                          onClick: (event: React.MouseEvent<SVGGElement>) =>
                            zoneInteraction.onPin(z.key, event.currentTarget),
                        }
                      : {})}
                  >
                    <rect
                      {...(card && zs.count > 0
                        ? courtSpotProps({
                            title: ZONE_NAME[z.key],
                            count: zs.count,
                            won: zs.won + zs.ace,
                            average: {
                              name:
                                side === "ad"
                                  ? "Ad court average"
                                  : "Deuce court average",
                              count: court.reduce((n, c) => n + c.count, 0),
                              won: court.reduce((n, c) => n + c.won + c.ace, 0),
                            },
                          })
                        : {})}
                      x={cell.x1}
                      y={SERVE_COURT.zoneTop}
                      width={cell.x2 - cell.x1}
                      height={SERVE_COURT.zoneBottom - SERVE_COURT.zoneTop}
                      fill={ZONE_WASH}
                      fillOpacity={zoneShade(zs.pct, maxZonePct)}
                      stroke={LINE_COLOR}
                      strokeOpacity={
                        zoneInteraction?.activeKey === z.key ? 1 : 0.5
                      }
                      strokeWidth={1}
                    />
                    {labels && (
                      <g
                        textAnchor="middle"
                        fill={LINE_COLOR}
                        fontFamily="var(--font-mono)"
                        fontSize={SERVE_CARD_LABEL_SIZE}
                        letterSpacing={0.8}
                        pointerEvents="none"
                      >
                        <text
                          x={cellCx}
                          y={SERVE_COURT.serviceLineY - 4.5}
                          fillOpacity={COURT_LABEL_OPACITY}
                        >
                          {z.label.toUpperCase()}
                        </text>
                        {/* Each court's name over its middle zone. */}
                        {(i === 1 || i === 4) && (
                          <text
                            x={cellCx}
                            y={SERVE_COURT.baselineY - 9}
                            fillOpacity={COURT_SIDE_LABEL_OPACITY}
                          >
                            {side === "ad" ? "AD COURT" : "DEUCE COURT"}
                          </text>
                        )}
                      </g>
                    )}
                  </g>
                );
              })}

            {/* Deaf to the pointer, as every court line is: a line crossing a
              zone would otherwise drop its label. */}
            <g pointerEvents="none">
              <line
                x1={SERVE_COURT.doublesLeft}
                y1={SERVE_COURT.baselineY}
                x2={SERVE_COURT.doublesRight}
                y2={SERVE_COURT.baselineY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
                // Square caps fill the two corners the butt-ended sidelines
                // leave open (see lightbox-court.tsx's CourtLines).
                strokeLinecap="square"
              />
              <line
                x1={SERVE_COURT.doublesLeft}
                y1={SERVE_COURT.baselineY}
                x2={SERVE_COURT.doublesLeft}
                y2={courtBottomY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              <line
                x1={SERVE_COURT.doublesRight}
                y1={SERVE_COURT.baselineY}
                x2={SERVE_COURT.doublesRight}
                y2={courtBottomY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              <line
                x1={SERVE_COURT.singlesLeft}
                y1={SERVE_COURT.baselineY}
                x2={SERVE_COURT.singlesLeft}
                y2={courtBottomY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              <line
                x1={SERVE_COURT.singlesRight}
                y1={SERVE_COURT.baselineY}
                x2={SERVE_COURT.singlesRight}
                y2={courtBottomY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              {/* Service line. */}
              <line
                x1={SERVE_COURT.singlesLeft}
                y1={SERVE_COURT.serviceLineY}
                x2={SERVE_COURT.singlesRight}
                y2={SERVE_COURT.serviceLineY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              {/* Centre service line — splits the two service boxes, service
              line down to the net. */}
              <line
                x1={SERVE_COURT.centerX}
                y1={SERVE_COURT.serviceLineY}
                x2={SERVE_COURT.centerX}
                y2={SERVE_COURT.netY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              {/* Centre mark on the baseline. */}
              <line
                x1={SERVE_COURT.centerX}
                y1={SERVE_COURT.centerMarkTopY}
                x2={SERVE_COURT.centerX}
                y2={SERVE_COURT.centerMarkBottomY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.lineWidth}
              />
              {/* Through the net: the near service boxes — the near service
              line and the centre service line down to it from the net. The
              sidelines above already run on to the crop. */}
              {card && (
                <>
                  <line
                    x1={SERVE_COURT.singlesLeft}
                    y1={SERVE_COURT_THROUGH_NET.nearServiceLineY}
                    x2={SERVE_COURT.singlesRight}
                    y2={SERVE_COURT_THROUGH_NET.nearServiceLineY}
                    stroke={LINE_COLOR}
                    strokeWidth={SERVE_COURT.lineWidth}
                  />
                  <line
                    x1={SERVE_COURT.centerX}
                    y1={SERVE_COURT.netY}
                    x2={SERVE_COURT.centerX}
                    y2={SERVE_COURT_THROUGH_NET.nearServiceLineY}
                    stroke={LINE_COLOR}
                    strokeWidth={SERVE_COURT.lineWidth}
                  />
                </>
              )}
              {/* Net — the bottom of the half-court frame (the middle of the
              through-net one), extending past the doubles sidelines as a
              physical net does. */}
              <line
                x1={SERVE_COURT.netLineLeft}
                y1={SERVE_COURT.netY}
                x2={SERVE_COURT.netLineRight}
                y2={SERVE_COURT.netY}
                stroke={LINE_COLOR}
                strokeWidth={SERVE_COURT.netStrokeWidth}
              />
            </g>

            {hexField !== null && <HexLayer field={hexField} />}

            {!showHeat &&
              !showZones &&
              dots.map((d, index) => {
                const projected = projectServeMetricDot({
                  lateralM: d.lateralM,
                  depthPastNetM: d.depthM,
                });
                // Fix round 4A: a net serve is pinned to the net gutter
                // (its lateral position, the net's own fixed depth), never
                // its real (hitter's-own-side) landing spot — POSITION only
                // (`atNet`); it draws through the SAME glyph path below
                // every other dot uses (an ordinary miss-coloured circle —
                // an ace is always "in", so `d.shape` is never "star" here).
                const placed = atNetPosition(d.atNet, "serve", projected);
                // The card's zoomed window (`SERVE_COURT_THROUGH_NET`) cuts
                // off part of the back court: a mark beyond its edge is
                // pinned on the edge, half cut by the frame, never dropped
                // off the card.
                const { cx, cy } = card ? pinToServeWindowEdge(placed) : placed;
                const mark = (
                  <CourtMark
                    key={d.id}
                    dot={d}
                    cut={cut}
                    cx={cx}
                    cy={cy}
                    radius={SERVE_DOT_R}
                    index={index}
                    count={dots.length}
                    interaction={markInteraction}
                  />
                );
                if (cx === placed.cx && cy === placed.cy) return mark;
                // Pinned: the offset back to its true spot travels with it,
                // so a reader of the pinned
                // mark can find where the lightbox draws it.
                return (
                  <g
                    key={d.id}
                    data-viz-pinned=""
                    data-viz-pinned-dx={placed.cx - cx}
                    data-viz-pinned-dy={placed.cy - cy}
                  >
                    {mark}
                  </g>
                );
              })}
          </g>
        </g>
      </svg>
    );
  }

  if (cut === "approaches")
    return (
      <ApproachCourtArt
        dots={dots}
        chart={chart}
        className={className}
        fill={fill}
        labels={labels}
        ariaLabel={ariaLabel}
        markInteraction={markInteraction}
      />
    );

  // Return cuts — one shared landscape full-court frame. `returnPlacement`
  // sets the design's own `rotate(180deg)` on the svg; `returnContact` does
  // not. `projectReturnDot` accounts for that extra flip in the lateral
  // sign it uses for each kind — see its own doc comment.
  const kind = isPlacementCut(cut) ? "placement" : "contact";
  const view = card ? returnCardViewBox(kind) : RETURN_COURT.viewBox;
  return (
    <svg
      viewBox={`${view.minX} ${view.minY} ${view.w} ${view.h}`}
      data-court-card={card ? "" : undefined}
      {...(fill ? { height: "100%" } : {})}
      width="100%"
      preserveAspectRatio="xMidYMid meet"
      role={markInteraction ? "group" : "img"}
      aria-label={ariaLabel}
      className={className}
      style={kind === "placement" ? { transform: "rotate(180deg)" } : undefined}
    >
      <path d={RETURN_BACKGROUND_PATH} fill={APRON_FILL} />
      <clipPath id={clipId}>
        <path d={RETURN_BACKGROUND_PATH} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <g transform={RETURN_COURT.outerGroupTransform}>
          <g transform={RETURN_COURT.innerGroupTransform}>
            <ReturnCourtSurface fill={COURT_FILL} />
            {chart === "zones" && !draft && bandZones && (
              <CourtBandZones zones={bandZones} spots={card} />
            )}
            <ReturnCourtLines />
            {chart === "zones" && !draft && bandZones && labels && (
              <CourtBandLabels zones={bandZones} />
            )}

            {hexField !== null && <HexLayer field={hexField} />}

            {chart === "scatter" &&
              dots.map((d, index) => {
                const projected = projectReturnDot(kind, {
                  lateralM: d.lateralM ?? 0,
                  depthM: d.depthM ?? 0,
                });
                // Fix round 4A: a netted return is pinned to the net gutter
                // (its lateral position, a fixed depth just past the net on
                // the hitter's side), never its real (hitter's-own-side)
                // landing — only `returnPlacement` dots ever set `atNet`.
                // POSITION only: it draws through the same forehand-circle/
                // backhand-triangle glyph path every other dot uses.
                const placed = atNetPosition(d.atNet, cut, projected);
                const { cx, cy } = card
                  ? pinToReturnWindowEdge(kind, placed)
                  : placed;
                return (
                  <CourtMark
                    key={d.id}
                    dot={d}
                    cut={cut}
                    cx={cx}
                    cy={cy}
                    radius={RETURN_DOT_R}
                    index={index}
                    count={dots.length}
                    interaction={markInteraction}
                  />
                );
              })}
          </g>
        </g>
      </g>
      {chart === "zones" && !draft && !bandZones && labels && (
        <text
          x={RETURN_COURT.viewBox.minX + RETURN_COURT.viewBox.w / 2}
          y={RETURN_COURT.viewBox.minY + RETURN_COURT.viewBox.h / 2}
          transform={
            kind === "placement"
              ? `rotate(180 ${RETURN_COURT.viewBox.minX + RETURN_COURT.viewBox.w / 2} ${RETURN_COURT.viewBox.minY + RETURN_COURT.viewBox.h / 2})`
              : undefined
          }
          textAnchor="middle"
          fill={LINE_COLOR}
          fontFamily="var(--font-sans)"
          fontSize={10}
        >
          {kind === "placement"
            ? "No depth bands selected"
            : "No contact bands selected"}
        </text>
      )}
    </svg>
  );
}
