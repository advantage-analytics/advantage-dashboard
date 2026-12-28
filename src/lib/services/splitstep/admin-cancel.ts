/**
 * An admin's cancel of someone else's QUEUED analysis.
 *
 * The uploader's own route (`POST /api/splitstep/jobs/[jobId]/cancel`) answers
 * 404 unless the caller created the job, so an admin cannot use it. This is
 * the same ladder with the ownership check replaced by `users.is_admin`:
 *
 *   1. Admin, re-checked on every call, before anything is read.
 *   2. The job, by id, through the service role.
 *   3. Still cancellable: `submitting|queued`, with the vendor's id in hand
 *      and a creator to cancel on behalf of.
 *   4. The vendor first — `DELETE {jobs}/{id}` — and our row only once the
 *      vendor no longer holds the job (a 2xx, or its own `JOB_NOT_FOUND`).
 *      Flipping first would release a reservation for a job the vendor then
 *      goes on to analyse. Never on a 409, a 5xx or an unreachable vendor.
 *   5. `cancel_processing_job(job, creator)`: the row to `cancelled`, its
 *      allowance released. Then `release_processing_quota(job)`, because the
 *      RPC marks the reservation released without returning hours that were
 *      BOUGHT (`video_credit_spends`), and the dialog says the time goes back. The RPC acts for the job's creator, whose
 *      reservation it is; the admin is recorded in the log line, not the row.
 *
 * The vendor's answers are read by the uploader route's own `readVendorDelete`
 * and worded with its sentences, so the two cancels cannot drift apart.
 *
 * Dependencies are injected so `tests/admin-cancel.spec.ts` runs the whole
 * ladder with no session, no database and no vendor. The server action
 * (`src/app/admin/matches/cancel-action.ts`) supplies the real ones.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { isUuid } from "@/lib/admin/validation";
import { releaseQuota } from "./quota";
import {
  ALREADY_STARTED_MESSAGE,
  MARK_CANCELLED_RETRIES,
  NOT_READY_MESSAGE,
  VENDOR_UNAVAILABLE_MESSAGE,
  type VendorDeleteOutcome,
} from "@/app/api/splitstep/jobs/[jobId]/cancel/handler";

const LOG = "[admin-cancel]";

const CANCELLABLE: ReadonlySet<string> = new Set(["submitting", "queued"]);

export const NOT_CANCELLABLE_MESSAGE =
  "This analysis can't be cancelled any more.";

export type AdminCancelRefusalCode =
  /** No session. */
  | "unauthorized"
  /** Signed in, not an admin. */
  | "forbidden"
  | "invalid_request"
  | "read_failed"
  | "job_not_found"
  | "already_started"
  | "not_ready"
  | "not_cancellable"
  | "vendor_unavailable"
  | "mark_failed";

export type AdminCancelResult =
  | { ok: true; jobId: string }
  | { ok: false; error: string; code: AdminCancelRefusalCode };

interface JobRow {
  id: string;
  match_id: string;
  created_by: string | null;
  status: string;
  external_job_id: string | null;
}

export interface AdminCancelDeps {
  /** `checkAdmin()` — the session's `users.is_admin`, read per call. */
  checkAdmin(): Promise<
    { ok: true; id: string } | { ok: false; status: 401 | 403 }
  >;
  /** The service-role client. Only ever called after `checkAdmin()` passed. */
  createAdminClient(): SupabaseClient;
  /** `DELETE {SPLITSTEP_API_URL}/{externalJobId}`, bounded by a timeout. */
  deleteAtVendor(externalJobId: string): Promise<VendorDeleteOutcome>;
  /** `releaseQuota` — returns bought hours. A test seam; production omits it. */
  releaseQuota?(supabase: SupabaseClient, jobId: string): Promise<void>;
  /** Defaults to `console`. */
  log?: Pick<Console, "log" | "warn" | "error">;
}

