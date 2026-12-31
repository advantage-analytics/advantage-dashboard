/**
 * Resubmission — recovery from a *failed* vendor job, or a fresh send of a
 * *cancelled* one.
 *
 * A resubmission is a NEW `processing_jobs` row linked to its parent via
 * `resubmitted_from_job_id`, never a status rewind on the old one:
 * `splitstep_status_rank()` exists specifically to stop jobs moving backwards,
 * and this model works with it rather than against it. The webhook's
 * match-fallback matcher picks "newest job wins", so deliveries for the new
 * submission route themselves correctly without any change there.
 *
 * Three callers share this function (the third is the admin retry, below)
 * and nothing else may write the lineage columns:
 *   • the webhook's `job_failed` branch (auto — one automatic attempt per
 *     chain, download-step failures only)
 *   • POST /api/splitstep/jobs/[jobId]/resubmit (manual — "Retry analysis"
 *     on a failed job, and "Send for analysis again" on a cancelled one)
 *
 * A `cancelled` parent is the athlete having stopped a queued job themselves
 * (`cancel_processing_job`, which released its reservation). "Send for
 * analysis again" is the same resubmission: a new child row that reserves the
 * month's time anew, exactly as a failed parent's does. It is MANUAL only —
 * cancelling was a person's decision, so no webhook or reconciler may undo it
 * — and it skips `classifyFailure()`, which has nothing to say about a job
 * that did not fail (its `error_code` is `CANCELLED`, which no failure rule
 * reads).
 *
 * ── Video recovery, and why there is no "re-stage" branch ────────────────────
 * The planning doc for this feature said to re-stage from "the R2 original"
 * when the SAS was stale. R2 is retired; the only copy of a failed job's video
 * is the Azure blob itself — and nothing deletes it (the source-video reclaim
 * was retired; only deleting the match removes it). Signing a SAS is a
 * local operation, so the reuse-vs-restage split collapses: if the blob
 * exists, mint a fresh 14-day SAS bound to the child row; if it does not, the
 * job is unrecoverable and says so.
 *
 * ── Quota ────────────────────────────────────────────────────────────────────
 * The parent's reservation was released when it failed, so the child reserves
 * again. Both paths run the full `reserveQuota()` policy gauntlet —
 * `canSubmitVideo` and the upload-permission checks, not just the cap
 * arithmetic. The auto path has no session, so it cannot ask
 * `getWorkspaceContext()`; instead `resolveAutoRetryWorkspace()` re-derives an
 * equivalent `Workspace` from `program_members`/`programs` AT RETRY TIME. That
 * "at retry time" is load-bearing: an auto-retry fires on a later webhook or
 * poll, arbitrarily after the original submission, and permission is not a
 * fact fixed at submission — a program's claim can be rejected in that
 * window, or a coach can flip a specific player's "Can send video" off
 * (`program_members.upload_enabled`), exactly the bug `quota.ts`'s own
 * comments describe fixing once already. Re-deriving fresh state, rather than
 * trusting whatever the original submission's `processing_usage` row implies,
 * is what keeps a revoked permission actually stopping the spend it revokes.
 *
 * ── The upload contract (T17) ────────────────────────────────────────────────
 * The MANUAL path asks `uploadEligibility()` about the row — approval, role,
 * line, and whose match this is — before the child row exists, exactly where
 * `/api/splitstep/jobs` (T16) asks it before quota. Same call, same
 * `athleteOnRow()` mapping, same `loadEligibleRoster()` read, so a retry
 * cannot pass what a first submission refuses. A "Retry analysis" press is a
 * person's fresh decision to spend, and it arrives arbitrarily after the
 * failure — long enough for the athlete to have been archived off the roster
 * or the claim to have been rejected. The route hands in its SESSION client
 * for the roster read; the service-role one never touches the roster.
 *
 * The AUTO path deliberately does not ask, and both halves of the reason have
 * to hold for that to be right:
 *   1. It cannot ask honestly. `loadEligibleRoster()` is bound to the caller's
 *      session — `program_roster_full` is SECURITY DEFINER over auth.uid() —
 *      and nobody is signed in when a webhook or the reconciler fires this. A
 *      service-role roster read would be a second spelling of "who is on the
 *      roster", the drift this chain exists to prevent; passing `null` would
 *      refuse every automatic retry as `roster-unknown`, a regression with no
 *      upside.
 *   2. It does not need to. An auto-retry is the system continuing an action
 *      a person already had authorised through the T16 gate (or this one): the
 *      child is in the same chain, on the same match row, and the row's
 *      athlete and line cannot move underneath it — `matches_block_client_regraft`
 *      pins both. The facts that CAN change in the window — the program's
 *      approval, the uploader's role or "Can send video" switch — are exactly
 *      what `resolveAutoRetryWorkspace()` re-derives and `reserveQuota()` asks
 *      (`canSubmitVideo`, `explainVideoRefusal()`), at retry time. That is the
 *      same exemption the live guards grant service-role processing
 *      (`if not v_is_client then return new`), for the same reason.
 *
 * ── Reprocess (admin only) ───────────────────────────────────────────────────
 * `reprocess: true` is the one way a COMPLETED parent gets a child: an admin
 * resending the same blob for the vendor's newer model output. Reached only
 * from POST /api/admin/splitstep/reprocess (an admin session or CRON_SECRET);
 * the athlete's route never passes it. It reuses every step below except the
 * ones that exist to protect a person's spend or decision, each skipped by
 * name and logged:
 *   • `classifyFailure()` — nothing failed;
 *   • the attempt ceiling — it counts vendor failures, not admin resends;
 *   • the upload contract — no session, and the match was already admitted;
 *   • `reserveForChild()` / `releaseQuota()` — vendor reprocessing is not
 *     billable, so no `processing_usage` row is written or released;
 *   • the adopted-failure auto-retry — a reprocess that fails stays failed.
 * The duplicate, blob and metadata checks run unchanged. What a reprocess
 * child changes downstream is listed in `reprocess.ts`.
 *
 * ── Admin retry (admin only) ─────────────────────────────────────────────────
 * `adminRetry: { requestedBy }` is an admin pressing retry on someone else's
 * FAILED analysis, reached only from `adminResubmitFailedAnalysis()`
 * (`admin-resubmit.ts`), which checks `users.is_admin` itself. It is the
 * manual path with exactly two differences, both because the person asking is
 * not the uploader:
 *   • the upload contract (step 5b) is skipped, by name and logged. Its roster
 *     read is bound to the UPLOADER's session and an admin has no such session
 *     — the same reason, and the same exemption, as the auto path above;
 *   • the child is billed to the MATCH's own workspace, resolved by
 *     `resolveAutoRetryWorkspace()` for the uploader at retry time, exactly as
 *     an automatic retry resolves it. A `workspace` handed in beside it is
 *     ignored: nothing of the admin's is ever charged.
 * Everything else runs unchanged and is NOT skipped: the failed-state check,
 * `classifyFailure()`, the attempt ceiling, the duplicate, blob and metadata
 * checks, and the full `reserveQuota()` gauntlet. It is not a reprocess — a
 * completed parent stays refused — and it does not undo an athlete's cancel.
 * The child is `auto_resubmitted: false`: a person asked for it.
 *
 * ── The vendor POST fragment ─────────────────────────────────────────────────
 * Steps mint → POST → parse id → record queued mirror api/splitstep/jobs
 * steps 7–8. Change one and change the other; they are annotated on both
 * sides. Extracting a shared core was weighed and deferred — the route
 * interleaves its copy with HTTP concerns, and rewriting the proven submit
 * path to deduplicate ~50 lines is the riskier trade.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildSplitStepJobRequest,
  splitStepCustomer,
  vendorRequestRecord,
} from "./job-request";
import type { SplitStepJobRequest } from "./job-request";
import { parseVendorJson, parseWebhookPayload } from "./webhook-payload";
import { resolveSplitstepDeploymentConfig } from "./deployment-config";
import type { SplitstepDeploymentConfig } from "./deployment-config";
import { createVideoUrlStrategy, videoContainerClient } from "./video-url";
import type { MintVendorUrlInput, VendorVideoUrl } from "./video-url";
import { hasPaidMatch, releaseQuota, reserveQuota } from "./quota";
import type { QuotaReservation } from "./quota";
import { adoptOrphanedDeliveries } from "./adopt-deliveries";
import type { AdoptionResult } from "./adopt-deliveries";
import { athleteOnRow } from "./match-athlete";
import { loadEligibleRoster } from "./eligible-roster";
import { uploadEligibility } from "@/lib/workspace/upload-eligibility";
import type { RosterIdentity } from "@/lib/workspace/upload-eligibility";
import type { ProgramOrgType, Workspace } from "@/lib/workspace/types";
import {
  pilotHoursOf,
  readPlanWindow,
  readProgramPlanRef,
  withPilotHours,
  type PilotHoursEmbed,
} from "@/lib/billing/plan-fields";

import {
  classifyFailure,
  countsAsAttempt,
  isDownloadFailure,
  MAX_TOTAL_ATTEMPTS,
} from "@/lib/data/match-analysis";
import { byClass } from "@/components/dashboard/matches/analysis-failure-copy";
import {
  ownerCorrectedScoring,
  readCorrectedAdScoring,
} from "@/lib/services/labels/ad-scoring";
import { readJobUploadState } from "@/lib/services/labels/upload-edits-session";

// Defined in match-analysis.ts so client code can classify with them (this
// file pulls in @azure/storage-blob); re-exported so the webhook route, the
// jobs route and the reconciler keep importing them from here.
export { isDownloadFailure, MAX_TOTAL_ATTEMPTS };

const LOG = "[splitstep-resubmit]";

/**
 * Statuses that mean "this row will never move again on its own".
 * `cancelled` belongs here: without it the cancelled parent itself would read
 * as an analysis in flight and refuse its own "Send for analysis again".
 */
