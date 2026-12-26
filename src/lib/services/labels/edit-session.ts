/**
 * The labelling console's autosave writes: one field (or one position pair) of
 * one `label_shots` or `label_points` row per call.
 *
 * The shape every `*-session.ts` write shares: resolve the rows to their
 * session and check who is asking (`requireLabelActor` — an admin, or the
 * labeller the session is assigned to), run on the service-role client,
 * refuse a session that is not `labelling` (`checkSessionOpen`), and decide
 * what to write with the same pure rule the console ran for its optimistic
 * update.
 *
 * Here the patch is validated whole against edit.ts's allowlist before anything
 * is read, a tombstone is refused, and the patch is written together with the
 * status it implies, measured against the row's frozen `seed`.
 *
 * A shot write then settles its point's ending in the same call
 * (ending-session.ts), and answers with the point when that moved it. A serve
 * relabelled in frees the ghost the site removed after it
 * (`ghostFreedByServeIn`) in the same call too, and a rally ball marked out
 * takes the one or two live strokes after it as tombstones
 * (`deadBallsAfterMiss`, answered as `removedAfter`).
 *
 * Also home to the compare-and-set UPDATE every status write shares
 * (`updateIfUnchanged`) and the batched tombstone over it
 * (`writeShotTombstones`): operations-session.ts imports from here, so they
 * cannot live there without a cycle.
 */

import { saveInOrder } from "./volley-link";
import type { AdminClient } from "@/lib/supabase/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LabelActor } from "@/lib/services/programs/admin-guard";
import { UUID_RE } from "@/lib/admin/validation";
import {
  requireLabelActorFor,
  requireLabelActorSharingSignIn,
  targetId,
  type LabelActorTarget,
} from "./label-actor";
import type { LabelPointStatus, LabelShot, LabelShotStatus } from "./session";
import {
  LABEL_POINT_SEED_FIELDS,
  LABEL_SHOT_VALUE_FIELDS,
  applyLabelShotPatch,
  labelPointStatusAfterPatch,
  labelShotStatusAfterPatch,
  labellerShotPatchError,
  parseLabelPointPatch,
  parseLabelPointSeed,
  letResultError,
  parseLabelShotPatch,
  parseLabelShotSeed,
  type LabelPointFields,
  type LabelShotPatch,
  type LabelShotValues,
} from "./edit";
import {
  endingSyncFailed,
  withSyncedPoint,
  readPointShots,
  reconcileEnding,
  syncEndingAfterShotChange,
  type LabelPointEndingSynced,
} from "./ending-session";
import {
  applyShotsRemoved,
  deadBallReason,
  deadBallsAfterMiss,
  planShotDelete,
  type LabelDeleteReason,
  type LabelShotRemoved,
} from "./operations";
import { SHOT_FIELDS_MOVING_ENDING } from "./ending-derived";
import { applySiteRemovalRestore, ghostFreedByServeIn } from "./site-removal";

const LOG = "[labels:edit]";

export type LabelShotEditResult =
  | {
      ok: true;
      status: LabelShotStatus;
      /** The shot's point, when the write moved its ending. */
      point?: LabelPointEndingSynced;
      /** The ghost a serve relabelled in put back, when one was. */
      restoredGhostId?: string;
      /**
       * The strokes a rally ball marked out took with it, as tombstones
       * (`dead_ball_after_point`), when it took any.
       */
      removedAfter?: LabelShotRemoved[];
    }
  | { error: string };
export type LabelPointEditResult =
  | {
      ok: true;
      status: LabelPointStatus;
      /** The point once a winner pick made its ending follow the rows. */
      point?: LabelPointEndingSynced;
    }
  | { error: string };

/**
 * What every gated label write needs; specs pass fakes. `requireLabelActor`
 * decides who may write the rows the target names (label-actor.ts); the
 * service-role client does the writing.
 */
export interface LabelWriteDependencies {
  requireLabelActor: (target: LabelActorTarget) => Promise<LabelActor | null>;
  createAdminClient: () => AdminClient;
}
export const defaultLabelWriteDependencies: LabelWriteDependencies = {
  requireLabelActor: requireLabelActorFor,
  createAdminClient,
};
const defaults = defaultLabelWriteDependencies;

