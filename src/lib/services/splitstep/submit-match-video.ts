import type { SupabaseClient } from "@supabase/supabase-js";
import {
  UploadAbortedError,
  uploadFileInBlocks,
} from "@/lib/services/upload/azure-block-upload";
import { holdTabAwake } from "@/lib/services/upload/tab-keep-awake";
import {
  ensureJobLive,
  SUPERSEDED_UPLOAD_MESSAGE,
} from "@/lib/services/splitstep/job-liveness";
import { markJobUploaded } from "@/lib/services/splitstep/mark-job-uploaded";
import { refusalCodeFor } from "@/lib/services/splitstep/refusal-code";
import { saveMatchThumbnail } from "@/lib/video/capture-thumbnail";
import { exceedsUploadLimit, remuxedJobWindow } from "@/lib/video/trim-plan";
import {
  OversizeVideoError,
  TrimCancelledError,
  discardPreparedVideo,
  prepareVideoForUpload,
} from "@/lib/video/trim";
import { reportTrimFallback, reportTrimSkip } from "@/lib/video/trim-telemetry";
import { pageIsClosing, reportUploadAbandoned } from "./abandon-upload";

// Re-exported so callers (and the spec covering it) can import the
// submit-refusal → error_code mapping from this file too; see
// `refusal-code.ts` for what it does and why it lives separately.
export { refusalCodeFor };

/**
 * Getting one match's video to Advantage Intelligence.
 *
 * Lifted out of `useUploadMatchWizard.ts` unchanged so the team upload wizard
 * can run it once per video instead of keeping a second copy. The invariants in
 * `docs/ui-revamp-guardrails.md` §3.1 travel with it and are asserted here,
 * once, rather than in two files that drift:
 *
 *   - the `processing_jobs` insert `.select("id").single()`s, and every write
 *     below keys on THAT id. Keying on `match_id` touches every job a
 *     resubmitted match has ever had.
 *   - progress writes are throttled. They are a liveness heartbeat that
 *     `reap_stalled_uploads()` reads, not a progress bar.
 *   - a submit failure must NOT mark the job failed. The bytes are in Azure and
 *     `uploaded` is the one state a retry needs nothing re-uploaded from.
 *
 * Before any bytes move, the selected window is cut out of the file in the
 * browser (`lib/video/trim.ts`, a remux — no re-encode, audio kept). When that
 * succeeds the job row's window is rewritten to [0, cut length] BEFORE the
 * terminal `uploaded` write, because auto-submit builds the vendor's
 * StartTime/EndTime from the row and the file no longer starts where the
 * original did. When it can't cut, the original goes up with the window the
 * wizard wrote, exactly as before.
 *
 * What deliberately did NOT come along is the rollback. The personal wizard
 * deletes its just-created match when the job insert fails, which is right for
 * a row that exists only to carry this video; deleting a dual line's match
 * would destroy a recorded result. So the caller decides.
 */

/**
 * How long a transfer may run without re-reading its job's status. Blocks
 * follow each other within seconds, so a gap this long means the tab was
 * suspended — and the job may have been reaped while it was.
 */
const LIVENESS_CHECK_MS = 30_000;

/** How many times a forced check asks before going on without an answer. */
const LIVENESS_COMMIT_ATTEMPTS = 3;

/**
 * Time left on a re-encode from its pace so far, or 0 while there is too
 * little of it to say. Its rate is steady enough that a straight line holds.
 */
function remainingSeconds(progress: number, startedAt: number): number {
  const elapsed = (Date.now() - startedAt) / 1000;
  if (!startedAt || progress < 0.01 || elapsed < 15) return 0;
  return Math.round((elapsed * (1 - progress)) / progress);
}

/** Bytes moved so far, and what that implies. */
export interface VideoUploadProgress {
  /**
   * `preparing` while the window is being cut out of the file in the browser,
   * `uploading` once bytes move. `pct` restarts from 0 at the switch.
   */
  stage: "preparing" | "uploading";
  /**
   * Set while `preparing` re-encodes the file to 1080p H.264 rather than
   * copying it: minutes of work, and worth its own word on screen.
   */
  converting?: boolean;
  /**
   * Set when that re-encode is there to bring a file over the upload limit
   * under it, rather than to fix its format.
   */
  compressing?: boolean;
  pct: number;
  bytesUploaded: number;
  bytesTotal: number;
  /** Cumulative average, not instantaneous — smooth, and slow to react. */
  speed: number;
  etaSeconds: number;
}

