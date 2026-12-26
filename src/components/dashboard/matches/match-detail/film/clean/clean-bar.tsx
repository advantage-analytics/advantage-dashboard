"use client";

import { useState } from "react";
import { Check } from "lucide-react";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

import { toCheckWords } from "../../to-check-words";
import { ChangedWord } from "./clean-shot-motion";

/**
 * The bar under the room's list (Match Cleaning canvas, "Clean match,
 * distilled", 2026-12-16): one line and one button, in one place from start
 * to finish. Watching, "15 to check" and Check match, or Keep checking once
 * some of it is done; checking, what is left and Done. Watching a match that
 * is all checked, it stays: "All checked" and a quiet Edit point, or Edit
 * points with none open (user, 2026-12-25). A match Verified by Advantage
 * draws no bar. The report's own points list ends in the same line and
 * button (`CleanPageBar`).
 *
 * Done ends the cleaning. With something to save (`saves`) it reads Save
 * progress, or Finish cleaning once nothing is left to check, and saves
 * before it ends; a save that fails says why on the line and the cleaning
 * stays open, with nothing lost. Every save updates the stats, and the line
 * after one says only that: with Undo and the button beside it there is no
 * room for what is left, which Keep checking and the list already say.
 */
export const SAVED_WORDS = "Report updated";

/** What the button says it will do, on hover: a save is not the end. */
const SAVE_HINT =
  "Keeps your fixes and updates the stats. You can carry on later.";

/** What the button that opens checking says, in the room and on the page. */
export function checkLabel({
  left,
  started,
  pointOpen,
}: {
  left: number;
  started: boolean;
  pointOpen: boolean;
}): string {
  if (left === 0) return pointOpen ? "Edit point" : "Edit points";
  return started ? "Keep checking" : "Check match";
}

/** "All checked", with its green tick. */
export function AllChecked() {
  return (
    <span className="inline-flex items-center gap-[7px]">
      <Check
        className="size-3.5 text-[var(--success)]"
        strokeWidth={2.2}
        aria-hidden="true"
      />
      All checked
    </span>
  );
}

export function CleanBar({
  words,
  left,
  started,
  cleaning,
  pointOpen,
  verified,
  onNext,
  onStart,
  onDone,
  saves = false,
  saving = false,
  error = null,
  saved = false,
  undoing = false,
  onUndo,
}: {
  /** What is left to do (`guideWords`); null when all is checked. */
  words: string | null;
  /** The same as one number, 0 when all is checked (`CleanGuide.left`). */
  left: number;
  /** Some of the match has been checked, saved or not. */
  started: boolean;
  cleaning: boolean;
  /** A point is open, so all checked the button edits that point. */
  pointOpen: boolean;
  /** Advantage checked it: nothing here may change. */
  verified: boolean;
  /** Cleaning: the line itself goes to the next point to check, as `]` does. */
  onNext: () => void;
  onStart: () => void;
  onDone: () => void;
  /** Done will save: an edit or a new check is waiting. */
  saves?: boolean;
  saving?: boolean;
  /** Why the last save did not happen. */
  error?: string | null;
  /** A save just landed: the line says so, with Undo beside it. */
  saved?: boolean;
  undoing?: boolean;
  onUndo?: () => void;
}) {
  // Undo asks once more in place: the room is fullscreen, where a browser
  // dialog does not show. Looking away takes the question back.
  const [sure, setSure] = useState(false);
  // All checked, nothing asks to be done: the way back in is not the accent.
  const allChecked = !cleaning && words === null;
  return (
    <div
      data-clean-bar={cleaning ? "cleaning" : "watching"}
      className="flex h-14 shrink-0 items-center gap-2 pr-3 pl-[14px] text-[12px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
    >
      <span className="flex min-w-0 flex-1" aria-live="polite">
        {error ? (
          <span
            role="alert"
            data-clean-error=""
            className="line-clamp-2 text-[var(--rail-amber)]"
          >
            {error}
          </span>
        ) : undoing ? (
          <span className="truncate">Undoing…</span>
        ) : !cleaning && saved && onUndo ? (
          <span className="inline-flex min-w-0 items-center gap-2">
            {/* The question takes the line: both do not fit beside the button. */}
            {!sure && (
              <span
                data-clean-saved=""
                className="inline-flex min-w-0 items-center gap-[7px]"
              >
                <Check
                  className="size-3.5 shrink-0 text-[var(--success)]"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span className="truncate">{SAVED_WORDS}</span>
              </span>
            )}
            <button
              type="button"
              data-clean-undo={sure ? "sure" : ""}
              onClick={() => {
                if (!sure) return setSure(true);
                setSure(false);
                onUndo();
              }}
              onBlur={() => setSure(false)}
              className="shrink-0 cursor-pointer rounded-[var(--radius-button)] px-1.5 py-1 text-white/70 underline-offset-2 transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
            >
              {sure ? "Yes, undo it" : "Undo"}
            </button>
          </span>
        ) : cleaning && verified ? (
          <span className="truncate">Verified by Advantage</span>
        ) : words === null ? (
          <AllChecked />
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
            <ChangedWord word={toCheckWords(left)} />
          </span>
        )}
      </span>
      <ChromeTooltip
        label={SAVE_HINT}
        side="top"
        wrap
        hidden={!(cleaning && saves && !saving)}
      >
        <button
          type="button"
          data-clean-action={cleaning ? "done" : "start"}
          onClick={cleaning ? onDone : onStart}
          disabled={saving}
          aria-busy={saving || undefined}
          className={
            allChecked
              ? cn(
                  advButton("outline", "sm"),
                  "border-transparent bg-white/10 text-white hover:bg-white/[0.16]",
                )
              : advButton("primary", "sm")
          }
        >
          {saving
            ? "Saving…"
            : !cleaning
              ? checkLabel({ left, started, pointOpen })
              : saves
                ? words === null
                  ? "Finish checking"
                  : "Save progress"
                : "Done"}
        </button>
      </ChromeTooltip>
    </div>
  );
}
