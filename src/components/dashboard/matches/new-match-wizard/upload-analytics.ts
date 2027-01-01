import {
  safeErrorMessage,
  secondsSince,
  toMb,
  track,
  UPLOAD_PROGRESS_MILESTONES,
  type ContinueBlockedReason,
  type UploadChoice,
  type VideoFacts,
} from "@/lib/analytics";
import type { UploadIneligibilityReason } from "@/lib/workspace/upload-eligibility";
import type { Discipline } from "@/lib/schedule/types";
import type { VideoRejectionReason } from "@/lib/services/upload/types";
import type { VideoProbe } from "@/lib/video/probe";
import type { VideoUploadProgress } from "@/lib/services/splitstep/submit-match-video";

/**
 * Upload-funnel analytics for the wizard (`upload_*`, `video_selected`,
 * `match_created`). Kept out of the wizard hook so the hook's state stays
 * what the screen needs and nothing more.
 *
 * The file is picked deep in the wizard and the transfer is reported up to
 * `UploadMatchFlow` as `VideoUploadEvent`s that carry no size, so the last
 * picked file's size waits here between the two. Module state is enough: one
 * wizard per tab, and each new pick replaces it.
 */
let selectedVideoBytes: number | null = null;
let wizardStartedAt: number | null = null;
// Per match, so a transfer still running after "Upload another" reports its
// own file rather than the next one picked.
const transfers = new Map<
  string,
  {
    startedAt: number;
    bytes: number | null;
    /**
     * Highest whole percent of the bytes sent so far; 0 until any have moved.
     * Every `upload_progress` milestone up to it has been sent.
     */
    percent: number;
  }
>();

// The last step view sent, so a re-render that changes nothing sends nothing.
let lastStepView: string | null = null;

export function trackUploadStarted(provider: string | null): void {
  wizardStartedAt = Date.now();
  selectedVideoBytes = null;
  // A new run: its first step is a new view, even where it is the step and
  // source the last run ended on.
  lastStepView = null;
  track("upload_started", { provider });
}

/**
 * Step 1's Format answer changed. Doubles cannot be analysed or read, so the
 * doubles count is the demand for it; the step refuses it on the spot.
 */
export function trackFormatSelected(
  format: Discipline,
  provider: string | null,
): void {
  track("upload_format_selected", { format, provider });
}

/**
 * A step-1 field answered differently (Workspace, For, Source or Format).
 * `upload_step_viewed` marks a source change only, and `upload_format_selected`
 * a format change only — and Singles is the default while Doubles cannot be
 * picked, so that one almost never fires. A visitor who opens the wizard,
 * tries the fields and leaves from step 1 left no trace of what they tried.
 * The enum only (`UploadChoice`): never a workspace's or player's id or name.
 */
export function trackUploadChoiceChanged(
  choice: UploadChoice,
  provider: string | null,
): void {
  track("upload_choice_changed", { ...choice, provider });
}

/**
 * The step now on screen. `upload_failed` only says where a refusal happened;
 * a visitor who leaves without one left no trace of how far they got, and
 * "opened the wizard, no match" could not be told from "reached the video
 * step and had no file". Sent once per step and source, so Back and Continue
 * each leave a mark and a re-render does not. `trackUploadStarted()` must
 * have run first for this run: it starts the clock and clears the last view.
 */
export function trackUploadStepViewed(view: {
  step: string;
  stepNumber: number;
  stepCount: number;
  provider: string | null;
  fileAttached: boolean;
}): void {
  const key = `${view.step}|${view.provider ?? ""}`;
  if (key === lastStepView) return;
  lastStepView = key;
  track("upload_step_viewed", {
    step: view.step,
    step_number: view.stepNumber,
    step_count: view.stepCount,
    provider: view.provider,
    file_attached: view.fileAttached,
    time_since_upload_started_sec:
      wizardStartedAt == null ? null : secondsSince(wizardStartedAt),
  });
}

/**
 * Continue was pressed while asleep. Every press is sent — how many times a
 * visitor pressed before leaving is the signal — with the step, the reason
 * slug and the source, and nothing the visitor typed or picked.
 */
export function trackContinueBlocked(
  step: string,
  reason: ContinueBlockedReason,
  provider: string | null,
): void {
  track("upload_continue_blocked", { step, reason, provider });
}

/**
 * Continue was pressed while awake and its handler stopped silently on an
 * eligibility reading not yet obtained (`retryable: true` — the program's
 * status or the roster). Nothing advances and nothing is shown, so the press
 * reads as a dead click; this names which reading held it. The step, the
 * contract's reason slug and the source — never who was picked or any value.
 * A decided refusal (`retryable: false`) shows its sentence and is not sent.
 */
export function trackContinueRefused(
  step: string,
  reason: UploadIneligibilityReason,
  provider: string | null,
): void {
  track("upload_continue_refused", {
    step,
    reason,
    retryable: true,
    provider,
  });
}

