/**
 * Whether a picked video gets cut before upload, and what the job row says
 * afterwards. Pure, so the rules are testable without a browser.
 *
 * ── Why we cut it ourselves ─────────────────────────────────────────────────
 * The vendor's "trimmed" video is a 2.2 Mbps re-encode that arrived with no
 * audio track on the first real match, and the pipeline used to swap our
 * original for it. Now the browser cuts the selected window out of the
 * athlete's own file WITHOUT re-encoding (a remux: same frames, same audio,
 * same resolution and frame rate), and that file is the one we store, send to
 * the vendor, and play back.
 *
 * ── The one re-encode ───────────────────────────────────────────────────────
 * A file that is not H.264, or is above 1080p (`normaliseReason()`), is
 * re-encoded to 1080p H.264 on the way through, at its own frame rate — even
 * when the window is the whole clip. Phones write 4K HEVC by default; the
 * uploader's browser decodes it, a viewer's often cannot, and the vendor's GPU
 * ran out of memory on one (Rhodri v Bao, 2026-10-08). The result is still the
 * one file we store, send and play, so no clock moves. Never below 1080p: that
 * is the vendor's floor.
 *
 * ── Over the upload limit ───────────────────────────────────────────────────
 * A file over `MAX_VIDEO_SIZE_BYTES` (a long 1080p60 recording runs 20 GB and
 * more) can't go up as shot, so it is never a skip that uploads the original.
 * When the selected window alone fits, it is cut without re-encoding; when it
 * doesn't, it takes the same re-encode as above, whose bitrate ceiling keeps
 * the output inside the limit. Anything that stops either is refused by the
 * caller (`OversizeVideoError` in trim.ts) instead of uploaded.
 *
 * ── When we don't ───────────────────────────────────────────────────────────
 * A whole clip goes up as picked, except a 25 fps one missing a frame at its
 * end, which is copied without it (cut-end.ts).
 *
 * Every "skip" uploads the original untouched and sends the vendor the window
 * as before, which is exactly the pre-trim behaviour. A skip is never an
 * error: the upload still happens, it is just larger.
 */

import type { NormaliseReason } from "@/lib/match-video/playback-format";
import { MAX_VIDEO_SIZE_BYTES } from "@/lib/services/splitstep/config";
import type { CutEnd } from "./cut-end";

/**
 * Which input tracks the cut carries: the primary video and audio, nothing
 * else. The vendor and both players use exactly those two.
 *
 * Mediabunny's default is every track, and any video or audio track it can't
 * carry is discarded — which the worker rightly treats as a failed cut, so
 * the ORIGINAL goes up, uncut and unconverted. An iPhone 17 Pro adds a second,
 * spatial-audio track (Apple's `apac`, which Mediabunny can't read) beside its
 * AAC stereo: Jerry Shi's 5.3 GB HDR HEVC match (2026-11-25) uploaded whole,
 * its 24 s–2164 s window ignored, and played the raw file from Canada East.
 */
export const CONVERSION_TRACKS = "primary" satisfies "all" | "primary";

/** Handles this close to either end of the clip count as "not trimmed". */
export const WHOLE_CLIP_TOLERANCE_SECONDS = 0.5;

export type TrimSkipReason =
  /** The window is the whole clip; a remux would copy every byte for nothing. */
  | "whole-clip"
  /** No Origin Private File System (or no sync access handles in workers). */
  | "no-opfs"
  /** Not enough browser storage quota to hold the cut copy. */
  | "no-quota"
  /** The container can't be read, or a video/audio track can't be copied into MP4. */
  | "unsupported"
  /** The file needs re-encoding and this browser cannot decode or encode it. */
  | "no-encoder"
  /** Anything else the remux threw. Logged; the original is uploaded. */
  | "failed";

export type TrimDecision =
  | { kind: "remux"; startSeconds: number; endSeconds: number }
  | {
      kind: "transcode";
      startSeconds: number;
      endSeconds: number;
      /** Video bitrate to encode at, in bits per second. */
      videoBitrate: number;
    }
  | { kind: "skip"; reason: TrimSkipReason };

/** How a prepared file was made. A transcode is also cut to its window. */
export type PreparedMode = "remux" | "transcode";

/**
 * 1080p H.264 targets: several times what ball tracking has been fine on (most
 * stored matches are ~2 Mbps) and a fraction of a 4K source. At the 16 GB
 * limit a 60 fps match up to about 3.8 hours gets the full rate; a longer one
 * gives some up to stay under the limit (`TRANSCODE_MAX_OUTPUT_BYTES`).
 */
