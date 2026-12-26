"use client";

import {
  CHECK_BAR_CLASS,
  CheckButtonPending,
  CheckCountPending,
} from "@/components/dashboard/loading/check-bar-pending";
import { advButton } from "@/lib/ui/adv-button";

import { AllChecked, checkLabel } from "./clean-bar";
import { toCheckWords } from "../../to-check-words";

/**
 * The foot of the report's points list for whoever may check the match: the
 * room's own bar (`CleanBar`) on the light tone, with the same line, the same
 * number and the same button. The button opens the room, checking. Nothing
 * else on this page asks a question: the flags are the room's alone (user,
 * 2026-12-25). A match Verified by Advantage draws no bar.
 */
export function CleanPageBar({
  left,
  started,
  pointOpen,
  onOpen,
}: {
  /** What is left to check; null until it has been counted in full. */
  left: number | null;
  started: boolean;
  /** A point is open on the card, so all checked the button edits it. */
  pointOpen: boolean;
  onOpen: () => void;
}) {
  return (
    <div
      data-check-bar=""
      aria-busy={left === null || undefined}
      className={CHECK_BAR_CLASS}
    >
      <span className="min-w-0 flex-1 truncate tabular-nums" aria-live="polite">
        {left === null ? (
          <CheckCountPending />
        ) : left === 0 ? (
          <AllChecked />
        ) : (
          toCheckWords(left)
        )}
      </span>
      {/* The number and the button come together: which button it is depends
          on the number. Until then a bar holds the place of each. */}
      {left === null ? (
        <CheckButtonPending />
      ) : (
        <button
          type="button"
          data-check-open=""
          onClick={onOpen}
          className={advButton(left === 0 ? "outline" : "primary", "sm")}
        >
          {checkLabel({ left, started, pointOpen })}
        </button>
      )}
    </div>
  );
}
