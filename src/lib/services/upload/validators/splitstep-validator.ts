/**
 * Video validation for the Advantage Intelligence (SplitStep) provider.
 *
 * Runs entirely in the browser against the local File, before any upload
 * starts. Every fatal check here is one the vendor would otherwise apply after
 * we had already moved gigabytes of data.
 *
 * Fatal vs. warning is a deliberate split: resolution, frame rate, container
 * and size are hard vendor constraints, but an *undetermined* frame rate is a
 * limitation of the browser, not a defect in the file, and must not block.
 *
 * ── Shape: two pure predicates plus one thin orchestrator ────────────────────
 * `checkVideoFileBasics` (name/size) and `evaluateVideoProbe` (probe metadata)
 * hold every threshold and every sentence. `validateSplitStepVideo` only wires
 * them either side of `probeVideo`. The split exists so the boundaries can be
 * driven from constructed `VideoProbe` fixtures — there is no ffmpeg on the
 * build machines and no clip fixtures in the repo, so a test that had to decode
 * a real file could not exist. See tests/upload-video-requirements.spec.ts.
 * Do not add a second copy of any threshold at a call site.
 *
 * ── The frame-rate floor ─────────────────────────────────────────────────────
 * Two measurements exist, and the whole-track container average is the judge
 * whenever it is known. The browser sample (`fps`, ~20 frames played from the
 * start of the file) is far too short to characterise a two-hour recording:
 * one dropped frame in those 20 reads 29.2, phones stutter most at the very
 * start, and a busy laptop drops presented frames the file never lost. A
 * 29.94 file was refused on exactly that reading (2026-09-29). So the sample,
 * snapped to a standard rate, must clear `MIN_VIDEO_FPS` (or be exactly
 * `STEADY_LOW_VIDEO_FPS`) only when the container could not be read
 * (`averageFps` null: not MP4/MOV, or the read failed or timed out). When the
 * average is known (`averageFps`, MP4/MOV only) it decides, in three tiers:
 *
 *   - under `MIN_CONTAINER_AVERAGE_FPS` (29.5)          → refused before a byte
 *     uploads. The variable-rate case: a file opens at 30 to a 20-frame
 *     sample and averages far lower over the whole track. Why 29.5 is in
 *     config.ts, next to the constant. A steady 24 fps recording lands here
 *     too and is refused as `frame_rate`, not as variable: a constant-30
 *     export would only duplicate its frames. A steady 25 fps one is the
 *     exception: accepted with a warning that the vendor may still reject it
 *     (`STEADY_LOW_VIDEO_FPS`).
 *   - 29.5 up to `RECOMMENDED_CONTAINER_AVERAGE_FPS` (29.97) → accepted with one
 *     grey notice. The vendor's hard gate is 25 fps (Q14 in
 *     docs/splitstep-vendor-questions.md, answered 2026-09-28), so nothing here
 *     is rejected after upload, but 29.97 is the rate it recommends and stands
 *     behind. Jobs 45ff4bd7 (29.94) and b74a1e04 (29.95) both publish from
 *     derivation 0.6.0 on. This band was refused until 2026-09-29.
 *   - at or above 29.97                                    → silent. Constant-rate
 *     NTSC, 30 and 60 fps footage always lands here.
 *
 * How the vendor computes its own number is still unknown.
 *
 * Likewise the container allowlist is exactly `ACCEPTED_VIDEO_EXTENSIONS` —
 * not the message's MP4 preference being enforced (.mov, .m4v, .avi, .mkv and
 * .webm are all accepted; the message names MP4 only as the best-performing
 * choice) but the set of extensions `videoExtensionFor()` in
 * src/lib/services/splitstep/object-keys.ts can build a blob key from. The
 * vendor's "any container ffmpeg can decode" names no enumerable set, so this
 * is a practical allowlist of what a camera or phone actually produces, kept
 * in lockstep with `videoExtensionFor()` so widening one end never outruns the
 * storage-key contract at the other — that mismatch is what would trade a
 * legible refusal at the picker for a 400 after the upload.
 */

