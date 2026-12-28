/**
 * Court geometry for the redesign's two frames — pulled out into a pure
 * module (no React/SVG) so `tests/court-geometry.spec.ts` can import it
 * directly, and so `court-art.tsx` has one source of truth for every
 * coordinate it draws.
 *
 * Ground truth is the design handoff's own SVG markup, copied verbatim into
 * `.superpowers/sdd/2026-09-19-visualizations-tab-phase-1/design-court-frames.md`
 * (F4, frame P1a). Every constant below is a number from that file, not a
 * derived/rounded approximation — `court-art.tsx` draws rects/lines straight
 * off these constants so the two can never drift apart.
 */

import type { Cut, VizDot } from "./viz-model";
import { isLandingCut } from "./cut-kinds";
import {
  clamp as clampNum,
  clampPan,
  type PanLimits,
  ZOOM_MIN,
  ZOOM_MAX,
  type PanZoom,
  type Size,
} from "./pan-zoom";

/* ── Serve half court ──────────────────────────────────────────────────── */
//
// viewBox="93 9 334 216". The court itself is drawn inside
// `<g transform="translate(260,117) scale(0.85) translate(-260,-125)">` —
// `court-art.tsx` reproduces that `<g>` verbatim (`SERVE_COURT.groupTransform`)
// so every rect/line/dot below is expressed in the SAME pre-transform
// coordinates the design markup uses; the browser does the 0.85 scale-down,
// not this module.
//
// The far BASELINE is at the TOP (y=14), the NET at the BOTTOM (y=236). The
// two service boxes, the centre service line, and the six zone cells all
// span `serviceLineY (116.5) → netY (236)`.
export const SERVE_COURT = {
  viewBox: { minX: 93, minY: 9, w: 334, h: 216 },
  groupTransform: "translate(260,117) scale(0.85) translate(-260,-125)",
  doublesLeft: 135,
  doublesRight: 385,
  singlesLeft: 166.25,
  singlesRight: 353.75,
  baselineY: 14,
  netY: 236,
  serviceLineY: 116.5,
  centerX: 260,
  centerMarkTopY: 14,
  centerMarkBottomY: 22,
  netLineLeft: 122,
  netLineRight: 398,
  netStrokeWidth: 3.3,
  lineWidth: 1.95,
  // Zone band: service-line-to-net, same span the six zone cells occupy.
  zoneTop: 116.5,
  zoneBottom: 236,
} as const;

export const SERVE_BACKGROUND_PATH =
  "M103,9 H417 A10,10 0 0 1 427,19 V225 H93 V19 A10,10 0 0 1 103,9 Z";

/* ── The wall card's window ────────────────────────────────────────────────
 *
 * Every wall card's art is one box, and every half court in it is drawn at one
 * depth with its net and baseline level, so four cards side by side read as
 * one row of courts. The half courts beside it set the size; Serve gets the
 * window that matches: from well behind the far baseline, through the two
 * service boxes, to just past the net, where the net line and a net ball's
 * mark still fit.
 *
 * Coordinates: the near half is the far half reflected across the net, as
 * `VIEWER_COURT` draws it: `nearServiceLineY = netY + (netY − serviceLineY)`
 * (355.5) in the group's own pre-transform units. `viewBox` is the outer
 * (post-transform) window; `cropY` is how far down, in group units, the court
 * surface is drawn (past the window, so the frame edge cuts it).
 *
 * Every other serve consumer keeps `SERVE_COURT`.
 */
export const CARD_ART = { w: 388, h: 270 } as const;

// The serve group transform's own numbers — `translate(260,117) scale(0.85)
// translate(-260,-125)` — named so the inverse below reads off the same
// numbers `court-art.tsx` renders with (`SERVE_COURT.groupTransform`)
// instead of a second, driftable copy. `SERVE_COURT.centerX` (260) already
// doubles as both the outer translate's x target and the inner translate's
// x origin, so only the y-axis pair needs new names here.
const SERVE_GROUP_SCALE = 0.85;
const SERVE_GROUP_TRANSLATE_Y = 117;
const SERVE_GROUP_ORIGIN_Y = 125;
const serveGroupToOuterY = (y: number) =>
  SERVE_GROUP_TRANSLATE_Y + SERVE_GROUP_SCALE * (y - SERVE_GROUP_ORIGIN_Y);
const serveOuterToGroupY = (y: number) =>
  SERVE_GROUP_ORIGIN_Y + (y - SERVE_GROUP_TRANSLATE_Y) / SERVE_GROUP_SCALE;
const SERVE_NEAR_SERVICE_Y =
  SERVE_COURT.netY + (SERVE_COURT.netY - SERVE_COURT.serviceLineY); // 355.5
// The window, in outer units, sized so the court draws as deep as the half
// courts beside it (`returnCardViewBox`) with its baseline and net level.
const SERVE_THROUGH_NET_TOP = -27.9;
const SERVE_THROUGH_NET_BOTTOM = 215.5;
const SERVE_THROUGH_NET_H = SERVE_THROUGH_NET_BOTTOM - SERVE_THROUGH_NET_TOP;
const SERVE_THROUGH_NET_W = (SERVE_THROUGH_NET_H * CARD_ART.w) / CARD_ART.h;

export const SERVE_COURT_THROUGH_NET = {
  viewBox: {
    minX: SERVE_COURT.centerX - SERVE_THROUGH_NET_W / 2,
    minY: SERVE_THROUGH_NET_TOP,
    w: SERVE_THROUGH_NET_W,
    h: SERVE_THROUGH_NET_H,
  },
  nearServiceLineY: SERVE_NEAR_SERVICE_Y,
  /** The window's edges in the group's own units — a serve mark that lands
   *  past one (a deep long fault, a wide one off the apron) is pinned just
   *  inside it on the card, so every serve the footer counts is drawn. */
  edgeGroup: {
    top: serveOuterToGroupY(SERVE_THROUGH_NET_TOP),
    left: SERVE_COURT.centerX - SERVE_THROUGH_NET_W / 2 / SERVE_GROUP_SCALE,
    right: SERVE_COURT.centerX + SERVE_THROUGH_NET_W / 2 / SERVE_GROUP_SCALE,
  },
  /** The court surface runs past the window's bottom edge (group units). */
  cropY: serveOuterToGroupY(SERVE_THROUGH_NET_BOTTOM) + 12,
  /** The net's height in the outer viewBox — inside the art, not its edge. */
  netOuterY: serveGroupToOuterY(SERVE_COURT.netY), // 211.35
  serviceLineOuterY: serveGroupToOuterY(SERVE_COURT.serviceLineY), // ≈109.8
  baselineOuterY: serveGroupToOuterY(SERVE_COURT.baselineY), // ≈22.65
} as const;

/** The window itself — the card's art region rounds its top corners. */
export const SERVE_THROUGH_NET_BACKGROUND_PATH = `M${SERVE_COURT_THROUGH_NET.viewBox.minX},${SERVE_THROUGH_NET_TOP} H${SERVE_COURT_THROUGH_NET.viewBox.minX + SERVE_THROUGH_NET_W} V${SERVE_THROUGH_NET_BOTTOM} H${SERVE_COURT_THROUGH_NET.viewBox.minX} Z`;

export interface ServeDotFraction {
  x: number;
  y: number;
}

/**
 * Projects a 0..1 service-box fraction (a `ServeDot`, from
 * `serve-zones.ts`'s `mapRealCoordsToServeDot`) onto the serve frame's own
 * coordinates: `x=0` → `singlesLeft` (166.25), `x=1` → `singlesRight`
 * (353.75); `y=0` → `serviceLineY` (116.5), `y=1` → `netY` (236) — the same
 * box the fraction was measured against.
 *
 * (Fix round 1, F3: `VizDot` no longer carries the `x`/`y` fraction this
 * reads — both `court-art.tsx` serve call sites moved to
 * `projectServeMetricDot`, since an out/net serve can't be represented as
 * an in-box fraction. This function stays: it's a plain, correct projection
 * with no other dependency, `tests/court-geometry.spec.ts` exercises it
 * directly against `SERVE_COURT`'s own constants, and removing it would
 * mean deleting that coverage for no behavioural gain.)
 */
export function projectServeDot(d: ServeDotFraction): {
  cx: number;
  cy: number;
} {
  return {
    cx:
      SERVE_COURT.singlesLeft +
      d.x * (SERVE_COURT.singlesRight - SERVE_COURT.singlesLeft),
    cy:
      SERVE_COURT.serviceLineY +
      d.y * (SERVE_COURT.netY - SERVE_COURT.serviceLineY),
  };
}

const ZONE_CELL_COUNT = 6;
const ZONE_CELL_WIDTH =
  (SERVE_COURT.singlesRight - SERVE_COURT.singlesLeft) / ZONE_CELL_COUNT; // 31.25

/**
 * The x-span of the nth zone cell (0-indexed, left→right across the singles
 * box), matching `ZONES`'s own left-to-right order in `serve-zones.ts`
 * (deuce-wide … ad-wide). Six equal 31.25-wide cells inside the 187.5-wide
 * singles box — `ZONES.x1/x2` themselves are literal coordinates in the
 * *legacy* 447-wide frame this redesign replaced, so they aren't reusable
 * here; a cell's position only ever depends on its index in that fixed
 * left-to-right order.
 */
export function zoneCellX(index: number): { x1: number; x2: number } {
  const x1 = SERVE_COURT.singlesLeft + index * ZONE_CELL_WIDTH;
  return { x1, x2: x1 + ZONE_CELL_WIDTH };
}

