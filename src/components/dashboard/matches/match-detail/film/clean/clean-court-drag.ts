/**
 * Moving a mark on Check match's court: it goes as far as the pointer went,
 * from where the ball really was, not to where the pointer is.
 *
 * A place deeper than the drawing is shown on its edge. Read off the pointer,
 * picking such a mark up to move it sideways saved it AT the edge, and its
 * depth was lost with nothing on screen to say so. Percent of the court box,
 * unclamped (`courtPercent`). Pure.
 */

import { COURT_LENGTH_M } from "../film-court";

export type Pct = { x: number; y: number };

/** How deep behind a baseline a mark can be put by hand, metres. */
const DEEPEST_M = 8;

function along(at: number, moved: number, pull: number): number {
  if (at >= 0 && at <= 100) return at + moved;
  const outward = at < 0 ? -1 : 1;
  if (moved * outward >= 0) return at + moved;
  // Pulled in off the edge: a wobble is not a pull.
  const pulled = Math.abs(moved) - pull;
  return pulled <= 0 ? at : (at < 0 ? 0 : 100) - outward * pulled;
}

/**
 * Where a mark at `at` is once the pointer has moved by `moved`. `pull` is how
 * far one held on the edge is drawn in before it leaves its real place, all
 * percent of the box.
 */
export function carryMark(at: Pct, moved: Pct, pull: Pct): Pct {
  return {
    x: along(at.x, moved.x, pull.x),
    y: along(at.y, moved.y, pull.y),
  };
}

/** A mark's own half width: where the edge holds it, so none of it is cut. */
export const EDGE_PX = 7;

/**
 * How far, in px, a press at `press` is from the mark at `at` AS DRAWN: one
 * at the edge is held `EDGE_PX` inside it. Measured to the edge itself, a
 * press on the inner side of such a mark missed it, and placed a new one.
 */
export function markDistance(
  at: Pct,
  press: Pct,
  size: { width: number; height: number },
): number {
  const away = (a: number, p: number, length: number) =>
    Math.min(length - EDGE_PX, Math.max(EDGE_PX, (a / 100) * length)) -
    (p / 100) * length;
  return Math.hypot(
    away(at.x, press.x, size.width),
    away(at.y, press.y, size.height),
  );
}

/** Metres behind the nearer baseline; null for a place between the two. */
export function behindBaseline(y: number): number | null {
  const m = Math.max(-y, y - COURT_LENGTH_M);
  return m >= 0.05 ? m : null;
}

/**
 * `y` no deeper than the pointer may put it: `DEEPEST_M` behind a baseline, or
 * where the mark already was when that is deeper.
 */
export function keepDepth(y: number, was: number | null): number {
  const limit = Math.max(
    DEEPEST_M,
    was === null ? 0 : (behindBaseline(was) ?? 0),
  );
  return Math.min(COURT_LENGTH_M + limit, Math.max(-limit, y));
}