import {
  probeVideo,
  snapToStandardFps,
  STANDARD_FPS,
  VideoProbeTimeoutError,
  type VideoProbe,
} from "@/lib/video/probe";
import {
  ACCEPTED_VIDEO_EXTENSIONS,
  MAX_VIDEO_SIZE_BYTES,
  MIN_CONTAINER_AVERAGE_FPS,
  MIN_TRIM_DURATION_SECONDS,
  MIN_VIDEO_FPS,
  MIN_VIDEO_HEIGHT,
  MIN_VIDEO_WIDTH,
  PROVIDER_DISPLAY_NAME,
  RECOMMENDED_CONTAINER_AVERAGE_FPS,
  RECOMMENDED_VIDEO_FPS,
  STEADY_LOW_VIDEO_FPS,
} from "@/lib/services/splitstep/config";
import { normaliseReason } from "@/lib/match-video/playback-format";
import {
  exceedsUploadLimit,
  formatGigabytes,
  oversizeVideoMessage,
  uploadLimitGigabytes,
} from "@/lib/video/trim-plan";
import type { ValidationResult } from "../types";

/**
 * "a or b" for two, "a, b, c or d" for more. The allowlist grew from two
 * entries to six, and a bare `join(" or ")` turned the refusal into
 * ".mp4 or .mov or .m4v or .avi or .mkv or .webm".
 */
function formatExtensionList(extensions: readonly string[]): string {
  if (extensions.length < 2) return extensions[0] ?? "";
  return `${extensions.slice(0, -1).join(", ")} or ${extensions[extensions.length - 1]}`;
}

function acceptedExtensionOf(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  return ACCEPTED_VIDEO_EXTENSIONS.find((ext) => lower.endsWith(ext)) ?? null;
}

function hasAcceptedExtension(fileName: string): boolean {
  return acceptedExtensionOf(fileName) !== null;
}

/**
 * The checks that need only a name and a byte count.
 *
 * Returns null when the file clears them. Kept separate because they are cheap:
 * an obviously wrong file is refused without paying for a decode.
 */
export function checkVideoFileBasics(
  file: {
    name: string;
    size: number;
  },
  {
    allowOversize = false,
  }: {
    /**
     * Leave a file over the limit to `evaluateVideoProbe`, which knows whether
     * this browser can shrink it before upload. Only the upload wizard can.
     */
    allowOversize?: boolean;
  } = {},
): ValidationResult | null {
  if (!hasAcceptedExtension(file.name)) {
    return {
      success: false,
      reason: "unsupported_format",
      error: `Unsupported format. Use ${formatExtensionList(ACCEPTED_VIDEO_EXTENSIONS)}. MP4 (H.264) works best.`,
    };
  }

  if (!allowOversize && file.size > MAX_VIDEO_SIZE_BYTES) {
    return {
      success: false,
      reason: "too_large",
      error: `File too large. This video is ${formatGigabytes(file.size)} and the maximum is ${formatGigabytes(MAX_VIDEO_SIZE_BYTES)}.`,
    };
  }

  return null;
}

type ProbeWithAverage = VideoProbe & { averageFps: number };

/** Is the whole-track container average known and under `threshold`? */
function averageBelow(
  probe: VideoProbe,
  threshold: number,
): probe is ProbeWithAverage {
  return probe.averageFps != null && probe.averageFps < threshold;
}

/** An average to at most two decimals, without trailing zeros: 29.94, 24. */
function formatAverage(averageFps: number): string {
  return `${Number(averageFps.toFixed(2))} fps`;
}

/**
 * A refusal for a file recorded under the floor at a steady rate. "Export at
 * 30" can't fix a 24 fps recording — re-encoding doesn't add frames — so the
 * fix named is the original recording.
 */
function constantRateRefusal(fps: number): string {
  return `This video is ${fps} fps. We need ${MIN_VIDEO_FPS} fps or higher. Record at ${MIN_VIDEO_FPS} or ${RECOMMENDED_VIDEO_FPS} fps, or ask for the original recording.`;
}

/**
 * Is this a steady 25 fps recording, the one rate under the floor we accept?
 * The average decides when it is known, and must reach 25 itself: the vendor's
 * gate is 25.0, so a 24.99 file would upload only to be refused. A sample that
 * reads faster means the file drifts, whatever it averages; a slower one is
 * only the browser dropping frames (module comment), so it changes nothing.
 */
function isSteadyLowRate(probe: VideoProbe): boolean {
  const sample = probe.fps === null ? null : snapToStandardFps(probe.fps);
  if (probe.averageFps == null) return sample === STEADY_LOW_VIDEO_FPS;
  return (
    probe.averageFps >= STEADY_LOW_VIDEO_FPS &&
    snapToStandardFps(probe.averageFps) === STEADY_LOW_VIDEO_FPS &&
    (sample === null || sample <= STEADY_LOW_VIDEO_FPS)
  );
}