/* ── Return full court (landscape, pre-rotation) ──────────────────────────
 *
 * viewBox originally "-43.6 -11.5 431 279" in the design handoff — minY/h
 * are now DIFFERENT (fix round 4B below is a deliberate, user-requested
 * deviation from the handoff on this one edge; see the spec's "As built").
 * The court is drawn on its side — x is the DEPTH axis (baseline to
 * baseline), y is the LATERAL axis (across the court) — inside two nested
 * groups:
 *   <g transform="translate(-60.6,-125) rotate(90 240 104.5)">
 *     <g transform="translate(240,112) scale(1.02) translate(-240,-104.5)">
 *       ...rects/lines/dots, in the coordinates below...
 *     </g>
 *   </g>
 * `court-art.tsx` reproduces both `<g>`s verbatim — `projectReturnDot`
 * below only ever computes a point in this pre-transform ("logical") space;
 * the browser's SVG engine does the actual 90° turn into a portrait court.
 *
 * 400 units = 23.77 m baseline-to-baseline (`UNITS_PER_METER`); 138.8 units
 * = 8.23 m singles width.
 */

// Fix round 4B: the handoff's own viewBox.minY (-11.5) clips the net line
// off the visible frame entirely — the net's own centreline projects to
// viewBoxY = -20.5 (`depthToViewBoxY(240)`, defined further below in this
// file: `1.02*(240-240) + 104.5 - 125`), short of -11.5 by 9 units. Extended
// so the net line is fully visible AND a net-gutter mark (fix round 4A:
// where a `atNet` dot draws instead of its real, unusable landing) can sit
// just beyond it, on the hitter's side, without clipping — the SAME
// consistent "just past the net" placement the serve frame already uses,
// rather than an arbitrary inset from the old (net-less) visible edge.
//
// Fix round 5 (robustness, no behaviour change): the `-20.5` below is
// `depthToViewBoxY(RETURN_COURT.netX)`'s own result, hard-coded rather than
// computed — `depthToViewBoxY` genuinely can't be called here, since it
// reads `RETURN_COURT.netX`/`.centerY`, and `RETURN_COURT` isn't
// constructed yet at this point in the module (the circular dependency is
// real). `tests/court-geometry.spec.ts` pins this identity instead, calling
// the real (exported) `depthToViewBoxY(RETURN_COURT.netX)` once the module
// has fully loaded and asserting it equals `RETURN_VIEWBOX_MIN_Y +
// RETURN_VIEWBOX_MIN_Y_CLEARANCE` — so a drift in `netX`, `centerY`,
// `RETURN_INNER_SCALE` or `RETURN_OUTER_TRANSLATE_Y` fails a test instead of
// silently clipping the net line again.
//
// Clearance from the net's own centreline: half its rendered stroke width
// (so the LINE itself isn't clipped) + one mark's nominal radius
// (`RETURN_DOT_R`, below — court-art.tsx imports it from here rather than
// keeping its own second copy) + a small margin so the mark's own outer
// edge doesn't touch the frame's edge either.
const RETURN_NET_STROKE_WIDTH = 1.74; // = RETURN_COURT.netStrokeWidth, below
const RETURN_NET_HALF_STROKE = RETURN_NET_STROKE_WIDTH / 2; // 0.87
// The nominal radius every return-frame mark draws at (fix round 5: the
// ONE source — `court-art.tsx` imports this rather than keeping its own
// `RETURN_DOT_R` literal, and the viewBox clearance below and
// `netGutterFor`'s clearance read the SAME export, so a radius change can't
// silently stop being covered by either).
export const RETURN_DOT_R = 2.4;
const RETURN_VIEWBOX_MARGIN = 1;
// A net-gutter mark's centre sits this far past the net's own centreline —
// just clearing its rendered stroke — on the hitter's side (`netGutterFor`
// below applies it as a SUBTRACTION from `RETURN_COURT.netX`, since the
// hitter's side is the smaller-depth-x direction).
const RETURN_NET_GUTTER_OFFSET = RETURN_NET_HALF_STROKE;
// Exported so `tests/court-geometry.spec.ts` can pin the `-20.5` identity
// above without duplicating this arithmetic a second time.
export const RETURN_VIEWBOX_MIN_Y_CLEARANCE =
  RETURN_NET_HALF_STROKE + RETURN_DOT_R + RETURN_VIEWBOX_MARGIN; // 4.27
const RETURN_VIEWBOX_MIN_Y = -20.5 - RETURN_VIEWBOX_MIN_Y_CLEARANCE; // -24.77
const RETURN_VIEWBOX_MIN_Y_ORIGINAL = -11.5; // the design handoff's own value
// h grows by exactly how much minY decreased, so the far edge (minY + h)
// is unchanged.
const RETURN_VIEWBOX_H_GROWTH =
  RETURN_VIEWBOX_MIN_Y_ORIGINAL - RETURN_VIEWBOX_MIN_Y; // ≈13.27

export const RETURN_COURT = {
  viewBox: {
    minX: -43.6,
    minY: RETURN_VIEWBOX_MIN_Y,
    w: 431,
    h: 279 + RETURN_VIEWBOX_H_GROWTH,
  },
  outerGroupTransform: "translate(-60.6,-125) rotate(90 240 104.5)",
  innerGroupTransform: "translate(240,112) scale(1.02) translate(-240,-104.5)",
  doublesTop: 12,
  doublesBottom: 197,
  singlesTop: 35.1,
  singlesBottom: 173.9,
  centerY: 104.5,
  // The far baseline (opponent's, x=40) and the returner's OWN baseline
  // (x=440) — "near" from the returner's point of view.
  farBaselineX: 40,
  nearBaselineX: 440,
  serviceLineFarX: 132.3,
  serviceLineNearX: 347.7,
  netX: 240,
  netTopY: 0,
  netBottomY: 209,
  netStrokeWidth: 1.74,
  lineWidth: 1.09,
} as const;

export const RETURN_BACKGROUND_PATH = `M${RETURN_COURT.viewBox.minX},${RETURN_COURT.viewBox.minY} H${
  RETURN_COURT.viewBox.minX + RETURN_COURT.viewBox.w
} V${RETURN_COURT.viewBox.minY + RETURN_COURT.viewBox.h} H${RETURN_COURT.viewBox.minX} Z`;

// 400 units of depth = 23.77 m (a full baseline-to-baseline court).
export const UNITS_PER_METER = 400 / 23.77; // ≈16.829

// The lateral axis is scaled independently so the singles sideline lands
// exactly on `singlesTop`/`singlesBottom` at the real singles half-width
// (4.115 m) — using `UNITS_PER_METER` there would land short (≈173.75
// instead of 173.9): the design's own lateral spacing isn't quite the same
// scale as its depth spacing.
const SINGLES_HALF_WIDTH_M = 4.115;
const LATERAL_UNITS_PER_METER =
  (RETURN_COURT.singlesBottom - RETURN_COURT.centerY) / SINGLES_HALF_WIDTH_M; // ≈16.865

export interface ReturnDotMetrics {
  /** Signed metres from the centre line, positive = the returner's right. */
  lateralM: number;
  /**
   * Placement: metres from the net (0 = net, ~11.885 = that half's
   * baseline). Contact: signed metres behind (+) / inside (−) the
   * returner's own baseline.
   */
  depthM: number;
}

/**
 * Projects a return dot's real-world metres onto the return frame's
 * pre-transform coordinates.
 *
 * Depth: `"placement"` runs net (x=240, depthM=0) → that half's baseline
 * (x=440, depthM≈11.885); `"contact"` runs from the returner's own baseline
 * (x=440, depthM=0), with a positive depthM pushing INTO the green run-off
 * past x=440 (a contact struck behind the baseline) and negative pulling
 * back toward the net (a contact struck inside the court).
 *
 * Lateral: the sign is deliberately OPPOSITE between the two kinds. Every
 * dot in this frame goes through the same two `<g>` transforms above
 * (`rotate(90 240 104.5)` then a translate) — but `court-art.tsx` additionally
 * sets `style="transform: rotate(180deg)"` on the `<svg>` itself for
 * `"placement"` only (the design's own choice, copied verbatim). A CSS
 * rotate(180deg) mirrors the rendered image through its own centre — both
 * left/right AND up/down — so a lateral sign that reads correctly for
 * `"contact"` (no extra rotation) would read backwards for `"placement"`
 * once that extra flip is applied. Working through the full transform
 * chain: for `"contact"`, `lateralM > 0` (the returner's right) must map to
 * a SMALLER y here (toward `singlesTop`) to end up on-screen-right; for
 * `"placement"`, because of the extra 180° flip, `lateralM > 0` must map to
 * a LARGER y (toward `singlesBottom`) to *also* end up on-screen-right. Both
 * branches below exist for that reason, not because the underlying data
 * differs.
 */
export function projectReturnDot(
  kind: "placement" | "contact",
  m: ReturnDotMetrics,
): { cx: number; cy: number } {
  const cx =
    kind === "placement"
      ? RETURN_COURT.netX + m.depthM * UNITS_PER_METER
      : RETURN_COURT.nearBaselineX + m.depthM * UNITS_PER_METER;
  const cy =
    kind === "placement"
      ? RETURN_COURT.centerY + m.lateralM * LATERAL_UNITS_PER_METER
      : RETURN_COURT.centerY - m.lateralM * LATERAL_UNITS_PER_METER;
  return { cx, cy };
}

/* ── Each frame's visible view ─────────────────────────────────────────────
 *
 * `heatBoundsFor(cut)` below is each frame's WHOLE VISIBLE VIEW — its own
 * `viewBox` — mapped back through that frame's group transform(s) into the
 * SAME pre-transform (dots') coordinate space `projectServeDot`/
 * `projectReturnDot` output. The hexagons lay their grid over it and the
 * zones run to its edge.
 */
export interface HeatBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

// The serve group transform's numbers (`SERVE_GROUP_SCALE` and the y pair)
// are declared beside `SERVE_COURT` above, where the through-net frame
// needs them first.

/**
 * Inverts `SERVE_COURT.groupTransform` on the x-axis — maps a point in the
 * serve `<svg>`'s own viewBox space back to the pre-transform x
 * `projectServeDot` outputs. Forward:
 * `X = SERVE_GROUP_SCALE*(x-centerX)+centerX`; algebraic inverse below.
 * `tests/court-geometry.spec.ts` cross-checks both axes against an
 * independent re-implementation of the transform string itself.
 */
