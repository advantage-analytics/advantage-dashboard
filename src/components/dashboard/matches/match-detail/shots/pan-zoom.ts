/**
 * Pan/zoom reducer for the fullscreen court viewer (`viz-fullscreen.tsx`,
 * `use-pan-zoom.ts`). Pure TypeScript; no React, no DOM.
 *
 * Transform convention: an art-space point `(ax, ay)` maps to stage-space
 * (the viewer's viewport) as `(px + ax·z, py + ay·z)` — a CSS
 * `transform: translate(px, py) scale(z)` on a layer sized `art.w × art.h`,
 * with the stage's own origin at its top-left. `Size` describes either the
 * art (`{w, h}` in art pixels — 595×948 for `VIEWER_COURT.artPx`) or the
 * stage (the viewport the art is panned/zoomed within).
 *
 * Per the Global Constraints in
 * `docs/superpowers/plans/2026-09-20-visualizations-phase-2a.md`: this state
 * is session-only (a `useState`/`useReducer` in `use-pan-zoom.ts`), NEVER URL
 * state.
 */

export interface PanZoom {
  z: number;
  px: number;
  py: number;
}

export interface Size {
  w: number;
  h: number;
}

/**
 * Absolute bounds on `z` (art px → stage px). The lightbox's 100% is the
 * landing half fitted to the stage (`viewerInitialTransform`), roughly twice
 * the whole-court fit, so the floor sits low enough for "Full court"
 * (`viewerFullCourtTransform`) on a small stage and the ceiling high enough
 * that the half-court 100% still has the old headroom above it — the glide's
 * 150% included on a large screen. The per-stage floor is `PanLimits.minZ`.
 */
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 6;
export const WHEEL_STEP = 1.12;
export const BUTTON_STEP = 1.2;
export const KEY_PAN_PX = 40;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Clamp one axis of `px`/`py` given the art's scaled size on that axis
 * (`artSize · z`) against the stage's size on that axis.
 *
 * The rule (tested at both limits in `tests/viz-pan-zoom.spec.ts`):
 *
 * - **Scaled art ≤ stage** (the art fits, or fits exactly): the art may
 *   move only WITHIN the stage — it can never be panned past either edge,
 *   leaving a gap on one side and none on the other is fine, but the art
 *   must stay fully inside `[0, stageSize]`. That bounds the offset to
 *   `0 ≤ offset ≤ stageSize - scaledArtSize`.
 * - **Scaled art > stage** (the art overflows, the normal case once
 *   zoomed in): the stage must never show past the art's edge by more
 *   than half the stage's own size on that axis — so the court can't be
 *   panned away entirely and lost. That bounds the offset to
 *   `stageSize/2 - scaledArtSize ≤ offset ≤ stageSize/2`.
 *
 * Both branches reduce to the same shape at the boundary (`scaledArtSize
 * === stageSize`), where either formula clamps `offset` to exactly `0`.
 */
function clampAxis(
  offset: number,
  scaledArtSize: number,
  stageSize: number,
): number {
  if (scaledArtSize <= stageSize) {
    return clamp(offset, 0, stageSize - scaledArtSize);
  }
  return clamp(offset, stageSize / 2 - scaledArtSize, stageSize / 2);
}

/**
 * Clamp `t.px`/`t.py` (not `t.z`) so the art stays on-stage per `clampAxis`
 * above, independently on each axis. For the views the court is PUT in — its
 * framings and a glide, which must be able to centre a mark near the edge. A
 * hand's own pan and zoom are held tighter, to `PanLimits`.
 */
export function clampPan(t: PanZoom, art: Size, stage: Size): PanZoom {
  return {
    z: t.z,
    px: clampAxis(t.px, art.w * t.z, stage.w),
    py: clampAxis(t.py, art.h * t.z, stage.h),
  };
}

/**
 * How far a hand can take the court on one stage: the furthest-out zoom, and
 * the piece of art (art px) that may be brought into view. Built per frame and
 * stage by `viewerPanLimits` (`court-geometry.ts`).
 */
