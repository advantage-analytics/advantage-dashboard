/** What the flag reads of the report (`report-flag-harness.tsx`). */
export const useMatchData = () => ({
  match: (window as unknown as { flagMatch: unknown }).flagMatch,
});
export const useMatchReport = () => ({
  meta: { canClean: true },
  actions: { openCleaning: () => {} },
});
export const useMatchAskHref = () => "#";
