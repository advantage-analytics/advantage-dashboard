import type { NextRequest } from "next/server";

import {
  checkSameOrigin,
  errorResponse,
  jsonResponse,
} from "@/lib/services/match-video/http";
import { ABANDONED_UPLOAD_MESSAGE } from "@/lib/services/splitstep/abandon-upload";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

/**
 * `POST /api/splitstep/jobs/[jobId]/abandon` — the uploading tab is closing,
 * so its upload is over (`services/splitstep/abandon-upload.ts`).
 *
 * As the signed-in user, never the service role: the "Users can update own
 * processing jobs" policy already limits the write to the job's creator, and
 * the status filter to a job still `pending` or `uploading` — one that got
 * past uploading has its video, and calling it failed would discard it. A job
 * that is not the caller's, or has moved on, matches nothing and answers the
 * same, so the route says nothing about jobs it was not asked by their owner.
 *
 * Answered quickly and quietly: the page that sent it is gone.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const origin = checkSameOrigin(request, [siteUrl()]);
  if (origin) return errorResponse(origin);

  const { jobId } = await params;
  if (!UUID.test(jobId)) {
    return jsonResponse({ error: "Not found", code: "not_found" }, 404);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return jsonResponse({ error: "Unauthorized", code: "unauthorized" }, 401);
  }

  const { error } = await supabase
    .from("processing_jobs")
    .update({ status: "failed", error_message: ABANDONED_UPLOAD_MESSAGE })
    .eq("id", jobId)
    .eq("created_by", user.id)
    .in("status", ["pending", "uploading"]);

  if (error) {
    console.error("[abandon-upload] could not mark the job failed", {
      jobId,
      error: error.message,
    });
    return jsonResponse(
      { error: "Couldn't record that.", code: "write_failed" },
      500,
    );
  }
  return jsonResponse({ ok: true });
}
