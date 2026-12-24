/**
 * Real analysis state, read from `processing_jobs`.
 *
 * This is the swap point the mock in match-analysis.ts has been standing in
 * for. `getMatchAnalysis()` hash-cycled a fixture array and never touched the
 * database, so every status and percentage in the matches list was fabricated —
 * harmless while nothing real existed, actively misleading once it does.
 *
 * Loaded for a whole page of matches in one query rather than per row: the
 * matches list renders up to 50 at a time and a call each would be 50
 * round-trips for one screen.
 *
 * ── Two reads, one list ─────────────────────────────────────────────────────
 * `processing_jobs` shows a login its own rows only, and a row carries storage
 * keys and vendor ids, so that policy stays. Everybody else's jobs come through
 * `match_analysis_states()` (20261222071946): status fields alone, for the
 * matches the caller may read. A program owner so sees a teammate's queued
 * match as queued. Such an analysis is marked `uploadedByOther`; it has no
 * `createdBy`, note or billed length, and nothing may offer an action on it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type MatchAnalysis,
  UPLOAD_ABANDONED_AFTER,
  chainAttempts,
  importedAnalysis,
  jobRecoveryFacts,
  jobTimingFields,
  manualAnalysis,
  pipelinePercent,
  recoveryFields,
  resolveAnalysisStatus,
} from "./match-analysis";
import { formatClock } from "@/components/dashboard/matches/new-match-wizard/utils";
// Pure and type-only on supabase-js, so safe in the client graph this loader is in.
import { hideInFlightReprocess } from "@/lib/services/splitstep/reprocess";
import { isMissingFunction } from "@/lib/supabase/missing-function";

interface JobRow {
  id: string;
  match_id: string;
  /** The submitting login — see `MatchAnalysis.createdBy`. */
  created_by: string | null;
  updated_at: string;
  status: string;
  upload_progress_percent: number | null;
  error_message: string | null;
  /** The vendor's failure class; `invalid_input` means the video was refused. */
  error_category: string | null;
  error_code: string | null;
  error_step: string | null;
  /** Whether the files exist. Their keys never get this far. */
  hasVideo: boolean;
  hasResults: boolean;
  /** The parent in a resubmission chain — what `chainAttempts()` walks. */
  resubmitted_from_job_id: string | null;
  billable_seconds: number | null;
  external_job_id: string | null;
  created_at: string;
  /** The timing columns — see `jobTimingFields()`. */
  submitted_at: string | null;
  queued_ack_at: string | null;
  vendor_started_at: string | null;
  /** Null on a shared row: `match_analysis_states()` does not return it. */
  completed_at: string | null;
  /**
   * Stamped by the derivation engine. Null means the vendor's `completed` has
   * not been turned into points and shots yet — see resolveAnalysisStatus().
   */
  derivation_version: string | null;
  /** Somebody else's job, read through `match_analysis_states()`. */
  uploadedByOther?: true;
}

/** A row of the viewer's own, as the table read selects it. */
export type OwnJobRow = Omit<
  JobRow,
  "hasVideo" | "hasResults" | "uploadedByOther"
> & {
  /** Read ONLY to become `hasVideo` / `hasResults`: keys never leave here. */
  video_object_key: string | null;
  results_object_key: string | null;
};

/** The `processing_jobs` columns an `OwnJobRow` is read from. */
export const OWN_JOB_COLUMNS =
  "id, match_id, created_by, status, upload_progress_percent, error_message, error_category, error_code, error_step, video_object_key, results_object_key, resubmitted_from_job_id, billable_seconds, external_job_id, created_at, updated_at, derivation_version, submitted_at, queued_ack_at, vendor_started_at, completed_at";

function fromOwnRow({
  video_object_key,
  results_object_key,
  ...row
}: OwnJobRow): JobRow {
  return {
    ...row,
    hasVideo: video_object_key !== null,
    hasResults: results_object_key !== null,
  };
}

/** A row of `match_analysis_states()`. */
export interface SharedJobRow extends Pick<
  JobRow,
  | "match_id"
  | "resubmitted_from_job_id"
  | "status"
  | "derivation_version"
  | "upload_progress_percent"
  | "error_code"
  | "error_category"
  | "error_step"
  | "created_at"
  | "updated_at"
  | "submitted_at"
  | "queued_ack_at"
  | "vendor_started_at"
> {
  job_id: string;
  has_video: boolean;
  has_results: boolean;
  sent_to_vendor: boolean;
}