/** The refusal of the writes only an administrator may make (seed, publish, reopen). */
export const ADMIN_REQUIRED = "Administrator access is required.";
/**
 * The gate's refusal everywhere else: signed out, not a labeller, or a
 * session not assigned to them. Never asks a labeller to become an admin.
 */
export const ACTOR_REQUIRED = "You don't have access to this session.";
/** The refusal every write gives a `complete` session. */
export const FROZEN =
  "This session is complete, so its labels can no longer change.";
/** The refusal every write gives a `submitted` session: with an admin for review. */
export const SUBMITTED =
  "This session has been submitted for review, so its labels can no longer change.";

/**
 * The gate for the writes only an administrator may make: the actor when
 * they are one, else null. A labeller on their own session is still refused.
 */
export async function requireAdminActor(
  deps: LabelWriteDependencies,
  target: LabelActorTarget,
): Promise<LabelActor | null> {
  const actor = await deps.requireLabelActor(target);
  return actor?.kind === "admin" ? actor : null;
}
/** The refusal while "Mark complete" is publishing the session. */
export const PUBLISHING =
  "This session is being published. Wait for it to finish, then reload.";

/**
 * How long a publish's lease (`label_sessions.publishing_since`) holds the
 * session: past the 120 s the console's server actions may run, with room.
 * An older lease is a publish that was killed, and the next Complete takes it.
 * The database's own check (`label_publish_guards`) holds five minutes too.
 */
export const PUBLISH_LEASE_MS = 5 * 60 * 1000;

/** Whether a publish holds the session now. */
export function publishLeaseHeld(
  publishingSince: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!publishingSince) return false;
  const since = Date.parse(publishingSince);
  return Number.isFinite(since) && now - since < PUBLISH_LEASE_MS;
}
const BUSY = "This row changed while it was saving. Try again.";

/**
 * How many times an edit re-reads and retries when the row changed under it.
 * The status an edit writes is worked out from the row as read, so each write
 * is guarded on the `updated_at` it read (the touch trigger moves it on every
 * update): a write that matches nothing means the row changed, and the edit
 * starts again from a fresh read.
 */
const MAX_EDIT_ATTEMPTS = 3;

/**
 * A practice copy (practice-session.ts) is a paid test: it is submitted and
 * graded, never published. Said wherever a publish is refused for it.
 */
export const PRACTICE_NEVER_PUBLISHED =
  "This is a practice session. Practice sessions are graded, never published.";

export interface SessionGateOptions {
  blind?: string;
  allowSubmitted?: boolean;
  /**
   * The gate a publish takes (Mark complete): refuses a practice session with
   * `PRACTICE_NEVER_PUBLISHED`. The database refuses it too — the publish
   * lease skips practice rows and a CHECK keeps them from `complete`.
   */
  forPublish?: boolean;
}

/**
 * The session's gate, in one read: refuses anything but a `labelling` session
 * with an error sentence (`SUBMITTED` for one with an admin, `FROZEN` for one
 * published), else answers `ghosts` — whether the session draws
 * the site's removed strokes as ghosts (`marks_enabled`), the flag every
 * reading of a point's rows takes (ending-derived.ts). With `blind`, also
 * refuses a session whose `marks_enabled` is false, the gate the marks' own
 * writes share (Restore a ghost, Dismiss a suggestion): that session was
 * labelled blind to the derivation and carries no mark to act on. `blind` is
 * the sentence that says so. With `allowSubmitted`, a `submitted` session
 * passes like a `labelling` one (the lease still refuses) — for the one write
 * an admin makes on it, Mark complete (session-status-session.ts); every
 * labelling write leaves it unset and is refused with `SUBMITTED`.
 */
