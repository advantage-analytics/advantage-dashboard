"use client";

import { useState } from "react";
import { Check, CloudOff } from "lucide-react";

import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

import { toCheckWords } from "../../to-check-words";
import { checkLabel } from "../check-bar";
import { ChangedWord } from "./clean-shot-motion";
import type { SaveStatus } from "./use-clean-autosave";

/**
 * The bar under the room's list (Match Cleaning canvas, "Clean match,
 * distilled", 2026-12-16): one line and one button, in one place from start
 * to finish. Watching, "15 to check" and Check match, or Keep checking once
 * some of it is done; checking, what is left, the saving and Finish. Watching a match that
 * is all checked, it stays: "All checked" and a quiet Edit point, or Edit
 * points with none open (user, 2026-12-25). A match Verified by Advantage
 * draws no bar. The report's own points list ends in the same line and
 * button (`CleanPageBar`).
 *
 * Checking saves by itself, so nothing here saves: the line says where the
 * saving is and the button leaves. With points still to check that is Finish
 * later, which is quiet and waits on nothing. With none it is Finish, the one
 * blue thing, which also has the summary written. After either, the line says
 * the report is updated, with Undo for the whole check beside it.
 */
export const SAVED_WORDS = "Report updated";

/** What leaving does, on hover. */
const LATER_HINT = "Your fixes are saved and the stats are up to date.";
const FINISH_HINT = "Writes a new summary from your fixes.";

/** The saving as the line says it, beside what is left to check. */
function SaveWords({
  status,
  finished,
  onGoTo,
}: {
  status: SaveStatus;
  /** All checked has the tick: a second one beside it says nothing. */
  finished: boolean;
  onGoTo: (pointId: string) => void;
}) {
  const kind = status.kind;
  if (kind === "none") return null;
  const link =
    "-mx-1 cursor-pointer rounded-[var(--radius-button)] px-1 font-medium text-white underline-offset-2 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";
  if (kind === "changed") {
    return (
      <span className="text-[var(--rail-amber)]">
        This match changed somewhere else.{" "}
        <button
          type="button"
          data-clean-reload=""
          onClick={() => window.location.reload()}
          className={link}
        >
          Reload
        </button>
      </span>
    );
  }
  if (kind === "refused") {
    return <span className="text-[var(--rail-amber)]">{status.error}</span>;
  }
  if (kind === "held") {
    return (
      <button
        type="button"
        data-clean-held=""
        onClick={() => onGoTo(status.pointId)}
        className="line-clamp-2 cursor-pointer rounded-[var(--radius-button)] text-left text-[var(--rail-amber)] underline-offset-2 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      >
        {status.error}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-[6px] whitespace-nowrap text-white/60">
      {kind === "offline" ? (
        <CloudOff className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
      ) : kind === "saved" && !finished ? (
        <Check
          className="size-3.5 text-[var(--success)]"
          strokeWidth={2.2}
          aria-hidden="true"
        />
      ) : null}
      {kind === "offline"
        ? "Offline. Saved on this device"
        : kind === "retrying"
          ? "Couldn't save. Trying again…"
          : kind === "waiting"
            ? "Saved on this device"
            : kind === "saving"
              ? "Saving…"
              : "Saved"}
    </span>
  );
}

/** The ones that take the whole line: what is left can wait. */
const TAKES_LINE: readonly SaveStatus["kind"][] = [
  "changed",
  "refused",
  "held",
];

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

const NOTHING_YET: SaveStatus = { kind: "none" };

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
  status = NOTHING_YET,
  onGoTo = () => {},
  saving = false,
  uncounted = false,
  error = null,
  saved = false,
  fixes = 0,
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
  /** Where the saving is, while checking. */
  status?: SaveStatus;
  /** To the point a save held back. */
  onGoTo?: (pointId: string) => void;
  /** Finishing: the last save, with the summary. */
  saving?: boolean;
  /**
   * The ball calls are not in yet, so nothing left may only be nothing
   * found: Finish waits for them, or it would save as Finish later.
   */
  uncounted?: boolean;
  /** Why an undo did not happen, or what a save could not do. */
  error?: string | null;
  /** A check just ended, saved: the line says so, with Undo beside it. */
  saved?: boolean;
  /** How many points it changed, which Undo names before it does it. */
  fixes?: number;
  undoing?: boolean;
  onUndo?: () => void;
}) {
  // Undo asks once more in place: the room is fullscreen, where a browser
  // dialog does not show. Looking away takes the question back.
  const [sure, setSure] = useState(false);
  // All checked, nothing asks to be done: the way back in is not the accent.
  const allChecked = !cleaning && words === null;
  // Leaving part way is always there, never the thing to do.
  const quiet = allChecked || (cleaning && words !== null);
  const line = cleaning && !verified && TAKES_LINE.includes(status.kind);
  return (
    <div
      data-clean-bar={cleaning ? "cleaning" : "watching"}
      className={cn(
        RAIL_TONE_CLASS.dark,
        "flex h-14 shrink-0 items-center gap-2 pr-3 pl-[14px] text-[12px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]",
      )}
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
              {!sure
                ? "Undo"
                : fixes > 0
                  ? `Undo ${fixes === 1 ? "1 fix" : `all ${fixes} fixes`}`
                  : "Yes, undo it"}
            </button>
          </span>
        ) : cleaning && verified ? (
          <span className="truncate">Verified by Advantage</span>
        ) : line ? (
          <SaveWords status={status} finished={false} onGoTo={onGoTo} />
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
      {cleaning && !verified && !line && !error && !saving && (
        <span
          className="flex shrink-0 items-center pr-1"
          aria-live="polite"
          data-clean-save=""
        >
          <SaveWords
            status={status}
            finished={words === null}
            onGoTo={onGoTo}
          />
        </span>
      )}
      <ChromeTooltip
        label={words === null ? FINISH_HINT : LATER_HINT}
        side="top"
        wrap
        hidden={
          !cleaning ||
          saving ||
          verified ||
          // True only once they are.
          (words !== null && (status.kind !== "saved" || status.statsBehind))
        }
      >
        <button
          type="button"
          data-clean-action={cleaning ? "done" : "start"}
          onClick={cleaning ? onDone : onStart}
          disabled={
            saving || (cleaning && !verified && words === null && uncounted)
          }
          aria-busy={saving || undefined}
          className={
            quiet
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
              ? checkLabel({ allChecked: left === 0, started, pointOpen })
              : verified
                ? "Done"
                : words === null
                  ? "Finish"
                  : "Finish later"}
        </button>
      </ChromeTooltip>
    </div>
  );
}
