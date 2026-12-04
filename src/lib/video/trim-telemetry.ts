import { toMb, track, type AnalyticsEvents } from "@/lib/analytics";
import type { TrimSkipReason } from "./trim-plan";
import type { TrimDiscardedTrack, TrimFailureCause } from "./trim-diagnostics";

/**
 * Why a match video went up uncut, recorded where it can be found later.
 *
 * `prepareVideoForUpload` never rejects for "couldn't cut": it resolves to the
 * original with a reason, and the upload carries on with the whole file. Until
 * this existed that reason reached only the uploader's browser console, so a
 * raw 5.3 GB upload (Jerry Shi v JR, 2026-11-25: an iPhone's unreadable
 * spatial-audio track failed the cut) took hours of probing the file by hand
 * to explain. Every caller that falls back to the original reports it here.
 *
 * Ids, enums, codecs and a size only — never the file's name, nor the
 * worker's free-text error detail, which can quote it. The error travels as
 * its vetted name and `errorSignature`'s reduction of the message.
 */

export type VideoCutSkippedEvent = AnalyticsEvents["video_cut_skipped"];

export interface TrimSkipContext {
  surface: VideoCutSkippedEvent["surface"];
  matchId: string | null;
  jobId?: string | null;
  /** Size of the file going up instead of the cut. */
  fileSizeBytes: number;
}

/** The skip a caller saw: `prepareVideoForUpload`'s untrimmed result. */
export interface TrimSkip {
  reason: TrimSkipReason;
  discarded?: readonly TrimDiscardedTrack[];
  cause?: TrimFailureCause;
  /** Already vetted by `safeErrorName`. */
  errorName?: string;
  /** Already reduced by `errorSignature`. */
  errorSignature?: string;
}

/** The event's properties, or null for a skip that is not worth one. */
export function trimSkipProperties(
  skip: TrimSkip,
  context: TrimSkipContext,
): VideoCutSkippedEvent | null {
  if (skip.reason === "whole-clip") return null;
  // Field by field: an allowlist, so nothing else a caller's object carries
  // can reach the event.
  const discarded = (skip.discarded ?? []).map((d) => ({
    type: d.type,
    codec: d.codec,
    codec_id: d.codec_id,
    reason: d.reason,
  }));
  return {
    surface: context.surface,
    reason: skip.reason,
    failure_cause: skip.cause ?? null,
    error_name: skip.errorName ?? null,
    error_signature: skip.errorSignature ?? null,
    match_id: context.matchId,
    job_id: context.jobId ?? null,
    file_size_mb: toMb(context.fileSizeBytes),
    discarded_tracks: discarded,
    discarded_summary:
      discarded.length > 0
        ? discarded
            .map(
              (d) =>
                `${d.type}:${d.codec ?? d.codec_id ?? "unknown"}:${d.reason}`,
            )
            .join(",")
        : null,
  };
}

/**
 * Send `video_cut_skipped` for a skip (nothing for `whole-clip`), and keep the
 * console line callers had. `send` is a seam for the spec.
 */
export function reportTrimSkip(
  skip: TrimSkip,
  context: TrimSkipContext,
  send: (
    event: "video_cut_skipped",
    properties: VideoCutSkippedEvent,
  ) => void = track,
): void {
  const properties = trimSkipProperties(skip, context);
  if (!properties) return;
  console.info(
    "Uploading the original video without cutting it:",
    properties.reason,
    properties.discarded_summary ?? "",
  );
  try {
    send("video_cut_skipped", properties);
  } catch {
    // Telemetry never stands between a player and their upload.
  }
}

/**
 * Send `video_cut_fell_back`: the re-encode failed and the window was cut by
 * copying instead. The upload kept its trim, so this is not a skip, but the
 * failure is the same one a skip would have hidden. `send` is a seam for the
 * spec.
 */
export function reportTrimFallback(
  failureCause: TrimFailureCause,
  context: TrimSkipContext,
  send: (
    event: "video_cut_fell_back",
    properties: AnalyticsEvents["video_cut_fell_back"],
  ) => void = track,
): void {
  console.info(
    "The re-encode failed; uploading a copy-only cut instead:",
    failureCause,
  );
  try {
    send("video_cut_fell_back", {
      surface: context.surface,
      failure_cause: failureCause,
      match_id: context.matchId,
      job_id: context.jobId ?? null,
      file_size_mb: toMb(context.fileSizeBytes),
    });
  } catch {
    // Telemetry never stands between a player and their upload.
  }
}