function serveViewBoxToLogicalX(viewBoxX: number): number {
  return (
    (viewBoxX - SERVE_COURT.centerX) / SERVE_GROUP_SCALE + SERVE_COURT.centerX
  );
}

/**
 * Inverts `SERVE_COURT.groupTransform` on the y-axis. Forward:
 * `Y = SERVE_GROUP_SCALE*(y-SERVE_GROUP_ORIGIN_Y)+SERVE_GROUP_TRANSLATE_Y`;
 * algebraic inverse below.
 */
function serveViewBoxToLogicalY(viewBoxY: number): number {
  return (
    (viewBoxY - SERVE_GROUP_TRANSLATE_Y) / SERVE_GROUP_SCALE +
    SERVE_GROUP_ORIGIN_Y
  );
}

/**
 * A rect in a serve frame's own viewBox → the same rect in pre-transform
 * (logical) units, which are `VIEWER_COURT`'s: the lightbox's far half IS
 * `SERVE_COURT`'s logical box.
 */
export function serveViewBoxRectToViewer(r: {
  x: number;
  y: number;
  w: number;
  h: number;
}): { x: number; y: number; w: number; h: number } {
  const x = serveViewBoxToLogicalX(r.x);
  const y = serveViewBoxToLogicalY(r.y);
  return {
    x,
    y,
    w: serveViewBoxToLogicalX(r.x + r.w) - x,
    h: serveViewBoxToLogicalY(r.y + r.h) - y,
  };
}

// The full visible serve-frame view, in pre-transform (logical) coordinates
// — every corner of `SERVE_COURT.viewBox` mapped back through
// `groupTransform` via the two inverses above.
export const SERVE_HEAT_BOUNDS: HeatBounds = {
  xMin: serveViewBoxToLogicalX(SERVE_COURT.viewBox.minX),
  xMax: serveViewBoxToLogicalX(
    SERVE_COURT.viewBox.minX + SERVE_COURT.viewBox.w,
  ),
  yMin: serveViewBoxToLogicalY(SERVE_COURT.viewBox.minY),
  yMax: serveViewBoxToLogicalY(
    SERVE_COURT.viewBox.minY + SERVE_COURT.viewBox.h,
  ),
};

// The return-frame transform numbers that matter for the two inverse
// projections below — copied from `RETURN_COURT.innerGroupTransform`'s own
// `scale(1.02)` and `translate(240,112)`, and
// `RETURN_COURT.outerGroupTransform`'s own `translate(-60.6,-125)` — so the
// algebra reads straight off the same numbers `court-art.tsx` renders with
// instead of a second, driftable copy.
const RETURN_INNER_SCALE = 1.02;
const RETURN_INNER_TRANSLATE_TARGET_Y = 112;
const RETURN_OUTER_TRANSLATE_X = -60.6;
const RETURN_OUTER_TRANSLATE_Y = -125;

/**
 * Maps a pre-transform depth-x value — the SAME coordinate
 * `projectReturnDot`'s `cx` uses for `"contact"`/`"placement"` — to the y it
 * lands on in the return frame's OWN viewBox, after the frame's real two
 * `<g>` transforms (`innerGroupTransform` then `outerGroupTransform`,
 * innermost-first, exactly as `court-art.tsx` nests them).
 *
 * Composing `translate(240,112) scale(1.02) translate(-240,-104.5)` with
 * `translate(-60.6,-125) rotate(90 240 104.5)`: because the rotation is an
 * exact 90°, the composed transform's output-y depends ONLY on input
 * depth-x (the lateral input drops out of the y-component entirely) —
 * algebra, using `RETURN_COURT.netX` (240, both the inner translate's x
 * target AND the rotation centre's x) and `RETURN_COURT.centerY` (104.5,
 * the rotation centre's y):
 *   innerX(depthX) = RETURN_INNER_SCALE*(depthX - netX) + netX
 *   rotatedY = centerY + (innerX(depthX) - netX)
 *            = RETURN_INNER_SCALE*(depthX - netX) + centerY
 *   outputY = rotatedY + RETURN_OUTER_TRANSLATE_Y
 * `tests/court-geometry.spec.ts` cross-checks this against an independent
 * re-implementation of the same two transform strings, and (fix round 5)
 * pins `RETURN_COURT.viewBox.minY`'s own derivation against a live call to
 * this function — see that constant's own doc comment above.
 */
export function depthToViewBoxY(depthX: number): number {
  return (
    RETURN_INNER_SCALE * (depthX - RETURN_COURT.netX) +
    RETURN_COURT.centerY +
    RETURN_OUTER_TRANSLATE_Y
  );
}

/**
 * The algebraic inverse of `depthToViewBoxY` — the pre-transform depth-x
 * value that lands at a given return-frame viewBox y. `RETURN_INNER_SCALE`
 * is linear, so this is an exact inverse, not a bisection search.
 */
function viewBoxYToDepthX(viewBoxY: number): number {
  return (
    (viewBoxY - RETURN_COURT.centerY - RETURN_OUTER_TRANSLATE_Y) /
      RETURN_INNER_SCALE +
    RETURN_COURT.netX
  );
}

/**
 * Maps a pre-transform lateral-y value — the SAME coordinate
 * `projectReturnDot`'s `cy` uses — to the x it lands on in the return
 * frame's OWN viewBox, after the same two `<g>` transforms. Symmetric to
 * `depthToViewBoxY`: because the rotation is an exact 90°, output-x depends
 * ONLY on input lateral-y (the depth input drops out entirely):
 *   innerY(lateralY) = RETURN_INNER_SCALE*(lateralY - centerY) + RETURN_INNER_TRANSLATE_TARGET_Y
 *   rotatedX = netX - (innerY(lateralY) - centerY)
 *   outputX = rotatedX + RETURN_OUTER_TRANSLATE_X
 */
export function lateralToViewBoxX(lateralY: number): number {
  const innerY =
    RETURN_INNER_SCALE * (lateralY - RETURN_COURT.centerY) +
    RETURN_INNER_TRANSLATE_TARGET_Y;
  const rotatedX = RETURN_COURT.netX - (innerY - RETURN_COURT.centerY);
  return rotatedX + RETURN_OUTER_TRANSLATE_X;
}

/** The algebraic inverse of `lateralToViewBoxX`. */
function viewBoxXToLateralY(viewBoxX: number): number {
  const rotatedX = viewBoxX - RETURN_OUTER_TRANSLATE_X;
  const innerY = RETURN_COURT.centerY - (rotatedX - RETURN_COURT.netX);
  return (
    (innerY - RETURN_INNER_TRANSLATE_TARGET_Y) / RETURN_INNER_SCALE +
    RETURN_COURT.centerY
  );
}

// The full visible return-frame view, in pre-transform (logical) coordinates
// — every corner of `RETURN_COURT.viewBox` mapped back through both `<g>`
// transforms via `viewBoxYToDepthX`/`viewBoxXToLateralY` above. Depth: the
// near viewBox y-edge (`viewBox.minY`) maps to ≈248.8 (NOT `netX`/240 — the
// net itself sits just outside the visible viewBox on that edge), the far
// edge (`viewBox.minY + viewBox.h`) to ≈522.35 (this used to be the
// separately-named `RETURN_HEAT_DEPTH_MAX`; it's now just `xMax` here).
// Lateral: the mapping is order-reversing on this axis (see
// `lateralToViewBoxX`'s sign) — the left viewBox x-edge maps to the LARGER
// lateral-y (≈315.77, `yMax`), the right edge to the SMALLER (≈-106.77,
// `yMin`).
export const RETURN_HEAT_BOUNDS: HeatBounds = {
  xMin: viewBoxYToDepthX(RETURN_COURT.viewBox.minY),
  xMax: viewBoxYToDepthX(RETURN_COURT.viewBox.minY + RETURN_COURT.viewBox.h),
  yMin: viewBoxXToLateralY(RETURN_COURT.viewBox.minX + RETURN_COURT.viewBox.w),
  yMax: viewBoxXToLateralY(RETURN_COURT.viewBox.minX),
};

/** A cut's visible view on its own frame, in the units its dots are drawn in. */
export function heatBoundsFor(cut: Cut): HeatBounds {
  return cut === "serve" ? SERVE_HEAT_BOUNDS : RETURN_HEAT_BOUNDS;
}

// How far inside the visible edge a badly-out serve is pinned, in the serve
// group's own units (`projectServeMetricDot`).
const SERVE_EDGE_MARGIN = 8.61;

/** The half courts' window on a wall card: `CARD_ART`'s shape, trimming only
 *  empty ground — far behind the baseline for a landing, the net end for a
 *  contact. */
export function returnCardViewBox(kind: "placement" | "contact"): {
  minX: number;
  minY: number;
  w: number;
  h: number;
} {
  const box = RETURN_COURT.viewBox;
  const scale = box.h / 300;
  const w = CARD_ART.w * scale;
  const h = CARD_ART.h * scale;
  return {
    minX: box.minX + (box.w - w) / 2,
    minY: kind === "placement" ? box.minY : box.minY + box.h - h,
    w,
    h,
  };
}

/** That window's edges in the units the dots are drawn in: a mark past one is
 *  pinned on it, never cut off the card. */
export function returnCardBounds(kind: "placement" | "contact"): HeatBounds {
  const box = returnCardViewBox(kind);
  return {
    xMin: viewBoxYToDepthX(box.minY),
    xMax: viewBoxYToDepthX(box.minY + box.h),
    yMin: viewBoxXToLateralY(box.minX + box.w),
    yMax: viewBoxXToLateralY(box.minX),
  };
}

/* ── Zones ─────────────────────────────────────────────────────────────── */

