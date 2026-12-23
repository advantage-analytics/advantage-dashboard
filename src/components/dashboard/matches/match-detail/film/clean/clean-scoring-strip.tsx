"use client";

import { Check, Flag } from "lucide-react";

import { cn } from "@/lib/utils";

const ANSWER =
  "shrink-0 cursor-pointer rounded-[var(--radius-cell)] underline underline-offset-[3px] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

/** What a change of scoring did, for the line that says so. */
export function scoringWords(adScoring: boolean, moved: number): string {
  const counted = `Counted with ${adScoring ? "ad" : "no-ad"} scoring.`;
  if (moved === 0) return counted;
  return `${counted} ${moved} ${moved === 1 ? "point" : "points"} moved.`;
}

/**
 * Under the list's header: a match filed as no-ad whose games go on past
 * 40–40 is asked about, once; and a change of scoring says what it did, with
 * its Undo, until the next edit.
 */
export function CleanScoringStrip({
  asks,
  adScoring,
  changed,
  onAnswer,
  onUndo,
}: {
  asks: boolean;
  adScoring: boolean;
  changed: { moved: number } | null;
  onAnswer: (ad: boolean) => void;
  onUndo: () => void;
}) {
  if (!changed && !asks) return null;
  return (
    <div
      role="status"
      data-clean-scoring={changed ? "changed" : "asks"}
      className={cn(
        "flex items-center gap-3 px-3.5 py-2 text-[11px] leading-[14px]",
        changed
          ? "bg-white/[0.05] text-white/75"
          : "bg-[rgb(252,211,77)]/[0.08] text-[var(--rail-amber)]",
      )}
    >
      <span className="flex w-[34px] shrink-0 justify-center">
        {changed ? (
          <Check
            className="size-3 text-[var(--success)]"
            strokeWidth={2.2}
            aria-hidden="true"
          />
        ) : (
          <Flag className="size-3" strokeWidth={1.8} aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        {changed
          ? scoringWords(adScoring, changed.moved)
          : "Points go on after 40–40. Played with ad?"}
      </span>
      {changed ? (
        <button type="button" className={ANSWER} onClick={onUndo}>
          Undo
        </button>
      ) : (
        <>
          <button
            type="button"
            className={ANSWER}
            onClick={() => onAnswer(true)}
          >
            Yes, ad scoring
          </button>
          <button
            type="button"
            className={ANSWER}
            onClick={() => onAnswer(false)}
          >
            No
          </button>
        </>
      )}
    </div>
  );
}