/**
 * The steady rate of a file whose container average is a standard rate under
 * `MIN_VIDEO_FPS` (24, 25) and whose sample, when there is one, snaps to the
 * same rate. Null when the two disagree or the average is no standard rate:
 * that is a variable-rate file, which a constant-30 export does fix.
 */
function constantRateUnderFloor(probe: ProbeWithAverage): number | null {
  const average = snapToStandardFps(probe.averageFps);
  if (average >= MIN_VIDEO_FPS || !STANDARD_FPS.includes(average)) return null;
  if (probe.fps !== null && snapToStandardFps(probe.fps) !== average)
    return null;
  return average;
}

/**
 * The frame rate the checks judge: the whole-track container average, snapped
 * to a standard rate, when it is known; otherwise the browser's sample. The
 * average wins because it covers every frame in the file and the sample covers
 * twenty (see the module comment). The fallback matters in browsers without
 * `requestVideoFrameCallback` (Firefox), where the sample is null but the
 * container read still works — and the other way round for a container
 * mediabunny cannot index. Null only when neither is known.
 *
 * Exported so UI code deriving "one frame" from a probe (e.g. the trim
 * step's frame-step calculation) uses the same precedence and snap as the
 * validator, rather than a second copy that could drift.
 */
export function effectiveFps(probe: VideoProbe): number | null {
  if (probe.averageFps != null) return snapToStandardFps(probe.averageFps);
  return probe.fps;
}

/**
 * The frame rate to show beside a video: the whole-track average when it is
 * below the accepted rate (so the fact agrees with the refusal beside it), the
 * effective rate otherwise, and null when the rate is unknown.
 */
export function formatProbeFps(probe: VideoProbe): string | null {
  if (averageBelow(probe, RECOMMENDED_CONTAINER_AVERAGE_FPS))
    return formatAverage(probe.averageFps);
  const fps = effectiveFps(probe);
  return fps === null ? null : `${fps} fps`;
}

/**
 * How a refused resolution is named, and the bar it is held to. A height
 * people know by name reads "720p" against "1080p". Anything else — 1440×1080,
 * a portrait 1080×1920, 1919×1080 — quotes its dimensions against the full
 * 1920×1080, because "1080p" beside a video that is 1080 tall reads as a pass.
 * Deliberately not the wizard's `formatResolution`, which would call a
 * 1080×1920 portrait "1080p".
 *
 * A portrait recording gets its own fix: its numbers look like the bar with
 * the axes swapped, and "record at 1080p" is what it already did — what it
 * needs is the camera turned sideways.
 */
const NAMED_HEIGHTS = new Set([360, 480, 540, 720]);
function resolutionRefusal(width: number, height: number): string {
  if (height > width) {
    return `This video is ${width}×${height}, filmed upright. We need ${MIN_VIDEO_WIDTH}×${MIN_VIDEO_HEIGHT} or higher, filmed sideways. Turn the camera sideways and record at 1080p.`;
  }
  const named = NAMED_HEIGHTS.has(height);
  const label = named ? `${height}p` : `${width}×${height}`;
  const need = named ? "1080p" : `${MIN_VIDEO_WIDTH}×${MIN_VIDEO_HEIGHT}`;
  return `This video is ${label}. We need ${need} or higher. Record or export at 1080p, and download the original file, not a stream.`;
}

/**
 * A probe failure as text for `upload_failed`. A media element rejects with an
 * `Event`, not an `Error`, and `String(event)` is "[object Event]" — the very
 * loss `cause` exists to prevent — so an event is named by its type.
 */
function describeCause(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof Event !== "undefined" && err instanceof Event)
    return `${err.type} event`;
  return String(err);
}

/**
 * The checks that need decoded metadata.
 *
 * The frame-rate comparison snaps first, so the 30 floor sees 30 for NTSC
 * 29.97 footage whether or not the caller's `fps` had already been rounded.
 * The rate judged is the sampled one, or the container average when the
 * browser could not sample (see `effectiveFps`). Only when neither is known is
 * it "the browser wouldn't say", which is a warning and never a refusal — see
 * the module comment.
 */