const ZONE_SHADE_MIN = 0.08;
const ZONE_SHADE_RANGE = 0.5;
/** Behind the baseline a zone lies on the green, which the same wash darkens
 *  less than the blue; this evens the two out. */
export const ZONE_APRON_LIFT = 0.16;

/**
 * How strongly a zone is washed with `ZONE_WASH`: darker for more shots,
 * scaled to the busiest zone drawn (`max`), so the full range is used even
 * when every zone's share is small. Written as `!(max > 0)` so a `NaN` max (no
 * serve landed in, `computeZoneStats` over nothing) reads as the lightest
 * shade rather than reaching `fillOpacity`.
 */
export function zoneShade(n: number, max: number): number {
  if (!(max > 0)) return ZONE_SHADE_MIN;
  const t = Math.min(1, Math.max(0, n / max));
  return ZONE_SHADE_MIN + t * ZONE_SHADE_RANGE;
}

/* ── Triangle marks (G2) ───────────────────────────────────────────────────
 *
 * Area-match a triangle to a circle of the same nominal radius — moved here
 * verbatim from `court-art.tsx`'s old `trianglePoints` (visualizations-tab-
 * phase-1 spec's derivation), the constant kept local since no other module
 * needs it.
 */
const TRIANGLE_AREA_SCALE = 1.33;

export type TriangleKind = "serve" | "contact" | "placement";

/**
 * A "backhand" triangle mark whose apex lands screen-UP once `court-art.tsx`
 * applies that court's real transform chain — NOT local −y in every case,
 * because two of the three frames rotate what this function draws:
 *
 * - "serve": the serve `<svg>` carries no rotation at all, so local −y
 *   already IS screen-up. Unchanged from the old `trianglePoints`.
 * - "contact": the return frame's shared `<g rotate(90 240 104.5)>` maps a
 *   local vector `(dx, dy) -> (-dy, dx)`. Solving `(-dy, dx) = (0, -k)` for
 *   the apex vector gives local `(-k, 0)` — the apex points local −x here so
 *   that rotate(90) turns it screen-up.
 * - "placement": same outer rotate(90), PLUS the extra CSS
 *   `transform: rotate(180deg)` `court-art.tsx` sets on that `<svg>` only
 *   for this kind, which negates both axes on top of the rotate(90) result:
 *   `(dy, -dx) = (0, -k)` solves to local `(k, 0)` — the apex points local
 *   +x.
 *
 * Both return cases are 90°-rotations of the SAME triangle "serve" draws
 * (base corners rotated the same amount as the apex), so area and centroid
 * are identical across all three kinds for a given `size` — only the
 * orientation differs. `tests/court-geometry.spec.ts` composes each kind's
 * real frame rotation(s) and asserts the apex is the topmost of the three
 * vertices.
 */
export function trianglePointsFor(
  kind: TriangleKind,
  cx: number,
  cy: number,
  size: number,
): string {
  const s = size * TRIANGLE_AREA_SCALE;
  const apexOffset = s * 1.1883;
  const baseOffset = s * 0.5942;
  if (kind === "contact") {
    // Apex points local −x; base corners rotated the same −90°.
    return `${cx - apexOffset},${cy} ${cx + baseOffset},${cy - s} ${cx + baseOffset},${cy + s}`;
  }
  if (kind === "placement") {
    // Apex points local +x; base corners rotated the same +90°.
    return `${cx + apexOffset},${cy} ${cx - baseOffset},${cy - s} ${cx - baseOffset},${cy + s}`;
  }
  // "serve": unrotated frame, local −y is already screen-up.
  return `${cx},${cy - apexOffset} ${cx - s},${cy + baseOffset} ${cx + s},${cy + baseOffset}`;
}

/* ── Ace star (G2b) ────────────────────────────────────────────────────────
 *
 * A regular 5-point star (10 vertices, alternating outer radius R and inner
 * radius R/2), first vertex straight up on screen. The serve frame has no
 * rotation on its `<svg>` (unlike the return frames), so "straight up" here
 * needs no frame composition — angle −90° in a y-down coordinate system
 * (screen) is the top of the circle, matching `trianglePointsFor("serve",…)`'s
 * own unrotated apex.
 */
export function starPoints(cx: number, cy: number, outerR: number): string {
  const innerR = outerR * 0.5;
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angleDeg = -90 + i * 36;
    const angleRad = (angleDeg * Math.PI) / 180;
    const x = cx + r * Math.cos(angleRad);
    const y = cy + r * Math.sin(angleRad);
    points.push(`${x},${y}`);
  }
  return points.join(" ");
}

/* ── Serve metric projection + net gutter (Task 2) ────────────────────────
 *
 * `viz-model.ts`'s `servePlacementMetrics` measures a serve in real-world
 * METRES (`lateralM`, `depthPastNetM`) straight off the shot's own contact
 * and landing coordinates, rather than the legacy 0..1 service-box fraction
 * `serve-zones.ts`'s `mapRealCoordsToServeDot` produces (which clamps an
 * "In" serve inside the box and can't represent an out/net serve at all).
 * `projectServeMetricDot` is that measurement's own projection onto the
 * serve frame, independent of `projectServeDot`/`ServeDotFraction` above —
 * the two scales below are derived from `SERVE_COURT`'s own design-unit
 * constants and the real service-box depth/half-width, not hard-coded
 * results, so a future frame resize keeps them in sync automatically.
 */

// Real-world metres, matching `viz-model.ts`'s own (private) constants of
// the same names — kept as a separate local copy rather than a VALUE import
// since this module stays plain geometry/SVG-adjacent and shouldn't reach
// back into the model layer for two literals. (Fix round 1: this file DOES
// now carry a TYPE-only import of `Cut`/`VizDot` from `./viz-model`, for
// `projectViewerDot`/`viewerInitialTransform`'s own signatures — that's
// erased at compile time and creates no runtime dependency either way, so
// the "no reaching into the model layer" reasoning here still holds for
// actual VALUES like these two constants.)
const SERVE_REAL_NET_Y = 11.885;
const SERVE_REAL_SERVICE_Y = 5.485;
const SERVE_REAL_BOX_DEPTH_M = SERVE_REAL_NET_Y - SERVE_REAL_SERVICE_Y; // 6.4
const SERVE_REAL_SINGLES_HALF_M = 4.115;

// Depth: net (0m past net) → `SERVE_COURT.netY`; the service line (6.4m
// past the net) → `SERVE_COURT.serviceLineY`. Sanity in `court-geometry.spec.ts`:
// 0 → 236, 6.4 → 116.5, 11.885 (a full-court depth, e.g. the far baseline)
// → ≈14.1 (`SERVE_COURT.baselineY` is 14).
export const SERVE_DEPTH_UNITS_PER_METER =
  (SERVE_COURT.netY - SERVE_COURT.serviceLineY) / SERVE_REAL_BOX_DEPTH_M;

// Lateral: the centre line (0m) → `SERVE_COURT.centerX`; the singles
// half-width (4.115m) → `SERVE_COURT.singlesRight`. Sanity: the doubles
// sideline (5.485m) → ≈135 (`SERVE_COURT.doublesLeft`).
export const SERVE_LATERAL_UNITS_PER_METER =
  (SERVE_COURT.singlesRight - SERVE_COURT.centerX) / SERVE_REAL_SINGLES_HALF_M;

export interface ServeMetricDot {
  lateralM: number;
  depthPastNetM: number;
}

/**
 * Projects a serve's real-world measurement (`servePlacementMetrics`) onto
 * the serve frame's own pre-transform coordinates, clamped to
 * `SERVE_HEAT_BOUNDS` (the frame's whole visible view) inset by a dot's
 * radius — a badly-out serve (up to ~12m past the net in the ground-truth
 * data) lands pinned at the visible edge instead of vanishing off-canvas.
 */
export function projectServeMetricDot(m: ServeMetricDot): {
  cx: number;
  cy: number;
} {
  const rawCx =
    SERVE_COURT.centerX + m.lateralM * SERVE_LATERAL_UNITS_PER_METER;
  const rawCy =
    SERVE_COURT.netY - m.depthPastNetM * SERVE_DEPTH_UNITS_PER_METER;
  const margin = SERVE_EDGE_MARGIN;
  const cx = Math.min(
    SERVE_HEAT_BOUNDS.xMax - margin,
    Math.max(SERVE_HEAT_BOUNDS.xMin + margin, rawCx),
  );
  const cy = Math.min(
    SERVE_HEAT_BOUNDS.yMax - margin,
    Math.max(SERVE_HEAT_BOUNDS.yMin + margin, rawCy),
  );
  return { cx, cy };
}

// Serve frame's own "just past the net" inset — real-world metres, since
// (unlike the return frame's mark, fixed as a small offset from its own
// rendered stroke above) the serve frame's visible apron below the net line
// leaves generous room to work in real units instead.
const SERVE_NET_GUTTER_INSET_M = 0.3;

/**
 * The frame coordinate an `atNet` dot's (fix round 4A: the POSITION fact,
 * `VizDot.atNet`/`ReturnDotMetric.atNet` — no longer a distinct `shape`)
 * DEPTH axis takes — always the same spot regardless of the ball's own
 * (unusable, hitter's-side) landing. Exactly one of `cx`/`cy` is set (the
 * axis this frame's net sits on); the caller keeps the OTHER axis from that
 * same dot's normal projection (`projectServeMetricDot`/`projectReturnDot`
 * of the dot's `lateralM` — for a net dot, where its own contact → landing
 * path meets the net, set by `viz-model.ts`'s `netDotLateralM`) —
 * `court-art.tsx` does exactly that merge.
 */
