/**
 * How the console takes an Undo's answer (undo-session.ts): a diff, not the
 * session. `changed` points replace the console's rows of the same id — or
 * join them, for a point the rewind re-inserted — `removedPointIds` leave,
 * and the rows go back into the rail's order, `point_index` then id, the
 * order the server reads them in. Pure, so the console spec can run it over
 * the fixture; the console recomputes everything else (scores, marks, locks)
 * from the merged rows as it does after any edit.
 *
 * An undone split or combine moves strokes between two points: both come
 * back in `changed`, each rebuilt whole with the shots it now owns, so a
 * stroke never appears under two points or none.
 */

import type { LabelPoint } from "./session";

export function applyUndoDiff(
  rows: readonly LabelPoint[],
  changed: readonly LabelPoint[],
  removedPointIds: readonly string[],
): LabelPoint[] {
  const removed = new Set(removedPointIds);
  const replacement = new Map(changed.map((point) => [point.id, point]));
  const merged: LabelPoint[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (removed.has(row.id)) continue;
    merged.push(replacement.get(row.id) ?? row);
    seen.add(row.id);
  }
  for (const point of changed) {
    if (seen.has(point.id) || removed.has(point.id)) continue;
    merged.push(point);
    seen.add(point.id);
  }
  return merged.sort(
    (a, b) =>
      a.pointIndex - b.pointIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * Where an Undo or a Redo should leave the labeller: the point the action was
 * made on. `trail` holds the points edited in this visit, oldest first. The
 * newest of them the answer touched is it: a fix the action brought to another
 * game is touched too, but was never edited. After a reload the trail is
 * empty: the point whose tick moved, then the open one, then the first.
 * Null where no point is left to go to.
 */
export function undoLanding(
  trail: readonly string[],
  before: readonly LabelPoint[],
  changed: readonly LabelPoint[],
  openId: string | null,
): { pointId: string | null; trail: string[] } {
  const live = changed.filter((point) => point.status !== "deleted");
  const ids = new Set(live.map((point) => point.id));
  const at = trail.findLastIndex((id) => ids.has(id));
  if (at !== -1) {
    return { pointId: trail[at], trail: trail.toSpliced(at, 1) };
  }
  const was = new Map(before.map((point) => [point.id, point]));
  const ticked = live.find((point) => {
    const old = was.get(point.id);
    return old && (old.checkedAt === null) !== (point.checkedAt === null);
  });
  const first = live.toSorted((a, b) => a.pointIndex - b.pointIndex)[0];
  const pointId =
    ticked?.id ??
    (openId !== null && ids.has(openId) ? openId : (first?.id ?? null));
  return { pointId, trail: [...trail] };
}