export function evaluateVideoProbe(probe: VideoProbe): ValidationResult {
  const details: ValidationResult["details"] = { video: probe };
  const steadyLowRate = isSteadyLowRate(probe);

  if (probe.width < MIN_VIDEO_WIDTH || probe.height < MIN_VIDEO_HEIGHT) {
    return {
      success: false,
      reason: "resolution",
      error: resolutionRefusal(probe.width, probe.height),
      details,
    };
  }

  // The sample judges only when the container could not be read; with an
  // average in hand the two checks below own the verdict, because twenty
  // frames from the start of a file are not a frame rate (module comment).
  // A sampled rate below the floor is then fatal, unless it is a steady 25
  // (`isSteadyLowRate`). An unmeasurable one is not — see the warning below.
  // The comparison runs on the snapped rate so NTSC 29.97 clears the 30 floor
  // here as well, and not only because probe.ts happened to round it on the way
  // in; the message still quotes the rate the file reported, which is the
  // number the camera's menu shows.
  if (
    !steadyLowRate &&
    probe.averageFps == null &&
    probe.fps !== null &&
    snapToStandardFps(probe.fps) < MIN_VIDEO_FPS
  ) {
    return {
      success: false,
      reason: "frame_rate",
      error: constantRateRefusal(probe.fps),
      details,
    };
  }

  // The container average, in every browser — a variable-rate MP4 can open
  // at 30 (what the sample sees) and average well under it (what the vendor
  // measures), or open at 29.2 and average 29.94.
  if (!steadyLowRate && averageBelow(probe, MIN_CONTAINER_AVERAGE_FPS)) {
    // A file recorded at a constant 24 also averages under the floor, but it
    // is not variable: "export at a constant 30" only duplicates frames. It
    // gets the first check's reason and fix instead.
    const constantRate = constantRateUnderFloor(probe);
    if (constantRate === STEADY_LOW_VIDEO_FPS) {
      // 24.5 to 24.99: a 25 fps recording short of a few frames. Here an
      // export does help, because the gate it misses is 25, not 30.
      return {
        success: false,
        reason: "frame_rate",
        error: `This video averages ${formatAverage(probe.averageFps)}, just under the ${STEADY_LOW_VIDEO_FPS} fps minimum. Export it at a constant ${STEADY_LOW_VIDEO_FPS} fps and add it again.`,
        details,
      };
    }
    if (constantRate !== null) {
      return {
        success: false,
        reason: "frame_rate",
        error: constantRateRefusal(constantRate),
        details,
      };
    }
    return {
      success: false,
      reason: "frame_rate_variable",
      error: `Frame rate too low. This video averages ${formatAverage(probe.averageFps)}, and analysis needs at least ${MIN_CONTAINER_AVERAGE_FPS} fps. Export at a constant 30 fps and add it again.`,
      details,
    };
  }

  const fps = effectiveFps(probe);

  if (
    probe.durationSeconds > 0 &&
    probe.durationSeconds < MIN_TRIM_DURATION_SECONDS
  ) {
    return {
      success: false,
      reason: "too_short",
      // A cut or highlight export is the usual way a "match" ends up this
      // short, so that is the fix named.
      error: `This video is ${Math.round(probe.durationSeconds)} seconds long. We need the full match. If you downloaded a highlight or cut version, download the full recording instead.`,
      details,
    };
  }

  const warnings: string[] = [];
  const notes: string[] = [];
  const notices: string[] = [];

  if (fps === null) {
    // Says three things on purpose: what we could not do, that the requirement
    // is unchanged by our not being able to check it, and who refuses the file
    // if it is wrong. Without the last clause this reads as permission.
    warnings.push(
      `Frame rate couldn't be read. Analysis needs at least ${MIN_VIDEO_FPS} fps, so check your camera setting. ${PROVIDER_DISPLAY_NAME} can still reject the video after it uploads.`,
    );
  } else if (steadyLowRate) {
    // Yellow because something is at risk: the vendor refuses some of these
    // after the upload. The hours are the reassurance, and they are true: the
    // webhook releases a failed job's reservation.
    warnings.push(
      `Recorded at ${STEADY_LOW_VIDEO_FPS} fps. ${PROVIDER_DISPLAY_NAME} may still reject it after it uploads. If it does, your hours come back.`,
    );
  } else if (averageBelow(probe, RECOMMENDED_CONTAINER_AVERAGE_FPS)) {
    // The band the refusal above lets through. Not yellow: nothing is at
    // risk, and most phone footage lands here. It answers "why not 30?" and
    // asks for nothing, since an export can't bring dropped frames back. In
    // `notes`, on the frame rate's own row, so it can't stack a second grey
    // bar on "will be converted". One line, not two: the 60 fps nudge below is
    // left out.
    notes.push(
      `Averages ${formatAverage(probe.averageFps)}. Dropping a few frames is normal for phone recordings.`,
    );
  } else if (fps < RECOMMENDED_VIDEO_FPS) {
    // A fact, not a caution: the file meets the floor and nothing is at risk.
    // It rides in `notes`, which the wizard folds into the requirement row's
    // own line — as a warning it turned nearly every 30 fps upload yellow,
    // which is how a colour stops meaning anything.
    notes.push(
      `Recorded at ${fps} fps. ${RECOMMENDED_VIDEO_FPS} fps gives more accurate stats.`,
    );
  }

  if (exceedsUploadLimit(probe.sizeBytes)) {
    // Over the limit is only uploadable once this tab has made it smaller,
    // which takes the same re-encoder as a format conversion (trim-plan.ts).
    if (probe.canConvert !== true) {
      return {
        success: false,
        reason: "too_large",
        error: oversizeVideoMessage(
          probe.sizeBytes,
          probe.canConvert === false ? "no-encoder" : null,
        ),
        details,
      };
    }
    // Subsumes the conversion notice: it is the same re-encode, said once.
    // A notice, not a warning: nothing about the file is at risk, and a
    // warning would turn the resolution row yellow over its size.
    notices.push(
      `This video is ${formatGigabytes(probe.sizeBytes)}, over the ${uploadLimitGigabytes()} limit, so it will be compressed in this tab when the match is saved, then uploaded. Keep the tab open: a full match can take a while.`,
    );
  } else {
    // A conversion this tab will do is a notice, like the oversize one above:
    // the file is fine. As a warning it turned a good 1080p HEVC recording
    // yellow, row and all, and the uploader removed it (replay 01a25709,
    // 2026-12-08). Only a browser that can't convert keeps the warning: that
    // file will play back badly for some viewers.
    const conversion = conversionNotice(probe);
    if (conversion) {
      (probe.canConvert === true ? notices : warnings).push(conversion);
    }
  }

  return {
    success: true,
    warnings: warnings.length > 0 ? warnings : undefined,
    notes: notes.length > 0 ? notes : undefined,
    notices: notices.length > 0 ? notices : undefined,
    details,
  };
}