export function netGutterFor(cut: Cut): {
  cx: number | null;
  cy: number | null;
} {
  if (cut === "serve") {
    return {
      cx: null,
      cy:
        SERVE_COURT.netY +
        SERVE_NET_GUTTER_INSET_M * SERVE_DEPTH_UNITS_PER_METER,
    };
  }
  // Fix round 4B: the hitter's side is the SMALLER-depth-x direction from
  // the net (`projectReturnDot`'s own convention — a negative `depthM`
  // already means "stayed on the hitter's side"), so this subtracts from
  // `netX` rather than the OLD arbitrary inset from the frame's (formerly
  // net-less) visible edge. `RETURN_NET_GUTTER_OFFSET` is the same offset
  // the viewBox extension above reserved clearance for.
  return {
    cx: RETURN_COURT.netX - RETURN_NET_GUTTER_OFFSET,
    cy: null,
  };
}

/* ── Fullscreen viewer court frame (Phase 2A, Task 2) ─────────────────────
 *
 * The wall/focused views draw a SERVE half-court or a RETURN full-court
 * (rotated on its side) — two different frames because a dot only ever
 * needs ONE of them at a time. The fullscreen viewer draws every cut on one
 * shared, upright, full-length court instead (so pan/zoom has a single
 * stable frame to operate on across a cut change): the FAR half is exactly
 * `SERVE_COURT`'s own box (far baseline at the top, net at the bottom,
 * `farBaselineY`/`farServiceY`/`netY`/`centreX`/`netX1`/`netX2` are its
 * `baselineY`/`serviceLineY`/`netY`/`centerX`/`netLineLeft`/`netLineRight`,
 * unchanged), and the NEAR half is that FAR half reflected across the net
 * line (`nearBaselineY = netY + (netY - farBaselineY)`, `nearServiceY = netY
 * + (netY - farServiceY)`) — a hitter's-side apron the serve frame never
 * needed to draw. `viewBox.minY` (-30) and the bottom edge (`minY + h` =
 * 502) both extend past the two baselines so a dot struck/landed outside
 * the lines (an out serve's real depth, a contact well behind the baseline)
 * still has room to draw before `projectViewerDot`'s clamp kicks in.
 */
export const VIEWER_COURT = {
  // The DRAWABLE field: 7 m of apron behind each baseline and 8 m either side
  // of the centre line. Measured across every tracked shot (2026-09-21):
  // contacts reach 6.33 m behind the baseline and ±7.18 m laterally, and the
  // handoff frame's 44-unit apron (≈2.35 m / 7.7 ft) clamped ~9% of all
  // contact points onto its bottom edge. Landings have wild outliers (tens of
  // metres long) — those still clamp to this frame.
  viewBox: { minX: 77, minY: -117, w: 366, h: 706 },
  // Same 595/334 px-per-unit as the handoff frame, so 100% zoom is unchanged.
  artPx: { w: 652, h: 1258 },
  // The handoff frame (P2b): what "Fit the court" frames. The apron beyond it
  // is reached by panning or zooming out.
  courtFrame: { minX: 93, minY: -30, w: 334, h: 532 },
  doubles: { x: 135, y: 14, w: 250, h: 444 },
  singlesLeft: 166.25,
  singlesRight: 353.75,
  farBaselineY: 14,
  nearBaselineY: 458,
  farServiceY: 116.5,
  nearServiceY: 355.5,
  centreX: 260,
  netY: 236,
  netX1: 122,
  netX2: 398,
  lineWidth: 1.6,
  netWidth: 3,
  markRadius: 2.2,
  markStroke: 0.3,
} as const;

/* ── Depth/contact bands in the viewer (Phase 2B, Task 3) ─────────────────
 *
 * `viz-bands.ts` stores every divider in FEET FROM THE BASELINE — the one
 * space the band UI reads, writes and prints ("0 ft" is always "at the
 * baseline"). These two functions are the ONLY place that space is turned
 * into `VIEWER_COURT` viewBox units, so the band overlay and the dots it
 * sits behind can never be drawn to two different scales: the metres→units
 * factor is `SERVE_DEPTH_UNITS_PER_METER`, exactly what `projectViewerDot`
 * already uses for both halves.
 */

/** Metres in one foot, exactly. The same literal `viz-bands.ts`'s own
 *  metre-native bucketing uses (`5 * 0.3048 === 1.524` bit-for-bit), rather
 *  than dividing by the reciprocal `FT_PER_M`. */
const BAND_METRES_PER_FOOT = 0.3048;

/**
 * A band divider in feet-from-the-baseline → its `VIEWER_COURT.viewBox` y.
 *
 * - `"depth"` (return LANDINGS, the FAR half): `0` is `farBaselineY` (14) and
 *   increasing feet move DOWN the frame toward the net, so `COURT_HALF_FT`
 *   (≈38.993 ft = 11.885 m, the baseline→net distance) lands on `netY` (236).
 * - `"contact"` (return/rally CONTACT, the NEAR half): `0` is
 *   `nearBaselineY` (458); positive feet are BEHIND the baseline (a larger
 *   y, out past the court) and negative feet are INSIDE it (a smaller y,
 *   toward the net) — the same signing `contactDividersFt` itself carries.
 *
 * The result is clamped into `VIEWER_COURT.viewBox`, so an extreme divider
 * pins at the visible edge rather than drawing a rect off-canvas — the same
 * behaviour `projectViewerDot` gives a badly-out dot.
 */
export function viewerBandY(kind: "depth" | "contact", ft: number): number {
  const origin =
    kind === "depth" ? VIEWER_COURT.farBaselineY : VIEWER_COURT.nearBaselineY;
  const raw = origin + ft * BAND_METRES_PER_FOOT * SERVE_DEPTH_UNITS_PER_METER;
  return clampNum(
    raw,
    VIEWER_COURT.viewBox.minY,
    VIEWER_COURT.viewBox.minY + VIEWER_COURT.viewBox.h,
  );
}

/**
 * The n+1 horizontal edges of the n+1 bands `dividersFt` (ascending,
 * feet-from-the-baseline) cuts its half into — `[outerEdge, ...dividers,
 * outerEdge]`. Band `i` is the rect between `edges[i]` and `edges[i + 1]`,
 * in the SAME order `depthBandRows`/`contactBandRows` list their rows, so a
 * row and its rect are matched by index.
 *
 * The two OUTER edges are not dividers — they are how far the overlay is
 * allowed to cover its half:
 *
 * - `"depth"` starts at the FAR BASELINE (P2k: "DEEP starts at the FAR
 *   baseline") and ends on the net line. Every depth divider is inside that
 *   span: the editor's own bounds start half a foot past the baseline, and
 *   no preset puts one on or outside it.
 * - `"contact"` runs down to the bottom of the viewBox (a contact struck well
 *   behind the baseline), but its inside edge is CAPPED at the near service
 *   line: the innermost band is open-ended toward the net, and left uncapped
 *   it would wash the entire near half rather than reading as a band.
 *
 * Edges are always non-decreasing — a divider outside its half's own span is
 * clamped to the nearest edge, so a band can be empty but never inside-out.
 */
export function viewerBandEdges(
  kind: "depth" | "contact",
  dividersFt: number[],
): number[] {
  const [innerCap, outerCap] = viewerBandCaps(kind);

  const inner = dividersFt.map((ft) =>
    clampNum(viewerBandY(kind, ft), innerCap, outerCap),
  );
  const edges = [innerCap, ...inner, outerCap];
  for (let i = 1; i < edges.length; i++) {
    edges[i] = Math.max(edges[i], edges[i - 1]);
  }
  return edges;
}

/**
 * The viewBox-y span a kind's band DIVIDERS can be drawn in — the two caps
 * `viewerBandEdges` clamps every divider into: depth from the far baseline
 * to the net, contact from the near service line down to the bottom of the
 * viewBox. One definition, so the overlay's edges, the editor's handles and
 * the editor's clamp can never disagree about where a divider is.
 */
export function viewerBandCaps(kind: "depth" | "contact"): [number, number] {
  const vb = VIEWER_COURT.viewBox;
  return kind === "depth"
    ? [VIEWER_COURT.farBaselineY, VIEWER_COURT.netY]
    : [VIEWER_COURT.nearServiceY, vb.minY + vb.h];
}

/* ── The band editor's conversions (Phase 2B, Task 4) ─────────────────────
 *
 * The editor's rules are written in SCREEN pixels (a 2 px / 10 px keyboard
 * nudge, a 26 px minimum gap between dividers) but its reducer works in feet.
 * These are the only place the two meet, and they share `viewerBandY`'s own
 * scale so a handle can never drift off the band edge it moves.
 */

/** ViewBox units in one foot of band depth — `viewerBandY`'s own factor. */
const BAND_UNITS_PER_FOOT = BAND_METRES_PER_FOOT * SERVE_DEPTH_UNITS_PER_METER;

/**
 * `viewerBandY`'s inverse: a `VIEWER_COURT.viewBox` y → feet from that
 * kind's baseline (depth: the FAR baseline, growing toward the net; contact:
 * the NEAR baseline, positive = behind it). In both halves feet grow DOWN the
 * frame, so a drag's screen-y delta and its feet delta always share a sign.
 *
 * UNCLAMPED, unlike `viewerBandY`: the editor clamps in feet, in its reducer
 * (`band-editor-state.ts`), where the table's own bounds live.
 */
export function viewerBandFtFromY(
  kind: "depth" | "contact",
  y: number,
): number {
  const origin =
    kind === "depth" ? VIEWER_COURT.farBaselineY : VIEWER_COURT.nearBaselineY;
  return (y - origin) / BAND_UNITS_PER_FOOT;
}

/**
 * A vertical distance in SCREEN px → feet, at zoom `z`. One viewBox unit is
 * `(artPx.h * z) / viewBox.h` screen px vertically (the `<svg>` is sized
 * `artPx * z` with its viewBox held fixed — `viz-fullscreen-court.tsx`), so
 * the same pixels are fewer feet the further in the viewer is zoomed. Signed.
 */
export function viewerScreenPxToFt(px: number, z: number): number {
  const pxPerUnit = (VIEWER_COURT.artPx.h * z) / VIEWER_COURT.viewBox.h;
  return px / pxPerUnit / BAND_UNITS_PER_FOOT;
}

