/**
 * "Add all missing shots": every open "Missing shot?" slot answered with "Add
 * shot" in one call, so the action is one Undo step (the caller runs it inside
 * one `withLabelOp`). Each add is the console's own (`addLabelShot`), so the
 * ending sync a single add writes is written for each. Then the session's rows
 * read back whole, as Undo does.
 *
 * An add that is refused, or names a point or stroke outside the session, is
 * counted and skipped, never retried: the rest still
 * land, and the labeller sees how many did not.
 */

import { isUuid } from "@/lib/admin/validation";
import { readLabelSessionRows } from "@/lib/data/labels-server";
import type { LabelActor } from "@/lib/services/programs/admin-guard";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import { ACTOR_REQUIRED, defaultLabelWriteDependencies } from "./edit-session";
import {
  requireLabelActorFor,
  requireLabelActorSharingSignIn,
  type LabelActorTarget,
} from "./label-actor";
import { addLabelShot, type LabelAddShotResult } from "./operations-session";
import type { LabelPoint } from "./session";

export interface MissingShotAdd {
  pointId: string;
  afterShotId: string;
}

export type LabelAddMissingShotsResult =
  | { ok: true; added: number; failed: number; points: LabelPoint[] }
  | { error: string };

export interface AddMissingShotsDependencies {
  requireLabelActor: (target: LabelActorTarget) => Promise<LabelActor | null>;
  addShot: (
    pointId: string,
    afterShotId: string,
  ) => Promise<LabelAddShotResult>;
  createAdminClient: () => AdminClient;
  readPoints: (
    db: AdminClient,
    sessionId: string,
  ) => Promise<LabelPoint[] | null>;
}

const defaults: AddMissingShotsDependencies = {
  requireLabelActor: requireLabelActorFor,
  addShot: (pointId, afterShotId) => addLabelShot(pointId, afterShotId),
  createAdminClient,
  readPoints: async (db, sessionId) =>
    (await readLabelSessionRows(db, sessionId))?.session.points ?? null,
};

/** The most one call adds: a match's worth, never an unbounded loop. */
export const MAX_MISSING_SHOT_ADDS = 400;

/**
 * The defaults with one sign-in check for the whole call: up to 400 adds
 * would otherwise each verify the session with the auth server.
 */
function sharedSignInDefaults(): AddMissingShotsDependencies {
  const requireLabelActor = requireLabelActorSharingSignIn();
  return {
    ...defaults,
    requireLabelActor,
    addShot: (pointId, afterShotId) =>
      addLabelShot(pointId, afterShotId, null, null, {
        ...defaultLabelWriteDependencies,
        requireLabelActor,
      }),
  };
}

export async function addMissingShots(
  sessionId: string,
  adds: readonly MissingShotAdd[],
  deps: AddMissingShotsDependencies = sharedSignInDefaults(),
): Promise<LabelAddMissingShotsResult> {
  const viewer = await deps.requireLabelActor({ sessionId });
  if (!viewer) return { error: ACTOR_REQUIRED };
  if (!isUuid(sessionId)) return { error: "No such session." };
  if (!Array.isArray(adds) || adds.length > MAX_MISSING_SHOT_ADDS) {
    return { error: "Too many shots to add at once." };
  }
  const db = deps.createAdminClient();
  const before = await deps.readPoints(db, sessionId);
  if (!before) return { error: "No such session." };
  // Only this session's own points and strokes.
  const shotsOf = new Map(
    before.map((point) => [point.id, new Set(point.shots.map((s) => s.id))]),
  );
  let added = 0;
  let failed = 0;
  // One at a time: two adds in one point read each other's rows.
  for (const add of adds) {
    if (
      !isUuid(add?.pointId) ||
      !isUuid(add?.afterShotId) ||
      !shotsOf.get(add.pointId)?.has(add.afterShotId)
    ) {
      failed += 1;
      continue;
    }
    const result = await deps.addShot(add.pointId, add.afterShotId);
    if ("error" in result) failed += 1;
    else added += 1;
  }
  const points = await deps.readPoints(db, sessionId);
  if (!points) return { error: "No such session." };
  return { ok: true, added, failed, points };
}