const TERMINAL_STATUSES = [
  "failed",
  "completed",
  "derivation_failed",
  "cancelled",
];

/**
 * Parent statuses a resubmission may start from. `failed` for "Retry
 * analysis"; `cancelled` for "Send for analysis again" (manual only).
 */
const RESUBMITTABLE_STATUSES = new Set(["failed", "cancelled"]);

/**
 * The ad scoring a retry sends. A labeller's correction first: someone has
 * watched the match, and Edit match is closed once an analysis has completed
 * (patch-match.ts), so a correction is the later word. Then the match's format,
 * because Edit match can change it on a failed or cancelled analysis and no
 * statistics were built under the old value. Then what the failed attempt sent.
 *
 * A match on a scheduled line keeps the attempt's value first: its format comes
 * from the event and Edit match cannot change it, so nobody has said anything
 * newer than what the attempt sent.
 */
export function retryAdScoring(input: {
  corrected: boolean | null;
  parent: boolean | null;
  format: boolean | null | undefined;
  onLine: boolean;
}): boolean | null | undefined {
  const { corrected, parent, format, onLine } = input;
  return corrected ?? (onLine ? (parent ?? format) : (format ?? parent));
}

export type ResubmitRefusalReason =
  | "not_found"
  | "not_failed"
  /**
   * The parent's `error_category` is `invalid_input` — the vendor rejected
   * the file itself (frame rate, resolution, etc). Retrying sends the
   * identical blob, so it cannot succeed; the fix is a new recording, not a
   * retry.
   */
  | "input_rejected"
  | "in_flight_duplicate"
  | "attempt_ceiling"
  | "already_auto_resubmitted"
  | "video_unavailable"
  | "quota"
  /**
   * The reservation RPC failed outright — no answer either way, nothing
   * spent, the child row removed. The route answers 503 "try again".
   */
  | "quota_unavailable"
  | "not_configured"
  | "invalid_metadata"
  | "submit_failed"
  /**
   * `uploadEligibility()` said no — the same 403 `/api/splitstep/jobs` gives.
   * Distinct from `quota`: that is "may this allowance be spent", this is
   * "may a match be recorded here at all", the layer under it.
   */
  | "not_eligible"
  /**
   * `uploadEligibility()` could not decide — a roster or status read that
   * failed. Not a refusal; the route answers 503 so the button says "try
   * again" rather than "no".
   */
  | "eligibility_unknown";

export type ResubmitResult =
  | { ok: true; jobId: string; externalJobId: string }
  | { ok: false; reason: ResubmitRefusalReason; message: string };

/**
 * The seams `resubmitJob()` reaches through — every read or write that is not
 * the two Postgres tables it owns. Injected the way `SubmitJobDeps` is for
 * `/api/splitstep/jobs`, so `tests/resubmit-authorization.spec.ts` can run the
 * whole ladder against fixtures with the quota RPC, Azure and the vendor
 * replaced by stubs that spend and send nothing. Production passes none of
 * these; `defaultIo()` supplies the real ones.
 */
