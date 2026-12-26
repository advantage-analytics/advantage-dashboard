import type { FileStepHoursNote } from "@/lib/billing/checkout-view";

/**
 * "Checking the video…" shows at least this long before the step moves on: a
 * small file is read in a blink, and the words would only flicker.
 */
export const MIN_CHECK_MS = 600;
/** A reading that has not come by now is not waited for: the row shows. */
export const HOLD_AT_MOST_MS = 4000;

/** What the file step knows about the video just picked. */
export interface PickedVideoFacts {
  /** Null when this browser could not read the file. */
  durationSeconds: number | null;
  warnings: readonly string[];
  notices: readonly string[];
  hoursNote: FileStepHoursNote["kind"];
  /** Undefined while the reading loads. */
  remainingSeconds: number | undefined;
  freeMatchSeconds: number;
  /** A gate's notice is on screen, or a lookup behind one is still running. */
  blocked: boolean;
  /** That lookup is only slow: nothing has been refused. */
  loading: boolean;
}

/**
 * May the file step move on by itself (Cj 2026-12-25)? Only when nothing on
 * it needs reading: a caution, a "keep this tab open", hours that do not
 * cover the video and a refusal all hold the step for a press on Continue.
 * "wait" is a reading still on its way; "stay" is final for this pick.
 *
 * Notes ("60 fps gives more accurate stats") do not hold it: they are about
 * the next recording, not this one.
 */
export function afterVideoPick(
  facts: PickedVideoFacts,
): "advance" | "wait" | "stay" {
  const { durationSeconds, remainingSeconds, hoursNote } = facts;
  if (
    durationSeconds === null ||
    facts.warnings.length > 0 ||
    facts.notices.length > 0 ||
    (hoursNote !== "none" && hoursNote !== "free-match")
  )
    return "stay";
  if (facts.blocked) return facts.loading ? "wait" : "stay";
  if (remainingSeconds === undefined) return "wait";
  return durationSeconds <= Math.max(remainingSeconds, facts.freeMatchSeconds)
    ? "advance"
    : "stay";
}
