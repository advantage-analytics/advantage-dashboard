"use client";

import {
  exceedsUploadLimit,
  oversizeVideoMessage,
  remuxedFileName,
  type PreparedMode,
  type TrimSkipReason,
} from "./trim-plan";
import {
  errorSignature,
  safeErrorName,
  type TrimDiscardedTrack,
  type TrimFailureCause,
} from "./trim-diagnostics";
import type { TrimWorkerRequest, TrimWorkerResponse } from "./trim-protocol";
import {
  createStallWatch,
  stallLimitMs,
  TRIM_CANCEL_GRACE_MS,
  TRIM_WATCH_INTERVAL_MS,
  type TrimStage,
} from "./trim-watchdog";

/**
 * Cut the selected window out of a picked video before it is uploaded, and
 * re-encode it to 1080p H.264 on the way when it is not already a shape every
 * browser plays (`mode: "transcode"`; see trim-plan.ts).
 *
 * Resolves to the file to upload and whether it is the cut. It never rejects
 * for "couldn't cut" — those resolve to the original with a reason, because a
 * larger upload is always better than no upload. It rejects with
 * `TrimCancelledError` when the signal aborts, and with `OversizeVideoError`
 * when what it would resolve to is over the upload limit: a file the vendor
 * refuses is the one case where no upload IS better.
 *
 * The cut lives in the Origin Private File System until the upload commits;
 * call `discardPreparedVideo` then. `sweepPreparedVideos` removes leftovers
 * from a tab that closed mid-upload.
 */

const OPFS_PREFIX = "prepared-video-";

export class TrimCancelledError extends Error {
  constructor() {
    super("Preparing the video was cancelled");
    this.name = "TrimCancelledError";
  }
}

export type PreparedVideo =
  | {
      trimmed: true;
      file: File;
      /** Length of the cut, in seconds. The job window becomes [0, this]. */
      durationSeconds: number;
      /** Copied as shot, or re-encoded to 1080p H.264. */
      mode: PreparedMode;
      /** OPFS name, for `discardPreparedVideo`. */
      storageName: string;
      /**
       * Set when this is the copy-only cut made after the re-encode failed:
       * why the re-encode failed. For `reportTrimFallback`.
       */
      fellBackFrom?: TrimFailureCause;
    }
  | {
      trimmed: false;
      file: File;
      reason: TrimSkipReason;
      /**
       * The video/audio tracks the conversion would have dropped, when that
       * is why it was skipped. For `reportTrimSkip`; absent otherwise.
       */
      discarded?: TrimDiscardedTrack[];
      /** What went wrong, when an error is why. For `reportTrimSkip`. */
      cause?: TrimFailureCause;
      /** The error's name, vetted by `safeErrorName`. For `reportTrimSkip`. */
      errorName?: string;
      /** The error's message as `errorSignature` reduces it. For `reportTrimSkip`. */
      errorSignature?: string;
    };

/**
 * The file to upload would be over `MAX_VIDEO_SIZE_BYTES`: it was picked that
 * large and this browser couldn't bring it under. `message` is the sentence to
 * show.
 */
export class OversizeVideoError extends Error {
  constructor(
    readonly sizeBytes: number,
    readonly reason: TrimSkipReason,
  ) {
    super(oversizeVideoMessage(sizeBytes, reason));
    this.name = "OversizeVideoError";
  }
}

