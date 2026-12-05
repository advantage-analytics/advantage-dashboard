/**
 * The column-header row of a list table (`tables.md` rule 9): no hairline
 * under it, because a line at the text inset stops 16px short of the rows'
 * hover wash on each side. The space and the eyebrow type do the separating.
 * Shared by each table, its skeleton and its day zero so none can drift.
 */
export const TABLE_HEADER_PAD = "pt-3.5 pb-[7px]";

/** The bottom inset matches the 8px the hover wash keeps at the card's sides. */
export const TABLE_CARD_PADDING = "2px 24px 8px";

/** `TABLE_CARD_PADDING` as classes, for a scroll box's inner width. */
export const TABLE_CARD_PAD = "px-6 pt-0.5 pb-2";