export async function readSessionGate(
  supabase: AdminClient,
  sessionId: string,
  {
    blind,
    allowSubmitted = false,
    forPublish = false,
  }: SessionGateOptions = {},
): Promise<{ ghosts: boolean } | { error: string }> {
  const { data, error } = await supabase
    .from("label_sessions")
    .select("status, marks_enabled, publishing_since, kind")
    .eq("id", sessionId)
    .maybeSingle<{
      status: string;
      marks_enabled?: boolean | null;
      publishing_since?: string | null;
      kind?: string | null;
    }>();
  if (error) return { error: `Could not read the session: ${error.message}` };
  if (!data) return { error: "Session not found." };
  if (forPublish && data.kind === "practice") {
    return { error: PRACTICE_NEVER_PUBLISHED };
  }
  if (data.status === "submitted") {
    if (!allowSubmitted) return { error: SUBMITTED };
  } else if (data.status !== "labelling") {
    return { error: FROZEN };
  }
  if (publishLeaseHeld(data.publishing_since)) return { error: PUBLISHING };
  const ghosts = data.marks_enabled === true;
  if (blind !== undefined && !ghosts) return { error: blind };
  return { ghosts };
}

/** `readSessionGate` as a refusal alone: an error sentence, or null to proceed. */
export async function checkSessionOpen(
  supabase: AdminClient,
  sessionId: string,
  options: SessionGateOptions = {},
): Promise<string | null> {
  const gate = await readSessionGate(supabase, sessionId, options);
  return "error" in gate ? gate.error : null;
}

/** The row (or session) the write was aimed at is no longer in the state it was read in. */
export function racedMessage(noun: "row" | "session"): string {
  return `This ${noun} changed in another tab. Reload to see it.`;
}

/**
 * UPDATE one row, but only while it still has the status it was read with.
 * Returns an error sentence, or null when exactly that row was written.
 */
export async function updateIfUnchanged(
  supabase: AdminClient,
  table: "label_points" | "label_shots",
  id: string,
  readStatus: string,
  values: Record<string, unknown>,
  what: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from(table)
    .update(values)
    .eq("id", id)
    .eq("status", readStatus)
    .select("id");
  if (error) return `Could not ${what}: ${error.message}`;
  if (!data || data.length === 0) return racedMessage("row");
  return null;
}

/**
 * Tombstone `shots` with one `reason`, each compare-and-set on the status it
 * was read with (`planShotDelete`); the first refusal stops the rest. Answers
 * what was written, in the order given. Never a removed row.
 */
export async function writeShotTombstones(
  supabase: AdminClient,
  shots: readonly Pick<LabelShot, "id" | "status">[],
  reason: LabelDeleteReason,
  what: string,
): Promise<{ removed: LabelShotRemoved[] } | { error: string }> {
  const removed: LabelShotRemoved[] = [];
  for (const shot of shots) {
    const plan = planShotDelete(shot, reason);
    if ("error" in plan) return plan;
    const failed = await updateIfUnchanged(
      supabase,
      "label_shots",
      shot.id,
      shot.status,
      { ...plan.write },
      what,
    );
    if (failed) return { error: failed };
    removed.push({
      id: shot.id,
      statusBeforeDelete: plan.write.status_before_delete,
    });
  }
  return { removed };
}

/**
 * Put a site-removed stroke back: UPDATE its `site_removal_restored_at`, but
 * only while it is still a ghost. Answers whether this call did it (false:
 * another tab got there first), or the database's message.
 */
export async function restoreGhostRow(
  supabase: AdminClient,
  id: string,
  at: string,
): Promise<{ restored: boolean } | { error: string }> {
  const { data, error } = await supabase
    .from("label_shots")
    .update({ site_removal_restored_at: at })
    .eq("id", id)
    .not("site_removal", "is", null)
    .is("site_removal_restored_at", null)
    .select("id");
  if (error) return { error: error.message };
  return { restored: !!data && data.length > 0 };
}

/**
 * A rally ball just marked out or into the net ended the point there: one or
 * two live strokes still after it were hit after the point, and go as
 * tombstones in this same call, with no click of their own (the other
 * exception in the console's file comment). Three or more are left for the
 * hint line's Remove or Split — more likely a second point in the rally. A
 * first serve marked a fault, or a serve marked a let, takes the swings
 * between it and the server's next serve the same way. Read
 * off the labeller's rows (`after`): with marks off a ghost is a stroke like
 * any other. Answers the rows with them gone, and what went.
 */
