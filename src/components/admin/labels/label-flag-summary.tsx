"use client";

import { Flag } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  flagStopLabel,
  stepFlag,
  type FlagList,
  type FlagStop,
  type OpenFlag,
  type ScoreStop,
} from "@/lib/services/labels/flag-nav";
import { dataFlagsLabel, toCheckLabel } from "@/lib/services/labels/marks-copy";
import type { LabelPoint } from "@/lib/services/labels/session";
import { cn } from "@/lib/utils";
import { KeyCaps } from "./label-black-parts";

const NO_STOPS: readonly ScoreStop[] = [];

/**
 * The jump keys, as the console binds them: `]` and `[` walk the amber flags,
 * then the grey ones, then the errors to mark.
 */
export const SCORE_KEYS = { next: "]", prev: "[" } as const;

/** Why the grey flags wait, under the greyed-out count. */
export const DATA_WAITS = "Fix the amber flags first";

/**
 * One of the header's two flag counts, and the jump to the next flagged point
 * after `fromPointId`: the console's `]`, as a button.
 * There is no list behind it: every flag is asked on its own point, in the
 * order the match was played, and the jump goes there (the user, 2026-12-24).
 * A set whose games do not make the record's score is one stop more
 * (`scoreStop`), at the set's last point, where the rail says it and takes its
 * answer.
 */
export function LabelFlagSummary({
  openMarks,
  points,
  fromPointId,
  onGoToPoint,
  scoreStop = null,
  extraStops = NO_STOPS,
  kind = "score",
  notice = null,
  waiting = false,
  prompt = false,
}: {
  /** This list's share of `openFlags(points, marks)`: one per flagged point. */
  openMarks: readonly OpenFlag[];
  points: readonly Pick<LabelPoint, "id">[];
  /** Where a jump starts: the current point, else none (the top). */
  fromPointId: string | null;
  /** Told which list the jump came from: see `FlagList`. */
  onGoToPoint?: (pointId: string, list: FlagList) => void;
  /** The mismatch as a stop (`scoreStop`, flag-nav.ts); null when it adds up. */
  scoreStop?: ScoreStop | null;
  /**
   * Further stops read off the rows (the rail's amber slots, "Game 5 isn't
   * finished"): one flag each, counted and jumped to like the rest (the user,
   * 2026-12-26).
   */
  extraStops?: readonly ScoreStop[];
  /**
   * `score` (the default) is the amber count: what to fix first, the score
   * that does not add up and the questions between rows. `data` is the grey
   * one beside it: what is worth a look.
   */
  kind?: FlagList;
  /**
   * Something true of the whole match rather than a point ("Thin tracking"):
   * the last line of the grey count's tooltip, or a quiet chip of its own
   * once no grey flag is left to carry it.
   */
  notice?: { label: string; detail: string } | null;
  /**
   * Grey only, while it waits for the amber points: counted and greyed out,
   * asked on no point, and not a button, as the blue count waits.
   */
  waiting?: boolean;
  /** `]` goes to this list now: its keycap is drawn beside the count. */
  prompt?: boolean;
}) {
  const data = kind === "data";
  const count = openMarks.length + (scoreStop ? 1 : 0) + extraStops.length;

  if (data && count === 0) {
    return notice ? (
      <ChromeTooltip label={notice.label} detail={notice.detail} side="bottom">
        <span
          role="img"
          data-label-flag-notice=""
          aria-label={`${notice.label}: ${notice.detail}`}
          className="h-6 min-w-0 truncate rounded-[6px] bg-white/[0.06] px-[7px] text-[11px] leading-6 whitespace-nowrap text-white/70"
        >
          {notice.label}
        </span>
      </ChromeTooltip>
    ) : null;
  }

  const stops: readonly FlagStop[] = [
    ...openMarks,
    ...(scoreStop ? [scoreStop] : []),
    ...extraStops,
  ];
  const next = stepFlag(stops, points, fromPointId, 1);
  const label = data ? dataFlagsLabel(count) : toCheckLabel(count);
  // The attribute a spec, and the console's own probes, find each count by.
  const attrs = {
    ...(data
      ? { "data-label-rail-data-count": "" }
      : { "data-label-rail-to-check": "" }),
    ...(scoreStop ? { "data-score-mismatch": "" } : {}),
    ...(data && notice ? { "data-label-flag-notice": "" } : {}),
  };
  const ink =
    count === 0
      ? "text-white/45"
      : data
        ? "text-white/70"
        : "text-[var(--rail-amber)]";
  const shape =
    "mono tabular inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-[5px] text-[10px] whitespace-nowrap";
  const face = (
    <>
      <Flag className="size-2.5" strokeWidth={1.8} aria-hidden="true" />
      {count}
    </>
  );
  if (waiting && count > 0) {
    const detail = [
      DATA_WAITS,
      ...(notice ? [`${notice.label}: ${notice.detail}`] : []),
    ];
    return (
      <ChromeTooltip label={label} detail={detail} side="bottom">
        <span
          role="img"
          {...attrs}
          data-flags-waiting=""
          aria-label={[label, ...detail].join(". ")}
          className={cn(shape, "text-white opacity-35")}
        >
          {face}
        </span>
      </ChromeTooltip>
    );
  }
  if (!next || !onGoToPoint) {
    return (
      <span role="img" {...attrs} aria-label={label} className={cn(shape, ink)}>
        {face}
      </span>
    );
  }
  return (
    <ChromeTooltip
      label={`${data ? "Next worth a look" : "Next to fix"} · point ${next.pointNumber}`}
      detail={[
        flagStopLabel(next),
        label,
        ...(notice ? [`${notice.label}: ${notice.detail}`] : []),
      ]}
      shortcut={SCORE_KEYS.next}
      side="bottom"
    >
      <button
        type="button"
        {...attrs}
        aria-label={
          data && notice ? `${label}. ${notice.label}: ${notice.detail}` : label
        }
        onClick={() => onGoToPoint(next.pointId, kind)}
        className={cn(
          shape,
          ink,
          "cursor-pointer transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          !data && count > 0
            ? "hover:bg-[var(--rail-amber-wash)]"
            : "hover:bg-white/[0.08] hover:text-white",
        )}
      >
        {face}
        {prompt ? <KeyCaps keys={SCORE_KEYS.next} className="ml-1" /> : null}
      </button>
    </ChromeTooltip>
  );
}
