/**
 * Where the court panel's parts sit, one frame for both its courts
 * (`LabelCourtPanel` and `LabelPlaceCourt`), so selecting a stroke never moves
 * or resizes the court: one row of words, then the court (2026-12-23).
 */

export const COURT_FRAME = "flex min-h-0 flex-1 flex-col";

/** The title, and at its right whatever applies to the selected stroke. */
export const COURT_HEAD = "flex h-6 min-w-0 shrink-0 items-center gap-4";

export const COURT_TITLE =
  "tabular min-w-0 truncate text-[13px] leading-5 font-medium text-white";

/** The court's own box: all the rest. */
export const COURT_BODY = "mt-1 min-h-0 flex-1";
