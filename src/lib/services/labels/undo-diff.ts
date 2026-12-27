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

import { orderLabelShots, type LabelPoint } from "./session";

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

/** Where an edit was made: its point, and its shot where it was one shot's. */
export interface EditPlace {
  pointId: string;
  shotId?: string;
  /** Every row as it stood before the edit: what `rowsAhead` draws. */
  before?: LabelPoint[];
}

/** A point row whose insert is still in flight (the console's `insertPoint`). */
export const PENDING_POINT_PREFIX = "pending-point-";

/** An id the server has not answered yet. */
const isPending = (id: string) => id.startsWith(PENDING_POINT_PREFIX);

/**
 * The rows an Undo or a Redo of the newest edit goes to, drawn while the
 * server is still asked: its answer is what stands. Null where they are not
 * known: an edit from before a reload, one of several made from the same rows
 * (a tick that answers questions first), or rows holding an unanswered id.
 */
export function rowsAhead(
  trail: readonly EditPlace[],
  now: readonly LabelPoint[],
): LabelPoint[] | null {
  const before = trail.at(-1)?.before;
  if (!before || trail.at(-2)?.before === before) return null;
  if (
    before.some(
      (point) =>
        isPending(point.id) || point.shots.some((shot) => isPending(shot.id)),
    )
  ) {
    return null;
  }
  return changedRows(now, before).length > 0 ? before : null;
}

/**
 * The rows once the server has answered: `answered` in place of those drawn
 * ahead of it, `ahead`. Nothing edited since, they give way whole. With an edit
 * since, only what the two differ on does, so a refused Undo is put back and a
 * wrong guess leaves nothing behind.
 */
export function rowsAnswered(
  rows: LabelPoint[],
  ahead: LabelPoint[],
  answered: LabelPoint[],
): LabelPoint[] {
  if (rows === ahead) return answered;
  const kept = new Set(answered.map((point) => point.id));
  const gone = ahead.filter((p) => !kept.has(p.id)).map((p) => p.id);
  return applyUndoDiff(rows, changedRows(ahead, answered), gone);
}

/** The rows of `next` that are not the very ones in `rows`. */
export function changedRows(
  rows: readonly LabelPoint[],
  next: readonly LabelPoint[],
): LabelPoint[] {
  const same = new Set(rows);
  return next.filter((point) => !same.has(point));
}

/**
 * The shot an edit of a point was made on: `held`, the one selected, where the
 * edit changed it, else the first it did. Null where it changed no shot, or
 * the point's server with them, which gives every shot to the other player.
 */
export function editedShotId(
  was: LabelPoint | undefined,
  now: LabelPoint | undefined,
  held: string | null = null,
): string | null {
  if (!was || !now) return null;
  const before = new Map(was.shots.map((s) => [s.id, JSON.stringify(s)]));
  const after = new Map(now.shots.map((s) => [s.id, JSON.stringify(s)]));
  const differs = (id: string) => before.get(id) !== after.get(id);
  if (held !== null && differs(held)) return held;
  if (was.server !== now.server) return null;
  const all = new Map([...was.shots, ...now.shots].map((s) => [s.id, s]));
  return (
    orderLabelShots([...all.values()]).find((s) => differs(s.id))?.id ?? null
  );
}

/**
 * The shot to go back to for an edit made on `shotId`: that one, or the one
 * before it where the Undo or Redo took it out. Null for none.
 */
export function shotToLandOn(
  was: LabelPoint | undefined,
  now: LabelPoint | undefined,
  shotId: string | null | undefined,
): string | null {
  if (!shotId || !now) return null;
  const live = new Set(
    now.shots.filter((s) => s.status !== "deleted").map((s) => s.id),
  );
  if (live.has(shotId)) return shotId;
  const all = new Map(
    [...(was?.shots ?? []), ...now.shots].map((s) => [s.id, s]),
  );
  const order = orderLabelShots([...all.values()]).map((s) => s.id);
  return (
    order.slice(0, order.indexOf(shotId) + 1).findLast((id) => live.has(id)) ??
    null
  );
}

/**
 * Where an Undo or a Redo should leave the labeller: the point the action was
 * made on, and the shot where the trail has it. `trail` holds the places
 * edited in this visit, oldest first. The
 * newest of them the answer touched is it: a fix the action brought to another
 * game is touched too, but was never edited. After a reload the trail is
 * empty: the point whose tick moved, then the open one, then the first.
 * Null where no point is left to go to.
 */
export function undoLanding(
  trail: readonly EditPlace[],
  before: readonly LabelPoint[],
  changed: readonly LabelPoint[],
  openId: string | null,
): { pointId: string | null; shotId?: string; trail: EditPlace[] } {
  const live = changed.filter((point) => point.status !== "deleted");
  const ids = new Set(live.map((point) => point.id));
  const at = trail.findLastIndex((place) => ids.has(place.pointId));
  if (at !== -1) {
    return { ...trail[at], trail: trail.toSpliced(at, 1) };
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

/**
 * What a request of kept edits answered, over the rows: `asked` is the rows as
 * it went out, `answered` the points it touched, or every one when `whole`. A
 * point changed since keeps what it shows: the next request is about it.
 */
export function heldAnswer(
  asked: readonly LabelPoint[],
  answered: readonly LabelPoint[],
  whole: boolean,
): (rows: LabelPoint[]) => LabelPoint[] {
  const was = new Map(asked.map((point) => [point.id, point]));
  const now = new Set(answered.map((point) => point.id));
  return (rows) => {
    const here = new Map(rows.map((point) => [point.id, point]));
    const unchanged = (id: string) => here.get(id) === was.get(id);
    const settled = answered.filter((point) => unchanged(point.id));
    const gone = whole
      ? rows.filter((p) => !now.has(p.id) && unchanged(p.id)).map((p) => p.id)
      : [];
    return settled.length + gone.length > 0
      ? applyUndoDiff(rows, settled, gone)
      : rows;
  };
}