export async function adminCancelQueuedAnalysis(
  input: { jobId: string },
  deps: AdminCancelDeps,
): Promise<AdminCancelResult> {
  const log = deps.log ?? console;

  // 1. Admin, checked here — before the target is even looked at.
  const check = await deps.checkAdmin();
  if (!check.ok) {
    log.warn(`${LOG} refused — not an admin`, { status: check.status });
    return check.status === 401
      ? { ok: false, error: "Sign in as an admin.", code: "unauthorized" }
      : { ok: false, error: "Admins only.", code: "forbidden" };
  }
  const adminId = check.id;

  // Arguments of a server action are whatever the client sent.
  const jobId = (input as { jobId?: unknown } | null)?.jobId;
  const refused = (
    error: string,
    code: AdminCancelRefusalCode,
    detail: Record<string, unknown> = {},
  ): AdminCancelResult => {
    log.warn(`${LOG} refused — ${code}`, { adminId, jobId, ...detail });
    return { ok: false, error, code };
  };
  if (!isUuid(jobId)) return refused("Give one job id.", "invalid_request");

  log.log(`${LOG} attempt`, { adminId, jobId });

  // 2. The job.
  const db = deps.createAdminClient();
  const read = await db
    .from("processing_jobs")
    .select("id, match_id, created_by, status, external_job_id")
    .eq("id", jobId)
    .maybeSingle<JobRow>();
  if (read.error) {
    return refused("Couldn't read that analysis. Try again.", "read_failed", {
      error: read.error.message,
    });
  }
  const job = read.data;
  if (!job) return refused("Job not found", "job_not_found");

  // 3. Still cancellable.
  if (!CANCELLABLE.has(job.status)) {
    return refused(ALREADY_STARTED_MESSAGE, "already_started", {
      status: job.status,
    });
  }
  if (!job.external_job_id) {
    return refused(NOT_READY_MESSAGE, "not_ready", { status: job.status });
  }
  // The RPC cancels for the job's creator. Asked before the vendor is, so a
  // job with nobody to cancel for is never removed and then left `queued`.
  if (!job.created_by) {
    return refused(NOT_CANCELLABLE_MESSAGE, "not_cancellable", {
      reason: "no_creator",
    });
  }

  // 4. The vendor first.
  const vendor = await deps.deleteAtVendor(job.external_job_id);
  if (vendor.kind === "unreachable") {
    return refused(VENDOR_UNAVAILABLE_MESSAGE, "vendor_unavailable", {
      reason: vendor.reason,
    });
  }
  if (vendor.kind === "refused") {
    if (vendor.code === "JOB_NOT_REMOVABLE" || vendor.status === 409) {
      return refused(ALREADY_STARTED_MESSAGE, "already_started", {
        vendor: "job_not_removable",
      });
    }
    if (vendor.code !== "JOB_NOT_FOUND") {
      // A bare 404 is not the vendor saying "no such job" (a misrouted URL, a
      // proxy): never release on it. Everything else is our key or their 5xx.
      return vendor.status === 404
        ? refused(NOT_CANCELLABLE_MESSAGE, "not_cancellable", {
            vendor: "404_no_code",
          })
        : refused(VENDOR_UNAVAILABLE_MESSAGE, "vendor_unavailable", {
            vendorStatus: vendor.status,
            vendorCode: vendor.code,
          });
    }
    // JOB_NOT_FOUND for a row still `submitting|queued`: the vendor dropped
    // it and will never call back, so settling our row is the truth.
  }

  // 5. Our row. A transport error is retried; a null answer is not an error.
  const mark = () =>
    db.rpc("cancel_processing_job", {
      p_job_id: job.id,
      p_user_id: job.created_by,
    });
  let marked = await mark();
  for (let retry = 0; marked.error && retry < MARK_CANCELLED_RETRIES; retry++) {
    log.warn(`${LOG} mark failed; retrying`, {
      adminId,
      jobId,
      error: marked.error.message,
    });
    marked = await mark();
  }
  if (marked.error) {
    // The vendor no longer holds the job and our row still says queued.
    // Pressing Cancel again reaches JOB_NOT_FOUND above, which settles it.
    log.error(`${LOG} vendor dropped the job but the row did not flip`, {
      adminId,
      jobId,
      error: marked.error.message,
    });
    return {
      ok: false,
      error:
        "It left the queue, but the match still shows as queued. Press Cancel again.",
      code: "mark_failed",
    };
  }
  if (marked.data !== "cancelled") {
    // Between the read and this write the row moved on.
    return refused(NOT_CANCELLABLE_MESSAGE, "not_cancellable", {
      reason: "row_moved_on",
    });
  }

  // Bought hours: the cancel RPC does not hand those back. Idempotent, and
  // never fatal — the job is out of the queue either way.
  await (deps.releaseQuota ?? releaseQuota)(db, job.id);

  log.log(`${LOG} cancelled`, {
    adminId,
    jobId,
    matchId: job.match_id,
    onBehalfOf: job.created_by,
    via: vendor.kind === "removed" ? "vendor_removed" : "vendor_job_not_found",
  });
  return { ok: true, jobId: job.id };
}