/**
 * A divider's y inside the court's pan layer (the wrapper the `<svg>` sits
 * in, `artPx * z` tall), in px — where the editor's HTML handle is drawn.
 * `viewerArtPoint`'s y, times `z`, so it lands exactly on the overlay's own
 * band edge (it goes through the same clamped `viewerBandY`).
 */
export function viewerBandLayerY(
  kind: "depth" | "contact",
  ft: number,
  z: number,
): number {
  const [innerCap, outerCap] = viewerBandCaps(kind);
  const y = clampNum(viewerBandY(kind, ft), innerCap, outerCap);
  return viewerArtPoint(0, y).y * z;
}

/**
 * Fix round 1: the feet a kind's divider can actually be DRAWN at —
 * `viewerBandCaps` converted back through `viewerBandFtFromY`. Depth ≈ [0,
 * 39] (the whole far half); contact ≈ [−18, 7.7] (the near service line to
 * the bottom of the viewBox), much narrower than the table's −39…30 CHECK.
 * The editor clamps to the intersection of the two, so a handle can never be
 * dragged somewhere it cannot be drawn (and pinned, stacked, unreachable).
 */
export function viewerBandDrawableFt(
  kind: "depth" | "contact",
): [number, number] {
  const [innerCap, outerCap] = viewerBandCaps(kind);
  return [viewerBandFtFromY(kind, innerCap), viewerBandFtFromY(kind, outerCap)];
}

/**
 * A point in `VIEWER_COURT.viewBox` coordinates → the `artPx` (595×948) pan
 * layer the viewer positions its transform against: the SVG `viewBox` →
 * element-size mapping the viewer's `<svg>` performs in the browser,
 * reproduced in TS so `viewerInitialTransform` can target a specific
 * on-screen spot before anything has rendered, and so the viewer's hover
 * readout can be positioned at a mark inside that same pan layer.
 *
 * The two aspect ratios agree to within 0.03% (334/532 vs 595/948), so the
 * letterboxing `preserveAspectRatio="xMidYMid meet"` leaves is a fraction of
 * a pixel and is deliberately ignored here.
 */
export function viewerArtPoint(
  viewBoxX: number,
  viewBoxY: number,
): { x: number; y: number } {
  return {
    x:
      ((viewBoxX - VIEWER_COURT.viewBox.minX) / VIEWER_COURT.viewBox.w) *
      VIEWER_COURT.artPx.w,
    y:
      ((viewBoxY - VIEWER_COURT.viewBox.minY) / VIEWER_COURT.viewBox.h) *
      VIEWER_COURT.artPx.h,
  };
}

/**
 * Projects a `VizDot`'s normalised court metres (`lateralM`/`depthM`, the
 * SAME fields `projectServeMetricDot`/`projectReturnDot` already read — see
 * `VizDot`'s own doc comment in `viz-model.ts`) onto `VIEWER_COURT`, sharing
 * the serve frame's scale (`SERVE_LATERAL_UNITS_PER_METER`/
 * `SERVE_DEPTH_UNITS_PER_METER`) rather than a third, independently-derived
 * pair — `VIEWER_COURT`'s far half IS `SERVE_COURT`'s box, unchanged.
 *
 * Per cut (this is the ONE place that has to agree with every other
 * frame's own convention — see each source function's doc comment):
 *
 * - `"serve"` / `"returnPlacement"` (landings, `servePlacementMetrics`/
 *   `pointToReturnDots`'s `"landing"` dot): `depthM` is metres PAST THE NET
 *   in the direction of travel (0 = net, negative = came down on the
 *   hitter's own side — a net ball) — the exact meaning
 *   `projectServeMetricDot`'s `depthPastNetM` already has. The dot draws in
 *   the FAR half: `y = netY − depthM · SERVE_DEPTH_UNITS_PER_METER`, the
 *   same formula `projectServeMetricDot` uses for `cy`.
 * - `"returnContact"` / `"rallyPosition"` (the hitter's own contact,
 *   `contactMetrics`): `depthM` is metres signed from the hitter's OWN
 *   baseline — positive BEHIND it (an out-of-court contact), negative
 *   INSIDE it (toward the net) — `projectReturnDot`'s `"contact"` `depthM`
 *   convention, unrelated to the net. The dot draws in the NEAR half:
 *   `y = nearBaselineY + depthM · SERVE_DEPTH_UNITS_PER_METER` (the mirror
 *   of the landing formula above, since the near half is the far half
 *   reflected across the net).
 *
 * Lateral sign is the SAME formula for all four cuts — deliberately, unlike
 * `projectReturnDot`, which needs two opposite-signed branches
 * (`"contact"` vs `"placement"`) ONLY because the in-shell return frame
 * composes an outer `rotate(90 240 104.5)` with an EXTRA CSS
 * `transform: rotate(180deg)` on `"placement"`'s own `<svg>` alone — two
 * branches that (per that function's own doc comment) still converge on the
 * SAME final on-screen sense: `lateralM > 0` (serve: screen-right by
 * construction; return: "the returner's right") always ends up
 * screen-right once every transform is composed, for BOTH branches. This
 * frame has no such rotation at all (`VIEWER_COURT` is drawn upright, one
 * frame, no per-cut `<svg>` transform) — so reproducing the in-shell
 * calculation's mismatched intermediate signs here would be reproducing an
 * artifact of a transform chain this frame doesn't have. One formula,
 * `x = centreX + lateralM · SERVE_LATERAL_UNITS_PER_METER`, already lands
 * `lateralM > 0` screen-right for every cut — the SAME final sense the two
 * in-shell branches (after their different intermediate signs) both
 * converge on. `tests/court-geometry.spec.ts` pins this against the
 * existing `projectServeMetricDot`/`projectReturnDot` fixtures (same inputs,
 * same left/right-of-centre verdict).
 *
 * `atNet` (`VizDot.atNet` — only `"serve"`/`"returnPlacement"` ever set it)
 * overrides the depth axis to draw exactly on the net line (`y = netY`) at
 * the dot's true lateral, per the task brief — simpler than the in-shell
 * frames' small net-gutter inset (`netGutterFor`), since this frame's net
 * line sits comfortably inside the viewBox on both sides already.
 *
 * Every result is clamped inside `VIEWER_COURT.viewBox`, inset by
 * `markRadius`, so a dot's full glyph (never just its centre) stays
 * on-canvas — the same "badly-out serve pins at the visible edge instead of
 * vanishing" behaviour `projectServeMetricDot` already has.
 */
export function projectViewerDot(
  cut: Cut,
  dot: Pick<VizDot, "lateralM" | "depthM" | "atNet">,
): { x: number; y: number } {
  const rawX =
    VIEWER_COURT.centreX + dot.lateralM * SERVE_LATERAL_UNITS_PER_METER;
  const isLanding = isLandingCut(cut);
  const rawY = dot.atNet
    ? VIEWER_COURT.netY
    : isLanding
      ? VIEWER_COURT.netY - dot.depthM * SERVE_DEPTH_UNITS_PER_METER
      : VIEWER_COURT.nearBaselineY + dot.depthM * SERVE_DEPTH_UNITS_PER_METER;

  const r = VIEWER_COURT.markRadius;
  const xMin = VIEWER_COURT.viewBox.minX + r;
  const xMax = VIEWER_COURT.viewBox.minX + VIEWER_COURT.viewBox.w - r;
  const yMin = VIEWER_COURT.viewBox.minY + r;
  const yMax = VIEWER_COURT.viewBox.minY + VIEWER_COURT.viewBox.h - r;

  return {
    x: clampNum(rawX, xMin, xMax),
    y: clampNum(rawY, yMin, yMax),
  };
}

// Contact/rally cuts zoom in relative to the plain "fit the whole court"
// scale landing cuts use — the task brief's own multiplier: close enough to
// read individual contact points without the far (unused) half of the court
// eating half the stage.
const VIEWER_CONTACT_ZOOM_MULTIPLIER = 1.6;

// Contact/rally cuts pin the near baseline at this fraction of the stage's
// OWN height (not the art's) — the task brief's own target spot, leaving
// headroom above for the near apron and enough below for the on-screen
// controls docked at the bottom of the fullscreen viewer.
const VIEWER_CONTACT_BASELINE_STAGE_FRACTION = 500 / 950;

/**
 * Which half of `VIEWER_COURT` a cut's marks land in, for the viewer's 100%
 * framing — `null` for the contact cuts, which keep their own framing.
 *
 * Every landing cut is the FAR half, for either subject: `projectViewerDot`
 * draws a landing at `netY − depthM · …`, and `depthM` is metres past the net
 * in the HITTER's direction of travel — the model normalises every shot to
 * its own hitter (`viz-model.ts`: the opponent's view is the opponent's own
 * shots, read from behind them), so "You" and "Opponent" both send their
 * shots away from the camera. Only net balls (`depthM < 0`, pinned to the net
 * line by `atNet` on serve) sit at or just short of the net.
 * `tests/court-geometry.spec.ts` pins this against the lightbox fixtures for
 * both subjects.
 */
export function viewerLandingHalf(cut: Cut): "far" | "near" | null {
  return isLandingCut(cut) ? "far" : null;
}

/**
 * The landing cuts' 100% frame, in `VIEWER_COURT.viewBox` units: the far half
 * of `courtFrame` — its own apron behind the far baseline down to the net —
 * plus `VIEWER_NET_GUTTER` past the net, so the net line and a net ball's mark
 * draw whole instead of half-cut by the stage's edge.
 */
