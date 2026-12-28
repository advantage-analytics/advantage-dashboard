/**
 * Whether a match's Advantage Intelligence summary still says what its
 * statistics do.
 *
 * Check match saves as it goes and rebuilds the statistics each time, but a
 * summary takes most of a minute to write, so it is written once, when the
 * check is finished. In between, the summary is behind. That is kept beside
 * it, in `matches.insights.outdated`: `generate-insights` replaces the whole
 * value, so a new summary clears the mark by being written.
 */
export interface SummaryMark {
  /** When the statistics first moved past the summary. */
  at: string;
  /** When a new one was asked for, while it is being written. */
  writing?: string;
  /** The statistics moved again since then: that one will not have it all. */
  moved?: true;
  /** The last one asked for could not be written. */
  failed?: boolean;
}

export type SummaryState = "current" | "outdated" | "writing" | "failed";

/** One asked for longer ago than this is not coming. */
export const WRITING_MS = 3 * 60 * 1000;

export function summaryMarkOf(insights: unknown): SummaryMark | null {
  const mark = (insights as { outdated?: Partial<SummaryMark> } | null)
    ?.outdated;
  return typeof mark?.at === "string" ? (mark as SummaryMark) : null;
}

export function summaryStateOf(
  insights: unknown,
  now: number = Date.now(),
): SummaryState {
  const mark = summaryMarkOf(insights);
  if (!mark) return "current";
  const asked = mark.writing ? Date.parse(mark.writing) : NaN;
  if (now - asked < WRITING_MS) return "writing";
  return mark.failed ? "failed" : "outdated";
}
