/**
 * The label console's measurements. Pure: the film, the court and the points
 * rail on black (`label-black-view.tsx`), over the whole window. The rail's
 * width alone sizes it ({@link clampRailWidth}, kept under
 * {@link RAIL_WIDTH_STORAGE_KEY}): the film and the court take what is left.
 */

// ── The film ────────────────────────────────────────────────────────────────

/** What the court always keeps of the black stage's height. */
const BLACK_COURT_MIN = "max(320px, 40cqh)";

/**
 * The film's width on the black stage (a size container): the stage's, or —
 * where that would crowd the court out — 16:9 of the height the court leaves.
 * Never under 16:9 of 120px, for a window too short to honour both. Shared by
 * `LabelBlackView` and `/label/[sessionId]`'s skeleton, so the court does not
 * jump when the console mounts.
 */
export const BLACK_VIDEO_WIDTH = `min(100cqw, max(calc((100cqh - ${BLACK_COURT_MIN}) * 16 / 9), 213px))`;

// ── The rail ────────────────────────────────────────────────────────────────

/** The least the points rail may be: its rows still read whole. */
export const RAIL_MIN_PX = 520;
/** The most: past this the film is the one being squeezed. */
export const RAIL_MAX_PX = 880;
/** The default, and where a double-click on its handle puts it back. */
export const RAIL_DEFAULT_PX = 640;

/** One arrow press on the rail's handle. */
export const RAIL_KEY_STEP_PX = 16;

/** The rail's width in px, once its handle has moved. A key of its own. */
export const RAIL_WIDTH_STORAGE_KEY = "labels-rail-width";

/** `px` clamped to the rail's bounds; a non-finite number is the default. */
export function clampRailWidth(px: number): number {
  if (!Number.isFinite(px)) return RAIL_DEFAULT_PX;
  return Math.min(RAIL_MAX_PX, Math.max(RAIL_MIN_PX, Math.round(px)));
}

/**
 * The stored rail width (a bare number of px). Nothing, or anything that is
 * not a number, is the default; a number outside the bounds is clamped.
 */
export function parseRailWidth(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return RAIL_DEFAULT_PX;
  }
  return clampRailWidth(Number(raw));
}

/** Targets a window key handler leaves alone: the key belongs to the control. */
export const KEY_OWNER_SELECTOR =
  "input, select, textarea, button, a, [role='button'], [role='menu'], [role='dialog'], [role='alertdialog'], [contenteditable='true']";
