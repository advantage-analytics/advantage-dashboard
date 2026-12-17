"use client";

import { Check } from "lucide-react";

import { advButton } from "@/lib/ui/adv-button";

import { ChangedWord } from "./clean-shot-motion";

/**
 * The bar under the room's list (Match Cleaning canvas, "Clean match,
 * distilled", 2026-12-16): one line and one button, in one place from start
 * to finish. Watching, how many points to check and Clean match; cleaning,
 * what is left and Done. Watching a match with nothing to check, the room
 * draws no bar, and Clean match is the player's More menu's.
 *
 * Done ends the cleaning. Once edits are saved it is also what updates the
 * stats; in the prototype nothing is saved.
 */
export function CleanBar({
  count,
  cleaning,
  verified,
  onNext,
  onStart,
  onDone,
}: {
  /** Points to check (`pointsToCheck`). */
  count: number;
  cleaning: boolean;
  /** Advantage checked it: nothing here may change. */
  verified: boolean;
  /** Cleaning: the line itself goes to the next point to check, as `]` does. */
  onNext: () => void;
  onStart: () => void;
  onDone: () => void;
}) {
  const words = `${count} ${count === 1 ? "point" : "points"} to check`;
  return (
    <div
      data-clean-bar={cleaning ? "cleaning" : "watching"}
      className="flex h-14 shrink-0 items-center gap-2 pr-3 pl-[14px] text-[12px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
    >
      <span className="flex min-w-0 flex-1" aria-live="polite">
        {cleaning && verified ? (
          <span className="truncate">Verified by Advantage</span>
        ) : count === 0 ? (
          <span className="inline-flex items-center gap-[7px]">
            <Check
              className="size-3.5 text-[var(--success)]"
              strokeWidth={2.2}
              aria-hidden="true"
            />
            All checked
          </span>
        ) : cleaning ? (
          <button
            type="button"
            data-clean-next=""
            aria-label={`${words}. Go to the next one`}
            onClick={onNext}
            className="-ml-1.5 cursor-pointer truncate rounded-[var(--radius-button)] px-1.5 py-1 transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
          >
            <ChangedWord word={words} />
          </button>
        ) : (
          <span className="truncate">
            <ChangedWord word={words} />
          </span>
        )}
      </span>
      <button
        type="button"
        data-clean-action={cleaning ? "done" : "start"}
        onClick={cleaning ? onDone : onStart}
        className={advButton("primary", "sm")}
      >
        {cleaning ? "Done" : "Clean match"}
      </button>
    </div>
  );
}
