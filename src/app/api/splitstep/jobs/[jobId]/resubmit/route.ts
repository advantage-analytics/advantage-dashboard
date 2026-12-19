/**
 * Manual resubmission — the "Retry analysis" button on a failed job.
 *
 * Thin on purpose: ownership and billing are resolved here because they need
 * the session; everything else — terminal-state check, attempt ceiling,
 * duplicate guard, blob existence, quota, the vendor POST — lives in
 * resubmitJob(), shared with the webhook's automatic path so the two cannot
 * drift on what a legal retry is.
 */

import { pipelineLog } from "@/lib/services/splitstep/pipeline-log";
import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/services/match-video/access";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  resubmitJob,
  type ResubmitRefusalReason,
} from "@/lib/services/splitstep/resubmit-job";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  billingWorkspaceFor,
  NO_BILLING_WORKSPACE_REFUSAL,
} from "@/lib/workspace/types";

export const runtime = "nodejs";

/** Vendor POST plus lookups — same bound as the submit route, same reason. */
export const maxDuration = 60;

const LOG = "[splitstep-resubmit-route]";

/**
 * Each refusal maps to the status its meaning already has elsewhere in this
 * API: 429 is an exhausted allowance, 409 a state conflict, 502 the vendor.
 */
const REFUSAL_STATUS: Record<ResubmitRefusalReason, number> = {
  not_found: 404,
  not_failed: 409,
  input_rejected: 409,
  in_flight_duplicate: 409,
  attempt_ceiling: 409,
  already_auto_resubmitted: 409,
  video_unavailable: 409,
  quota: 429,
  // No answer from the reservation RPC — not a refusal, so "try again".
  quota_unavailable: 503,
  not_configured: 503,
  invalid_metadata: 422,
  submit_failed: 502,
  // The upload contract (T17), with the statuses `/api/splitstep/jobs` gives
  // the same answers: a decided refusal is a 403, a reading that could not be
  // obtained is a 503 so the button says "try again" rather than "no".
  not_eligible: 403,
  eligibility_unknown: 503,
};

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // Not a UUID = no such job; same 404 as a missing or foreign one, and it
  // never reaches the database to fail a cast.
  if (!isUuid(jobId)) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  const admin = createAdminClient();

  // Ownership: the job's creator, checked before anything else runs. Same 404
  // for "does not exist" and "not yours" — never confirm another user's job.
  const { data: jobRow, error: jobError } = await admin
    .from("processing_jobs")
    .select("id, created_by, match_id")
    .eq("id", jobId)
    .maybeSingle();

  if (jobError) {
    pipelineLog.error(`${LOG} job lookup failed`, {
      jobId,
      error: jobError.message,
    });
    return NextResponse.json(
      { error: "Could not load the job" },
      { status: 500 },
    );
  }
  if (
    !jobRow ||
    (jobRow as { created_by: string | null }).created_by !== user.id
  ) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  // Owning the job is not enough: the match must still be readable under the
  // caller's own session. A team can hold a match from its players after a
  // player uploaded it, and a held match is not theirs to send again. A
  // failed read refuses the same way.
  const { data: visibleMatch, error: visibleError } = await supabase
    .from("matches")
    .select("id")
    .eq("id", (jobRow as { match_id: string }).match_id)
    .maybeSingle();
  if (visibleError || !visibleMatch) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  // Billing: the MATCH's workspace, exactly as the submit route charges it —
  // a coach can switch workspaces between the failure and the retry, and the
  // budget that pays for a match is the one the match belongs to. The two
  // reads are independent (one hits matches, one resolves the session), so
  // they share a round trip.
  const [{ data: matchRow, error: matchError }, workspaceContext] =
    await Promise.all([
      admin
        .from("matches")
        .select("program_id, verified")
        .eq("id", (jobRow as { match_id: string }).match_id)
        .maybeSingle(),
      getWorkspaceContext(),
    ]);

  // A failed read is not "no program": treating it as `program_id: null` would
  // make billingWorkspaceFor() pick the personal workspace and charge a team
  // match's retry to the player's own allowance. Refuse before resolving it.
  if (matchError) {
    pipelineLog.error(`${LOG} match lookup failed`, {
      jobId,
      error: matchError.message,
    });
    return NextResponse.json(
      { error: "Could not load the match. Try again." },
      { status: 503 },
    );
  }
  // The read succeeded and the match is gone: never bill it to anyone.
  if (!matchRow) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  // A match Verified by Advantage keeps its points (decision D1,
  // docs/plans/advantage-review.md): a new analysis would replace them on the
  // service role, which the database guard lets through.
  if ((matchRow as { verified: boolean | null }).verified) {
    return NextResponse.json(
      {
        error:
          "This match is Verified by Advantage, so it can't be analysed again.",
      },
      { status: 409 },
    );
  }

  const billingWorkspace = billingWorkspaceFor(
    workspaceContext?.available ?? [],
    (matchRow as { program_id: string | null }).program_id,
  );

  if (!billingWorkspace) {
    return NextResponse.json(
      { error: NO_BILLING_WORKSPACE_REFUSAL },
      { status: 403 },
    );
  }

  const result = await resubmitJob({
    supabase: admin,
    jobId,
    auto: false,
    workspace: billingWorkspace,
    // The SESSION client, for the upload contract's roster read —
    // `loadEligibleRoster()` answers only for a program this login is in.
    session: supabase,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, reason: result.reason },
      { status: REFUSAL_STATUS[result.reason] },
    );
  }

  return NextResponse.json({
    jobId: result.jobId,
    externalJobId: result.externalJobId,
    status: "queued",
  });
}
