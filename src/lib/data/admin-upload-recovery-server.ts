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
  const { data: attempt } = await session
    .from("admin_video_attempts")
    .select("operation_id, item_id, job_id, request")
    .eq("match_id", matchId)
    .maybeSingle();
  if (!attempt) return null;

  const [{ data: submission }, { data: item }, { data: job }] =
    await Promise.all([
      session
        .from("admin_upload_submissions")
        .select("actor_user_id")
        .eq("operation_id", attempt.operation_id)
        .maybeSingle(),
      session
        .from("admin_upload_submission_items")
        .select("kind")
        .eq("operation_id", attempt.operation_id)
        .eq("item_id", attempt.item_id)
        .maybeSingle(),
      createAdminClient()
        .from("processing_jobs")
        .select(
          "status, external_job_id, submitted_at, vendor_request, attempt_count",
        )
        .eq("id", attempt.job_id)
        .maybeSingle(),
    ]);
  if (!submission || !item || !job || !isUnfinishedUpload(job as RecoveryJob))
    return null;

  const request = attempt.request as {
    startSeconds: number;
    endSeconds: number;
  };
  return {
    operationId: attempt.operation_id as string,
    itemId: attempt.item_id as string,
    startSeconds: request.startSeconds,
    endSeconds: request.endSeconds,
    createsMatch: item.kind === "match",
    retryRefusal:
      submission.actor_user_id === viewer.id ? null : OTHER_ADMIN_REFUSAL,
  };
});