export interface PanLimits {
  minZ: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * One axis of a hand's pan or zoom, held inside `[a0, a1]` art px: the stage
 * never shows past either end, and an axis with less art than stage sits
 * centred.
 *
 * A glide may leave the view past an end (a mark by the sideline is still
 * centred, `centreOn`). From there the view is never snapped back: what was
 * already past the end stays allowed, `keep` of it, so the court can only come
 * back in.
 */
function limitAxis(
  offset: number,
  z: number,
  prevOffset: number,
  prevZ: number,
  a0: number,
  a1: number,
  stageSize: number,
  keep: number,
): number {
  const seen0 = -prevOffset / prevZ;
  const seen1 = (stageSize - prevOffset) / prevZ;
  const lo = a0 - Math.max(0, a0 - seen0) * keep;
  const hi = a1 + Math.max(0, seen1 - a1) * keep;
  if ((hi - lo) * z <= stageSize) return (stageSize - (hi + lo) * z) / 2;
  return clamp(offset, stageSize - hi * z, -lo * z);
}

function limitPan(
  next: PanZoom,
  prev: PanZoom,
  limits: PanLimits,
  stage: Size,
): PanZoom {
  // Zooming out gives back whatever a glide left past the limits, all of it by
  // the time the court is at its furthest out, so it arrives without a jump.
  const keep =
    next.z >= prev.z
      ? 1
      : clamp((next.z - limits.minZ) / (prev.z - limits.minZ), 0, 1);
  const held = {
    z: next.z,
    px: limitAxis(
      next.px,
      next.z,
      prev.px,
      prev.z,
      limits.x0,
      limits.x1,
      stage.w,
      keep,
    ),
    py: limitAxis(
      next.py,
      next.z,
      prev.py,
      prev.z,
      limits.y0,
      limits.y1,
      stage.h,
      keep,
    ),
  };
  // A court held against an end stays the same object, so React skips the
  // render for a drag or wheel that moved nothing.
  return held.z === prev.z && held.px === prev.px && held.py === prev.py
    ? prev
    : held;
}

/**
 * Zoom by `factor` (e.g. `WHEEL_STEP` or `1/WHEEL_STEP`) about `anchor`, a
 * point in STAGE coordinates (the cursor, or the stage's centre for
 * keyboard/button zoom). `z` is held to `[limits.minZ, ZOOM_MAX]` first;
 * `px`/`py` are then solved so the art point that was under `anchor` before
 * the zoom is still under it after, and finally held inside `limits`.
 */
export function zoomAbout(
  t: PanZoom,
  factor: number,
  anchor: { x: number; y: number },
  limits: PanLimits,
  stage: Size,
): PanZoom {
  // A glide can sit further out than the floor (a pair kept whole on a small
  // stage); zooming out from there must not zoom in.
  const z = clamp(t.z * factor, Math.min(limits.minZ, t.z), ZOOM_MAX);
  const artX = (anchor.x - t.px) / t.z;
  const artY = (anchor.y - t.py) / t.z;
  return limitPan(
    { z, px: anchor.x - artX * z, py: anchor.y - artY * z },
    t,
    limits,
    stage,
  );
}

/**
 * Pan by `(dx, dy)` stage pixels at the current zoom — a drag delta or
 * `KEY_PAN_PX` arrow-key step — held inside `limits`.
 */
export function panBy(
  t: PanZoom,
  dx: number,
  dy: number,
  limits: PanLimits,
  stage: Size,
): PanZoom {
  return limitPan({ z: t.z, px: t.px + dx, py: t.py + dy }, t, limits, stage);
}

/**
 * A pinch's zoom factor from a wheel event's `deltaY`. Trackpad pinches (and
 * ctrl/cmd + wheel) arrive as a stream of small deltas, so the factor is
 * CONTINUOUS — `exp(-deltaY * k)` — instead of the old fixed 12% per event,
 * which made a gentle pinch lurch. One event is capped (`PINCH_MAX_DELTA`) so
 * a physical wheel's 100-unit notch is a firm step, not a jump across the
 * whole range.
 */
export const PINCH_SENSITIVITY = 0.006;
export const PINCH_MAX_DELTA = 40;
export function wheelZoomFactor(deltaY: number): number {
  const d = clamp(deltaY, -PINCH_MAX_DELTA, PINCH_MAX_DELTA);
  return Math.exp(-d * PINCH_SENSITIVITY);
}

/** A wheel delta in pixels, whatever `deltaMode` the device reports. */
export function wheelDeltaPx(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 16; // lines
  if (deltaMode === 2) return delta * 400; // pages
  return delta;
}

/** `2.2` → `"220%"` — rounded, not truncated. */
export function zoomPercentLabel(z: number): string {
  return `${Math.round(z * 100)}%`;
}

/* ── Glide (selecting a mark) ──────────────────────────────────────────── */

/** How long a selected mark takes to glide to the stage's centre. */
export const GLIDE_MS = 320;
/** The glide's zoom floor, relative to the cut's 100%: below it the glide
 *  also zooms in to it; at or above it the zoom is kept. */
export const GLIDE_MIN_RELATIVE_ZOOM = 1.5;

/**
 * A CSS `cubic-bezier(x1, y1, x2, y2)` timing function as a plain
 * `progress → eased progress` function (Newton's method on x, bisection as the
 * fallback), so a requestAnimationFrame tween eases exactly as the same curve
 * would in CSS.
 */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (s: number) => ((ax * s + bx) * s + cx) * s;
  const sampleY = (s: number) => ((ay * s + by) * s + cy) * s;
  const slopeX = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(s) - t;
      if (Math.abs(err) < 1e-6) return sampleY(s);
      const d = slopeX(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = t;
    for (let i = 0; i < 30; i++) {
      const x = sampleX(s);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return sampleY(s);
  };
}

/** The glide's ease-out, `cubic-bezier(0.16, 1, 0.3, 1)`. */
export const glideEase = cubicBezier(0.16, 1, 0.3, 1);

/** The art point at the stage's centre under `t`. */
export function stageCentreArtPoint(
  t: PanZoom,
  stage: Size,
): { x: number; y: number } {
  return { x: (stage.w / 2 - t.px) / t.z, y: (stage.h / 2 - t.py) / t.z };
}

/**
 * The transform that puts the art point `point` at the stage's centre at
 * zoom `z` (clamped to the zoom range), then `clampPan`ned — near the art's
 * edge the clamp may stop it a little short of dead centre.
 */
export function centreOn(
  point: { x: number; y: number },
  z: number,
  art: Size,
  stage: Size,
): PanZoom {
  const zz = clamp(z, ZOOM_MIN, ZOOM_MAX);
  return clampPan(
    { z: zz, px: stage.w / 2 - point.x * zz, py: stage.h / 2 - point.y * zz },
    art,
    stage,
  );
}

/**
 * One frame of a glide from `from` to `to` at eased progress `e` (0..1). The
 * stage-centre's art point and the zoom travel together, so the court moves
 * in one straight line toward the mark while the zoom eases in — rather than
 * interpolating `px`/`py` directly, which curves when the zoom changes. `e = 1`
 * is `to` exactly.
 */
export function glideFrame(
  from: PanZoom,
  to: PanZoom,
  e: number,
  art: Size,
  stage: Size,
): PanZoom {
  if (e >= 1) return to;
  if (e <= 0) return from;
  const a = stageCentreArtPoint(from, stage);
  const b = stageCentreArtPoint(to, stage);
  const z = from.z + (to.z - from.z) * e;
  const x = a.x + (b.x - a.x) * e;
  const y = a.y + (b.y - a.y) * e;
  return clampPan(
    { z, px: stage.w / 2 - x * z, py: stage.h / 2 - y * z },
    art,
    stage,
  );
}
