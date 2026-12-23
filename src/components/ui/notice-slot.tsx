import type { ReactNode } from "react";

/**
 * One place on a page for grey notes, and never more than one of them.
 *
 * Give it every note that place can show, most important first. It draws the
 * first that applies and nothing else, so two bars cannot stack however many
 * facts are true at once. Two facts that belong together are one note with one
 * sentence each, not two notes.
 *
 * A note is `condition && <Bar />`. The condition has to be in the list: a
 * component that decides for itself to render nothing still counts as the
 * first note here, and would leave the slot empty.
 *
 * The rule: `.skills/advantage-analytics-design/reference/primitives.md`,
 * Notice strips. `scripts/check-design-drift.mjs` counts the bars per file.
 */
export function NoticeSlot({ notes }: { notes: readonly ReactNode[] }) {
  return (
    notes.find(
      (note) => note !== null && note !== undefined && note !== false,
    ) ?? null
  );
}
