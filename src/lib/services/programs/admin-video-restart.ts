import { OTHER_ADMIN_REFUSAL } from "@/lib/admin/uploads/recovery";
import { UUID_RE } from "@/lib/admin/validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkAdmin } from "./admin-guard";

const defaults = { checkAdmin, createAdminClient };

/** `admin_restart_video_upload`'s refusal codes, in operator words. */
const REFUSALS: Record<string, string> = {
  "admin-required": "Administrator access is required.",
  "attempt-missing": "This match has no console video upload to finish.",
  "actor-mismatch": OTHER_ADMIN_REFUSAL,
  "upload-finished":
    "This match's video has already uploaded. Open the match to see where it is.",
  "upload-running":
    "This upload was still moving a moment ago. If its tab is closed, try again in two minutes.",
  "attempt-active": "This match already has another analysis under way.",
  "quota-held":
    "This video still holds a processing reservation. Release it first.",
  "program-inactive":
    "This program is suspended, so video can't be submitted for it.",
  "athlete-ineligible":
    "This match's player is no longer on the program's roster.",
};

export interface RestartedUpload {
  jobId: string;
  matchId: string;
  startSeconds: number;
  endSeconds: number;
  initialTopPlayerIsPlayer1: boolean;
  adScoring: boolean;
  fixedCamera: boolean;
}

/**
 * Reserve a fresh job for a console video whose upload stopped, from the
 * request it stored. The match id is all the caller gives; the window and the
 * answers come back from the database, and the browser uploads with those.
 */
export async function restartAdminMatchVideo(
  input: unknown,
  deps: typeof defaults = defaults,
) {
  const refuse = (message: string, status: 400 | 401 | 403 | 500) => ({
    ok: false as const,
    status,
    message,
  });
  const actor = await deps.checkAdmin();
  if (!actor.ok)
    return refuse("Administrator access is required.", actor.status);
  const matchId =
    input && typeof input === "object"
      ? (input as { matchId?: unknown }).matchId
      : null;
  if (typeof matchId !== "string" || !UUID_RE.test(matchId))
    return refuse("Choose a match.", 400);
  const { data, error } = await deps
    .createAdminClient()
    .rpc("admin_restart_video_upload", {
      p_actor_id: actor.id,
      p_match_id: matchId.toLowerCase(),
    });
  if (error || !data) {
    const known = error && REFUSALS[error.message];
    if (!known)
      console.error("[admin-video-restart] refused", {
        matchId,
        message: error?.message,
      });
    return refuse(
      known ?? "Couldn't start this upload again. Try again.",
      known ? 400 : 500,
    );
  }
  return { ok: true as const, ...(data as RestartedUpload) };
}