/** A finite number to two decimals, or null. */
function measured(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value)
    ? Math.round(value * 100) / 100
    : null;
}

/**
 * The probe's measurements as event properties. A refusal's sentence already
 * quotes the one number it refused on; these are the others, so "was the file
 * that failed on frame rate at least 1080p, and how long was it" has an answer.
 */
function videoFacts(probe: VideoProbe | null | undefined): VideoFacts {
  return {
    video_width: measured(probe?.width),
    video_height: measured(probe?.height),
    video_fps: measured(probe?.fps),
    video_average_fps: measured(probe?.averageFps),
    video_duration_sec:
      probe && probe.durationSeconds > 0
        ? Math.round(probe.durationSeconds)
        : null,
  };
}

export function trackVideoSelected(file: File, probe: VideoProbe | null) {
  selectedVideoBytes = file.size;
  const facts = videoFacts(probe);
  track("video_selected", {
    file_size_mb: toMb(file.size),
    duration_sec: facts.video_duration_sec,
    // The container type only; the file NAME is never sent.
    mime_type: file.type || "unknown",
    ...facts,
  });
}

export function trackMatchCreated(matchId: string): void {
  track("match_created", {
    match_id: matchId,
    time_since_upload_started_sec:
      wizardStartedAt == null ? null : secondsSince(wizardStartedAt),
  });
}

export function trackTransferStarted(matchId: string): void {
  transfers.set(matchId, {
    startedAt: Date.now(),
    bytes: selectedVideoBytes,
    percent: 0,
  });
}

/**
 * One progress report from the transfer. Remembers how far it got (for a
 * later `upload_failed`) and sends `upload_progress` the first time it
 * crosses each of 25, 50 and 75% — so a stalled upload, which stops sending
 * them, reads apart from a slow one that still does. The `preparing` stage
 * (cutting the file in the browser) counts its own percent and is skipped.
 */
export function trackUploadProgress(
  matchId: string,
  progress: Pick<
    VideoUploadProgress,
    "stage" | "pct" | "bytesUploaded" | "bytesTotal"
  >,
): void {
  const transfer = transfers.get(matchId);
  if (!transfer || progress.stage !== "uploading") return;
  if (!Number.isFinite(progress.pct)) return;
  const percent = Math.max(0, Math.min(100, Math.floor(progress.pct)));
  const reached = transfer.percent;
  transfer.percent = Math.max(reached, percent);
  for (const milestone of UPLOAD_PROGRESS_MILESTONES) {
    if (milestone <= reached || milestone > percent) continue;
    track("upload_progress", {
      milestone,
      percent_uploaded: percent,
      bytes_uploaded_mb: toMb(progress.bytesUploaded),
      file_size_mb: toMb(progress.bytesTotal),
      elapsed_sec: secondsSince(transfer.startedAt),
    });
  }
}

export function trackUploadCompleted(matchId: string): void {
  const transfer = transfers.get(matchId);
  transfers.delete(matchId);
  track("upload_completed", {
    file_size_mb: transfer?.bytes == null ? 0 : toMb(transfer.bytes),
    upload_duration_sec: transfer ? secondsSince(transfer.startedAt) : 0,
  });
}

// Matches whose failure has been sent, so the window event that follows a
// transfer's own `"failed"` (UploadMatchFlow) does not count it twice.
const failedMatches = new Set<string>();

export function trackUploadFailed(
  step: string,
  error: unknown,
  matchId?: string,
): void {
  if (matchId) {
    if (failedMatches.has(matchId)) return;
    failedMatches.add(matchId);
  }
  const transfer = matchId ? transfers.get(matchId) : undefined;
  if (matchId) transfers.delete(matchId);
  const bytes = transfer ? transfer.bytes : selectedVideoBytes;
  track("upload_failed", {
    step,
    failure_reason: null,
    error_message: safeErrorMessage(error),
    file_size_mb: bytes == null ? null : toMb(bytes),
    percent_uploaded: transfer ? transfer.percent : null,
    upload_elapsed_sec: transfer ? secondsSince(transfer.startedAt) : null,
    ...videoFacts(null),
  });
}

/**
 * A picked video the wizard refused or could not read — before any upload.
 * `reason` is the validator's slug for the refusal (`failure_reason`);
 * `probe` is what it measured before refusing, absent when the file could
 * not be read at all.
 */
export function trackVideoRejected(
  step: string,
  reason: VideoRejectionReason | null,
  error: unknown,
  file: File,
  probe?: VideoProbe | null,
) {
  track("upload_failed", {
    step,
    failure_reason: reason,
    error_message: safeErrorMessage(error),
    file_size_mb: toMb(file.size),
    percent_uploaded: null,
    upload_elapsed_sec: null,
    ...videoFacts(probe),
  });
}
