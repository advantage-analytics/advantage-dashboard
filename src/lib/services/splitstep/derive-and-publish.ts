/**
 * The full derivation step: transcript, statistics, suppression.
 *
 * Called from the webhook's `after()` once results are stored and graded, and
 * from the CLI. One implementation, because a derivation that exists in two
 * places produces two different transcripts of the same match, both persisted,
 * with nothing announcing which is live.
 *
 * No Edge Function. Measured: parse and grade is ~3 ms, the whole write is well
 * under two seconds against a route that already declares `maxDuration = 60` and
 * returns its 200 before any of this runs. The spec asked for one against an
 * unmeasured workload; the workload turned out not to need it, and a Deno copy
 * of this logic would be the more expensive mistake.
 */

import type { createAdminClient } from "@/lib/supabase/admin";
import { mergeDerivationQuality, qualityObject } from "./derivation-quality";
import { readReprocessParent } from "./reprocess";
import { checkCamera } from "./camera-check";
import { releaseQuota } from "./quota";
import { persistTranscript } from "./persist-transcript";
import {
  insightsWaitMs,
  requestMatchInsights,
  waitForInsights,
} from "./request-insights";
import { notifyAnalysisOutcome } from "@/lib/services/notifications/analysis-mail";
import {
  autoAddToLabelTodo,
  notifyLabellersOfTodo,
} from "@/lib/services/labels/auto-todo";
import {
  CAMERA_ANGLE_CODE,
  INPUT_REJECTED_CATEGORY,
} from "@/lib/data/match-analysis";
import { trackServer } from "@/lib/analytics-server";
import type { AskArrivalAnswer } from "@/lib/services/ask/arrival";
import { stalledScoreStream, type Transcript } from "./derivation";

const LOG = "[splitstep:derive]";

/**
 * Taken off `deadline` for Ask's first answer only. The ready mail waits on
 * that answer, and the caller's ball paths come after the mail; the webhook's
 * deadline is already 8s short of maxDuration, so this leaves them ~20s.
 */
const ARRIVAL_RESERVE_MS = 12_000;

/**
 * `processing_jobs.error_code` for a failed derivation. The recovery
 * classifier (`src/lib/data/match-analysis.ts`) offers a rebuild only for
 * `DERIVATION_ERROR`; `DERIVATION_REFUSED` shows the match without stats,
 * because re-running a transcript that did not reconcile refuses again.
 */
const DERIVATION_REFUSED = "DERIVATION_REFUSED";
const DERIVATION_ERROR = "DERIVATION_ERROR";

export type DeriveOutcome =
  | {
      ok: true;
      matchId: string;
      pointsWritten: number;
      shotsWritten: number;
      transcript: Transcript;
    }
  | {
      ok: false;
      reason: string;
      /**
       * A `rebuild` that was refused before anything was written: the job is
       * back at `completed` and the published rows are untouched.
       */
      kept?: boolean;
      /** Settled as `failed` / `CAMERA_ANGLE`: it needs a new recording. */
      cameraRejected?: boolean;
    };

/** How long a publish waits on the "N to check" count before going on. */
const TO_CHECK_BUDGET_MS = 8000;

/**
 * Derive a job's match and publish what can be trusted.
 *
 * Never throws, mirroring gradeResults(). An exception inside `after()` aborts
 * every step queued behind it, and this runs last precisely because it is the
 * one that can be retried by hand from stored results.
 *
 * Status is moved to `deriving` first and settled afterwards. That matters for
 * more than display: `splitstep_status_rank()` ranks `deriving` above anything a
 * webhook can carry, so a late vendor redelivery arriving mid-write cannot drag
 * the row backwards to `queued`.
 */
