/**
 * Client-side video probing.
 *
 * Reads resolution, duration and frame rate from a local File before a single
 * byte is uploaded. Rejecting an unusable file after a twenty-minute upload is
 * the worst failure in the ingest pipeline, so this runs at pick time.
 *
 * Deliberately separate from src/lib/video/compress.ts. That module transcodes
 * to 720p, which is below the analysis provider's 1080p floor — video destined
 * for analysis must never take that path.
 */

import {
  CONTAINER_FRAME_RATE_DEADLINE_MS,
  readAverageFrameRate,
  readContainerVideoFormat,
} from "@/lib/video/container-frame-rate";

/** Metadata read from a local video file. */
export interface VideoProbe {
  width: number;
  height: number;
  durationSeconds: number;
  /** Measured frame rate, or null when the browser cannot report one. */
  fps: number | null;
  /**
   * Whole-track average frame rate from the container index (MP4/MOV only),
   * to 2 decimals — or null/absent when it could not be read. Unlike `fps` it
   * is never snapped, so a variable-rate 29.94 average stays 29.94.
   *
   * Exists to work around one vendor's rejection behavior (see
   * src/lib/video/container-frame-rate.ts and MIN_CONTAINER_AVERAGE_FPS in
   * src/lib/services/splitstep/config.ts), not as a general quality signal —
   * a future non-splitstep consumer of `VideoProbe` should not read meaning
   * into this field beyond "the container's own average, if known".
   */
  averageFps?: number | null;
  /**
   * The container's name for the video codec ("avc" is H.264), or null/absent
   * when it could not be read. With `width`/`height` it decides whether the
   * file is re-encoded before upload (`src/lib/match-video/playback-format.ts`).
   */
  videoCodec?: string | null;
  /**
   * Whether this browser can do that re-encode. Only meaningful when the file
   * needs one; null/absent when the container could not be read.
   */
  canConvert?: boolean | null;
  mimeType: string;
  sizeBytes: number;
}

/** Milliseconds to wait for `loadedmetadata` on a small file. */
const METADATA_TIMEOUT_MS = 15_000;

/** Extra wait per gigabyte, so a multi-gigabyte recording gets longer. */
const METADATA_TIMEOUT_PER_GB_MS = 10_000;

/** The longest one attempt waits, however large the file. */
const MAX_METADATA_TIMEOUT_MS = 60_000;

/**
 * How long one attempt waits for `loadedmetadata` on a file this size.
 *
 * A flat 15 s refused a good 2.4 GB recording, and a 644 MB one that opened
 * on the next pick, while the same tab's other uploads kept the browser busy
 * (replay 01a29ca2, 2026-12-22). Opening a large MP4 can mean reading its
 * index from the end of the file, and that read queues behind those uploads.
 */
export function metadataTimeoutMs(sizeBytes: number): number {
  const gigabytes = Math.max(0, sizeBytes) / 1_000_000_000;
  return Math.min(
    MAX_METADATA_TIMEOUT_MS,
    Math.round(METADATA_TIMEOUT_MS + gigabytes * METADATA_TIMEOUT_PER_GB_MS),
  );
}

/**
 * The browser did not finish opening the file in time.
 *
 * Not evidence the file is bad: a busy browser is the usual cause, and the
 * same file opens when picked again. Callers tell it apart from a decode
 * error so the person is not told to download a good file again.
 */
export class VideoProbeTimeoutError extends Error {
  constructor() {
    super("Timed out reading video metadata.");
    this.name = "VideoProbeTimeoutError";
  }
}

/** Milliseconds to spend sampling frames for the frame-rate estimate. */
const FPS_SAMPLE_TIMEOUT_MS = 2_000;

/** Frames to observe before computing a rate. */
const FPS_SAMPLE_FRAMES = 20;

/** Minimum media-time span required for a trustworthy estimate. */
const FPS_MIN_SPAN_SECONDS = 0.2;

/**
 * Standard broadcast/camera frame rates.
 *
 * Measured rates are snapped to the nearest of these when within tolerance.
 * This matters at the 30 fps floor: NTSC video runs at 29.97, and a naive
 * `measured < 30` check would reject an enormous amount of legitimate footage.
 */
export const STANDARD_FPS: readonly number[] = [
  23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 120,
];

/** Relative tolerance for snapping a measured rate to a standard one. */
const FPS_SNAP_TOLERANCE = 0.02;

/**
 * Snap a measured rate to the nearest standard rate, when it is close enough.
 *
 * Exported so the validator can apply it to an `fps` it did not measure
 * itself. It is idempotent on values this module already returned, so the
 * validator paying for it a second time costs nothing — and without it the
 * validator's 30 fps floor would silently depend on probe internals, refusing
 * a documented-accepted 29.97 the moment an fps arrived from anywhere else.
 */
export function snapToStandardFps(measured: number): number {
  let closest = measured;
  let closestDelta = Infinity;

  for (const candidate of STANDARD_FPS) {
    const delta = Math.abs(candidate - measured) / candidate;
    if (delta < closestDelta) {
      closestDelta = delta;
      closest = candidate;
    }
  }

  if (closestDelta > FPS_SNAP_TOLERANCE) {
    return Math.round(measured * 100) / 100;
  }

  // 29.97 and 59.94 are the NTSC rates; report them as their nominal 30/60 so
  // the number shown to the user matches what their camera claims.
  if (closest === 29.97) return 30;
  if (closest === 59.94) return 60;
  if (closest === 23.976) return 24;
  return closest;
}

