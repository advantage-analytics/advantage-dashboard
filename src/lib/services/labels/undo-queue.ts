/**
 * Undo and Redo pressed while a change is still saving: they wait their turn,
 * since the server can only take back what has reached it.
 */
export type HistoryStep = "undo" | "redo";

/**
 * The next waiting step to run once every save has landed, or null when it no
 * longer holds: the change it was for was refused and already put back (one
 * more undo would take back the change before it), the session is not to be
 * edited now, or there is nothing left that way.
 */
export function nextHistoryStep(
  waiting: readonly HistoryStep[],
  now: {
    allowed: boolean;
    failed: boolean;
    undoEmpty: boolean;
    redoable: number;
  },
): HistoryStep | null {
  const step = waiting[0];
  if (!step || !now.allowed || now.failed) return null;
  const left = step === "undo" ? !now.undoEmpty : now.redoable > 0;
  return left ? step : null;
}