export async function prepareVideoForUpload(
  file: File,
  options: Parameters<typeof prepareInBrowser>[1],
): Promise<PreparedVideo> {
  let transcoding = false;
  let prepared = await prepareInBrowser(file, {
    ...options,
    onMode: (mode) => {
      transcoding = mode === "transcode";
      options.onMode?.(mode);
    },
  });
  if (!prepared.trimmed && prepared.reason === "failed" && transcoding) {
    // The re-encode started and the browser gave up part-way — on
    // 2026-12-03 Safari failed a 2048×1536 HEVC camera file four times with
    // `codec-error`, and each time the whole 66-minute recording went up
    // untrimmed. A copy-only cut touches no decoder or encoder (the same
    // window copied in 0.2 s where the re-encode ran for minutes), so it keeps
    // the trim; the server's playback copy converts it for the player, as it
    // does every upload. Skipped when the window needs shrinking to fit, where
    // no copy can help.
    const failure = prepared.cause ?? "other";
    const copied = await prepareInBrowser(file, { ...options, copyOnly: true });
    prepared = copied.trimmed ? { ...copied, fellBackFrom: failure } : prepared;
  }
  if (
    prepared.trimmed &&
    prepared.mode === "remux" &&
    // A fallback copy exists because the re-encode already failed here;
    // running it again would only fail again, minutes later.
    !prepared.fellBackFrom &&
    exceedsUploadLimit(file.size) &&
    exceedsUploadLimit(prepared.file.size)
  ) {
    // The copy was estimated from the window's share of the file, and this
    // window held more than its share. The re-encode's size follows its own
    // bitrate, so it fits where the copy didn't.
    await discardPreparedVideo(prepared.storageName);
    prepared = await prepareInBrowser(file, {
      ...options,
      forceReencode: true,
    });
  }
  if (!exceedsUploadLimit(prepared.file.size)) return prepared;
  if (prepared.trimmed) await discardPreparedVideo(prepared.storageName);
  // A cut that came out larger than a picked file which already fit: send
  // the original, as for any other cut that didn't work.
  if (!exceedsUploadLimit(file.size)) {
    return { trimmed: false, file, reason: "failed", cause: "cut-over-limit" };
  }
  throw new OversizeVideoError(
    file.size,
    prepared.trimmed ? "failed" : prepared.reason,
  );
}