/**
 * Stands in for the vendor's job id on a job that is not the viewer's. Only
 * "was it handed over?" is ever asked of the id (`isSubmitStalled`), and the
 * id itself is not theirs to see.
 */
const SENT_TO_VENDOR = "sent";

function fromSharedRow({
  job_id,
  has_video,
  has_results,
  sent_to_vendor,
  ...row
}: SharedJobRow): JobRow {
  return {
    ...row,
    id: job_id,
    created_by: null,
    error_message: null,
    billable_seconds: null,
    external_job_id: sent_to_vendor ? SENT_TO_VENDOR : null,
    completed_at: null,
    hasVideo: has_video,
    hasResults: has_results,
    uploadedByOther: true,
  };
}

/**
 * Analysis state for each of `matchIds`, keyed by match id.
 *
 * A match with no job row is absent from the map — the caller decides whether
 * that means `imported` or `manual`, since only it knows the source provider.
 */
export async function loadMatchAnalysis(
  supabase: SupabaseClient,
  matchIds: string[],
  options: {
    reap?: boolean;
    strict?: boolean;
    /**
     * For a service-role client, whose table read already returns every job.
     * With no signed-in user `match_analysis_states()` would answer nothing.
     */
    allJobsReadable?: boolean;
    /**
     * These matches' job rows (`OWN_JOB_COLUMNS`), when the caller has already
     * read them: nothing is queried again. Service-role callers only, with
     * `allJobsReadable`. Any order.
     */
    jobRows?: readonly OwnJobRow[];
  } = {},
): Promise<Map<string, MatchAnalysis>> {
  const out = new Map<string, MatchAnalysis>();
  if (matchIds.length === 0) return out;

  // Vendor-status reconciliation does NOT live here, deliberately, though it
  // fires at the same moments as `reap`. This module is imported by client
  // components (new-reports-subline, recent-activity) despite the -server
  // name, and the reconciler needs the admin client and @azure/storage-blob's
  // dependents — code that must never enter a client module graph. The two
  // Server Component pages that pass `reap: true` call
  // services/splitstep/reconcile.ts themselves, right before this loader.

  // Retire stalled uploads before reading, so a job whose tab was closed shows
  // "Failed" rather than a progress bar frozen at whatever percent it reached.
  //
  // On the read path rather than a schedule because that is exactly when it
  // matters — a stale row is only misleading while someone is looking at it —
  // and it avoids enabling pg_cron for one statement. Runs under the caller's
  // RLS, so a user only ever reaps their own: reading a teammate's job below
  // gives no way to end it. The predicate almost always
  // matches nothing and is served by processing_jobs_status_idx.
  //
  // OPT-IN, because it is a WRITE. It belongs to the surfaces that draw a
  // progress bar large enough for a frozen one to mislead — the matches list
  // and match detail. When the header activity tray started calling this
  // loader, the reap came with it and began firing an UPDATE on every dashboard
  // page in the app, twice per request on the matches list. A read path that
  // quietly writes is only safe while its callers are few enough to enumerate.
  if (options.reap) {
    // Six hours, not the function's fifteen-minute default — see
    // `UPLOAD_ABANDONED_AFTER`. Until then a quiet upload reads "paused".
    const { error: reapError } = await supabase.rpc("reap_stalled_uploads", {
      p_stale_after: UPLOAD_ABANDONED_AFTER,
    });
    if (reapError) {
      // Never fatal — the list is more useful slightly stale than not at all.
      console.warn("[match-analysis] could not reap stalled uploads", {
        error: reapError.message,
      });
    }
  }

  const [{ data, error }, shared] = await Promise.all([
    options.jobRows
      ? { data: options.jobRows, error: null }
      : supabase
          .from("processing_jobs")
          .select(OWN_JOB_COLUMNS)
          .in("match_id", matchIds)
          .order("created_at", { ascending: false }),
    options.allJobsReadable
      ? Promise.resolve({ data: null, error: null })
      : supabase.rpc("match_analysis_states", { p_match_ids: matchIds }),
  ]);

  if (error) {
    // `strict` callers fold the result into figures (the player season), where
    // "no jobs" is a wrong answer, not a degraded one: they fail closed.
    if (options.strict) {
      throw new Error(`Could not read processing jobs: ${error.message}`);
    }
    // Not fatal. A matches list that renders without analysis state is far
    // better than one that does not render, and the mock this replaces could
    // not fail at all — so a failure here must not become a page crash.
    console.error("[match-analysis] could not load processing jobs", {
      error: error.message,
    });
    return out;
  }

  if (shared.error) {
    if (options.strict && !isMissingFunction(shared.error)) {
      throw new Error(
        `Could not read shared processing jobs: ${shared.error.message}`,
      );
    }
    // The viewer's own jobs still stand, as they did before this read existed.
    console.warn("[match-analysis] could not load other uploaders' jobs", {
      code: shared.error.code,
      error: shared.error.message,
    });
  }

  // Newest first across both reads, so the reduce below keeps the latest
  // attempt per match whoever sent it.
  const allJobs = [
    ...((data ?? []) as OwnJobRow[]).map(fromOwnRow),
    ...((shared.data ?? []) as SharedJobRow[]).map(fromSharedRow),
  ].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  // Every row per match, so the newest job's chain can be counted without a
  // second query. Still newest-first within each list.
  const rowsByMatch = new Map<string, JobRow[]>();
  for (const row of allJobs) {
    const list = rowsByMatch.get(row.match_id);
    if (list) list.push(row);
    else rowsByMatch.set(row.match_id, [row]);
  }

  for (const [matchId, allRows] of rowsByMatch) {
    // An admin reprocess child that has not completed is not the athlete's
    // analysis: their report stays as it was until the new one is finished,
    // and a reprocess that fails never reads as "analysis failed"
    // (splitstep/reprocess.ts).
    const rows = hideInFlightReprocess(allRows);
    // First mappable row wins: the query is newest-first, so a resubmitted
    // match shows its current attempt rather than a stale one. A row the UI
    // has no word for is warned about and skipped, falling through to the
    // next-newest, as it did before rows were grouped.
    let row: JobRow | undefined;
    let status: ReturnType<typeof resolveAnalysisStatus>;
    for (const candidate of rows) {
      status = resolveAnalysisStatus(
        candidate.status,
        candidate.derivation_version,
      );
      if (status) {
        row = candidate;
        break;
      }
      console.warn("[match-analysis] unmapped processing_jobs.status", {
        status: candidate.status,
      });
    }
    if (!row || !status) continue;

    const uploadPercent =
      status === "uploading" && row.upload_progress_percent !== null
        ? row.upload_progress_percent
        : undefined;

    const attemptsUsed = chainAttempts(rows, row.id);
    const facts = jobRecoveryFacts(row);

    out.set(matchId, {
      status,
      progressPercent: pipelinePercent(status, uploadPercent),
      // Only the upload has a real number. The vendor sends status transitions
      // with no percentage, so anything shown for queued/processing/deriving
      // would be invented — better a bare status word than a fake bar.
      uploadPercent,
      startedAt: row.created_at,
      // Newest first, so the last row is the match's first upload.
      uploadedAt: allRows[allRows.length - 1]?.created_at,
      // Both only exist so a stalled submission can be retried — see
      // `isSubmitStalled`. `updatedAt` and not `createdAt`, because a job sits
      // at `uploaded` from the moment the transfer finishes, and created_at is
      // when it STARTED: on a 4 GB upload those are an hour apart, which would
      // make a healthy job look stalled the second it landed.
      jobId: row.id,
      createdBy: row.created_by ?? undefined,
      ...(row.uploadedByOther && { uploadedByOther: true as const }),
      updatedAt: row.updated_at,
      providerId: "splitstep",
      jobReference: row.external_job_id ?? undefined,
      window: formatWindow(row.billable_seconds),
      ...jobTimingFields(row),
      failNote: row.error_message ?? undefined,
      attemptsUsed,
      ...recoveryFields(facts, attemptsUsed, row.error_message),
    });
  }

  return out;
}

/**
 * Fill in matches that have no job row.
 *
 * Kept beside the loader so both call sites resolve "no job" the same way:
 * a file import is `imported`, a hand-scored match is `manual`.
 */
export function analysisFor(
  jobs: Map<string, MatchAnalysis>,
  match: { id: string; sourceProvider?: string },
): MatchAnalysis {
  const job = jobs.get(match.id);
  if (job) return job;

  if (!match.sourceProvider) return manualAnalysis();
  return importedAnalysis(match.sourceProvider);
}

/**
 * `billable_seconds` as the pre-formatted window the UI expects.
 *
 * The guard stays here rather than delegating entirely: formatClock renders 0
 * as "0:00", which reads as a real zero-length window, where undefined lets the
 * caller omit the field. The arithmetic itself is formatClock's.
 */
function formatWindow(seconds: number | null): string | undefined {
  if (seconds === null || seconds <= 0) return undefined;
  return formatClock(seconds);
}
