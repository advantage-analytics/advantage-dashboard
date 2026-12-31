/**
 * Rebuild a job's statistics from the results the vendor already delivered —
 * the recovery for a `derivation_failed` row whose build crashed
 * (`DERIVATION_ERROR`), and the rebuild after an analysed match's score is
 * edited. No vendor call and no allowance.
 *
 * Wiring only: the session, the service-role client and `deriveAndPublish()`.
 * The ladder and its reasoning are in `handler.ts`.
 */

import type { NextRequest } from "next/server";

import { deriveAndPublish } from "@/lib/services/splitstep/derive-and-publish";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { callerReadsMatch } from "@/lib/services/matches/caller-reads-match";

import {
  handleRederive,
  type RederiveDeps,
  type RederiveJobRow,
} from "./handler";

export const runtime = "nodejs";

/**
 * Derivation writes the transcript, runs two stats RPCs and waits (bounded) on
 * the review — the webhook's own `after()` budget, for the same work.
 */
export const maxDuration = 60;

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await params;

  const supabase = await createClient();
  // Lazily, so a signed-out caller never constructs the service-role client.
  let admin: ReturnType<typeof createAdminClient> | null = null;
  const adminClient = () => (admin ??= createAdminClient());

  const deps: RederiveDeps = {
    async currentUserId() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      return error || !user ? null : user.id;
    },

    async loadJob(id) {
      const { data, error } = await adminClient()
        .from("processing_jobs")
        .select(
          "id, match_id, created_by, status, derivation_version, error_code, error_category, error_step, external_job_id, updated_at, video_object_key, results_object_key",
        )
        .eq("id", id)
        .maybeSingle();
      return {
        job: (data as RederiveJobRow | null) ?? null,
        error: error?.message ?? null,
      };
    },

    callerReadsMatch: (matchId) => callerReadsMatch(supabase, matchId),

    async claimJob(id, from) {
      const { data, error } = await adminClient()
        .from("processing_jobs")
        .update({ status: "deriving" })
        .eq("id", id)
        .eq("status", from)
        .select("id");
      return {
        claimed: (data?.length ?? 0) > 0,
        error: error?.message ?? null,
      };
    },

    async newestJobId(matchId) {
      const { data } = await adminClient()
        .from("processing_jobs")
        .select("id")
        .eq("match_id", matchId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return (data as { id: string } | null)?.id ?? null;
    },

    async matchVerified(matchId) {
      const { data, error } = await adminClient()
        .from("matches")
        .select("verified")
        .eq("id", matchId)
        .maybeSingle();
      // A failed read refuses: a lock that opens on an outage is no lock.
      if (error) return true;
      return (data as { verified: boolean } | null)?.verified === true;
    },

    async derive(id, deadline, from) {
      const outcome = await deriveAndPublish({
        supabase: adminClient(),
        jobId: id,
        deadline,
        rebuild: from === "completed",
        // Checked when the results arrived; a request from here must not be
        // able to fail the job and hand its time back.
        ignoreCameraCheck: true,
      });
      return outcome.ok
        ? { ok: true }
        : { ok: false, reason: outcome.reason, kept: outcome.kept };
    },
  };

  return handleRederive(jobId, deps, { maxDurationSeconds: maxDuration });
}