export type VideoUploadEvent = { matchId: string } & (
  | {
      kind: "started";
      fileName: string;
      /** The `processing_jobs` row — what a "Try again" resubmits. */
      jobId: string;
      cancel: () => void;
    }
  | { kind: "progress"; progress: VideoUploadProgress }
  | { kind: "done" }
  /** Handed to the vendor. The transfer AND the submission both succeeded. */
  | { kind: "submitted" }
  /**
   * Uploaded, but the vendor would not take it.
   *
   * Distinct from `failed`: the video is safely stored and the job row still
   * says `uploaded`, so this is retryable without re-uploading anything.
   */
  | { kind: "submit_failed"; error: string }
  | { kind: "cancelled" }
  | {
      kind: "failed";
      error: string;
      /**
       * Set when the failure belongs to one specific job that has been
       * replaced; an upload state holding a different job ignores it.
       */
      jobId?: string;
    }
);

/** The three answers no lineup and no event can know. */
export interface VideoAnswers {
  /**
   * Was our player at the TOP of the frame at video start?
   *
   * Camera-relative at the first frame, not player-relative: ends change every
   * odd game, so it describes the opening of the video and nothing else. It is
   * what maps the vendor's per-player predictions back onto the right person.
   */
  initialTopPlayerIsPlayer1?: boolean;
  /** Ad or no-ad. Comes from the event's format in a team workspace. */
  adScoring?: boolean;
  /** Did the camera stay in one position for the whole recording? */
  fixedCamera?: boolean;
  /**
   * The last step's verify switch: true has a person check the match, false
   * sends it with AI analysis. Absent leaves it to the plan.
   */
  verify?: boolean;
}

export interface CreateProcessingJobInput {
  supabase: SupabaseClient;
  matchId: string;
  userId: string;
  provider: string;
  startSeconds: number;
  endSeconds: number;
  /** What the monthly cap is charged against — the trim window, not the file. */
  billableSeconds: number;
  /** False for a job queued before its file is picked. */
  hasFile: boolean;
}

/**
 * Reserve the job row. Throws on failure so the caller can roll back its own
 * way — see the note above about why the rollback did not come along.
 */
export async function createProcessingJob({
  supabase,
  matchId,
  userId,
  provider,
  startSeconds,
  endSeconds,
  billableSeconds,
  hasFile,
}: CreateProcessingJobInput): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("processing_jobs")
    .insert({
      match_id: matchId,
      created_by: userId,
      provider,
      status: hasFile ? "uploading" : "pending",
      start_time_seconds: startSeconds,
      end_time_seconds: endSeconds,
      billable_seconds: billableSeconds,
    })
    // The id comes back NOW. Submission is keyed on it, and so is every write
    // in uploadAndSubmitVideo.
    .select("id")
    .single();

  if (error || !data) {
    // 23505 on `processing_jobs_one_live_per_match`: this match already has a
    // non-terminal job — a second upload attempt for the same existing match
    // row (the `reusingMatch` / event-preset path) while the first is still
    // running. Rare (the wizard closes on success), but a friendly message
    // beats leaking the raw constraint-violation string to the error toast.
    if (error?.code === "23505") {
      throw new Error("An analysis is already in progress for this match.");
    }
    throw new Error(error?.message || "Couldn't queue this match for analysis");
  }

  return { id: data.id as string };
}

export interface UploadAndSubmitInput {
  supabase: SupabaseClient;
  jobId: string;
  matchId: string;
  file: File;
  /**
   * The selected window, in seconds into `file` — the same values the job row
   * was created with. When present and narrower than the clip, the file is cut
   * to it before upload.
   */
  trim?: { startSeconds: number; endSeconds: number };
  answers: VideoAnswers;
  onEvent?: (event: VideoUploadEvent) => void;
  /** Fired on a transfer failure, after the job row has been marked failed. */
  onTransferFailed?: (message: string) => void;
}

/**
 * Move the bytes, then hand the job to the vendor.
 *
 * Runs to completion in the background — the wizard that started it has usually
 * closed by the time this returns.
 */