async function removeDeadBalls(
  supabase: AdminClient,
  after: LabelShot[],
  shotId: string,
  row: Parameters<typeof deadBallsAfterMiss>[2],
  patch: LabelShotPatch,
  ghosts: boolean,
): Promise<
  { after: LabelShot[]; removedAfter?: LabelShotRemoved[] } | { error: string }
> {
  const dead = deadBallsAfterMiss(after, shotId, row, patch, ghosts);
  if (dead.length === 0) return { after };
  const reason = deadBallReason(after.find((s) => s.id === shotId)?.stroke);
  const written = await writeShotTombstones(
    supabase,
    dead,
    reason,
    "remove the shots after it",
  );
  if ("error" in written) return { error: endingSyncFailed(written.error) };
  return {
    after: applyShotsRemoved(after, written.removed, reason),
    removedAfter: written.removed,
  };
}

type ShotRow = LabelShotValues & {
  id: string;
  session_id: string;
  label_point_id: string;
  updated_at: string;
  status: LabelShotStatus;
  /** Raw jsonb — parsed before the status rule trusts it. */
  seed: unknown;
};

/**
 * Validate, then write `patch` and its status to one shot; then the ghost a
 * serve relabelled in frees, and the point's ending. Never throws.
 */
export async function writeLabelShotEdit(params: {
  supabase: AdminClient;
  shotId: unknown;
  patch: unknown;
}): Promise<LabelShotEditResult> {
  const { supabase, shotId } = params;
  if (typeof shotId !== "string" || !UUID_RE.test(shotId)) {
    return { error: "Invalid shot id." };
  }
  const parsed = parseLabelShotPatch(params.patch);
  if ("error" in parsed) return parsed;
  const { patch } = parsed;
  // Only these can change what the strokes say about how the point ended, so
  // only they read the point's rows and settle its ending.
  const settles = SHOT_FIELDS_MOVING_ENDING.some((field) => field in patch);

  try {
    // The session's gate, read once with the first attempt, and, when the
    // ending can move, the point's rows — what the ending is derived from
    // before and after the write — read with every attempt: a retry means
    // the row changed under the edit, and the rows it sits among may have
    // too.
    let ghosts = false;
    let before: LabelShot[] = [];
    for (let attempt = 0; attempt < MAX_EDIT_ATTEMPTS; attempt += 1) {
      const { data: row, error } = await supabase
        .from("label_shots")
        .select(
          `id, session_id, label_point_id, updated_at, status, seed, ${LABEL_SHOT_VALUE_FIELDS.join(", ")}`,
        )
        .eq("id", shotId)
        .maybeSingle<ShotRow>();
      if (error) {
        return { error: `Could not read the shot: ${error.message}` };
      }
      if (!row) return { error: "Shot not found." };
      if (row.status === "deleted") {
        return { error: "Restore this shot before editing it." };
      }
      // A let on a stroke the patch does not retype: judged by the stored one.
      const letError = letResultError(patch, row);
      if (letError) return { error: letError };
      // Independent reads, the gate's refusal first.
      const [gate, owned] = await Promise.all([
        attempt === 0 ? readSessionGate(supabase, row.session_id) : null,
        settles ? readPointShots(supabase, row.label_point_id) : null,
      ]);
      if (gate) {
        if ("error" in gate) return gate;
        ghosts = gate.ghosts;
      }
      if (owned) {
        if ("error" in owned) return owned;
        before = owned.shots;
      }

      const status = labelShotStatusAfterPatch(
        { ...row, seed: parseLabelShotSeed(row.seed) },
        patch,
      );
      const { data: written, error: writeError } = await supabase
        .from("label_shots")
        .update({ ...patch, status })
        .eq("id", shotId)
        .eq("updated_at", row.updated_at)
        .select("id");
      if (writeError) {
        return { error: `Could not save the shot: ${writeError.message}` };
      }
      if (!written || written.length === 0) continue;
      if (!settles) return { ok: true, status };

      let after = before.map((shot) =>
        shot.id === shotId ? applyLabelShotPatch(shot, patch) : shot,
      );
      // A serve marked in says the swing the site removed after it was a
      // return: put it back here, with no click of its own (see the console's
      // file comment). Only while the session draws ghosts at all.
      const freed = ghosts
        ? ghostFreedByServeIn(before, shotId, row, patch)
        : null;
      let restoredGhostId: string | undefined;
      if (freed) {
        const at = new Date().toISOString();
        const ghost = await restoreGhostRow(supabase, freed, at);
        if ("error" in ghost) {
          return {
            error: endingSyncFailed(
              `Could not restore the shot after the serve: ${ghost.error}`,
            ),
          };
        }
        // Matched nothing: another tab put it back first. Either way it is a
        // stroke of the rally now.
        if (ghost.restored) restoredGhostId = freed;
        after = after.map((shot) =>
          shot.id === freed ? applySiteRemovalRestore(shot, at) : shot,
        );
      }

      const dead = await removeDeadBalls(
        supabase,
        after,
        shotId,
        before.find((shot) => shot.id === shotId) ?? { result: row.result },
        patch,
        ghosts,
      );
      if ("error" in dead) return dead;
      const { removedAfter } = dead;
      after = dead.after;

      const synced = await syncEndingAfterShotChange({
        supabase,
        pointId: row.label_point_id,
        ghosts,
        before,
        after,
      });
      if ("error" in synced) return { error: endingSyncFailed(synced.error) };
      return {
        ok: true,
        status,
        ...withSyncedPoint(synced),
        ...(restoredGhostId ? { restoredGhostId } : {}),
        ...(removedAfter ? { removedAfter } : {}),
      };
    }
    return { error: BUSY };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${LOG} shot threw`, { shotId, message });
    return { error: `Could not save the shot: ${message}` };
  }
}

type PointRow = LabelPointFields & {
  id: string;
  session_id: string;
  updated_at: string;
  status: LabelPointStatus;
  /** Raw jsonb — parsed before the status rule trusts it. */
  seed: unknown;
};

/**
 * Validate, then write `patch` and its status to one point. A patch that
 * names the `winner` then lets the ending follow (`reconcileEnding`): a last
 * stroke with no result reads the winner to say winner or error, so a pick
 * must not leave the ending saying the other. The winner itself is never
 * written back — the labeller just chose it. A patch that sets the ending
 * or who ended it by hand along with the winner is taken as written, with
 * no reconcile to overwrite it. Never throws.
 */
export async function writeLabelPointEdit(params: {
  supabase: AdminClient;
  pointId: unknown;
  patch: unknown;
}): Promise<LabelPointEditResult> {
  const { supabase, pointId } = params;
  if (typeof pointId !== "string" || !UUID_RE.test(pointId)) {
    return { error: "Invalid point id." };
  }
  const parsed = parseLabelPointPatch(params.patch);
  if ("error" in parsed) return parsed;
  const { patch } = parsed;

  try {
    let ghosts = false;
    for (let attempt = 0; attempt < MAX_EDIT_ATTEMPTS; attempt += 1) {
      const { data: row, error } = await supabase
        .from("label_points")
        .select(
          `id, session_id, updated_at, status, seed, ${LABEL_POINT_SEED_FIELDS.join(", ")}`,
        )
        .eq("id", pointId)
        .maybeSingle<PointRow>();
      if (error) {
        return { error: `Could not read the point: ${error.message}` };
      }
      if (!row) return { error: "Point not found." };
      if (row.status === "deleted") {
        return { error: "Restore this point before editing it." };
      }
      if (attempt === 0) {
        const gate = await readSessionGate(supabase, row.session_id);
        if ("error" in gate) return gate;
        ghosts = gate.ghosts;
      }

      const status = labelPointStatusAfterPatch(
        { ...row, seed: parseLabelPointSeed(row.seed) },
        patch,
      );
      const { data: written, error: writeError } = await supabase
        .from("label_points")
        .update({ ...patch, status })
        .eq("id", pointId)
        .eq("updated_at", row.updated_at)
        .select("id");
      if (writeError) {
        return { error: `Could not save the point: ${writeError.message}` };
      }
      if (!written || written.length === 0) continue;
      if (!("winner" in patch) || "ending" in patch || "ended_by" in patch) {
        return { ok: true, status };
      }

      const synced = await reconcileEnding({
        supabase,
        pointId,
        ghosts,
        settleWinner: false,
      });
      if ("error" in synced) {
        return {
          error: endingSyncFailed(synced.error, "The winner was saved"),
        };
      }
      return synced.point
        ? { ok: true, status: synced.point.status, point: synced.point }
        : { ok: true, status };
    }
    return { error: BUSY };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${LOG} point threw`, { pointId, message });
    return { error: `Could not save the point: ${message}` };
  }
}