/**
 * What happens to a file that is not 1080p-or-less H.264 (a phone's 4K or
 * HEVC recording). The uploader's browser plays it, so nothing else here
 * objects; a viewer's browser often cannot. It is re-encoded in this tab
 * before upload when the browser can, and the uploader is told either way —
 * the re-encode takes minutes, and the fallback is a file some people will not
 * be able to watch. Never a refusal: the vendor reads these files fine.
 */
export function conversionNotice(probe: VideoProbe): string | null {
  const reason = normaliseReason({
    videoCodec: probe.videoCodec ?? null,
    codedWidth: probe.width,
    codedHeight: probe.height,
  });
  if (!reason) return null;
  // The container could not be read here, so the worker will not read it
  // either and nothing would be converted: promise nothing.
  if (probe.canConvert == null) return null;

  if (probe.canConvert === false) {
    // Only this sentence names the reason: the uploader has a fix to make.
    const what = {
      codec: "This video isn't H.264",
      resolution: "This video is above 1080p",
      "codec-and-resolution": "This video is above 1080p and isn't H.264",
    }[reason];
    return `${what}, and this browser can't convert it. It will upload as recorded, but some browsers won't be able to play it back. For reliable playback, export it as 1080p H.264 (on iPhone: Settings › Camera › Formats › Most Compatible) and pick it again.`;
  }
  // No reason and no codec name up front: the file is fine, and "isn't H.264"
  // read as a fault to someone who can't act on it.
  // No save timing either: the admin resume-upload screen shows this for a
  // match saved long ago, where it converts on "Upload video".
  return "This video will be converted to 1080p H.264 in this tab before it uploads. Keep the tab open: a full match can take a while.";
}

/**
 * What a video this browser can't open says: it is accepted, only unchecked.
 *
 * Leads with the answer. "Can still reject the video" read as a refusal, and a
 * good 4 GB .mov was removed over it (replay 01a25709, 2026-12-08, Edge in
 * Russian). Short sentences survive a page translator. "Sideways" stays: a
 * phone filmed upright is the failure the probe would have refused, and
 * nothing here can check it.
 */
