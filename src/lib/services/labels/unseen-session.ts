/**
 * The console's "Can't see this point" and "Can't see this game" (unseen.ts),
 * and the same taken off again. Gated like edit-session.ts.
 *
 * The named points are read with their strokes, planned, and written in ONE
 * transaction (`applyLabelEdit`): each point's winner, ending, ended by, error
 * kind, status and `checked_at`, and its strokes' tombstones, every row
 * compare-and-set on the status it was read with. No row is ever removed, and
 * the rows are read back whole for the console.
 */

import { readLabelPointsByIds } from "@/lib/data/labels-server";
import type { AdminClient } from "@/lib/supabase/admin";
import { applyLabelEdit, type LabelEditOp } from "./apply-edit-session";
import {
  defaultLabelWriteDependencies,
  readSessionGate,
  type LabelWriteDependencies,
} from "./edit-session";
import { targetId } from "./label-actor";
import { gated, normaliseId, type LabelOpResult } from "./operations-session";
import { isNonPointEnding, type LabelPoint } from "./session";
import { planSeen, planUnseen } from "./unseen";

export type LabelUnseenResult = LabelOpResult<{
  /** The named points as they now stand, strokes and all. */
  points: LabelPoint[];
}>;

/** Most points one call may name: a long tiebreak, with room. */
export const MAX_UNSEEN_POINTS = 60;

/** The writes that take `before` to `after`: points first, then strokes. */
export function unseenOps(
  before: readonly LabelPoint[],
  after: readonly LabelPoint[],
): LabelEditOp[] {
  const points: LabelEditOp[] = [];
  const shots = new Map<string, Extract<LabelEditOp, { op: "update" }>>();
  before.forEach((was, i) => {
    const now = after[i];
    if (now === was) return;
    points.push({
      op: "update",
      table: "label_points",
      ids: [was.id],
      set: {
        winner: now.winner,
        ending: now.ending,
        ended_by: now.endedBy,
        error_kind: now.errorKind,
        status: now.status,
        checked_at: now.checkedAt,
      },
      expect_status: was.status,
    });
    was.shots.forEach((shot, at) => {
      const to = now.shots[at];
      if (to.status === shot.status) return;
      const key = `${shot.status}>${to.status}`;
      const group = shots.get(key);
      if (group) {
        group.ids = [...group.ids, shot.id];
        return;
      }
      shots.set(key, {
        op: "update",
        table: "label_shots",
        ids: [shot.id],
        set: {
          status: to.status,
          status_before_delete: to.statusBeforeDelete,
          delete_reason: to.deleteReason,
        },
        expect_status: shot.status,
      });
    });
  });
  return [...points, ...shots.values()];
}

/** Read, plan, write in one transaction, read back. Never throws. */
export async function writeLabelPointsUnseen(params: {
  supabase: AdminClient;
  sessionId: unknown;
  pointIds: unknown;
  unseen: unknown;
  now?: Date;
  readPoints?: typeof readLabelPointsByIds;
}): Promise<LabelUnseenResult> {
  const { supabase, readPoints = readLabelPointsByIds } = params;
  const sessionId = normaliseId(params.sessionId);
  if (!sessionId) return { error: "Invalid session id." };
  const raw = Array.isArray(params.pointIds) ? params.pointIds : [];
  const ids = raw.map(normaliseId).filter((id): id is string => Boolean(id));
  if (
    ids.length === 0 ||
    ids.length !== raw.length ||
    ids.length > MAX_UNSEEN_POINTS ||
    new Set(ids).size !== ids.length
  ) {
    return { error: "Invalid point ids." };
  }
  if (typeof params.unseen !== "boolean") {
    return { error: "Say whether the point can be seen." };
  }
  // Independent reads; the gate's refusal is taken first.
  const [gate, points] = await Promise.all([
    readSessionGate(supabase, sessionId),
    readPoints(supabase, sessionId, ids),
  ]);
  if ("error" in gate) return gate;
  if (points.length !== ids.length) return { error: "Point not found." };
  if (points.some((point) => point.status === "deleted")) {
    return { error: "Restore this point first." };
  }
  if (
    params.unseen &&
    points.length === 1 &&
    points[0].winner === null &&
    !isNonPointEnding(points[0].ending)
  ) {
    return { error: "Say who won this point first." };
  }
  const planned = params.unseen
    ? planUnseen(points, (params.now ?? new Date()).toISOString())
    : planSeen(points, gate.ghosts);
  const written = await applyLabelEdit(
    supabase,
    sessionId,
    unseenOps(points, planned),
    "change the point",
  );
  if ("error" in written) return written;
  return { ok: true, points: await readPoints(supabase, sessionId, ids) };
}

export function setLabelPointsUnseen(
  sessionId: unknown,
  pointIds: unknown,
  unseen: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<LabelUnseenResult> {
  return gated(
    deps,
    (supabase) =>
      writeLabelPointsUnseen({ supabase, sessionId, pointIds, unseen }),
    "change the point",
    { sessionId: targetId(sessionId) },
  );
}