export const TRANSCODE_BITRATE_30FPS = 6_000_000;
export const TRANSCODE_BITRATE_60FPS = 8_000_000;
/** Above this a clip is treated as high frame rate (50 and 60 fps footage). */
const HIGH_FRAME_RATE = 40;
/** Audio and container overhead allowed for on top of the video bitrate. */
const TRANSCODE_OVERHEAD_BITRATE = 320_000;
/** The re-encode must still fit the upload limit, with room to spare. */
const TRANSCODE_MAX_OUTPUT_BYTES = MAX_VIDEO_SIZE_BYTES * 0.9;

export function transcodeVideoBitrate(frameRate: number | null): number {
  return frameRate !== null && frameRate > HIGH_FRAME_RATE
    ? TRANSCODE_BITRATE_60FPS
    : TRANSCODE_BITRATE_30FPS;
}

export interface TrimInputs {
  startSeconds: number;
  endSeconds: number;
  /** The clip's own duration, as the remuxer measured it. */
  sourceDurationSeconds: number;
  fileSizeBytes: number;
  opfsAvailable: boolean;
  /** Free quota in bytes, or null when the browser won't say. */
  quotaFreeBytes: number | null;
  /**
   * Why the file must be re-encoded, from `normaliseReason()`; null or absent
   * for a file that is already 1080p-or-less H.264.
   */
  normalise?: NormaliseReason | null;
  /** The source's average frame rate, when the container gives one. */
  frameRate?: number | null;
  /**
   * Whether this browser can decode the source and encode 1080p H.264. False
   * sends a file that needs re-encoding down the copy-only rules instead, so
   * a trimmed window is still cut rather than the whole recording uploaded.
   */
  canTranscode?: boolean;
  /**
   * Re-encode even where a copy-only cut was estimated to fit the upload
   * limit: the copy was made and came out over it (`prepareVideoForUpload`).
   */
  forceReencode?: boolean;
  /**
   * Never re-encode: cut by copying, or skip. The re-encode was tried and
   * the browser's decoder or encoder gave up mid-cut (`prepareVideoForUpload`)
   * — a copy touches neither, and the server's playback copy converts the
   * cut for the player as it does every upload. A window that still needs
   * shrinking to fit the limit has no copy that does, so that skips.
   */
  copyOnly?: boolean;
  /**
   * Where the cut has to end so no frame goes missing (`readCutEnd()`). The
   * window as asked still decides whether this is the whole clip.
   */
  cutEnd?: CutEnd;
}

export function decideTrim(input: TrimInputs): TrimDecision {
  const start = Math.max(0, input.startSeconds);
  const end = Math.min(input.sourceDurationSeconds, input.endSeconds);
  const cutEndSeconds = input.cutEnd?.endSeconds ?? end;

  const wholeClip =
    start <= WHOLE_CLIP_TOLERANCE_SECONDS &&
    end >= input.sourceDurationSeconds - WHOLE_CLIP_TOLERANCE_SECONDS;

  // Over the limit: a lossless cut is enough when the kept share fits; any
  // other way down is the re-encode. See the module comment.
  const copyFits =
    !wholeClip &&
    end > start &&
    remuxedSizeEstimate(input, start, end) <= TRANSCODE_MAX_OUTPUT_BYTES;
  const shrink =
    exceedsUploadLimit(input.fileSizeBytes) &&
    (Boolean(input.forceReencode) || !copyFits);
  const reencode = !input.copyOnly && (Boolean(input.normalise) || shrink);

  if (shrink && (input.copyOnly || input.canTranscode !== true)) {
    // A copy can't bring it under the limit, so a cut would be refused anyway.
    // Unknown counts as no: a worker that couldn't read the track has nothing
    // to hand an encoder, and would copy the whole file instead.
    return { kind: "skip", reason: "no-encoder" };
  }

  if (reencode && end > start && input.canTranscode === false) {
    // Nothing here can fix the format. A real cut is still worth making; the
    // whole clip would be a byte-for-byte copy, so say why it goes up as shot.
    if (wholeClip) return { kind: "skip", reason: "no-encoder" };
  } else if (reencode && end > start) {
    if (!input.opfsAvailable) return { kind: "skip", reason: "no-opfs" };
    // The window as asked, even when it is the whole clip to within the
    // tolerance: callers place their own clocks from the start they
    // requested, so the file must begin there.
    // A very long match gives up bitrate before it gives up the upload.
    const ceiling =
      (TRANSCODE_MAX_OUTPUT_BYTES * 8) / (end - start) -
      TRANSCODE_OVERHEAD_BITRATE;
    const videoBitrate = Math.floor(
      Math.min(transcodeVideoBitrate(input.frameRate ?? null), ceiling),
    );
    // The output's size follows the target bitrate, not the source's.
    const needed =
      ((videoBitrate + TRANSCODE_OVERHEAD_BITRATE) / 8) * (end - start) * 1.05;
    if (input.quotaFreeBytes !== null && input.quotaFreeBytes < needed) {
      return { kind: "skip", reason: "no-quota" };
    }
    return {
      kind: "transcode",
      startSeconds: start,
      endSeconds: cutEndSeconds,
      videoBitrate,
    };
  }

  // A whole clip is copied only to drop a hole at its end.
  if (!(cutEndSeconds > start) || (wholeClip && !input.cutEnd?.repairsTail))
    return { kind: "skip", reason: "whole-clip" };

  if (!input.opfsAvailable) return { kind: "skip", reason: "no-opfs" };

  // The cut copy is at most the kept share of the file, plus container slack.
  // Unknown quota is allowed through: the write fails cleanly if it's short,
  // and that failure falls back to the original like any other.
  const needed = remuxedSizeEstimate(input, start, end);
  if (input.quotaFreeBytes !== null && input.quotaFreeBytes < needed) {
    return { kind: "skip", reason: "no-quota" };
  }

  return { kind: "remux", startSeconds: start, endSeconds: cutEndSeconds };
}