export function undecodableContainerWarning(extension: string): string {
  return (
    `You can continue. This browser can't preview ${extension} files, so we couldn't check the resolution and frame rate here. ` +
    `If it was recorded sideways at ${MIN_VIDEO_HEIGHT}p and ${MIN_VIDEO_FPS} fps or more, it's fine.`
  );
}

/** The refusal for a file this browser should have opened and could not. */
// Duplicated in `useUploadMatchWizard` (provider-agnostic): keep in sync.
export const UNREADABLE_VIDEO_MESSAGE =
  "We couldn't open this video. It may be damaged or still downloading. Download it again and add the new copy.";

/**
 * The refusal for a file the browser did not finish opening in time.
 *
 * Not "damaged": the timeouts seen came from a browser busy with other
 * uploads, and the same file opened on the next pick (replay 01a29ca2,
 * 2026-12-22). Telling the person to download it again sends them after a
 * fault the file does not have.
 */
export const SLOW_VIDEO_READ_MESSAGE =
  "This video took too long to open, which usually means the browser is busy. Wait a moment and add it again.";

/**
 * Validate a video file for analysis.
 *
 * Cheap checks (name, size) run first so an obviously wrong file is rejected
 * without paying for a decode.
 */
export async function validateSplitStepVideo(
  file: File,
): Promise<ValidationResult> {
  const basics = checkVideoFileBasics(file, { allowOversize: true });
  if (basics) return basics;

  let probe: VideoProbe;
  try {
    probe = await probeVideo(file);
  } catch (err) {
    // A probe failure is not the same fact as a bad file. `probeVideo` builds
    // an `HTMLVideoElement`, so it can only read what THIS BROWSER decodes —
    // and Chrome and Safari decode neither .avi nor .mkv, both of which the
    // allowlist above accepts because the vendor does ("any container ffmpeg
    // can decode"). Refusing there would be us reporting our own limitation as
    // the file's defect, in a sentence ("may be corrupt") that tells the person
    // nothing they can act on — and it would make the widened allowlist a lie
    // for two of its six entries.
    //
    // So ask the browser whether it could ever have decoded this, and only
    // refuse when it says it should have been able to. That is the same
    // judgement the null-fps warning below makes, for the same reason: a
    // requirement we cannot check is still a requirement, and the vendor is the
    // party that actually knows.
    if (exceedsUploadLimit(file.size)) {
      // Unread here means unread by the worker too: nothing could shrink it.
      return {
        success: false,
        reason: "too_large",
        error: oversizeVideoMessage(file.size, null),
      };
    }
    if (browserCannotDecode(file)) {
      return {
        success: true,
        // `checkVideoFileBasics` already refused any other extension.
        warnings: [
          undecodableContainerWarning(acceptedExtensionOf(file.name)!),
        ],
      };
    }
    if (err instanceof VideoProbeTimeoutError) {
      return {
        success: false,
        reason: "read_timeout",
        error: SLOW_VIDEO_READ_MESSAGE,
        cause: describeCause(err),
      };
    }
    // The probe's own messages ("may be corrupt or use a codec…") explain
    // the browser, not the next step. A half-finished download is the usual
    // cause for a file just downloaded from another app.
    return {
      success: false,
      reason: "unreadable",
      error: UNREADABLE_VIDEO_MESSAGE,
      // The sentence above is the same for every unreadable file; the probe's
      // own message is what tells a bad codec from a half-finished download.
      cause: describeCause(err),
    };
  }

  return evaluateVideoProbe(probe);
}

/**
 * Does this browser definitively refuse the container?
 *
 * `canPlayType` answers `""`, `"maybe"` or `"probably"`; only the empty string
 * is a definite no, which is exactly the signal wanted here — it keeps the
 * deferral narrow. A file whose type the browser does not even recognise is in
 * the same position. Outside a browser (tests, SSR) this answers false, so the
 * refusal path is what a non-DOM caller gets.
 */
function browserCannotDecode(file: File): boolean {
  if (typeof document === "undefined") return false;
  // An absent MIME type is not evidence of anything — the OS simply did not
  // label the file. Refusing is the honest answer there: excusing it would let
  // a truncated .mp4 upload up to 16 GB and then tell the person "this browser
  // can't read .mp4 files", which is false and unactionable. Only an explicit
  // `""` from `canPlayType` — a definite no about a type we DO know — earns
  // the deferral.
  if (!file.type) return false;
  return document.createElement("video").canPlayType(file.type) === "";
}
