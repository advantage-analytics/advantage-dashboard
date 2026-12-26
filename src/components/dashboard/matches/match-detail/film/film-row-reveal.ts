/**
 * How a point row reveals its trailing action: the Video tab's recipe, shared
 * with the labelling console's rail (`admin/labels/label-black-point-row.tsx`).
 *
 * The row is `group/row`. The action sits over the row's right edge, out of
 * flow, and fades in; the score slides 26px left out from under it, on hover
 * and on focus anywhere in the row. Nothing changes width, so no column
 * re-lays. A row whose action is lit at rest holds both. Under reduced motion
 * the slide is `motion-safe:` only; the fade stays.
 *
 * Whole string literals: Tailwind reads these classes off this file.
 */

/** The score's transition — the slide's duration and curve. */
export const FILM_ROW_SLIDE_TRANSITION =
  "transition-transform duration-[var(--duration-hover)] ease-[var(--ease-primary)]";

/** The score, slid aside for good: the action is lit at rest. */
export const FILM_ROW_SLIDE_HELD = "-translate-x-[26px]";

/** The score, sliding aside while the row is hovered or holds focus — and
 *  held aside on touch, where the action is lit at rest (no hover to wait for). */
export const FILM_ROW_SLIDE_ON_REACH =
  "motion-safe:group-focus-within/row:-translate-x-[26px] motion-safe:group-hover/row:-translate-x-[26px] touch:-translate-x-[26px]";

/** The action's transition, and its own keyboard focus showing it. */
export const FILM_ROW_ACTION_TRANSITION =
  "transition-[opacity,background-color,color] duration-[var(--duration-hover)] focus-visible:opacity-100";

/** The action, lit at rest. */
export const FILM_ROW_ACTION_HELD = "opacity-100";

/** The action, hidden until the row is hovered or holds focus. A finger has
 *  no hover, so on touch it is lit at rest, the score slid aside above. */
export const FILM_ROW_ACTION_ON_REACH =
  "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 touch:opacity-100";

/**
 * A row with a second action at its edge (an error's ⋯, `point-error-tags.tsx`):
 * the score clears both, and the first action stands one place in. The row
 * stays reached while that action's menu is open, so nothing slides back
 * under a menu the pointer has moved into.
 */
export const FILM_ROW_SLIDE_ON_REACH_TWO =
  "motion-safe:group-focus-within/row:-translate-x-[52px] motion-safe:group-hover/row:-translate-x-[52px] motion-safe:group-has-[[aria-expanded=true]]/row:-translate-x-[52px] touch:-translate-x-[52px]";

/** The score of such a row, slid aside for good: its first action is lit at
 *  rest one place in, so the score rests clear of it. */
export const FILM_ROW_SLIDE_HELD_TWO = "-translate-x-[52px]";

/**
 * With three at the edge there is no room beside the row's words for the score
 * to slide into, so it steps out while the row is reached.
 */
export const FILM_ROW_SCORE_OUT_ON_REACH =
  "transition-[transform,opacity] group-focus-within/row:opacity-0 group-hover/row:opacity-0 group-has-[[aria-expanded=true]]/row:opacity-0 touch:opacity-0";

/** The second action: hidden until the row is reached, lit while its menu is open. */
export const FILM_ROW_SECOND_ACTION =
  "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 touch:opacity-100";