interface VideoFrameMetadata {
  mediaTime: number;
  presentedFrames: number;
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    cb: (now: number, metadata: VideoFrameMetadata) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Estimate frame rate by sampling presented frames during a brief playback.
 *
 * Returns null when `requestVideoFrameCallback` is unavailable (Firefox) or the
 * sample is too short to be meaningful. Callers must treat null as "unknown",
 * not as "invalid" — blocking a good file because the browser is reticent is
 * worse than letting the vendor make the call.
 */
function measureFps(video: FrameCallbackVideo): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof video.requestVideoFrameCallback !== "function") {
      resolve(null);
      return;
    }

    let firstSample: VideoFrameMetadata | null = null;
    let handle: number | null = null;
    let settled = false;

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (
        handle !== null &&
        typeof video.cancelVideoFrameCallback === "function"
      ) {
        video.cancelVideoFrameCallback(handle);
      }
      video.pause();
      resolve(value);
    };

    const computeFrom = (last: VideoFrameMetadata): number | null => {
      if (!firstSample) return null;
      const frameSpan = last.presentedFrames - firstSample.presentedFrames;
      const timeSpan = last.mediaTime - firstSample.mediaTime;
      if (frameSpan <= 0 || timeSpan < FPS_MIN_SPAN_SECONDS) return null;
      return snapToStandardFps(frameSpan / timeSpan);
    };

    let lastSample: VideoFrameMetadata | null = null;

    const timer = setTimeout(() => {
      finish(lastSample ? computeFrom(lastSample) : null);
    }, FPS_SAMPLE_TIMEOUT_MS);

    const onFrame = (_now: number, metadata: VideoFrameMetadata) => {
      if (!firstSample) {
        firstSample = metadata;
      }
      lastSample = metadata;

      const frameSpan = metadata.presentedFrames - firstSample.presentedFrames;
      if (frameSpan >= FPS_SAMPLE_FRAMES) {
        finish(computeFrom(metadata));
        return;
      }

      handle = video.requestVideoFrameCallback!(onFrame);
    };

    handle = video.requestVideoFrameCallback(onFrame);

    // Autoplay policy requires muted playback. If play() is rejected outright we
    // simply report an unknown rate rather than failing the whole probe.
    video.play().catch(() => finish(null));
  });
}

/**
 * Read metadata from a local video file.
 *
 * @throws Error when the browser cannot decode the file at all — that is a real
 * validation failure (corrupt file, unsupported codec) and callers should
 * surface it.
 * @throws VideoProbeTimeoutError when the metadata did not arrive in time on
 * two attempts — not a verdict on the file.
 */
export async function probeVideo(
  file: File,
  // Tests pass a short wait; the wizard always uses the size-scaled one.
  options: { metadataTimeoutMs?: number } = {},
): Promise<VideoProbe> {
  // Started first and awaited last, so the container read runs alongside the
  // metadata load and frame sample instead of after them. readAverageFrameRate
  // never rejects (it resolves null on any failure or timeout), so no .catch
  // is needed here.
  const averageFpsPromise = readAverageFrameRate(file);
  const formatPromise = readContainerVideoFormat(file);
  const timeoutMs = options.metadataTimeoutMs ?? metadataTimeoutMs(file.size);
  const startedAt = performance.now();

  const attempt = () =>
    probeOnce(file, timeoutMs, startedAt, averageFpsPromise, formatPromise);

  try {
    return await attempt();
  } catch (err) {
    if (!(err instanceof VideoProbeTimeoutError)) throw err;
    // One more try on a fresh element: the timeouts seen were transient, and
    // a refusal costs the person a re-pick they cannot tell is needed.
    return attempt();
  }
}

async function probeOnce(
  file: File,
  timeoutMs: number,
  /** When the container reads were started (`performance.now()`). */
  startedAt: number,
  averageFpsPromise: Promise<number | null>,
  formatPromise: ReturnType<typeof readContainerVideoFormat>,
): Promise<VideoProbe> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video") as FrameCallbackVideo;

  try {
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      // Only rejects: `finally` releases the element. The timer can outlive a
      // promise that already settled (an element that threw while wiring its
      // listeners), and a reject then is a no-op where a cleanup would throw.
      const timer = setTimeout(
        () => reject(new VideoProbeTimeoutError()),
        timeoutMs,
      );
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener("loadedmetadata", onLoaded);
        video.removeEventListener("error", onError);
      };
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(
          new Error(
            "Couldn't read this video. It may be corrupt or use a codec this browser can't decode.",
          ),
        );
      };
      video.addEventListener("loadedmetadata", onLoaded);
      video.addEventListener("error", onError);
    });

    // The container reads give up after their own short deadline. A browser
    // busy enough to open the file later than that may have starved them too,
    // and a null from them skips the average frame rate check. Read again
    // below, now that the file has opened, instead of trusting that null.
    const openedLate =
      performance.now() - startedAt > CONTAINER_FRAME_RATE_DEADLINE_MS;

    const width = video.videoWidth;
    const height = video.videoHeight;
    const durationSeconds = Number.isFinite(video.duration)
      ? video.duration
      : 0;

    if (!width || !height) {
      throw new Error(
        "Couldn't read this video's dimensions. It may not contain a video track.",
      );
    }

    const fps = await measureFps(video);
    let averageFps = await averageFpsPromise;
    let format = await formatPromise;
    if (openedLate && (averageFps === null || format === null)) {
      [averageFps, format] = await Promise.all([
        averageFps ?? readAverageFrameRate(file),
        format ?? readContainerVideoFormat(file),
      ]);
    }

    return {
      width,
      height,
      durationSeconds,
      fps,
      averageFps,
      videoCodec: format?.videoCodec ?? null,
      canConvert: format?.canConvert ?? null,
      mimeType: file.type,
      sizeBytes: file.size,
    };
  } finally {
    // Order matters: detach the source before revoking, or Safari keeps a
    // handle on a multi-gigabyte blob for the life of the page.
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