export interface ResubmitIo {
  /** `resolveSplitstepDeploymentConfig()`. */
  deploymentConfig(): SplitstepDeploymentConfig;
  /** Does the source blob still exist — an Azure HEAD. */
  blobExists(objectKey: string): Promise<boolean>;
  /**
   * The program's ELIGIBLE roster, through the caller's SESSION client —
   * `loadEligibleRoster()`. `null` when there is no session or the read
   * failed, which the contract refuses with a retry rather than passing on a
   * list nobody has. Manual path only; the auto path never asks.
   */
  loadRoster(
    programId: string,
    userId: string,
  ): Promise<readonly RosterIdentity[] | null>;
  /** The one seam that spends. `reserveQuota()`. */
  reserveQuota(params: {
    jobId: string;
    userId: string;
    workspace: Workspace;
    seconds: number;
    /** The parent's `verify`: a verified match is retried verified. */
    verify: boolean | null;
  }): Promise<QuotaReservation>;
  /**
   * Whether the uploader holds a verified match they paid for that no upload
   * has used: `hasPaidMatch()` for kind `verified`. A paid check is not one.
   */
  hasPaidVerifiedMatch(userId: string): Promise<boolean>;
  /** `releaseQuota()`. */
  releaseQuota(jobId: string): Promise<void>;
  /** `createVideoUrlStrategy().mint()` — the vendor's read SAS. */
  mintVendorUrl(input: MintVendorUrlInput): Promise<VendorVideoUrl>;
  /** `createVideoUrlStrategy().markUrlRetired()` — bookkeeping only. */
  markUrlRetired(jobId: string): Promise<void>;
  /** The one seam that reaches the vendor: the POST. */
  submitToVendor(input: {
    apiUrl: string;
    apiKey: string;
    body: SplitStepJobRequest;
  }): Promise<{ ok: boolean; status: number; text: string }>;
  /** `adoptOrphanedDeliveries()`. */
  adoptOrphanedDeliveries(input: {
    jobId: string;
    externalJobId: string;
  }): Promise<AdoptionResult>;
}

function defaultIo(
  supabase: SupabaseClient,
  session: SupabaseClient | undefined,
): ResubmitIo {
  return {
    deploymentConfig: resolveSplitstepDeploymentConfig,
    blobExists: (objectKey) =>
      videoContainerClient().getBlockBlobClient(objectKey).exists(),
    loadRoster: (programId, userId) =>
      session
        ? loadEligibleRoster({ supabase: session, programId, userId, log: LOG })
        : Promise.resolve(null),
    reserveQuota: (params) => reserveQuota({ supabase, ...params }),
    hasPaidVerifiedMatch: (userId) =>
      hasPaidMatch(supabase, userId, new Date(), "verified"),
    releaseQuota: (jobId) => releaseQuota(supabase, jobId),
    mintVendorUrl: (input) => createVideoUrlStrategy(supabase).mint(input),
    markUrlRetired: (jobId) =>
      createVideoUrlStrategy(supabase).markUrlRetired(jobId),
    submitToVendor: async ({ apiUrl, apiKey, body }) => {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      return {
        ok: response.ok,
        status: response.status,
        text: await response.text(),
      };
    },
    adoptOrphanedDeliveries: (input) =>
      adoptOrphanedDeliveries({ supabase, ...input }),
  };
}

interface ParentJob {
  id: string;
  match_id: string;
  created_by: string;
  status: string;
  error_category: string | null;
  error_code: string | null;
  error_step: string | null;
  video_object_key: string | null;
  start_time_seconds: number | null;
  end_time_seconds: number | null;
  initial_top_player_is_player1: boolean | null;
  ad_scoring: boolean | null;
  fixed_camera: boolean | null;
  /** What the parent's reservation decided (`processing_jobs.verify`). */
  verify?: boolean | null;
  resubmitted_from_job_id: string | null;
  playback_object_key: string | null;
  playback_status: string | null;
  playback_store: string | null;
}

