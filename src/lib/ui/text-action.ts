/**
 * The design system's blue text actions. One spelling each, so the hover and
 * focus treatment cannot drift between surfaces; build on them rather than
 * restating the classes.
 *
 * A bare word has no box, so the global ring would sit tight against its
 * letters. `focus-room` (`src/styles/design-system/focus.css`) draws the ring
 * 8px out on each side and 4px above and below without moving the word.
 */

/** Colour and hover, with no size and no focus treatment of its own. */
const BLUE_WORD =
  "text-[var(--blue)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--blue-hover)]";

/**
 * An action that already has padding and a radius of its own (a small chip in a
 * bar): 12px medium, and the normal ring around its box.
 */
export const TEXT_ACTION_BOXED_CLASS = `cursor-pointer text-[12px] font-medium ${BLUE_WORD} disabled:opacity-60`;

/**
 * A quiet blue word that acts, for a row or note that already carries the
 * emphasis ("Got it", "Clear all"): 12px medium, ring with room.
 */
export const TEXT_ACTION_CLASS = `focus-room ${TEXT_ACTION_BOXED_CLASS}`;

/**
 * A blue link inside a sentence: the sentence's own size and weight. No
 * `focus-room`: it would cover the words beside it, and its one pseudo-element
 * cannot follow a link that wraps. The normal ring does both.
 */
export const TEXT_LINK_CLASS = `cursor-pointer rounded-[var(--radius-cell)] ${BLUE_WORD}`;
