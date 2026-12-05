import { cache } from "react";
import { UUID_RE } from "@/lib/admin/validation";
import {
  OTHER_ADMIN_REFUSAL,
  isUnfinishedUpload,
  type AdminUploadRecovery,
  type RecoveryJob,
} from "@/lib/admin/uploads/recovery";
import { requireAdmin } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

interface AttemptRow {
  operation_id: string;
  item_id: string;
  job_id: string;
  request: {
    startSeconds: number;
    endSeconds: number;
    initialTopPlayerIsPlayer1: boolean;
  };
  item: {
    kind: string;
    submission: { actor_user_id: string | null } | null;
  } | null;
}

/**
 * The console upload on this match that has not finished, or null.
 *
 * Provenance is read through the session (admin-only SELECT, no service
 * grants on submissions); the job through the service role, since
 * `processing_jobs` shows a login its own rows alone.
 */
export const getAdminUploadRecovery = cache(async function (
  matchId: string,
): Promise<AdminUploadRecovery | null> {
  const viewer = await requireAdmin();
  if (!viewer || !UUID_RE.test(matchId)) return null;
  const session = await createClient();
  const { data, error } = await session
    .from("admin_video_attempts")
    .select(
      "operation_id, item_id, job_id, request, item:admin_upload_submission_items(kind, submission:admin_upload_submissions(actor_user_id))",
    )
    .eq("match_id", matchId)
    .maybeSingle();
  // A failed read is not "nothing to finish": it would hide both ways on.
  if (error) throw error;
  const attempt = data as unknown as AttemptRow | null;
  if (!attempt?.item) return null;

  const jobRead = await createAdminClient()
    .from("processing_jobs")
    .select(
      "status, external_job_id, submitted_at, vendor_request, attempt_count, match:matches(player1_name)",
    )
    .eq("id", attempt.job_id)
    .maybeSingle();
  if (jobRead.error) throw jobRead.error;
  const job = jobRead.data as unknown as
    (RecoveryJob & { match: { player1_name: string | null } | null }) | null;
  if (!job || !isUnfinishedUpload(job)) return null;

  const { request, item } = attempt;
  return {
    operationId: attempt.operation_id,
    itemId: attempt.item_id,
    startSeconds: request.startSeconds,
    endSeconds: request.endSeconds,
    player1Name: job.match?.player1_name ?? "Player 1",
    initialTopPlayerIsPlayer1: request.initialTopPlayerIsPlayer1,
    createsMatch: item.kind === "match",
    retryRefusal:
      item.submission?.actor_user_id === viewer.id ? null : OTHER_ADMIN_REFUSAL,
  };
});