export async function editLabelShot(
  shotId: unknown,
  patch: unknown,
  deps: LabelWriteDependencies = defaults,
): Promise<LabelShotEditResult> {
  const actor = await deps.requireLabelActor({ shotId: targetId(shotId) });
  if (!actor) return { error: ACTOR_REQUIRED };
  const refused = actor.kind === "admin" ? null : labellerShotPatchError(patch);
  if (refused) return { error: refused };
  return writeLabelShotEdit({
    supabase: deps.createAdminClient(),
    shotId: typeof shotId === "string" ? shotId.toLowerCase() : shotId,
    patch,
  });
}

/** One click writes its edit and what follows it: never more than these. */
const MAX_LINKED_WRITES = 4;
/** And the later shots of its game turned to the right end (clean-ends.ts `turnedAfterPlacing`). */
const MAX_TURNED_WRITES = 400;
/** Turned shots written at the same time: each is its own row. */
const TURNED_AT_ONCE = 8;
const PLACE_FIELDS = new Set([
  "contact_x",
  "contact_y",
  "landing_x",
  "landing_y",
]);

const placesOnly = (patch: unknown): boolean =>
  typeof patch === "object" &&
  patch !== null &&
  Object.keys(patch).every((field) => PLACE_FIELDS.has(field));

/**
 * `editLabelShot` for a click's linked writes, in order (`saveInOrder`), then
 * for the shots it turned: places alone, on other shots, so several at a time.
 * The first to fail stops what has not been sent.
 */
