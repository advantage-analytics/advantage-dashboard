import type { TrimDiscardedTrack, TrimFailureCause } from "./trim-diagnostics";
import type { PreparedMode, TrimSkipReason } from "./trim-plan";
import type { TrimStage } from "./trim-watchdog";

/** Main thread → trim worker. */
export type TrimWorkerRequest =
  | {
      type: "start";
      file: File;
      startSeconds: number;
      endSeconds: number;
      /** OPFS file name to write the cut into. */
      outputName: string;
      /** Re-encode even where a copy was estimated to fit; see `TrimInputs`. */
      forceReencode?: boolean;
      /** Never re-encode: a copy-only cut or nothing; see `TrimInputs`. */
      copyOnly?: boolean;
    }
  | { type: "cancel" };

/** Trim worker → main thread. */
export type TrimWorkerResponse =
  /** Sent as each step starts, so a silent worker's last word names it. */
  | { type: "stage"; stage: TrimStage }
  /** Sent once, before the first progress, when the file will be written. */
  | { type: "mode"; mode: PreparedMode }
  | { type: "progress"; progress: number }
  | {
      type: "done";
      outputName: string;
      durationSeconds: number;
      mode: PreparedMode;
    }
  | {
      type: "skip";
      reason: TrimSkipReason;
      detail?: string;
      /** The thrown error's `name`, raw; `safeErrorName` vets it. */
      errorName?: string;
      /** What went wrong, as a slug, when an error is why. */
      cause?: TrimFailureCause;
      /** Tracks the conversion would have dropped, when that is the reason. */
      discarded?: TrimDiscardedTrack[];
    }
  | { type: "cancelled" };
