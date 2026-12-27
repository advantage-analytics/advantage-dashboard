/**
 * A point's amber and grey questions are asked together, down the rally (the
 * user, 2026-12-26: amber first sent the film to the last shot and back). What
 * still tells them apart is the tick: one press never takes the grey ones too.
 */

import type { LabelMarkCode, LabelMarks } from "./marks";
import {
  acceptAsIs,
  memberDismissKey,
  reviewFlag,
  type ReviewItem,
} from "./marks-state";
import { applyLabelPointPatch, type LabelPointPatch } from "./edit";
import type { LabelPoint } from "./session";
import { isSuggestionKey } from "./suggestions";

/** The point's questions still open, by tone. */
function openItems(
  point: LabelPoint,
  marks: LabelMarks,
  points: readonly LabelPoint[],
): { amber: ReviewItem[]; grey: ReviewItem[] } {
  const open = (reviewFlag(point, marks, points)?.items ?? []).filter(
    (item) => item.state === "open",
  );
  return {
    amber: open.filter((item) => item.tone === "score"),
    grey: open.filter((item) => item.tone === "data"),
  };
}

/** Whether the point still has an amber question open. */
export function amberFirst(
  point: LabelPoint,
  marks: LabelMarks | null | undefined,
  points: readonly LabelPoint[],
): boolean {
  return Boolean(marks) && openItems(point, marks!, points).amber.length > 0;
}

/** Whether the point has both tones open, so one tick leaves it unticked. */
export function holdsBothTones(
  point: LabelPoint,
  marks: LabelMarks,
  points: readonly LabelPoint[],
): boolean {
  const { amber, grey } = openItems(point, marks, points);
  return amber.length > 0 && grey.length > 0;
}

/** The codes of the point's open grey questions. */
export function waitingCodes(
  point: LabelPoint,
  marks: LabelMarks,
  points: readonly LabelPoint[],
): ReadonlySet<LabelMarkCode> {
  return new Set(
    openItems(point, marks, points).grey.flatMap((item) =>
      item.members.map((member) => member.mark.code),
    ),
  );
}

/**
 * What ticking a point does. A tick takes every open question as answered,
 * and only one is drawn at a time: 53% of amber points held a grey one too
 * (measured 2026-12-26, 33 finished matches).
 *
 * - `tick`: its open questions are all of one tone.
 * - `settle`: its amber questions are answered as they stand and the point
 *   stays unticked, so the grey ones are asked next. A second tick takes them.
 */
export type WaitingTick =
  | { kind: "tick" }
  | { kind: "settle"; patch: LabelPointPatch | null; dismiss: string[] };

export function tickAmberFirst(
  point: LabelPoint,
  marks: LabelMarks,
  points: readonly LabelPoint[],
): WaitingTick {
  const { amber, grey } = openItems(point, marks, points);
  if (amber.length === 0 || grey.length === 0) return { kind: "tick" };
  // The strokes' ending is written, as a tick writes it, not waved away.
  const { patch } = acceptAsIs(point, marks);
  const dismiss = new Set<string>();
  let after = patch ? applyLabelPointPatch(point, patch) : point;
  let left = openItems(after, marks, points);
  // Answering one can uncover the next: "How did the last ball end?" waits
  // behind "Extra shot at the end?" (`extraShotFirst`, marks-state.ts).
  while (left.amber.length > 0) {
    const before = dismiss.size;
    for (const { mark, state } of left.amber.flatMap((item) => item.members)) {
      const key = state === "open" ? memberDismissKey(mark) : undefined;
      if (isSuggestionKey(key)) dismiss.add(key);
    }
    // One no answer can be stored for: only the tick settles it.
    if (dismiss.size === before) return { kind: "tick" };
    after = { ...after, dismissed: [...point.dismissed, ...dismiss] };
    left = openItems(after, marks, points);
  }
  // What is grey once they are answered: nothing, and the tick takes it all.
  return left.grey.length > 0
    ? { kind: "settle", patch, dismiss: [...dismiss] }
    : { kind: "tick" };
}
