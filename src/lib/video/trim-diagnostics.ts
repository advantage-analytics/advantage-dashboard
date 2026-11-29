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