export async function uploadAndSubmitVideo({
  supabase,
  jobId,
  matchId,
  file: pickedFile,
  trim,
  answers,
  onEvent,
  onTransferFailed,
}: UploadAndSubmitInput): Promise<void> {
  // Hand the canceller up before anything runs, so the screen that replaced
  // the wizard can offer a Cancel that works during the cut as well as the
  // transfer.
  const controller = new AbortController();
  onEvent?.({
    matchId,
    kind: "started",
    fileName: pickedFile.name,
    jobId,
    cancel: () => controller.abort(),
  });

  // The wizard has already closed by this point, so this guard is the only
  // thing telling the user the work is not finished. It says what is actually
  // at risk: the match is saved and survives, only the transfer dies with the
  // page.
  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue =
      "Your video is still uploading. The match is saved, but leaving now cancels the upload and you'll have to add the video again.";
    return event.returnValue;
  };
  window.addEventListener("beforeunload", handleBeforeUnload);
  // And when the page does go, say so: the job fails now rather than reading
  // "uploading" until the paused threshold (`abandon-upload.ts`). On and off
  // with the unload guard, so it never fires once the bytes are committed.
  const handlePageHide = (event: PageTransitionEvent) => {
    if (pageIsClosing(event)) reportUploadAbandoned(jobId);
  };
  window.addEventListener("pagehide", handlePageHide);
  // The list-row still, from the picked file. Beside the upload, never part
  // of it: it cannot throw, and nothing below waits on it or reads its answer.
  void saveMatchThumbnail(matchId, pickedFile, {
    startSeconds: trim?.startSeconds,
    endSeconds: trim?.endSeconds,
  });
  // The other way an hour-long upload dies: the computer sleeps. Held for the
  // cut and the transfer, released wherever the unload guard comes off.
  const awake = holdTabAwake();

  let preparedStorageName: string | null = null;

  // Set when the job has failed underneath this tab — reaped while the
  // computer slept, or replaced. See `job-liveness.ts`: from then on nothing
  // more may be written to the match's blob, least of all the commit.
  let superseded = false;
  let livenessCheckedAt = Date.now();
  const stopIfSuperseded = async (force: boolean) => {
    if (superseded) return;
    // One read a block would be hundreds on a full match. Unforced, it asks
    // at most once per interval — about two reads a minute of transfer — and
    // so always on the first request after a pause, which is what a sleep
    // looks like.
    if (!force && Date.now() - livenessCheckedAt < LIVENESS_CHECK_MS) return;
    // The commit publishes the file, so an answer matters most there: a
    // computer that has just woken is often offline for its first seconds.
    const attempts = force ? LIVENESS_COMMIT_ATTEMPTS : 1;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const liveness = await ensureJobLive(supabase, jobId);
      if (liveness === "superseded") {
        superseded = true;
        controller.abort();
        return;
      }
      if (liveness === "live") {
        // Only an answer resets the clock. After a read that failed, the
        // very next request asks again rather than running blind for the
        // rest of the interval.
        livenessCheckedAt = Date.now();
        return;
      }
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  };
  const refuseIfSuperseded = async (force: boolean) => {
    await stopIfSuperseded(force);
    if (superseded) throw new UploadAbortedError();
  };

  try {
    let file = pickedFile;

    if (trim) {
      // An upload with no progress write for five minutes reads as paused
      // (`isUploadPaused()`), and twenty gets it mailed about. A long cut
      // writes nothing, so keep the heartbeat going at the transfer's
      // 60-second cadence.
      //
      // The `.then` is what sends it. A Supabase query builder is lazy — it
      // only goes out when something awaits it — so a bare `void builder`
      // never left the browser: a long cut read as paused on every screen
      // while it was still cutting, and — its progress column never set — was
      // never mailed about either. Only onto a row that is still uploading,
      // like the transfer's own progress writes.
      const heartbeat = window.setInterval(() => {
        void supabase
          .from("processing_jobs")
          .update({ upload_progress_percent: 0 })
          .eq("id", jobId)
          .in("status", ["pending", "uploading"])
          .then(({ error }) => {
            if (error) {
              console.warn("Could not record trim heartbeat:", error.message);
            }
          });
      }, 60_000);

      let lastSentTenth = -1;
      let converting = false;
      // Over the limit, a re-encode is the compression that lets it upload.
      const oversize = exceedsUploadLimit(pickedFile.size);
      let convertStartedAt = 0;
      try {
        const prepared = await prepareVideoForUpload(pickedFile, {
          startSeconds: trim.startSeconds,
          endSeconds: trim.endSeconds,
          signal: controller.signal,
          onMode: (mode) => {
            converting = mode === "transcode";
            convertStartedAt = Date.now();
          },
          onProgress: (progress) => {
            const tenth = Math.round(progress * 1000);
            if (tenth === lastSentTenth) return;
            lastSentTenth = tenth;
            onEvent?.({
              matchId,
              kind: "progress",
              progress: {
                stage: "preparing",
                converting,
                compressing: converting && oversize,
                pct: tenth / 10,
                bytesUploaded: 0,
                bytesTotal: pickedFile.size,
                speed: 0,
                etaSeconds: converting
                  ? remainingSeconds(progress, convertStartedAt)
                  : 0,
              },
            });
          },
        });

        if (prepared.trimmed) {
          preparedStorageName = prepared.storageName;
          if (prepared.fellBackFrom) {
            reportTrimFallback(prepared.fellBackFrom, {
              surface: "wizard",
              matchId,
              jobId,
              fileSizeBytes: prepared.file.size,
            });
          }
          // The file now starts at the selected moment. The row must say so
          // before `uploaded` is written, or the vendor is told to seek into a
          // file that no longer has those seconds. Fatal if it doesn't land.
          const { error: windowError } = await supabase
            .from("processing_jobs")
            .update(remuxedJobWindow(prepared.durationSeconds))
            .eq("id", jobId);
          if (windowError) {
            throw new Error(
              `Couldn't record the trimmed window: ${windowError.message}`,
            );
          }
          file = prepared.file;
        } else {
          reportTrimSkip(prepared, {
            surface: "wizard",
            matchId,
            jobId,
            fileSizeBytes: prepared.file.size,
          });
        }
      } finally {
        window.clearInterval(heartbeat);
      }
    }

    // The vendor refuses a file over the limit at submit, after the whole
    // transfer. `prepareVideoForUpload` already refuses one it couldn't shrink;
    // this covers a caller that passed no window.
    if (exceedsUploadLimit(file.size)) {
      throw new OversizeVideoError(file.size, "failed");
    }

    // Before asking for a URL: the route records the blob name on the match's
    // LIVE job, which after a long cut may no longer be this one.
    await refuseIfSuperseded(true);

    const res = await fetch("/api/splitstep/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matchId,
        fileName: file.name,
        // The same answer `/api/splitstep/jobs` gets, so the check made
        // before the transfer counts the hours this upload will spend.
        ...(typeof answers.verify === "boolean"
          ? { verify: answers.verify }
          : {}),
      }),
    });

    const payload = await res.json().catch(() => null);

    if (!res.ok || !payload?.uploadUrl) {
      // T8: a 503 WORKSPACE_UNRESOLVED still fails this job below. No bytes
      // have moved yet, and a live row would block the retry the message
      // asks for (`processing_jobs_one_live_per_match`).
      throw new Error(
        payload?.error || `Could not get an upload URL (HTTP ${res.status})`,
      );
    }

    const { uploadUrl, videoObjectKey } = payload;
    // Log the key, never the URL. `uploadUrl` is a live write credential — six
    // hours of write access to this blob — and the browser console outlives the
    // upload: it survives screen shares, extensions, and anyone opening
    // devtools. The key is what you actually want when debugging anyway.
    console.log("🚀 Upload credential acquired for:", videoObjectKey);

    const startedAt = Date.now();

    try {
      // Write on a 2-point move or every 60 seconds, whichever comes first. The
      // old rule was `pct % 10 === 0`, which skipped the write entirely whenever
      // a chunk boundary stepped over a multiple of ten. Not cosmetic: this
      // column is the liveness signal `reap_stalled_uploads()` reads, and 15
      // minutes without one marks the job failed underneath a running upload.
      let lastWrittenPct = -1;
      let lastWriteAt = 0;
      // The UI renders one decimal, so events that cannot change a rendered
      // digit are dropped before they reach React. On a 5 GB upload 0.1% is ~7
      // seconds of transfer.
      let lastSentTenth = -1;

      await uploadFileInBlocks({
        file,
        uploadUrl,
        contentType: file.type || "video/mp4",
        signal: controller.signal,
        onProgress: (loaded, total) => {
          const exact = (loaded / total) * 100;
          const pct = Math.floor(exact);
          const now = Date.now();

          // Local UI first: throttled only to the precision it can actually
          // show, not to the database's cadence. A bar that moves once a minute
          // is the problem this exists to fix.
          awake.setPercent(exact);
          const tenth = Math.round(exact * 10);
          if (tenth !== lastSentTenth) {
            lastSentTenth = tenth;
            const elapsed = (now - startedAt) / 1000;
            const speed = elapsed > 0 ? loaded / elapsed : 0;
            onEvent?.({
              matchId,
              kind: "progress",
              progress: {
                stage: "uploading",
                pct: tenth / 10,
                bytesUploaded: loaded,
                bytesTotal: total,
                speed,
                etaSeconds: speed > 0 ? (total - loaded) / speed : 0,
              },
            });
          }

          // The database write stays throttled. It is a liveness heartbeat, not
          // a progress bar, and one write per XHR event on a 600-block upload
          // would be tens of thousands.
          if (pct - lastWrittenPct < 2 && now - lastWriteAt < 60_000) return;
          lastWrittenPct = pct;
          lastWriteAt = now;

          // Fire-and-forget: a dropped progress write must never disturb the
          // upload itself.
          //
          // Only onto a row that is still uploading. A write that finds none
          // means the job moved underneath this tab — reaped while it slept,
          // most likely — so ask whether the upload is still ours.
          void supabase
            .from("processing_jobs")
            .update({ upload_progress_percent: pct })
            .eq("id", jobId)
            .in("status", ["pending", "uploading"])
            .select("id")
            .then(({ data, error }) => {
              if (error) {
                console.warn(
                  "Could not record upload progress:",
                  error.message,
                );
                return;
              }
              if ((data?.length ?? 0) === 0) void stopIfSuperseded(true);
            });
        },
        // Before every block that follows a pause, every retry, and always
        // before the commit — the write that publishes this file over
        // anything else uploaded for the match in the meantime.
        beforeRequest: (kind) => refuseIfSuperseded(kind === "commit"),
      });
    } finally {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      awake.release();
      window.removeEventListener("pagehide", handlePageHide);
    }

    // The bytes are committed in Azure; the local cut has done its job.
    if (preparedStorageName) {
      void discardPreparedVideo(preparedStorageName);
      preparedStorageName = null;
    }

    // The terminal write, checked and retried once (`mark-job-uploaded.ts`).
    // If it still does not land, the row is stuck at `uploading`: submitting
    // would only earn a 409 from `/api/splitstep/jobs`, and the reaper would
    // fail it silently hours from now. So don't submit — throw into the
    // transfer-failure path below, which marks the job failed and reports it
    // through `onEvent` / `onTransferFailed` like any other failed upload.
    const marked = await markJobUploaded(supabase, { jobId, videoObjectKey });
    if (!marked.ok) {
      console.error(
        "Could not mark the job uploaded after a retry:",
        marked.error,
      );
      throw new Error(
        "Your video reached storage but we couldn't record it, so it must be uploaded again.",
      );
    }

    onEvent?.({ matchId, kind: "done" });

    // Hand it to the vendor. The route owns everything from here: ownership,
    // quota reservation, payload build, the POST, and recording
    // external_job_id.
    //
    // Reported separately from the transfer, and deliberately does NOT mark the
    // job failed. The bytes are safely in Azure and the row still says
    // `uploaded`, which is both true and retryable.
    // Set from the response as soon as it arrives, so the catch block below
    // can tell a 502 (handler already marked the row `failed`, vendor text
    // and all) apart from every other refusal (row stays `uploaded`). Stays
    // null on a network-level failure, where there is no response at all.
    let submitStatus: number | null = null;
    // The route's own `code`, when it sends one. WORKSPACE_UNRESOLVED (T8)
    // is a 503 like NOT_CONFIGURED but means "try again": it stores no code,
    // so the row reads as a plain retryable hand-off.
    let submitCode: string | null = null;
    try {
      const submitRes = await fetch("/api/splitstep/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId,
          initialTopPlayerIsPlayer1: answers.initialTopPlayerIsPlayer1,
          adScoring: answers.adScoring,
          fixedCamera: answers.fixedCamera,
          ...(typeof answers.verify === "boolean"
            ? { verify: answers.verify }
            : {}),
        }),
      });
      submitStatus = submitRes.status;

      const submitPayload = await submitRes.json().catch(() => null);
      submitCode =
        typeof submitPayload?.code === "string" ? submitPayload.code : null;

      if (!submitRes.ok) {
        // details[] is the payload builder's field list on a 422 — far more use
        // than the summary line.
        const detail = Array.isArray(submitPayload?.details)
          ? submitPayload.details.join(" ")
          : "";
        throw new Error(
          [
            submitPayload?.error ??
              `Submission failed (HTTP ${submitRes.status})`,
            detail,
          ]
            .filter(Boolean)
            .join(" "),
        );
      }

      console.log(
        "📤 Submitted for analysis:",
        submitPayload?.externalJobId ?? "(no id returned)",
      );
      onEvent?.({ matchId, kind: "submitted" });
    } catch (submitErr) {
      const message =
        submitErr instanceof Error
          ? submitErr.message
          : "Could not submit for analysis";
      console.error(
        "Submission failed — the video is uploaded and can be retried:",
        message,
      );

      // A 502 means the handler's own vendor-POST failure path already ran:
      // it marked the row `failed` with the vendor's own error text. Writing
      // here would stomp that with this generic message, so skip it — the
      // row's `error_message` stays whatever the handler wrote.
      if (submitStatus !== 502) {
        // Recorded, not fatal. Status stays `uploaded`. Always write
        // error_code — including null — so a stale code from an earlier
        // refusal (e.g. QUOTA_EXCEEDED) doesn't survive onto a later refusal
        // that doesn't carry one (e.g. 409) and mislead classifyFailure().
        const code =
          submitCode === "WORKSPACE_UNRESOLVED" || submitStatus === null
            ? null
            : refusalCodeFor(submitStatus);
        await supabase
          .from("processing_jobs")
          .update({
            error_message: message,
            error_code: code,
            updated_at: new Date().toISOString(),
          })
          .eq("id", jobId);
      }

      onEvent?.({ matchId, kind: "submit_failed", error: message });
    }
  } catch (uploadErr) {
    window.removeEventListener("beforeunload", handleBeforeUnload);
    awake.release();
    window.removeEventListener("pagehide", handlePageHide);
    if (preparedStorageName) void discardPreparedVideo(preparedStorageName);

    const cancelled =
      uploadErr instanceof UploadAbortedError ||
      uploadErr instanceof TrimCancelledError;
    console[cancelled ? "log" : "error"](
      cancelled ? "Upload cancelled by the user" : "❌ Video upload error:",
      cancelled ? "" : uploadErr,
    );

    const message = superseded
      ? SUPERSEDED_UPLOAD_MESSAGE
      : uploadErr instanceof Error
        ? uploadErr.message
        : "Video upload failed";
    onEvent?.(
      cancelled && !superseded
        ? { matchId, kind: "cancelled" }
        : superseded
          ? // Named, so a newer upload of this match running in the same tab
            // does not take this one's ending for its own.
            { matchId, kind: "failed", error: message, jobId }
          : { matchId, kind: "failed", error: message },
    );

    // A superseded job is already settled, and no longer this tab's row to
    // write: it was failed by the reaper, or by whoever replaced it.
    if (!superseded) {
      // Best effort: a failed write here leaves the row for
      // `reap_stalled_uploads()`, which is no worse than before — but say so.
      const { error: failError } = await supabase
        .from("processing_jobs")
        .update({
          status: "failed",
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId)
        // Never over a job that got past uploading. If the terminal write
        // landed and only its confirmation was lost, the row says `uploaded`
        // and the video is committed; calling that failed would discard it.
        .in("status", ["pending", "uploading"]);
      if (failError) {
        console.error("Could not mark the job failed:", failError.message);
      }
    }

    // Fires on a user cancel too. That is what the wizard did before this move
    // and it is preserved deliberately — arguably a cancel should not surface
    // as a failure, but changing it here would be a behaviour change smuggled
    // into a refactor.
    onTransferFailed?.(message);
  }
}
