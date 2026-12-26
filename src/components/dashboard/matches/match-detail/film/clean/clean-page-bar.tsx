"use client";

import {
  CHECK_BAR_CLASS,
  CheckCountPending,
} from "@/components/dashboard/loading/check-bar-pending";

import { AllChecked } from "./clean-bar";
import { toCheckWords } from "../../to-check-words";
import { checkButtonClass, checkLabel } from "../check-bar";

/**
 * The foot of the report's points list for whoever may check the match: the
 * room's own bar (`CleanBar`) on the light tone, with the same line, the same
 * number and the same button. The button opens the room, checking. Nothing
 * else on this page asks a question: the flags are the room's alone (user,
 * 2026-12-25). A match Verified by Advantage draws no bar.
 */
export function CleanPageBar({
  left,
  looksChecked,
  started,
  pointOpen,
  onOpen,
}: {
  /** What is left to check; null until it has been counted in full. */
  left: number | null;
  /** Until then: whether nothing seems to be left, for the button's words. */
  looksChecked: boolean;
  started: boolean;
  /** A point is open on the card, so all checked the button edits it. */
  pointOpen: boolean;
  onOpen: () => void;
}) {
  const allChecked = left === null ? looksChecked : left === 0;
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
      {/* The button does not wait for the number: checking can begin while
          it is still being counted. */}
      <button
        type="button"
        data-check-open=""
        onClick={onOpen}
        className={checkButtonClass({ allChecked })}
      >
        {checkLabel({ allChecked, started, pointOpen })}
      </button>
    </div>
  );
}