/**
 * Render a byte count the way the vendor's limit is written: decimal, not
 * binary. `MAX_VIDEO_SIZE_BYTES` is 16e9 - 1 because the vendor's bound is
 * decimal and exclusive, so dividing by 1024³ printed a different number than
 * the limit it described ("14.9 GB" against a "14.9 GB" maximum).
 */
export function formatGigabytes(bytes: number): string {
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

/** The upload limit as the whole number the requirements panel shows. */
export function uploadLimitGigabytes(): string {
  return `${Math.round(MAX_VIDEO_SIZE_BYTES / 1_000_000_000)} GB`;
}

/** Whether a file is too large to upload as it is. */
export function exceedsUploadLimit(sizeBytes: number): boolean {
  return sizeBytes > MAX_VIDEO_SIZE_BYTES;
}

/**
 * Why a file over the upload limit can't go up, and what to do about it.
 * `reason` is why this browser couldn't shrink it; null when it was never
 * tried because the file couldn't be read here.
 */
export function oversizeVideoMessage(
  sizeBytes: number,
  reason: TrimSkipReason | null,
): string {
  const why =
    reason === "no-encoder"
      ? "this browser can't compress this video"
      : reason === "no-opfs" || reason === "no-quota"
        ? "this browser doesn't have room to store the compressed copy"
        : reason === null
          ? "this browser can't read it to compress it"
          : "compressing it in this tab didn't work";
  return `This video is ${formatGigabytes(sizeBytes)}, over the ${uploadLimitGigabytes()} limit, and ${why}. Export it at 1080p as an MP4 (H.264, constant frame rate) under the limit and add it again.`;
}

/** A copy-only cut's size: the kept share of the file, plus container slack. */
function remuxedSizeEstimate(
  input: Pick<TrimInputs, "fileSizeBytes" | "sourceDurationSeconds">,
  start: number,
  end: number,
): number {
  const share = (end - start) / input.sourceDurationSeconds;
  return input.fileSizeBytes * share * 1.05;
}

/**
 * The window the job row must carry once the file IS the cut.
 *
 * The vendor now receives a file that starts at the selected moment, so the
 * window it analyses is the whole file: StartTime 0, EndTime = its length. The
 * point timestamps it returns are then seconds into THIS file, which is also
 * the file the film room plays — so the playback offset is 0.
 */
export function remuxedJobWindow(durationSeconds: number): {
  start_time_seconds: number;
  end_time_seconds: number;
  billable_seconds: number;
} {
  const duration = Math.max(0, durationSeconds);
  return {
    start_time_seconds: 0,
    end_time_seconds: duration,
    billable_seconds: Math.ceil(duration),
  };
}

/** "match.mov" → "match.trimmed.mp4": the cut is always MP4. */
export function remuxedFileName(originalName: string): string {
  const base = originalName.replace(/\.[^./\\]+$/, "");
  return `${base || "video"}.trimmed.mp4`;
}