// Wide enough for the serve chart's per-zone win % and count, drawn just
// past the net (`ZONE_PCT_Y` / `ZONE_COUNT_Y` in `lightbox-court.tsx`), so the
// 100% framing shows them rather than cropping them off.
const VIEWER_NET_GUTTER = 28;
export const VIEWER_LANDING_FRAME = {
  minX: VIEWER_COURT.courtFrame.minX,
  minY: VIEWER_COURT.courtFrame.minY,
  w: VIEWER_COURT.courtFrame.w,
  h: VIEWER_COURT.netY + VIEWER_NET_GUTTER - VIEWER_COURT.courtFrame.minY,
} as const;

/**
 * The Approaches cut's 100% frame: the whole length, baseline to baseline,
 * with `VIEWER_APPROACH_APRON` beyond each one. A pair is a contact in the
 * near half and a placement in the far half, so a landing half
 * (`VIEWER_LANDING_FRAME`) would open with every contact below the stage. The
 * apron is where a hitter strikes from behind the baseline, and where labels
 * on the strip ends draw. It is a little shorter than `courtFrame`'s 44-unit
 * apron so "Full court" is still a step out from here, not the same view.
 */
// ≈2.1 m (7 ft) past each baseline: room for "Placement" over the wing names
// above the far one and for "Contact" below the near one. This is the ceiling
// — at 44 this frame is as tall as `courtFrame` and "Full court" stops being a
// step out.
const VIEWER_APPROACH_APRON = 43;
export const VIEWER_APPROACH_FRAME = {
  minX: VIEWER_COURT.courtFrame.minX,
  minY: VIEWER_COURT.farBaselineY - VIEWER_APPROACH_APRON,
  w: VIEWER_COURT.courtFrame.w,
  h:
    VIEWER_COURT.nearBaselineY -
    VIEWER_COURT.farBaselineY +
    2 * VIEWER_APPROACH_APRON,
} as const;

/** Room above the net line in `VIEWER_NEAR_FRAME`: the net's own stroke. */
const VIEWER_NEAR_NET_GUTTER = 4;

/**
 * The near half's 100% frame: from the net down past the near baseline. What
 * every Contact view opens on, Returns included. The size of the landing
 * frame, so Placement and Contact open at one zoom wherever the longest band
 * name fits beside the court (`VIEWER_NEAR_LABEL_ROOM`); its top sits just over the
 * net line, not a gutter past it, so the ground goes to contacts struck from
 * behind the baseline. About 22% of tracked rally contacts are deeper than the
 * landing frame's own apron (2.35 m) and about 7% deeper than this one.
 */
export const VIEWER_NEAR_FRAME = {
  minX: VIEWER_LANDING_FRAME.minX,
  minY: VIEWER_COURT.netY - VIEWER_NEAR_NET_GUTTER,
  w: VIEWER_LANDING_FRAME.w,
  h: VIEWER_LANDING_FRAME.h,
} as const;

/** Viewbox units that the contact bands' longest
 *  name ("INSIDE THE BASELINE", mono caps) and its gap take up. */
const VIEWER_NEAR_LABEL_ROOM = 96;

/** What a court is framed as: a cut's own frame, or the whole near half. */
export type FrameCut = Cut | "nearHalf";

/** `frame`'s fit scale on `stage`, clamped to the zoom range. */
function frameFitZ(
  frame: { w: number; h: number },
  stage: Size,
  multiplier = 1,
): number {
  const pxPerUnit = VIEWER_COURT.artPx.w / VIEWER_COURT.viewBox.w;
  const fitZ = Math.min(
    stage.w / (frame.w * pxPerUnit),
    stage.h / (frame.h * pxPerUnit),
  );
  return clampNum(fitZ * multiplier, ZOOM_MIN, ZOOM_MAX);
}

/**
 * The whole court — `VIEWER_COURT.courtFrame`, the handoff's own view, not the
 * wide apron beyond it — fitted to `stage` and centred on both axes. The
 * lightbox's "Full court" control. Below 100% on every cut, since every
 * cut's 100% (`viewerInitialTransform`) is closer in than this.
 */
export function viewerFullCourtTransform(stage: Size): PanZoom {
  const frame = VIEWER_COURT.courtFrame;
  const z = frameFitZ(frame, stage);
  const centre = viewerArtPoint(
    frame.minX + frame.w / 2,
    frame.minY + frame.h / 2,
  );
  return clampPan(
    {
      z,
      px: stage.w / 2 - centre.x * z,
      py: stage.h / 2 - centre.y * z,
    },
    VIEWER_COURT.artPx,
    stage,
  );
}

/**
 * The fullscreen viewer's starting pan/zoom for `cut`, given the current
 * `stage` (viewport) size — `use-pan-zoom.ts` seeds its reducer with this on
 * mount and on every cut change, the `0` key comes back to it, and the zoom
 * readout calls it 100%. `zoomAbout`/`panBy` (`pan-zoom.ts`) take over from
 * user input.
 *
 * `"approaches"`: a pair per point, its contact in the near half and its
 * placement in the far half, so the whole length — `VIEWER_APPROACH_FRAME`,
 * both baselines and their aprons — fitted to the stage and centred on both
 * axes. Checked before the landing branch, which `isLandingCut` would
 * otherwise send it down.
 *
 * Landing cuts (`"serve"`, `"returnPlacement"`, `"rallyPlacement"`,
 * `"errors"`): the half the shots land in (`viewerLandingHalf` — the far
 * half), `VIEWER_LANDING_FRAME` fitted to the stage, horizontally centred,
 * with the net (and its small gutter) along the stage's BOTTOM edge — on a
 * stage taller than the half, the extra shows the far apron above, never the
 * empty near half. The serve sits as low as the other landing cuts (user
 * decision, 2026-11-10: it used to ride 20 units higher). The whole court is a zoom-out away (`viewerFullCourtTransform`).
 *
 * `"returnContact"`/`"rallyPosition"` (contact/rally cuts), unchanged: the
 * useful content is only the NEAR half, so start zoomed in
 * (`VIEWER_CONTACT_ZOOM_MULTIPLIER` × the whole court frame's fit) with the
 * near baseline placed at `VIEWER_CONTACT_BASELINE_STAGE_FRACTION` of the
 * stage's height and the court horizontally centred — solving
 * `stagePoint = px + artPoint · z` for `px`/`py` with that target
 * `stagePoint` and the near-baseline/centre-line `artPoint`s held fixed.
 *
 * Both branches clamp `z` to `[ZOOM_MIN, ZOOM_MAX]` before solving `px`/`py`,
 * then clamp the whole result with `clampPan` so a degenerate (very
 * small/large) `stage` can never seed a transform that immediately violates
 * `clampPan`'s own invariant.
 */
export function viewerInitialTransform(cut: FrameCut, stage: Size): PanZoom {
  const art = VIEWER_COURT.artPx;
  const centre = viewerArtPoint(VIEWER_COURT.centreX, 0);

  if (cut === "approaches") {
    const frame = VIEWER_APPROACH_FRAME;
    const z = frameFitZ(frame, stage);
    const middle = viewerArtPoint(0, frame.minY + frame.h / 2);
    return clampPan(
      {
        z,
        px: stage.w / 2 - centre.x * z,
        py: stage.h / 2 - middle.y * z,
      },
      art,
      stage,
    );
  }

  if (cut === "nearHalf") {
    const frame = VIEWER_NEAR_FRAME;
    const fit = frameFitZ(frame, stage);
    // Its longest band name sits left of the court: a tall stage, where the
    // court would fill the width, steps out until that name is on it too.
    const pxPerUnit = VIEWER_COURT.artPx.w / VIEWER_COURT.viewBox.w;
    const room =
      stage.w /
      pxPerUnit /
      (VIEWER_COURT.doubles.w + 2 * VIEWER_NEAR_LABEL_ROOM);
    const z = clampNum(
      Math.min(fit, room),
      Math.min(fit, frameFitZ(VIEWER_APPROACH_FRAME, stage)),
      fit,
    );
    const bottom = viewerArtPoint(0, frame.minY + frame.h);
    return clampPan(
      { z, px: stage.w / 2 - centre.x * z, py: stage.h - bottom.y * z },
      art,
      stage,
    );
  }

  if (viewerLandingHalf(cut) !== null) {
    const frame = VIEWER_LANDING_FRAME;
    const z = frameFitZ(frame, stage);
    const bottom = viewerArtPoint(0, frame.minY + frame.h);
    return clampPan(
      { z, px: stage.w / 2 - centre.x * z, py: stage.h - bottom.y * z },
      art,
      stage,
    );
  }

  const z = frameFitZ(
    VIEWER_COURT.courtFrame,
    stage,
    VIEWER_CONTACT_ZOOM_MULTIPLIER,
  );
  const nearBaseline = viewerArtPoint(0, VIEWER_COURT.nearBaselineY);
  return clampPan(
    {
      z,
      px: stage.w / 2 - centre.x * z,
      py: stage.h * VIEWER_CONTACT_BASELINE_STAGE_FRACTION - nearBaseline.y * z,
    },
    art,
    stage,
  );
}

/** Viewbox units of apron kept past the furthest mark (≈0.75 m). */
const PAN_MARK_MARGIN = 14;

/**
 * How far a drag, the wheel, a pinch, the zoom buttons and the keys can take
 * the court on `stage`. Zooming out stops at Full court. Panning stops at the
 * edge of what Full court frames (`VIEWER_COURT.courtFrame`), or a little past
 * the furthest of `marks` (viewBox points) when one lies beyond it, so every
 * mark can be reached and the court is never pushed off into empty apron.
 *
 * Up and down, that is widened to whatever the frame's 100% and Full court
 * show, so neither is outside its own limits (a phone's 100% runs on above the
 * court). Across, both framings are centred on the court, so the limits stay
 * symmetric about it.
 */
