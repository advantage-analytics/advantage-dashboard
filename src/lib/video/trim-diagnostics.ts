import type { DiscardedTrack } from "mediabunny";

/**
 * Facts about a cut that could not be made, reduced to what a telemetry event
 * may hold. Type-only on Mediabunny, so the main thread can import it too.
 */

/**
 * A video or audio track Mediabunny would not carry into the cut: its kind,
 * its codec (null when Mediabunny doesn't know it), the container's own id for
 * that codec, and Mediabunny's reason slug. Never a file name.
 */
export interface TrimDiscardedTrack {
  type: string;
  codec: string | null;
  /** e.g. `apac` in a .mov: what names a codec Mediabunny doesn't know. */
  codec_id: string | null;
  reason: string;
}

/** What went wrong behind a skip, when something threw. Never free text. */
export type TrimFailureCause =
  /** The worker script itself failed to load or crashed. */
  | "worker-crash"
  /** The worker went silent and was stopped (trim-watchdog.ts). */
  | "worker-stalled"
  /** Private storage stored fewer bytes than asked. */
  | "short-write"
  /** Private storage filled up. */
  | "storage-full"
  /** Private storage, or the picked file, could not be opened or read. */
  | "storage-access"
  /** The browser's decoder or encoder gave up mid-cut. */
  | "codec-error"
  /** The finished cut could not be read back. */
  | "cut-unreadable"
  /** The cut came out over the upload limit, where the original fits. */
  | "cut-over-limit"
  /** `prepareVideoForUpload` itself threw. */
  | "prepare-threw"
  /** An error that is none of the above. */
  | "other";

/** Private storage took fewer bytes than it was given. */
export class ShortWriteError extends Error {
  constructor(written: number, asked: number, position: number) {
    super(`short write: ${written} of ${asked} bytes at ${position}`);
    this.name = "ShortWriteError";
  }
}

/** An error's cause, from its type and name only; the message is not read. */
export function trimFailureCause(error: unknown): TrimFailureCause {
  if (error instanceof ShortWriteError) return "short-write";
  // By name, not `instanceof DOMException`: browsers are moving
  // QuotaExceededError out of DOMException.
  const name = error instanceof Error ? error.name : null;
  switch (name) {
    case "QuotaExceededError":
      return "storage-full";
    case "NotReadableError":
    case "NotFoundError":
    case "NotAllowedError":
    case "NoModificationAllowedError":
      return "storage-access";
    case "EncodingError":
    case "NotSupportedError":
    case "OperationError":
      return "codec-error";
    // InvalidStateError stays here: storage handles and WebCodecs both throw
    // it, so it names neither.
    default:
      return "other";
  }
}

/**
 * The id comes out of the file, so only a short codec-shaped string (or a
 * container's numeric tag) is kept.
 */
export function safeCodecId(id: unknown): string | null {
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  if (typeof id !== "string") return null;
  // A four-character code shorter than four is padded with spaces ("raw ").
  const trimmed = id.trimEnd();
  return /^[A-Za-z0-9_./-]{1,24}$/.test(trimmed) ? trimmed : null;
}

/**
 * An error's name, only when it is shaped like one ("Error", "TypeError",
 * "QuotaExceededError"). A name is settable, so anything else is dropped.
 */
export function safeErrorName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  return /^[A-Za-z]{0,40}(Error|Exception)$/.test(name) ? name : null;
}

/**
 * Everything from a message's first path separator (or drive letter) to its
 * end. A folder's name can hold spaces, quotes and brackets, so no closing
 * character reliably ends a path: the words after one are given up instead,
 * since losing them costs a little grouping, and keeping a folder's name can
 * name a player.
 */
const FROM_FIRST_PATH = /(?:\b[a-z]:)?[\\/][\s\S]*$/;

/** How much of a reduced error message the event keeps. */
const ERROR_SIGNATURE_MAX = 100;

/**
 * The words of an error message, reduced to something that says WHICH failure
 * it was without anything that could identify the file or the player.
 *
 * `failure_cause` is read from the error's type, and most of Mediabunny's
 * errors are a plain `Error`: Watson Dong v Sean Park (2026-12-04) logged
 * `other` for "Timestamps cannot be smaller than the largest timestamp of the
 * previous GOP", and finding that took getting the file and replaying the cut.
 *
 * Kept: lowercase letters and spaces. Dropped: anything shaped like a path or
 * URL, the file's name and every word in it, digits and punctuation. Then cut
 * to whole words.
 */
export function errorSignature(
  message: string | null | undefined,
  fileName: string,
): string | null {
  if (!message) return null;
  const nameWords = new Set(
    fileName
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 0),
  );
  const words = message
    .toLowerCase()
    // A path or URL names a folder, and a home folder names its owner. A
    // folder's name can hold spaces ("/Volumes/Sean Park Tennis/match.mp4"),
    // so the message is cut at the path, not just its slashed chunks dropped.
    .replace(FROM_FIRST_PATH, " ")
    .split(/\s+/)
    .filter((chunk) => !/[/\\:]/.test(chunk))
    .flatMap((chunk) => chunk.split(/[^a-z]+/))
    .filter((word) => word.length > 0 && !nameWords.has(word));
  let signature = "";
  for (const word of words) {
    const next = signature ? `${signature} ${word}` : word;
    if (next.length > ERROR_SIGNATURE_MAX) break;
    signature = next;
  }
  return signature || null;
}

/** Never rejects: an id that can't be read must not change the skip. */
export async function describeDiscardedTrack({
  track,
  reason,
}: DiscardedTrack): Promise<TrimDiscardedTrack> {
  const [codec, id] = await Promise.all([
    track.getCodec().catch(() => null),
    track.getInternalCodecId().catch(() => null),
  ]);
  return { type: track.type, codec, codec_id: safeCodecId(id), reason };
}