export async function deriveAndPublish(params: {
  supabase: ReturnType<typeof createAdminClient>;
  jobId: string;
  /**
   * Epoch ms by which the caller must be finished — the webhook's
   * `maxDuration`, less headroom. Bounds the wait on the review so the job is
   * always settled before the platform kills the invocation; a job frozen at
   * `deriving` would read as analysing forever. Omitted by the CLI, which has
   * no ceiling.
   */
  deadline?: number;
  /**
   * The job was `completed` and is being rebuilt on request (the edit dialog,
   * after a score change). Two things differ: the player mapping is pinned to
   * the rows already published, and a refusal restores `completed` instead of
   * failing the job — a published match must not turn into "analysis failed",
   * with its email, because a rebuild its owner asked for was turned down.
   */
  rebuild?: boolean;
  /**
   * Replace a match whose rows were applied from hand labels. Off by default
   * (see `persistTranscript`); the CLI's `--force-over-labels`.
   */
  allowOverwriteLabels?: boolean;
  /**
   * Skip the camera angle check. The CLI's `--ignore-camera-check`, for a
   * match it caught wrongly: the time was already handed back and is not taken
   * again. Not for "Rebuild statistics": a job whose rejection failed to save
   * lands there, and must be rejected again rather than published.
   */
  ignoreCameraCheck?: boolean;
  /**
   * Ask's first question about the match, asked for its uploader while the
   * review is awaited (`src/lib/services/ask/arrival.ts`). Passed by the
   * webhook and the results sweep; omitted by the CLI, and ignored on a
   * rebuild, which must not put a second first answer in the rail. Its
   * answer's headline rides on the "analysis ready" mail. Never throws; a
   * null is "no answer".
   */
  onArrival?: (ctx: {
    matchId: string;
    deadline?: number;
  }) => Promise<AskArrivalAnswer | null>;
}): Promise<DeriveOutcome> {
  const {
    supabase,
    jobId,
    deadline,
    rebuild: rebuildRequested = false,
    allowOverwriteLabels = false,
    ignoreCameraCheck = false,
    onArrival,
  } = params;

  try {
    // An admin reprocess child (reprocess.ts) is derived as a rebuild: the
    // match is already published, so the player mapping stays pinned to its
    // rows, a refusal — hand labels above all — keeps the job `completed`,
    // and Ask's first answer is not asked twice.
    const lineage = await readReprocessParent(supabase, jobId);
    const rebuild = rebuildRequested || lineage.reprocess;

    // Before `deriving` and before any row is written: a video filmed from an
    // unusable angle has no statistics to publish. On a requested rebuild too:
    // unusableCamera() itself passes a match with something published. Not on
    // a reprocess, which never fails the match it re-analyses.
    if (!lineage.reprocess && !ignoreCameraCheck) {
      const badCamera = await unusableCamera(supabase, jobId);
      if (badCamera) return await failForCamera(supabase, jobId, badCamera);
    }

    // Never off `cancelled`. The user withdrew the job while it was queued
    // (POST /api/splitstep/jobs/[jobId]/cancel) and was told nothing would be
    // analysed; a late completion — or a hand re-run — must not resurrect it.
    // `record_splitstep_webhook` already refuses to move the row (rank 9), but
    // this write is a plain update that the rank guard never sees. Every
    // settle write below keys on the id alone, so the guard has to stop the
    // whole derivation, not just this one write.
    const { data: moved, error: moveError } = await supabase
      .from("processing_jobs")
      .update({ status: "deriving" })
      .eq("id", jobId)
      .neq("status", "cancelled")
      .select("id");
    if (moveError) throw new Error(moveError.message);
    if (!moved || moved.length === 0) {
      console.warn(`${LOG} skipped — job is cancelled or missing`, { jobId });
      return { ok: false, reason: "job is cancelled" };
    }

    const written = await persistTranscript({
      supabase,
      jobId,
      keepPlayerMapping: rebuild,
      allowOverwriteLabels,
    });

    // A match carrying hand labels is a published match too: refusing to
    // overwrite it must not fail the job or mail "analysis failed".
    if (
      !written.ok &&
      written.failure === "refused" &&
      (rebuild || written.labelsProtected)
    ) {
      // Refusals are decided before the delete (see persistTranscript), so
      // the rows the job published are still there; so is its clean status.
      //
      // A reprocess child becomes the match's newest completed job, and the
      // readers take two facts about the published rows from that job: its
      // `derivation_version` (no version reads as "processed", Stats pending —
      // resolveAnalysisStatus) and the labelled `fold` apply-session.ts wrote
      // on the parent. The rows did not change, so both come across from the
      // parent — the version in the same write as `completed`, so no reader
      // (the realtime hook included) ever sees the child completed without it.
      const inherited =
        lineage.reprocess && lineage.parentId
          ? await readParentPublication(supabase, lineage.parentId)
          : null;
      await supabase
        .from("processing_jobs")
        .update({
          status: "completed",
          ...(inherited?.derivationVersion
            ? { derivation_version: inherited.derivationVersion }
            : {}),
        })
        .eq("id", jobId);
      if (inherited && "fold" in inherited.quality) {
        await mergeDerivationQuality(
          supabase,
          jobId,
          { fold: inherited.quality.fold },
          LOG,
        );
      }
      console.warn(`${LOG} rebuild refused; published rows kept`, {
        jobId,
        reprocess: lineage.reprocess,
        reason: written.reason,
      });
      return { ok: false, reason: written.reason, kept: true };
    }

    if (!written.ok) {
      // A refusal is the system working. The transcript is reconciled against
      // the score the player entered and rejected outright when it disagrees,
      // because these rows are the point-by-point timeline and the video seek
      // targets — a wrong point is a specific false claim on a screen.
      // ...but persistTranscript also returns ok:false for a Supabase or
      // Storage error on the way (`failure: "error"`), and that one must stay
      // rebuildable. It states the kind at each return; see PersistFailure.
      await supabase
        .from("processing_jobs")
        .update({
          status: "derivation_failed",
          error_message: written.reason,
          error_code:
            written.failure === "refused"
              ? DERIVATION_REFUSED
              : DERIVATION_ERROR,
        })
        .eq("id", jobId);
      console.error(`${LOG} refused`, { jobId, reason: written.reason });
      await notifyAnalysisOutcome({ supabase, jobId, outcome: "failed" });
      return { ok: false, reason: written.reason };
    }

    const { matchId } = written;

    // Order is load-bearing. backfill_returns_in_and_net_points rewrites
    // first_returns_in and second_returns_in with NO provider guard, so running
    // it after the suppression would silently un-suppress two columns built
    // entirely on phantom return strokes.
    //
    // SUPPRESSION SKIPPED (2026-09-02, product decision — "accept the data as
    // truth for now"). `suppress_derived_match_stats` nulls aces, double
    // faults, service winners, rally length and the whole return family for
    // every Advantage Intelligence match, so they render as em dashes. With
    // it commented out those families publish as computed. The RPC and its
    // migration are untouched; restore by uncommenting the line and re-running
    // deriveAndPublish (or the RPC by hand) for every match published since.
    // docs/splitstep-derivation.md §4 explains what those numbers are worth.
    const steps: [string, Record<string, string>][] = [
      ["calculate_match_stats", { p_match_id: matchId }],
      ["backfill_returns_in_and_net_points", { p_match_id: matchId }],
      // ['suppress_derived_match_stats', { p_match_id: matchId }],
    ];

    for (const [fn, args] of steps) {
      const { error } = await supabase.rpc(fn, args);
      if (!error) continue;

      // Rows are written and correct; only the aggregates are missing or
      // unsuppressed. Leaving the job `completed` here would publish statistics
      // that were never suppressed, so this is a failure even though the
      // transcript survived.
      await supabase
        .from("processing_jobs")
        .update({
          status: "derivation_failed",
          error_message: `${fn} failed: ${error.message}`,
          error_code: DERIVATION_ERROR,
        })
        .eq("id", jobId);
      console.error(`${LOG} ${fn} failed`, {
        jobId,
        matchId,
        error: error.message,
      });
      await notifyAnalysisOutcome({ supabase, jobId, outcome: "failed" });
      return { ok: false, reason: `${fn} failed: ${error.message}` };
    }

    // The Advantage Intelligence review the report's insight card shows, as
    // `process-match` requests it for a SwingVision import. BEFORE `completed`
    // and the mail: those are what tell the player the analysis is done, and
    // announcing it first sent people to a report whose review had not been
    // written yet — the page draws no stand-in and never re-reads it, so the
    // card simply was not there. Measured at 15–25s (one model call, retried
    // on Gemini's transient refusals). Capped, because it is the only optional
    // step: a model outage must delay the statistics by seconds, never withhold
    // them. `requestMatchInsights` never throws; a review that misses the cap
    // is not cancelled.
    // Ask's first answer about the match, started here so it runs beside
    // the review rather than after it, and awaited only once `completed` is
    // written: it is bounded by the same deadline, but the job's status must
    // never wait on a model. Not on a rebuild — the rail already holds this
    // match's first answer.
    const arrival: Promise<AskArrivalAnswer | null> =
      onArrival && !rebuild
        ? onArrival({
            matchId,
            deadline:
              deadline === undefined
                ? undefined
                : deadline - ARRIVAL_RESERVE_MS,
          }).catch((error: unknown) => {
            console.error(`${LOG} first question threw`, {
              jobId,
              matchId,
              error: error instanceof Error ? error.message : String(error),
            });
            return null;
          })
        : Promise.resolve(null);

    const reviewSettled = await waitForInsights(
      requestMatchInsights({ supabase, matchId }),
      insightsWaitMs(deadline),
    );
    if (!reviewSettled) {
      console.warn(`${LOG} review not written in time; publishing`, {
        jobId,
        matchId,
      });
    }

    await supabase
      .from("processing_jobs")
      .update({ status: "completed", error_message: null, error_code: null })
      .eq("id", jobId);

    // The uploader's "Email me when analysis is ready or verified". Here and not in the
    // webhook's completed branch, because this write is what makes the report
    // page readable — and here rather than in each caller so a re-run from the
    // CLI announces itself the same way. Deduped per job; never throws.
    // With the first answer's headline when Ask wrote one in time.
    const ask = await arrival;
    // Automatic To do, when an admin has it on: added before the player's
    // email, so that email can say a check is coming, and the labellers are
    // emailed only after it, so their sends can never cost the player theirs.
    // Not on a rebuild, which republishes a match that already went through
    // this. Neither call throws.
    const addedToTodo = rebuild
      ? false
      : await autoAddToLabelTodo(supabase, jobId);
    await notifyAnalysisOutcome({ supabase, jobId, outcome: "ready", ask });
    if (addedToTodo) await notifyLabellersOfTodo(supabase, [jobId]);

    // What the film room would ask the owner to check, kept on the match for
    // the report and the Matches list (`matches.to_check`). After the
    // emails, and on a rebuild too: the points just changed. Loaded here so
    // the count's own imports can never stop a publish; it never throws.
    let budget: ReturnType<typeof setTimeout> | undefined;
    try {
      const [{ recountToCheck }, { prepareTranscripts }] = await Promise.all([
        import("@/lib/services/labels/to-check"),
        import("@/lib/services/labels/transcript-cache"),
      ]);
      // It reads every point and the results file: capped, so a slow read
      // costs the number and never the rest of this publish.
      await Promise.race([
        // Beside it, what a labeller's claim of this match will read, so the
        // claim does not have to build it.
        Promise.all([
          recountToCheck(supabase, matchId),
          addedToTodo ? prepareTranscripts(supabase, [jobId]) : null,
        ]),
        new Promise((resolve) => {
          budget = setTimeout(resolve, TO_CHECK_BUDGET_MS);
        }),
      ]);
    } catch (error) {
      console.warn("[derive] could not count what is left to check", {
        matchId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    // Outside the try, and only when a timer was set: nothing here may
    // throw, since anything thrown would fail a publish already made.
    if (budget !== undefined) clearTimeout(budget);

    // `analysis_ready`, attributed to the uploader. Not on a rebuild: that
    // republishes a match whose analysis was already ready once.
    if (!rebuild) await trackAnalysisReady(supabase, jobId, matchId);

    // `unreconciled` is reachable now (ACCEPT_UNRECONCILED_FOLD): the fold did
    // not reproduce the entered score and the rows were written anyway, with
    // player1 named by `player1Source`. Logged at warn so it is greppable.
    const rec = written.transcript.reconciliation;
    const log = rec.ok ? console.log : console.warn;
    log(`${LOG} published`, {
      jobId,
      matchId,
      points: written.pointsWritten,
      shots: written.shotsWritten,
      grade: rec.ok ? "reconciled" : "unreconciled",
      player1Source: rec.player1Source,
      reason: rec.ok ? undefined : rec.reason,
    });

    // One merge for both keys, so they cannot race each other. `fold` comes
    // only from the reconciliation above; `segmentation` only from the
    // segmenter's proposal, and never touches `fold` — the match report's grey
    // "unreconciled" note reads `fold`, and a fitting proposal must not clear
    // it. Reached only after a publish: a refusal (hand labels included)
    // returned above, so a run that wrote nothing records no proposal. A
    // reconciled fold writes nothing, so a forced re-derive over published
    // labels leaves the labels' `fold` (apply-session.ts) in place.
    const quality: Record<string, unknown> = {};
    if (!rec.ok) {
      quality.fold = { reconciled: false, reason: rec.reason ?? null };
    }
    // Always overwritten after a publish — null included — so a re-derive
    // that yields no proposal (no top player, a segmenter throw) cannot leave
    // the previous run's proposal describing rows that were just rebuilt.
    const proposal = written.transcript.segmentation;
    if (proposal !== undefined) quality.segmentation = proposal;
    // A score stream that barely moved over the match: published all the
    // same (games from the serve, winners from the last shot), logged at warn
    // so it is greppable, and recorded so a reader can tell. Written only when
    // it stalled: the stall is the file's, and a job's file never changes.
    const stall = stalledScoreStream(written.transcript.points);
    if (stall) {
      console.warn(`${LOG} score stream stalled`, { jobId, matchId, ...stall });
      quality.scoreStream = { stalled: true, ...stall };
    }
    if (Object.keys(quality).length > 0) {
      await mergeDerivationQuality(supabase, jobId, quality, LOG);
    }

    return {
      ok: true,
      matchId,
      pointsWritten: written.pointsWritten,
      shotsWritten: written.shotsWritten,
      transcript: written.transcript,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await supabase
      .from("processing_jobs")
      .update({
        status: "derivation_failed",
        error_message: reason,
        error_code: DERIVATION_ERROR,
      })
      .eq("id", jobId)
      .then(
        () => undefined,
        () => undefined,
      );
    console.error(`${LOG} threw`, { jobId, reason });
    await notifyAnalysisOutcome({ supabase, jobId, outcome: "failed" });
    return { ok: false, reason };
  }
}

/**
 * Why this job's camera angle makes it unpublishable, or null to carry on.
 *
 * Null too when there is something published to protect: this job published
 * before (`derivation_version` set), or the match already holds points, which
 * hand labels write without stamping the job. Except when this job was already
 * rejected: those points are then the new recording's, and a repeat of the old
 * delivery must not publish over them. And null for a failed read: this check
 * may only ever stop a match it has evidence against.
 *
 * The scores come from the signed deliveries, never the job's own
 * `raw_webhook_payload`: the uploader can write that column, and a forged
 * score would hand back the time for an analysis the vendor has already done.
 */
async function unusableCamera(
  supabase: ReturnType<typeof createAdminClient>,
  jobId: string,
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("processing_jobs")
      .select("match_id, derivation_version, status, error_code")
      .eq("id", jobId)
      .maybeSingle<{
        match_id: string;
        derivation_version: string | null;
        status: string;
        error_code: string | null;
      }>();
    if (error) throw new Error(error.message);
    if (!data || data.derivation_version) return null;
    const { data: deliveries, error: deliveriesError } = await supabase
      .from("splitstep_webhook_deliveries")
      .select("parsed")
      .eq("job_id", jobId)
      .eq("signature_verified", true)
      .order("received_at", { ascending: true });
    if (deliveriesError) throw new Error(deliveriesError.message);
    const camera = checkCamera((deliveries ?? []).map((d) => d.parsed));
    if (camera.usable) return null;
    const reason = `players could not be tracked: player score ${camera.playerScore}, court score ${camera.courtScore ?? "none"}`;
    if (data.status === "failed" && data.error_code === CAMERA_ANGLE_CODE) {
      return reason;
    }
    const { count, error: pointsError } = await supabase
      .from("points")
      .select("id", { count: "exact", head: true })
      .eq("match_id", data.match_id);
    if (pointsError) throw new Error(pointsError.message);
    if (count) return null;
    return reason;
  } catch (err) {
    console.warn(`${LOG} camera check skipped`, {
      jobId,
      reason: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Settle a job as filmed from an unusable angle.
 *
 * `failed` with the input-rejection category, not `derivation_failed`: the
 * recording is the problem, so every surface offers a new recording and none
 * offers a retry, exactly as for a video the vendor rejects up front. The
 * reservation goes back for the same reason it does there. `reason` is for
 * staff (the internal alert, the console); showsStoredNote() keeps it off the
 * player's screens.
 */
async function failForCamera(
  supabase: ReturnType<typeof createAdminClient>,
  jobId: string,
  reason: string,
): Promise<DeriveOutcome> {
  const { data: settled, error } = await supabase
    .from("processing_jobs")
    .update({
      status: "failed",
      error_code: CAMERA_ANGLE_CODE,
      error_category: INPUT_REJECTED_CATEGORY,
      error_step: null,
      error_message: reason,
    })
    .eq("id", jobId)
    .neq("status", "cancelled")
    .select("id");
  if (error) throw new Error(error.message);
  if (!settled || settled.length === 0) {
    console.warn(`${LOG} skipped — job is cancelled or missing`, { jobId });
    return { ok: false, reason: "job is cancelled" };
  }
  console.warn(`${LOG} failed: unusable camera angle`, { jobId, reason });
  await releaseQuota(supabase, jobId);
  await notifyAnalysisOutcome({ supabase, jobId, outcome: "failed" });
  return { ok: false, reason, cameraRejected: true };
}

/**
 * What a reprocess child inherits from the completed parent whose rows it
 * kept: the version those rows were derived under and the parent's
 * `derivation_quality`. A failed read inherits nothing — the child is still
 * kept `completed`, and logs say why its report reads "Stats pending".
 */
async function readParentPublication(
  supabase: ReturnType<typeof createAdminClient>,
  parentId: string,
): Promise<{
  derivationVersion: string | null;
  quality: Record<string, unknown>;
}> {
  const { data, error } = await supabase
    .from("processing_jobs")
    .select("derivation_version, derivation_quality")
    .eq("id", parentId)
    .maybeSingle<{
      derivation_version: string | null;
      derivation_quality: Record<string, unknown> | null;
    }>();
  if (error || !data) {
    console.error(`${LOG} could not read the reprocess parent`, {
      parentId,
      error: error?.message ?? "no row",
    });
    return { derivationVersion: null, quality: {} };
  }
  return {
    derivationVersion: data.derivation_version,
    quality: qualityObject(data.derivation_quality),
  };
}

/**
 * Capture `analysis_ready` for a job just published. The duration runs from
 * the hand-off to the vendor (`submitted_at`), falling back to the job row's
 * creation, to now. Never throws — a failed read sends nothing.
 */
async function trackAnalysisReady(
  supabase: ReturnType<typeof createAdminClient>,
  jobId: string,
  matchId: string,
): Promise<void> {
  try {
    const { data } = await supabase
      .from("processing_jobs")
      .select("created_by, created_at, submitted_at")
      .eq("id", jobId)
      .maybeSingle();
    if (!data?.created_by) return;
    const started = Date.parse(data.submitted_at ?? data.created_at ?? "");
    trackServer(data.created_by, "analysis_ready", {
      match_id: matchId,
      job_id: jobId,
      processing_duration_sec: Number.isFinite(started)
        ? Math.max(0, Math.round((Date.now() - started) / 1000))
        : null,
    });
  } catch {
    // Analytics only.
  }
}