async function prepareInBrowser(
  file: File,
  {
    startSeconds,
    endSeconds,
    onProgress,
    onMode,
    signal,
    forceReencode,
    copyOnly,
  }: {
    startSeconds: number;
    endSeconds: number;
    /** 0–1. */
    onProgress?: (progress: number) => void;
    /** Fired once, before the first progress, when a file will be written. */
    onMode?: (mode: PreparedMode) => void;
    signal?: AbortSignal;
    /** Re-encode even where a copy was estimated to fit; see `TrimInputs`. */
    forceReencode?: boolean;
    /** Never re-encode; see `TrimInputs`. */
    copyOnly?: boolean;
  },
): Promise<PreparedVideo> {
  if (signal?.aborted) throw new TrimCancelledError();
  if (typeof Worker === "undefined" || !navigator.storage?.getDirectory) {
    return { trimmed: false, file, reason: "no-opfs" };
  }

  const storageName = `${OPFS_PREFIX}${crypto.randomUUID()}.mp4`;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./trim.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return { trimmed: false, file, reason: "no-opfs" };
  }

  const result = await new Promise<TrimWorkerResponse>((resolve) => {
    // The worker is never waited on without a limit: one that goes silent is
    // stopped and the upload goes on uncut, and Cancel does not depend on its
    // answer. See trim-watchdog.ts.
    let stage: TrimStage | "starting" = "starting";
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    const watch = createStallWatch(Date.now());
    const watchTimer = setInterval(() => {
      if (!watch.tick(Date.now(), stallLimitMs(stage))) return;
      settle({
        type: "skip",
        reason: "failed",
        cause: "worker-stalled",
        // Words only, so `errorSignature` carries the step to the event.
        detail: `stalled while ${stage}`,
      });
    }, TRIM_WATCH_INTERVAL_MS);
    const settle = (response: TrimWorkerResponse) => {
      clearInterval(watchTimer);
      clearTimeout(cancelTimer);
      signal?.removeEventListener("abort", onAbort);
      resolve(response);
    };
    const onAbort = () => {
      worker.postMessage({ type: "cancel" } satisfies TrimWorkerRequest);
      // A worker stuck in a step never answers; the caller terminates it.
      cancelTimer = setTimeout(
        () => settle({ type: "cancelled" }),
        TRIM_CANCEL_GRACE_MS,
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<TrimWorkerResponse>) => {
      const msg = event.data;
      watch.heard(Date.now());
      if (msg.type === "stage") {
        stage = msg.stage;
        return;
      }
      if (msg.type === "progress") {
        onProgress?.(msg.progress);
        return;
      }
      if (msg.type === "mode") {
        onMode?.(msg.mode);
        return;
      }
      settle(msg);
    };
    worker.onerror = (event) => {
      settle({
        type: "skip",
        reason: "failed",
        cause: "worker-crash",
        detail: event.message,
      });
    };

    worker.postMessage({
      type: "start",
      file,
      startSeconds,
      endSeconds,
      outputName: storageName,
      forceReencode,
      copyOnly,
    } satisfies TrimWorkerRequest);
  });
  worker.terminate();

  if (result.type === "cancelled" || signal?.aborted) {
    await discardPreparedVideo(storageName);
    throw new TrimCancelledError();
  }

  if (result.type !== "done") {
    await discardPreparedVideo(storageName);
    const reason = result.type === "skip" ? result.reason : "failed";
    if (result.type === "skip" && result.detail) {
      console.warn(
        "Uploading the original video — trim failed:",
        result.detail,
      );
    }
    const { discarded, cause, detail, errorName } =
      result.type === "skip" ? result : {};
    // Reduced here, where the file's name is known, so the signature can
    // leave out every word of it.
    const name = safeErrorName(errorName);
    const signature = errorSignature(detail, file.name);
    return {
      trimmed: false,
      file,
      reason,
      ...(discarded?.length ? { discarded } : {}),
      ...(cause ? { cause } : {}),
      ...(name ? { errorName: name } : {}),
      ...(signature ? { errorSignature: signature } : {}),
    };
  }

  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(result.outputName);
    const disk = await handle.getFile();
    // Re-wrap to carry a meaningful name and type; the bytes stay on disk.
    const cut = new File([disk], remuxedFileName(file.name), {
      type: "video/mp4",
      lastModified: file.lastModified,
    });
    return {
      trimmed: true,
      file: cut,
      durationSeconds: result.durationSeconds,
      mode: result.mode,
      storageName,
    };
  } catch (error) {
    await discardPreparedVideo(storageName);
    console.warn("Uploading the original video — cut file unreadable:", error);
    return { trimmed: false, file, reason: "failed", cause: "cut-unreadable" };
  }
}

export async function discardPreparedVideo(storageName: string): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(storageName);
  } catch {
    /* already gone, or OPFS unavailable */
  }
}

/**
 * Remove cut files left by a tab that closed mid-upload.
 *
 * Only files untouched for `STALE_AFTER_MS`: another open tab may be uploading
 * one right now, and a sync handle's writes keep `lastModified` fresh while the
 * cut is being written. An upload that sits idle longer than this is long past
 * the twenty-minute "upload paused" rule anyway.
 */
const STALE_AFTER_MS = 12 * 60 * 60 * 1000;

export async function sweepPreparedVideos(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const stale: string[] = [];
    // `keys()` is widely supported but missing from older lib.dom typings.
    const entries = (
      root as unknown as { keys: () => AsyncIterable<string> }
    ).keys();
    for await (const name of entries) {
      if (!name.startsWith(OPFS_PREFIX)) continue;
      const handle = await root.getFileHandle(name).catch(() => null);
      const file = await handle?.getFile().catch(() => null);
      if (file && Date.now() - file.lastModified > STALE_AFTER_MS) {
        stale.push(name);
      }
    }
    await Promise.all(
      stale.map((name) => root.removeEntry(name).catch(() => {})),
    );
  } catch {
    /* OPFS unavailable */
  }
}