export async function editLabelShots(
  writes: unknown,
  // One sign-in check for the whole click, not one per shot.
  deps: LabelWriteDependencies = {
    ...defaults,
    requireLabelActor: requireLabelActorSharingSignIn(),
  },
): Promise<LabelShotEditResult[]> {
  if (
    !Array.isArray(writes) ||
    writes.length === 0 ||
    writes.length > MAX_LINKED_WRITES + MAX_TURNED_WRITES
  ) {
    return [{ error: "Could not save those shots." }];
  }
  type Write = { shotId: unknown; patch: unknown };
  const linked = (writes as Write[]).slice(0, MAX_LINKED_WRITES);
  const turned = (writes as Write[]).slice(MAX_LINKED_WRITES);
  const distinct = new Set((writes as Write[]).map((write) => write?.shotId));
  if (
    turned.length > 0 &&
    (distinct.size !== writes.length ||
      !turned.every((write) => placesOnly(write?.patch)))
  ) {
    return [{ error: "Could not save those shots." }];
  }
  const save = (write: Write) => editLabelShot(write.shotId, write.patch, deps);
  const answers = await saveInOrder(linked, save);
  for (let i = 0; i < turned.length; i += TURNED_AT_ONCE) {
    const batch = turned.slice(i, i + TURNED_AT_ONCE);
    const failed = answers.find((answer) => "error" in answer);
    answers.push(
      ...(failed
        ? batch.map(() => failed)
        : await Promise.all(batch.map(save))),
    );
  }
  return answers;
}

export async function editLabelPoint(
  pointId: unknown,
  patch: unknown,
  deps: LabelWriteDependencies = defaults,
): Promise<LabelPointEditResult> {
  const actor = await deps.requireLabelActor({ pointId: targetId(pointId) });
  if (!actor) return { error: ACTOR_REQUIRED };
  return writeLabelPointEdit({
    supabase: deps.createAdminClient(),
    pointId: typeof pointId === "string" ? pointId.toLowerCase() : pointId,
    patch,
  });
}
