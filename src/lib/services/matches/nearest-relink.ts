/**
 * Re-point rows that hang off a match's points (a bookmark, a playlist item)
 * when the points are replaced: each row moves to the new point whose
 * `video_time` is nearest its old point's. A row whose old point had no time,
 * or with no timed point to go to, is dropped.
 *
 * Shared by label publish (`apply-session.ts`) and a rebuild from the vendor's
 * results (`persist-transcript.ts`), so the two keep the same rule.
 */

export interface RelinkTarget {
  id: string;
  video_time: number | null;
}

export function relinkToNearest<R extends Record<string, unknown>>(
  rows: readonly R[],
  oldTimes: ReadonlyMap<string, number | null>,
  targets: readonly RelinkTarget[],
): R[] {
  const timed = targets.filter(
    (p): p is { id: string; video_time: number } => p.video_time !== null,
  );
  if (timed.length === 0) return [];
  const relinked: R[] = [];
  for (const row of rows) {
    const t = oldTimes.get(row.point_id as string);
    if (t === null || t === undefined) continue;
    let nearest = timed[0];
    for (const p of timed) {
      if (Math.abs(p.video_time - t) < Math.abs(nearest.video_time - t)) {
        nearest = p;
      }
    }
    relinked.push({ ...row, point_id: nearest.id });
  }
  return relinked;
}