export function viewerPanLimits(
  cut: FrameCut,
  stage: Size,
  marks: readonly { x: number; y: number }[] = [],
): PanLimits {
  const home = viewerInitialTransform(cut, stage);
  const full = viewerFullCourtTransform(stage);
  const { courtFrame: frame, viewBox, centreX } = VIEWER_COURT;
  let half = frame.w / 2;
  let top: number = frame.minY;
  let bottom: number = frame.minY + frame.h;
  for (const { x, y } of marks) {
    half = Math.max(half, Math.abs(x - centreX) + PAN_MARK_MARGIN);
    top = Math.min(top, y - PAN_MARK_MARGIN);
    bottom = Math.max(bottom, y + PAN_MARK_MARGIN);
  }
  half = Math.min(half, viewBox.w / 2);
  const start = viewerArtPoint(centreX - half, Math.max(top, viewBox.minY));
  const end = viewerArtPoint(
    centreX + half,
    Math.min(bottom, viewBox.minY + viewBox.h),
  );
  return {
    minZ: Math.min(home.z, full.z),
    x0: start.x,
    x1: end.x,
    y0: Math.min(start.y, -home.py / home.z, -full.py / full.z),
    y1: Math.max(
      end.y,
      (stage.h - home.py) / home.z,
      (stage.h - full.py) / full.z,
    ),
  };
}

/* ── Full vertical court (Approaches cut) ──────────────────────────────────
 *
 * The Approaches cut draws a pair per point — where the approach was struck
 * and where it landed — so it needs both halves at once. This frame is the
 * landscape `RETURN_COURT` content (every rect/line constant reused as-is)
 * turned upright by ONE group, `rotate(-90 240 104.5)`, so the subject's
 * baseline (`RETURN_COURT.farBaselineX`, x=40) sits at the BOTTOM and the
 * opponent's (`RETURN_COURT.nearBaselineX`, x=440) at the TOP — the reverse
 * of which landscape baseline the return frames call "near", because there
 * the court is drawn from the returner's far side.
 *
 * Unlike the return frames, marks are NOT drawn inside that group: they are
 * projected to screen (viewBox) coordinates by `projectApproachPair` and
 * drawn on top, so a backhand triangle keeps its apex up with the unrotated
 * `trianglePointsFor("serve", …)`, and labels read upright.
 *
 * The rotation maps landscape (x, y) to screen (X, Y):
 *   X = netX + (y − centerY)       — landscape lateral becomes screen x
 *   Y = centerY − (x − netX)       — landscape depth becomes screen y
 * (`fullVerticalToScreen`). Ground truth for every number below is the
 * approved look, `work/approach-heatmap/02_design/references/approach-map-v9.html`.
 */
const FULL_VERTICAL_ROTATE_CX = RETURN_COURT.netX; // 240
const FULL_VERTICAL_ROTATE_CY = RETURN_COURT.centerY; // 104.5

/** Landscape `RETURN_COURT` coordinates → this frame's screen (viewBox) space. */
export function fullVerticalToScreen(
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: FULL_VERTICAL_ROTATE_CX + (y - FULL_VERTICAL_ROTATE_CY),
    y: FULL_VERTICAL_ROTATE_CY - (x - FULL_VERTICAL_ROTATE_CX),
  };
}

// Screen lines the viewBoxes and labels hang off.
const FV_CENTRE_X = fullVerticalToScreen(0, RETURN_COURT.centerY).x; // 240
const FV_NET_Y = fullVerticalToScreen(RETURN_COURT.netX, 0).y; // 104.5
const FV_SUBJECT_BASELINE_Y = fullVerticalToScreen(
  RETURN_COURT.farBaselineX,
  0,
).y; // 304.5
const FV_FAR_BASELINE_Y = fullVerticalToScreen(RETURN_COURT.nearBaselineX, 0).y; // -95.5
const FV_DOUBLES_HALF_W = RETURN_COURT.centerY - RETURN_COURT.doublesTop; // 92.5

// Apron beyond each edge of the court, in screen units. The opened view
// leaves room above the far baseline for the wing names and "Placement",
// and below the subject's baseline for "Contact"; the wall card is tighter
// so the court fills the art box's height.
const FV_OPEN_APRON = { side: 29.5, top: 46.5, bottom: 35.5 } as const;
const FV_CARD_APRON = { side: 17.5, top: 8.5, bottom: 9.5 } as const;

function fullVerticalViewBox(apron: {
  side: number;
  top: number;
  bottom: number;
}) {
  const minY = FV_FAR_BASELINE_Y - apron.top;
  return {
    minX: FV_CENTRE_X - FV_DOUBLES_HALF_W - apron.side,
    minY,
    w: 2 * (FV_DOUBLES_HALF_W + apron.side),
    h: FV_SUBJECT_BASELINE_Y + apron.bottom - minY,
  };
}

/** Singles-court thirds as seen by the hitter (`approach.ts`'s `laneOf`). */
export type FullVerticalLane = "left" | "middle" | "right";

const FV_SINGLES_W = RETURN_COURT.singlesBottom - RETURN_COURT.singlesTop;
/** Landscape lateral-y bounds of each hitter's-view third. Hitter's left is
 *  screen left, which is the smaller landscape y. */
const FV_LANE_Y: Record<FullVerticalLane, [number, number]> = {
  left: [RETURN_COURT.singlesTop, RETURN_COURT.singlesTop + FV_SINGLES_W / 3],
  middle: [
    RETURN_COURT.singlesTop + FV_SINGLES_W / 3,
    RETURN_COURT.singlesTop + (2 * FV_SINGLES_W) / 3,
  ],
  right: [
    RETURN_COURT.singlesTop + (2 * FV_SINGLES_W) / 3,
    RETURN_COURT.singlesBottom,
  ],
};

function laneScreenX(lane: FullVerticalLane): { x1: number; x2: number } {
  const [a, b] = FV_LANE_Y[lane];
  return {
    x1: fullVerticalToScreen(0, a).x,
    x2: fullVerticalToScreen(0, b).x,
  };
}

function laneLabel(lane: FullVerticalLane): { x: number; y: number } {
  const { x1, x2 } = laneScreenX(lane);
  return { x: (x1 + x2) / 2, y: FV_FAR_BASELINE_Y - 9.5 }; // y -105
}

export const FULL_COURT_VERTICAL = {
  /** The opened view's viewBox ("118 -142 244 482"). */
  viewBox: fullVerticalViewBox(FV_OPEN_APRON),
  /** The wall card's tighter viewBox ("130 -104 220 418"). */
  cardViewBox: fullVerticalViewBox(FV_CARD_APRON),
  /** Wraps the landscape `RETURN_COURT` court drawing (rects, lines, net). */
  groupTransform: `rotate(-90 ${FV_CENTRE_X} ${FV_NET_Y})`,
  /** Landscape depth-x of the subject's baseline (drawn at the bottom). */
  subjectBaselineX: RETURN_COURT.farBaselineX,
  /** Landscape depth-x of the opponent's baseline (drawn at the top). */
  opponentBaselineX: RETURN_COURT.nearBaselineX,
  /** Screen positions, in viewBox units. */
  centreX: FV_CENTRE_X,
  netY: FV_NET_Y,
  subjectBaselineY: FV_SUBJECT_BASELINE_Y,
  farBaselineY: FV_FAR_BASELINE_Y,
  /** Screen x-span of each hitter's-view third of the singles court. */
  lanes: {
    left: laneScreenX("left"),
    middle: laneScreenX("middle"),
    right: laneScreenX("right"),
  },
  /** Text anchors (text-anchor="middle"), all on the apron. */
  labels: {
    placement: { x: FV_CENTRE_X, y: FV_FAR_BASELINE_Y - 28.5 }, // -124
    contact: { x: FV_CENTRE_X, y: FV_SUBJECT_BASELINE_Y + 23.5 }, // 328
    /** Wing names, one above each third, just over the far baseline. */
    lanes: {
      left: laneLabel("left"),
      middle: laneLabel("middle"),
      right: laneLabel("right"),
    },
  },
} as const;

/**
 * Projects an Approaches dot to screen coordinates on `FULL_COURT_VERTICAL`.
 *
 * - **Placement** (the dot's own `lateralM`/`depthM`, `rallyLandingMetrics`'
 *   frame): depth is metres past the net, so it runs from the net up to the
 *   opponent's baseline at ≈11.885 m — the far (top) half.
 * - **Contact** (`pair`, `contactMetrics`' frame): depth is signed metres
 *   behind (+) / inside (−) the subject's own baseline, so it runs from the
 *   bottom baseline toward the net — the near (bottom) half. `null` when the
 *   dot has no `pair`.
 *
 * Lateral, for both: metres to the hitter's right as they face the net. The
 * hitter stands at the bottom facing up, so their right is screen right on
 * both halves — no per-mark sign flip, unlike `projectReturnDot`.
 *
 * Both points are clamped inside the opened `viewBox`, inset by one mark's
 * radius, so a wild out or a contact far behind the baseline sits at the
 * edge rather than vanishing.
 */
export function projectApproachPair(
  dot: Pick<VizDot, "lateralM" | "depthM" | "pair">,
): {
  placement: { x: number; y: number };
  contact: { x: number; y: number } | null;
} {
  const lateralY = (lateralM: number) =>
    RETURN_COURT.centerY + lateralM * LATERAL_UNITS_PER_METER;
  const placement = fullVerticalToScreen(
    RETURN_COURT.netX + dot.depthM * UNITS_PER_METER,
    lateralY(dot.lateralM),
  );
  const contact = dot.pair
    ? fullVerticalToScreen(
        FULL_COURT_VERTICAL.subjectBaselineX -
          dot.pair.depthM * UNITS_PER_METER,
        lateralY(dot.pair.lateralM),
      )
    : null;
  return {
    placement: clampToFullVertical(placement),
    contact: contact ? clampToFullVertical(contact) : null,
  };
}

function clampToFullVertical(p: { x: number; y: number }) {
  const vb = FULL_COURT_VERTICAL.viewBox;
  const m = RETURN_DOT_R;
  return {
    x: clampNum(p.x, vb.minX + m, vb.minX + vb.w - m),
    y: clampNum(p.y, vb.minY + m, vb.minY + vb.h - m),
  };
}
