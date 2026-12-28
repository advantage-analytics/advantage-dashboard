/**
 * How a point ended, while edits to it are still saving.
 *
 * The server settles the ending in the same call as a shot edit, so the console
 * settles it at once by the same rule: a stored ending that disagrees with the
 * rows asks "Winner by …?" about a change the save is already making. With two
 * edits on the way, the first one's answer describes a point the second has
 * since moved on. Drawn, it puts the old ending back for as long as the second
 * takes, and the question flashes. So an answer is only remembered while
 * another edit to the point is out, and the last one home is drawn.
 *
 * One `EndingFollows` per console. Pure but for its own count.
 */

import {
  deriveEnding,
  endingPatchForShotChange,
  endingPatchTo,
} from "@/lib/services/labels/ending-derived";
import {
  applyLabelPointPatch,
  type LabelPointPatch,
} from "@/lib/services/labels/edit";
import type { LabelPointEndingSynced } from "@/lib/services/labels/ending-session";
import {
  isNonPointEnding,
  type LabelPoint,
} from "@/lib/services/labels/session";

interface Track {
  /** Edits to the point still saving. */
  open: number;
  /** The point's ending as the server last had it. */
  stored: LabelPointEndingSynced;
  /** As these edits last drew it: a row reading otherwise was moved since. */
  drawn: LabelPointEndingSynced;
  /** Something moved it: with nothing moved the row is left as it is. */
  moved: boolean;
}

export interface EndingFollow {
  /** The ending the edit calls for, on the rows as they stand. */
  apply: (rows: LabelPoint[]) => LabelPoint[];
  /**
   * The edit's answer is in: `stored` is the ending the server settled, none
   * when it settled nothing or refused. Called once, outside a state update.
   * `last` says no other edit to the point is out, which is when `draw` sets
   * the row to what the server holds.
   */
  land: (stored?: Partial<LabelPointEndingSynced>) => {
    last: boolean;
    draw: (rows: LabelPoint[]) => LabelPoint[];
  };
  /**
   * The edit was undone before it was sent, the newest on its point: as if it
   * had never begun. Its rows are the caller's to put back.
   */
  back: () => void;
}

type EndingPatch = Pick<LabelPointPatch, "ending" | "ended_by" | "winner">;

/** The shot edit's ending, as the server will settle it (`syncEndingAfterShotChange`). */
export function shotEndingPatch(
  before: LabelPoint | null | undefined,
  after: LabelPoint | null | undefined,
  ghosts: boolean,
): EndingPatch | null {
  return before && after
    ? endingPatchForShotChange(before, after, ghosts)
    : null;
}

/**
 * What a point edit takes with it: a winner picked alone lets the ending
 * follow the rows (`writeLabelPointEdit`), and never the winner itself.
 */
export function pointEndingPatch(
  before: LabelPoint,
  patch: LabelPointPatch,
  ghosts: boolean,
): EndingPatch | null {
  if (!("winner" in patch) || "ending" in patch || "ended_by" in patch) {
    return null;
  }
  const after = applyLabelPointPatch(before, patch);
  if (isNonPointEnding(after.ending)) return null;
  const now = deriveEnding(after, ghosts);
  return now ? endingPatchTo(after, now, false) : null;
}

/**
 * `ids` with the ending their joined or parted rows give them, as a combine
 * and a split leave it on the server (`plannedReconcile`): the status stays
 * as the operation wrote it.
 */
export function withReconciledEndings(
  rows: readonly LabelPoint[],
  ids: readonly string[],
  ghosts: boolean,
): LabelPoint[] {
  return rows.map((point) => {
    if (!ids.includes(point.id) || isNonPointEnding(point.ending)) return point;
    const now = deriveEnding(point, ghosts);
    const patch = now && endingPatchTo(point, now);
    return patch
      ? { ...applyLabelPointPatch(point, patch), status: point.status }
      : point;
  });
}

const endingOf = (point: LabelPoint): LabelPointEndingSynced => ({
  ending: point.ending,
  endedBy: point.endedBy,
  winner: point.winner,
  status: point.status,
});

const sameEnding = (a: LabelPointEndingSynced, b: LabelPointEndingSynced) =>
  a.ending === b.ending &&
  a.endedBy === b.endedBy &&
  a.winner === b.winner &&
  a.status === b.status;

export class EndingFollows {
  private readonly tracks = new Map<string, Track>();

  /**
   * An edit to `before` goes out, and `patch` is the ending it brings.
   * `shotId` finds the row again should the point's own id change meanwhile (a
   * split's draft point replaced by the saved one).
   */
  begin(
    before: LabelPoint | null | undefined,
    patch: EndingPatch | null,
    shotId?: string,
  ): EndingFollow {
    const same = (rows: LabelPoint[]) => rows;
    if (!before) {
      return {
        apply: same,
        land: () => ({ last: true, draw: same }),
        back: () => {},
      };
    }
    const { id } = before;
    const track = this.tracks.get(id) ?? {
      open: 0,
      stored: endingOf(before),
      drawn: endingOf(before),
      moved: false,
    };
    this.tracks.set(id, track);
    const was = { drawn: track.drawn, moved: track.moved };
    track.open += 1;
    if (patch) track.moved = true;

    const onRow =
      (change: (point: LabelPoint) => LabelPoint) => (rows: LabelPoint[]) => {
        const own = shotId
          ? rows.find((p) => p.shots.some((s) => s.id === shotId))?.id
          : undefined;
        const at = own ?? id;
        return rows.map((p) => (p.id === at ? change(p) : p));
      };
    return {
      apply: onRow((p) => {
        const next = patch ? applyLabelPointPatch(p, patch) : p;
        track.drawn = endingOf(next);
        return next;
      }),
      land: (stored) => {
        if (stored) {
          track.stored = { ...track.stored, ...stored };
          track.moved = true;
        }
        track.open -= 1;
        if (track.open > 0) return { last: false, draw: same };
        this.tracks.delete(id);
        const settled = track.stored;
        return {
          last: true,
          // A point deleted, moved or switched meanwhile keeps what that
          // wrote: it is the newer word on it.
          draw: track.moved
            ? onRow((p) =>
                sameEnding(endingOf(p), track.drawn) ? { ...p, ...settled } : p,
              )
            : same,
        };
      },
      back: () => {
        track.open -= 1;
        Object.assign(track, was);
        if (track.open === 0) this.tracks.delete(id);
      },
    };
  }
}