export async function resubmitJob(params: {
  /** Service-role client — this runs from webhooks and background paths. */
  supabase: SupabaseClient;
  /** The FAILED (or, manual only, CANCELLED) job to resubmit from. */
  jobId: string;
  /** True when the system is retrying, false when a user pressed the button. */
  auto: boolean;
  /**
   * Required when `auto` is false: the billing workspace, resolved by the
   * caller from the session (`billingWorkspaceFor`). The upload contract and
   * the full reserveQuota() policy checks both run against it.
   */
  workspace?: Workspace;
  /**
   * Required when `auto` is false: the caller's SESSION client, for the
   * roster read the upload contract needs (`loadEligibleRoster()` is bound to
   * auth.uid()). Never the service-role one. Without it a team retry is
   * refused as undecided, never passed.
   */
  session?: SupabaseClient;
  /**
   * Admin reprocess of a COMPLETED parent — see the header. Never set by the
   * athlete's route, never together with `auto`. Skips quota entirely.
   */
  reprocess?: boolean;
  /** Who asked for a reprocess, for the log: an admin's id, or `"cron"`. */
  requestedBy?: string;
  /**
   * An admin retrying someone else's FAILED analysis — see the header. Skips
   * only the upload contract's session-bound roster read (logged, with the
   * admin's id), and bills the match's own workspace as the auto path
   * resolves it. Never together with `auto` or `reprocess`; `workspace` and
   * `session` are not read.
   */
  adminRetry?: { requestedBy: string };
  /** Test seams — see `ResubmitIo`. Production omits this. */
  io?: Partial<ResubmitIo>;
}): Promise<ResubmitResult> {
  const {
    supabase,
    jobId,
    auto,
    workspace,
    session,
    reprocess = false,
    requestedBy,
    adminRetry,
  } = params;
  const io: ResubmitIo = { ...defaultIo(supabase, session), ...params.io };

  if (reprocess && auto) {
    // Nothing automatic may resend a finished analysis.
    return {
      ok: false,
      reason: "not_failed",
      message: "A reprocess is only ever started by an admin.",
    };
  }

  if (adminRetry && (auto || reprocess)) {
    // An admin retry is a person retrying a failure: never the system's
    // retry, and never the free resend of a finished analysis.
    return {
      ok: false,
      reason: "not_failed",
      message: "An admin retry is only ever a retry of a failed analysis.",
    };
  }

  const config = io.deploymentConfig();
  if (!config.ok) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Analysis is not configured on this deployment.",
    };
  }

  // 1. The parent must exist and be terminally failed — or cancelled by the
  //    athlete, for "Send for analysis again". `derivation_failed` is
  //    excluded on purpose: its results already exist and resubmitting the
  //    video would spend quota to recompute what a derivation re-run gets free.
  const { data: parentRow, error: parentError } = await supabase
    .from("processing_jobs")
    .select(
      "id, match_id, created_by, status, error_category, error_code, error_step, video_object_key, start_time_seconds, end_time_seconds, initial_top_player_is_player1, ad_scoring, fixed_camera, verify, resubmitted_from_job_id, playback_object_key, playback_status, playback_store",
    )
    .eq("id", jobId)
    .maybeSingle();

  if (parentError || !parentRow) {
    return { ok: false, reason: "not_found", message: "Job not found." };
  }

  // `created_by` is nullable since the uploader may have deleted their
  // account (release_my_account_from_programs). The match stayed with its
  // program, but nothing may spend quota on a departed person's behalf, so
  // the job reads as not found — the same answer the route gives for
  // "not yours".
  const raw = parentRow as unknown as Omit<ParentJob, "created_by"> & {
    created_by: string | null;
  };
  if (!raw.created_by) {
    return {
      ok: false,
      reason: "not_found",
      message:
        "The account that uploaded this analysis no longer exists, so it cannot be retried.",
    };
  }
  const parent: ParentJob = { ...raw, created_by: raw.created_by };

  if (reprocess) {
    if (parent.status !== "completed") {
      return {
        ok: false,
        reason: "not_failed",
        message: `Only a completed analysis can be reprocessed; this one is ${parent.status}.`,
      };
    }
  } else if (!RESUBMITTABLE_STATUSES.has(parent.status)) {
    return {
      ok: false,
      reason: "not_failed",
      message: `Only a failed or cancelled analysis can be sent again; this one is ${parent.status}.`,
    };
  }

  const cancelled = parent.status === "cancelled";
  if (cancelled && (auto || adminRetry)) {
    // A cancel is the athlete's decision; neither the system nor an admin
    // reverses it — the resend would spend the athlete's own allowance.
    return {
      ok: false,
      reason: "not_failed",
      message: "A cancelled analysis is only sent again by the athlete.",
    };
  }

  // classifyFailure() is the single source of truth for what a failed row
  // means for recovery (design §4). attemptsUsed is 0 here on purpose: the
  // attempt-ceiling gate is a separate check below (`attemptsSpent >=
  // MAX_TOTAL_ATTEMPTS`) that this call must not pre-empt, and
  // classifyFailure() only turns a "failed" row's retry into wait_or_ask once
  // attemptsUsed reaches that ceiling. hasResults is irrelevant for a failed
  // job, so it is always false.
  //
  // A cancelled parent did not fail, so there is nothing to classify: it is
  // treated as "retry" and meets the same video, chain and duplicate checks.
  // Neither did a completed one being reprocessed.
  const recoveryClass =
    cancelled || reprocess
      ? "retry"
      : classifyFailure({
          dbStatus: parent.status,
          errorCode: parent.error_code,
          errorCategory: parent.error_category,
          errorStep: parent.error_step,
          hasVideo: parent.video_object_key !== null,
          hasResults: false,
          attemptsUsed: 0,
          stalledSubmit: false,
        });

  if (recoveryClass === "fix_recording") {
    // The vendor rejected the file itself — a frame-rate, resolution, or
    // similar recording defect. Resubmitting sends the identical blob, so it
    // cannot succeed and would only spend quota. Distinct from the
    // isDownloadFailure() auto-retry class: callers (webhooks/splitstep,
    // reconcile, jobs route) classify with that before ever calling in here,
    // so this check exists as its own gate rather than sitting beside theirs.
    return {
      ok: false,
      reason: "input_rejected",
      message:
        "This video didn't meet one of the recording requirements, so retrying it would stop the same way. Upload a new recording instead.",
    };
  }

  if (recoveryClass === "upload_again") {
    // No video to resend from — refuse here, before the blob HEAD below,
    // using the same plain copy the recovery card shows for this class.
    return {
      ok: false,
      reason: "video_unavailable",
      message: byClass.upload_again.cardBody,
    };
  }

  if (recoveryClass !== "retry") {
    // Unreachable today: with dbStatus "failed" and attemptsUsed forced to 0,
    // classifyFailure() can only return "retry", "fix_recording" or
    // "upload_again" (the other classes require derivation_failed, or a
    // failed row past MAX_TOTAL_ATTEMPTS, which attemptsUsed: 0 rules out).
    // Kept as a refusal rather than a fallthrough so a future change to
    // classifyFailure()'s rules fails safe — no submit, reservation or vendor
    // call — instead of silently reaching the retry path below.
    return {
      ok: false,
      reason: "not_failed",
      message: "This analysis cannot be retried right now.",
    };
  }

  if (
    !parent.video_object_key ||
    parent.start_time_seconds === null ||
    parent.end_time_seconds === null
  ) {
    // A job that failed before its video finished uploading has no blob to
    // resubmit. The recovery for that class is uploading again, not this.
    return {
      ok: false,
      reason: "video_unavailable",
      message: "This job has no completed video upload to retry from.",
    };
  }

  // 2. Walk the chain. Root first, then everything descending from it — the
  //    ceiling is tiny, so a bounded loop beats a recursive CTE the client
  //    cannot express.
  const chain = await loadChain(supabase, parent);
  if (chain === null) {
    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not read this job’s retry history.",
    };
  }

  // A chain that holds a completed job has already been analysed; the only
  // way on from there is an admin reprocess. This is what stops a failed
  // reprocess child from being auto-retried (on the athlete's quota) by the
  // webhook or the reconciler, or "retried" by the athlete's own button.
  if (!reprocess && chain.some((j) => j.status === "completed")) {
    return {
      ok: false,
      reason: "not_failed",
      message: "This match already has a completed analysis.",
    };
  }

  // A cancelled row — the athlete withdrew it from the vendor's queue before
  // it ran — spends no attempt, so cancel → "Send for analysis again" cycles
  // never use up the retries meant for vendor failures. `chainAttempts()`
  // counts the same way, so the "retry" / "wait_or_ask" copy agrees.
  const attemptsSpent = chain.filter((j) => countsAsAttempt(j.status)).length;
  if (reprocess) {
    console.log(`${LOG} reprocess — attempt ceiling not applied`, {
      parentId: parent.id,
      attemptsSpent,
    });
  } else if (attemptsSpent >= MAX_TOTAL_ATTEMPTS) {
    return {
      ok: false,
      reason: "attempt_ceiling",
      message:
        "This match has been attempted the maximum number of times. " +
        "Contact support if the analysis keeps failing.",
    };
  }

  if (auto && chain.some((j) => j.auto_resubmitted)) {
    // Exactly one automatic attempt per chain; a second failure surfaces to
    // the user instead of looping against whatever is actually wrong.
    return {
      ok: false,
      reason: "already_auto_resubmitted",
      message: "An automatic retry has already been attempted for this match.",
    };
  }

  // 3–5. Three independent reads — none depends on another's result, only on
  // `parent` (already loaded) — run concurrently: the live-duplicate check,
  // the Azure blob existence check, and the match metadata. This is the
  // manual "Retry analysis" button's response time; three round trips
  // (two Postgres, one Azure HEAD) run as one wait instead of three.
  const [liveResult, blobResult, matchResult, correctedResult, uploadState] =
    await Promise.all([
      supabase
        .from("processing_jobs")
        .select("id, status")
        .eq("match_id", parent.match_id)
        .not("status", "in", `(${TERMINAL_STATUSES.join(",")})`),
      // Wrapped so a synchronous throw from the Azure client (an incomplete
      // storage config) lands in the same refusal as a failed HEAD.
      Promise.resolve()
        .then(() => io.blobExists(parent.video_object_key as string))
        .then((exists) => ({ ok: true as const, exists }))
        .catch((err) => ({ ok: false as const, err })),
      // `player1_id` and `event_entry_id` for the upload contract — whose match
      // this is and whether it sits on a scheduled line — same columns the
      // submit route reads for the same check.
      supabase
        .from("matches")
        .select(
          "id, player1_name, player2_name, score, match_type, program_id, player1_id, event_entry_id, scouting, format, fixed_camera, initial_top_player_is_player1, created_by, program:programs!matches_program_id_fkey(org_type)",
        )
        .eq("id", parent.match_id)
        .maybeSingle(),
      readCorrectedAdScoring(supabase, parent.match_id),
      readJobUploadState(supabase, parent.id),
    ]);

  // 3. No concurrent duplicates: nothing non-terminal may exist for this
  //    match. (Not just this chain — a fresh upload in flight for the same
  //    match also makes a retry of the old job wrong.)
  if (liveResult.error) {
    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not check for an analysis already in progress.",
    };
  }
  if ((liveResult.data ?? []).length > 0) {
    return {
      ok: false,
      reason: "in_flight_duplicate",
      message: "An analysis for this match is already in progress.",
    };
  }

  // 4. The blob must still exist — see the header for why this is the whole
  //    video-recovery question.
  if (!blobResult.ok) {
    console.error(`${LOG} blob existence check failed`, {
      jobId,
      error:
        blobResult.err instanceof Error
          ? blobResult.err.message
          : String(blobResult.err),
    });
    return {
      ok: false,
      reason: "video_unavailable",
      message:
        "Could not verify the video is still available. Try again later.",
    };
  }
  if (!blobResult.exists) {
    return {
      ok: false,
      reason: "video_unavailable",
      message:
        "The original video is no longer stored, so this analysis cannot be " +
        "retried. Upload the match again.",
    };
  }

  // 5. Match metadata, for the request build and the answer fallbacks.
  const { data: matchRow, error: matchError } = matchResult;
  if (matchError || !matchRow) {
    return {
      ok: false,
      reason: "invalid_metadata",
      message: "Could not load the match for this job.",
    };
  }

  // Through `unknown`: the untyped client reads the to-one `program` embed as an
  // array, and PostgREST answers it with an object.
  const match = matchRow as unknown as {
    player1_name: string;
    player2_name: string;
    score: {
      player1: number[];
      player2: number[];
      player1_tiebreaks?: (number | null)[] | null;
      player2_tiebreaks?: (number | null)[] | null;
    } | null;
    match_type: string | null;
    program_id: string | null;
    created_by?: string | null;
    program?: { org_type: ProgramOrgType | null } | null;
    player1_id: string | null;
    event_entry_id: string | null;
    scouting?: boolean | null;
    format: { ad_scoring?: boolean } | null;
    fixed_camera: boolean | null;
    initial_top_player_is_player1: boolean | null;
  };

  if (correctedResult.error) {
    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not read this match's scoring.",
    };
  }

  // Refused rather than sent as the upload had it: a session whose players
  // were switched would come back the wrong way round again.
  if (uploadState.error !== null) {
    console.error(`${LOG} could not read the label corrections`, {
      jobId,
      message: uploadState.error,
    });
    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not read this match's corrections. Try again later.",
    };
  }
  const corrected = uploadState.data;

  // Job row first, match row second — same fallback order as the submit
  // route, minus the request body no caller here has. The parent's columns
  // are what the failed attempt actually sent, which is exactly what a retry
  // must send again — unless someone has since corrected them: the scoring
  // (`retryAdScoring`), or, on the label console's "Entered at upload" card,
  // who started on the far side, the camera and the analysed window. The
  // corrections are this parent's own (`readJobUploadState`); the child
  // carries them on its row, so they are never applied twice.
  const answeredTopPlayer =
    parent.initial_top_player_is_player1 ?? match.initial_top_player_is_player1;
  const effectiveTopPlayer =
    typeof answeredTopPlayer === "boolean" && corrected.playersSwitched
      ? !answeredTopPlayer
      : answeredTopPlayer;
  const startTimeSeconds = Number(
    corrected.edits.nextAnalysis?.start ?? parent.start_time_seconds,
  );
  const endTimeSeconds = Number(
    corrected.edits.nextAnalysis?.end ?? parent.end_time_seconds,
  );
  const effectiveAdScoring = retryAdScoring({
    corrected: correctedResult.data ?? ownerCorrectedScoring(match.format),
    parent: parent.ad_scoring,
    format: match.format?.ad_scoring,
    onLine: match.event_entry_id !== null,
  });
  const effectiveFixedCamera =
    corrected.edits.nextAnalysis?.fixedCamera ??
    parent.fixed_camera ??
    match.fixed_camera;

  if (typeof effectiveTopPlayer !== "boolean") {
    // Refused rather than defaulted — a default is a coin flip on which player
    // every statistic belongs to.
    return {
      ok: false,
      reason: "invalid_metadata",
      message:
        "This match is missing its camera-orientation answer and cannot be " +
        "retried automatically.",
    };
  }

  const built = buildSplitStepJobRequest({
    matchId: parent.match_id,
    videoUrl: "",
    allowEmptyVideoUrl: true,
    webhookUrl: config.webhookUrl,
    customer: splitStepCustomer(match, parent.created_by),
    player1Name: match.player1_name,
    player2Name: match.player2_name,
    initialTopPlayerIsPlayer1: effectiveTopPlayer,
    startTimeSeconds,
    endTimeSeconds,
    player1Scores: match.score?.player1 ?? [],
    player2Scores: match.score?.player2 ?? [],
    player1Tiebreaks: match.score?.player1_tiebreaks,
    player2Tiebreaks: match.score?.player2_tiebreaks,
    adScoring: effectiveAdScoring ?? undefined,
    fixedCamera: effectiveFixedCamera ?? undefined,
    matchType: match.match_type,
  });

  if (!built.ok) {
    return {
      ok: false,
      reason: "invalid_metadata",
      message: `This match cannot be analysed: ${built.errors.join("; ")}`,
    };
  }

  const vendorRequest = built.request;
  const billableSeconds = Math.ceil(
    vendorRequest.EndTime - vendorRequest.StartTime,
  );

  // 5b. The upload contract — MANUAL path only; the header says why the auto
  //     path is exempt. Asked about the row the child would inherit, BEFORE
  //     the child exists: a refusal here creates no row, reserves nothing and
  //     calls nobody, and the parent stays exactly the `failed` it was found
  //     as — which is what keeps "Retry analysis" on offer once whatever was
  //     refused has been put right. `viewerId` is the uploader: the route has
  //     already proved the session IS `created_by` (its 404 for "not yours").
  //
  //     NOT the quota question. `reserveForChild()` still owns "may this
  //     workspace's allowance be spent" and asks it unchanged below; this asks
  //     whether a match may be recorded here at all, the layer under it — and
  //     it is asked first for the reason the submit route gives: a reservation
  //     refused on eligibility would only have to be handed straight back.
  //     A reprocess skips it too: an admin is resending a match that was
  //     admitted and analysed already, and there is no session to ask with.
  //
  //     An admin retry skips it for the auto path's reason: the roster read is
  //     bound to the uploader's session, and the admin is not the uploader.
  //     The facts that can have changed — approval, role, "Can send video" —
  //     are re-derived for the uploader and asked by `reserveQuota()` below.
  if (adminRetry) {
    console.log(
      `${LOG} admin retry — upload contract skipped (its roster read needs the uploader's session)`,
      {
        parentId: parent.id,
        matchId: parent.match_id,
        requestedBy: adminRetry.requestedBy,
      },
    );
  } else if (!auto && !reprocess) {
    const roster =
      workspace?.kind === "team"
        ? await io.loadRoster(workspace.id, parent.created_by)
        : undefined;

    const eligibility = uploadEligibility({
      workspace,
      viewerId: parent.created_by,
      athlete: athleteOnRow(match, parent.created_by),
      roster,
      attachesToLine: match.event_entry_id !== null,
    });

    if (!eligibility.ok) {
      console.log(`${LOG} refused — ${eligibility.reason}`, {
        jobId: parent.id,
        matchId: parent.match_id,
        workspaceId: workspace?.id ?? null,
        role: workspace?.role ?? null,
      });
      return {
        ok: false,
        // A reading that could not be obtained is the roster read failing,
        // not a decision about the person — the route turns that into a 503
        // "try again" where a decided refusal is a 403.
        reason: eligibility.retryable ? "eligibility_unknown" : "not_eligible",
        message: eligibility.message,
      };
    }
  }

  // 6. Create the child row BEFORE reserving: the quota ledger keys on the
  //    job id, so the row has to exist first. `uploaded` is honest — the bytes
  //    are in Azure and that status is defined as "ready to submit, nothing to
  //    re-upload". `.select('id').single()` and every later write keys on that
  //    id (useUploadMatchWizard invariant — keying on match_id would touch
  //    every job this match ever had).
  const { data: childRow, error: insertError } = await supabase
    .from("processing_jobs")
    .insert({
      match_id: parent.match_id,
      created_by: parent.created_by,
      provider: "splitstep",
      status: "uploaded",
      video_object_key: parent.video_object_key,
      start_time_seconds: startTimeSeconds,
      end_time_seconds: endTimeSeconds,
      initial_top_player_is_player1: effectiveTopPlayer,
      ad_scoring: vendorRequest.Ad,
      fixed_camera: vendorRequest.FixedCamera,
      resubmitted_from_job_id: parent.id,
      auto_resubmitted: auto,
      // The playback copy is of the upload, not the job: the worker stamps it
      // on every job that shares the upload, but only when it reports, so a
      // child made after that never got one and played the raw file (Cj v
      // Summer). A ready copy comes along; one still processing reaches the
      // child through that same report.
      // Its store comes too: a copy in R2 is not in Azure.
      ...(parent.playback_status === "ready" && parent.playback_object_key
        ? {
            playback_object_key: parent.playback_object_key,
            playback_status: "ready",
            ...(parent.playback_store === "r2" ? { playback_store: "r2" } : {}),
          }
        : {}),
    })
    .select("id")
    .single();

  if (insertError || !childRow) {
    // 23505 on `processing_jobs_one_live_per_match`: the read-then-insert
    // check above raced another resubmission (the webhook's auto-retry and a
    // user's own click, or two clicks) and lost. The database enforcing this
    // is the actual guard; the read above is only the fast, friendly path in
    // the common case.
    if (insertError?.code === "23505") {
      return {
        ok: false,
        reason: "in_flight_duplicate",
        message: "An analysis for this match is already in progress.",
      };
    }
    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not create the retry job.",
    };
  }
  const childId = (childRow as { id: string }).id;

  // 7. Reserve quota for the child. The parent's reservation was released on
  //    failure, so this is a fresh spend against the same budget.
  //
  //    A reservation that THROWS (the RPC failed, or the auto path's
  //    workspace read did) is not a refusal and holds nothing to release —
  //    but the child row is already live, and an `uploaded` orphan would
  //    trip `processing_jobs_one_live_per_match` on every later retry. So it
  //    gets the same cleanup as a refusal, and a "try again" answer.
  //
  //    A reprocess reserves nothing: vendor reprocessing is not billable, so
  //    no `processing_usage` row is written for the child — and so none is
  //    released if it fails below (`!reprocess` guards the release).
  let reserved: Awaited<ReturnType<typeof reserveForChild>>;
  if (reprocess) {
    console.log(`${LOG} reprocess — quota bypassed, nothing reserved`, {
      parentId: parent.id,
      childId,
      matchId: parent.match_id,
      requestedBy: requestedBy ?? null,
      seconds: billableSeconds,
    });
    reserved = { ok: true };
  } else {
    try {
      reserved = await reserveForChild({
        supabase,
        io,
        auto,
        workspace,
        resolveFromMatch: adminRetry !== undefined,
        parent,
        childId,
        programId: match.program_id,
        seconds: billableSeconds,
      });
    } catch (err) {
      console.error(`${LOG} quota reservation failed`, {
        jobId: parent.id,
        childId,
        code: (err as { code?: unknown } | null)?.code ?? null,
        message: err instanceof Error ? err.message : String(err),
      });
      await supabase.from("processing_jobs").delete().eq("id", childId);
      return {
        ok: false,
        reason: "quota_unavailable",
        message: "Could not reserve analysis time. Try again.",
      };
    }
  }

  if (!reserved.ok) {
    // The child row did nothing yet — remove it rather than leaving a
    // permanent extra "failed" attempt for a refusal that spent nothing.
    await supabase.from("processing_jobs").delete().eq("id", childId);
    return { ok: false, reason: "quota", message: reserved.message };
  }

  // 8. Submit. Mirrors api/splitstep/jobs steps 7–8 — annotated there too.
  let posted = false;
  try {
    // Checked: a write that fails here would otherwise leave the child at
    // `uploaded` with no billable seconds and no recorded body while the
    // vendor still got the job. Throwing hands the reservation back instead.
    const { error: submittingError } = await supabase
      .from("processing_jobs")
      .update({
        status: "submitting",
        billable_seconds: billableSeconds,
        attempt_count: 1,
        vendor_request: vendorRequestRecord(vendorRequest),
      })
      .eq("id", childId);
    if (submittingError) {
      throw new Error(
        `Could not record the submission: ${submittingError.message}`,
      );
    }

    const vendorUrl = await io.mintVendorUrl({
      jobId: childId,
      objectKey: parent.video_object_key,
    });

    posted = true;
    const response = await io.submitToVendor({
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
      body: { ...vendorRequest, VideoUrl: vendorUrl.url },
    });

    const rawResponse = response.text;

    if (!response.ok) {
      throw new Error(
        `Provider returned ${response.status}: ${rawResponse.slice(0, 500)}`,
      );
    }

    let externalJobId: string | null = null;
    try {
      externalJobId = parseWebhookPayload(
        parseVendorJson(rawResponse),
      ).externalJobId;
    } catch {
      console.warn(`${LOG} provider response was not JSON`, {
        childId,
        body: rawResponse.slice(0, 500),
      });
    }

    if (!externalJobId) {
      throw new Error(
        "Provider accepted the job but returned no job id — the webhook would " +
          "have nothing to match against.",
      );
    }

    await supabase
      .from("processing_jobs")
      .update({
        status: "queued",
        external_job_id: externalJobId,
        submitted_at: new Date().toISOString(),
        video_url_expires_at: vendorUrl.expiresAt?.toISOString() ?? null,
        error_message: null,
      })
      .eq("id", childId);

    console.log(`${LOG} resubmitted`, {
      parentId: parent.id,
      childId,
      externalJobId,
      auto,
      reprocess,
      requestedBy: adminRetry?.requestedBy ?? requestedBy ?? null,
      billableSeconds,
    });

    // Same race the submit route closes: the vendor's job_queued can land
    // before external_job_id is written. Not inside the try's failure surface
    // conceptually, but a throw above has already been handled by then.
    try {
      const adoption = await io.adoptOrphanedDeliveries({
        jobId: childId,
        externalJobId,
      });

      // Same auto-retry the webhook's job_failed branch runs for a delivery
      // that arrived on time — a self-recursive call (this IS resubmitJob),
      // safe because every guard (chain length, one-auto-per-chain, blob
      // existence) re-checks fresh state against `childId` as the new parent,
      // not against any assumption carried over from this call.
      // Never for a reprocess: it spent nothing, and nothing automatic may
      // resend a finished analysis (the chain check would refuse it anyway).
      if (
        !reprocess &&
        adoption.jobStatus === "failed" &&
        isDownloadFailure(adoption.errorCode, adoption.errorStep)
      ) {
        await io.releaseQuota(childId);
        const retry = await resubmitJob({
          supabase,
          jobId: childId,
          auto: true,
          // The same seams, so a fixture run stays a fixture run through the
          // recursion; no session — this is the auto path.
          io: params.io,
        });
        if (retry.ok) {
          console.log(`${LOG} auto-resubmitted an orphan-adopted failure`, {
            childId,
            newJobId: retry.jobId,
          });
        } else {
          console.warn(`${LOG} auto-resubmit of adopted failure declined`, {
            childId,
            reason: retry.reason,
          });
        }
      }
    } catch (err) {
      console.error(`${LOG} could not adopt early deliveries`, {
        childId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return { ok: true, jobId: childId, externalJobId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${LOG} resubmission failed`, { childId, message });

    if (!reprocess) await io.releaseQuota(childId);
    try {
      await io.markUrlRetired(childId);
    } catch {
      /* bookkeeping only — see the submit route's identical block */
    }
    await supabase
      .from("processing_jobs")
      .update({
        status: "failed",
        error_message: message,
        // Never sent, so not a record of anything — see the submit route.
        ...(posted ? {} : { vendor_request: null }),
      })
      .eq("id", childId);

    return {
      ok: false,
      reason: "submit_failed",
      message: "Could not submit the retry to the analysis provider.",
    };
  }
}

/**
 * How many links either walk in {@link loadChain} follows. Cancelled rows
 * spend no attempt, so a chain can run deeper than the attempt ceiling; the
 * bound only has to outlast any plausible run of cancel → resend cycles while
 * still stopping a data cycle from spinning the loop.
 */
const MAX_CHAIN_DEPTH = 50;

/**
 * Every job in this chain: the root plus all descendants. Returns null on a
 * read error. Bounded by {@link MAX_CHAIN_DEPTH} so a data cycle cannot spin
 * it; a normal chain is a handful of rows.
 */
async function loadChain(
  supabase: SupabaseClient,
  from: ParentJob,
): Promise<{ id: string; status: string; auto_resubmitted: boolean }[] | null> {
  // Up to the root.
  let rootId = from.id;
  let parentId = from.resubmitted_from_job_id;
  for (let i = 0; parentId && i < MAX_CHAIN_DEPTH; i++) {
    rootId = parentId;
    const { data, error } = await supabase
      .from("processing_jobs")
      .select("id, resubmitted_from_job_id")
      .eq("id", parentId)
      .maybeSingle();
    if (error) return null;
    parentId =
      (data as { resubmitted_from_job_id: string | null } | null)
        ?.resubmitted_from_job_id ?? null;
  }

  // Down from the root.
  const { data: rootRow, error: rootError } = await supabase
    .from("processing_jobs")
    .select("id, status, auto_resubmitted")
    .eq("id", rootId)
    .maybeSingle();
  if (rootError || !rootRow) return null;

  const chain = [
    rootRow as { id: string; status: string; auto_resubmitted: boolean },
  ];
  let frontier = [rootId];
  for (let i = 0; frontier.length > 0 && i < MAX_CHAIN_DEPTH; i++) {
    const { data, error } = await supabase
      .from("processing_jobs")
      .select("id, status, auto_resubmitted")
      .in("resubmitted_from_job_id", frontier);
    if (error) return null;
    const next = (data ?? []) as {
      id: string;
      status: string;
      auto_resubmitted: boolean;
    }[];
    const unseen = next.filter((j) => !chain.some((c) => c.id === j.id));
    chain.push(...unseen);
    frontier = unseen.map((j) => j.id);
  }
  return chain;
}

/**
 * What a retry tells the reservation about a person's check.
 *
 * A parent sent to be verified is retried verified. A false on the parent is
 * also the default every job that never chose carries, so it is no answer by
 * itself: the plan decides, as it did for the parent (null). One thing must
 * not decide: a check the uploader paid for at Send that no upload has used.
 * The reservation's default would spend it on this retry, a match it was not
 * bought for, or refuse the retry when the check is shorter than the video.
 * The match it was bought for carries `verify` true, so a parent without it
 * on the Player plan is retried as AI unless a paid verified match is waiting.
 * A failed read leaves the reservation to decide, as it always did.
 */
export async function retryVerify(input: {
  parentVerify: boolean;
  workspace: Workspace;
  hasPaidVerifiedMatch: () => Promise<boolean>;
}): Promise<boolean | null> {
  if (input.parentVerify) return true;
  const { workspace } = input;
  // Only a Player can buy a check; every other plan is left to the default.
  if (workspace.kind !== "personal" || workspace.plan !== "player") {
    return null;
  }
  try {
    return (await input.hasPaidVerifiedMatch()) ? null : false;
  } catch {
    return null;
  }
}

/**
 * Reserve the child's quota. Both paths funnel through `reserveQuota()` — the
 * SAME policy gate a manual first submission uses — so an auto-retry cannot
 * spend a cent that current permission would refuse. See the file header.
 *
 * `resolveFromMatch` is the admin retry: nobody's session names the billing
 * workspace, so it is the match's own, resolved for the uploader exactly as
 * the auto path resolves it — and `workspace` is not read.
 */
async function reserveForChild(params: {
  supabase: SupabaseClient;
  io: ResubmitIo;
  auto: boolean;
  workspace: Workspace | undefined;
  resolveFromMatch: boolean;
  parent: ParentJob;
  childId: string;
  programId: string | null;
  seconds: number;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const {
    supabase,
    io,
    auto,
    workspace,
    resolveFromMatch,
    parent,
    childId,
    programId,
    seconds,
  } = params;
  const derived = auto || resolveFromMatch;

  const effectiveWorkspace = derived
    ? await resolveAutoRetryWorkspace({
        supabase,
        programId,
        userId: parent.created_by,
      })
    : workspace;

  if (!effectiveWorkspace) {
    return {
      ok: false,
      message: derived
        ? "The uploader no longer has permission to submit video for this program."
        : "A billing workspace is required to retry this analysis.",
    };
  }

  const reservation = await io.reserveQuota({
    jobId: childId,
    userId: parent.created_by,
    workspace: effectiveWorkspace,
    seconds,
    verify: await retryVerify({
      parentVerify: parent.verify === true,
      workspace: effectiveWorkspace,
      hasPaidVerifiedMatch: () => io.hasPaidVerifiedMatch(parent.created_by),
    }),
  });
  return reservation.ok
    ? { ok: true }
    : { ok: false, message: reservation.message };
}

/**
 * Build a fresh, CURRENT-STATE `Workspace` for the auto-retry billing check —
 * there is no session to ask `getWorkspaceContext()` of, because nobody is
 * signed in when a webhook or the reconciler fires this. Re-derives exactly
 * what that function would answer for `userId` right now, from
 * `program_members`/`programs`, mirroring `listProgramWorkspaces()` in
 * `workspace/active-workspace-server.ts` field-for-field so the two cannot
 * silently diverge on what "may submit" means.
 *
 * Returns null when the uploader no longer belongs to the program at all
 * (removed from `program_members` since the original submission) — refused,
 * never defaulted to a permissive shape.
 */
async function resolveAutoRetryWorkspace(params: {
  supabase: SupabaseClient;
  programId: string | null;
  userId: string;
}): Promise<Workspace | null> {
  const { supabase, programId, userId } = params;

  if (programId === null) {
    // Personal workspace: always permitted, matching personalWorkspace() —
    // there is no membership row to consult and the viewer is the only
    // member of their own workspace. The pilot flag is re-read so a pilot's
    // retry draws their 10h exactly as a fresh submission would, and an
    // admin's stays uncapped.
    const { data: owner, error: ownerError } = await supabase
      .from("users")
      .select("individual_pilot, is_admin, video_hours_override, plan")
      .eq("id", userId)
      .maybeSingle();
    if (ownerError) return null;
    return {
      id: userId,
      kind: "personal",
      name: "Personal",
      timeZone: "UTC",
      team: null,
      orgType: null,
      role: "owner",
      mark: "",
      canSubmitVideo: true,
      individualPilot: owner?.individual_pilot === true,
      unlimitedVideo: owner?.is_admin === true,
      videoHoursOverride:
        owner?.video_hours_override == null
          ? null
          : Number(owner.video_hours_override),
      // The owner's plan and its period, which decide the hours a retry
      // draws from January 1, 2027 — see `Workspace.plan`.
      plan: (owner?.plan as string | null | undefined) ?? null,
      ...(await readPlanWindow(supabase, userId)),
      programStatus: null,
      playersCanUpload: false,
      uploadPolicy: "everyone",
      eventsPolicy: "staff",
      memberUploadEnabled: true,
      myPlayerId: null,
    };
  }

  const { data, error } = await withPilotHours((embed) =>
    supabase
      .from("program_members")
      .select(
        `role, upload_enabled, programs!inner(status, players_can_upload, upload_policy, org_type, pilot_eligible, pilot_ends_on, pilot_ended_at${embed})`,
      )
      .eq("program_id", programId)
      .eq("user_id", userId)
      .maybeSingle(),
  );

  if (error || !data) return null;

  interface RetryProgram {
    status: string;
    players_can_upload: boolean;
    upload_policy: string;
    org_type: string;
    pilot_eligible: boolean;
    pilot_ends_on?: string | null;
    pilot_ended_at?: string | null;
    program_pilot_hours?: PilotHoursEmbed;
  }
  const row = data as unknown as {
    role: string;
    upload_enabled: boolean;
    programs: RetryProgram | RetryProgram[];
  };
  const program = Array.isArray(row.programs) ? row.programs[0] : row.programs;
  if (!program) return null;

  return {
    id: programId,
    kind: "team",
    name: "Program",
    team: null,
    // Not read here: this workspace exists only to price a retry through
    // `reserveQuota()`, which never asks what day it is. UTC rather than a
    // second read for a field this path does not use.
    timeZone: "UTC",
    // The real values, not guesses: this workspace goes straight into
    // `reserveQuota()`, and a custom org auto-retrying must draw the same
    // tier a fresh manual submission would — reduced, or the program pool
    // once an admin granted it — see `quotaTierFor()`.
    orgType: program.org_type as Workspace["orgType"],
    pilotEligible: program.pilot_eligible === true,
    // From January 1, 2027 the hours come from a running pilot or a season
    // plan — the same three facts `listProgramWorkspaces()` carries.
    pilotEndsOn: program.pilot_ends_on ?? null,
    pilotEndedAt: program.pilot_ended_at ?? null,
    pilotMonthlyHours: pilotHoursOf(program.program_pilot_hours),
    programPlan: await readProgramPlanRef(supabase, programId),
    role: row.role as Workspace["role"],
    mark: "",
    // Same rule listProgramWorkspaces() uses: 'active' means the claim
    // settled. A claim rejected or paused since the original submission
    // reads false here, exactly as it would for a fresh manual submission.
    canSubmitVideo: program.status === "active",
    // Raw, for the same reason listProgramWorkspaces() carries it; not read
    // by `reserveQuota()`, which asks the boolean above.
    programStatus: program.status as Workspace["programStatus"],
    playersCanUpload: program.players_can_upload,
    uploadPolicy: program.upload_policy as Workspace["uploadPolicy"],
    // Not read here — a retry never touches the schedule — and not selected.
    eventsPolicy: "staff",
    memberUploadEnabled: Boolean(row.upload_enabled),
    // Not read here: this workspace only prices a retry. The rail's footer
    // link is the sole reader, and it never sees this object.
    myPlayerId: null,
  };
}
