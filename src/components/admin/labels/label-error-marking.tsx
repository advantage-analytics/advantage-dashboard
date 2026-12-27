"use client";

import { CornerDownRight, Flag } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { controlName } from "@/lib/ui/control-name";
import { ERROR_STOP_LABEL } from "@/lib/services/labels/flag-nav";
import type { LabelErrorKind } from "@/lib/services/labels/session";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { AcceptKeyChip, BlackTextAction, KeyCaps } from "./label-black-parts";
import { ERROR_KIND_CHOICES } from "./stroke-keys";

/**
 * Forced or unforced, asked in the rail once nothing is left that can move the
 * score: a third count beside the amber and grey flags (greyed out until then),
 * one blue row under the missed stroke in place of its tray, and a strip that
 * says when it starts and when it is done. Blue, because this is neither amber
 * (to fix) nor grey (worth a look): it is the next thing to do. The count is
 * its only flag: a chip on each error sat on nearly every row. Never required:
 * a publish past it reports plain Errors.
 */

/** The rail's flag glyph, as `MarkChip` and the header's counts draw it. */
function ErrorGlyph() {
  return <Flag className="size-2.5" strokeWidth={1.8} aria-hidden="true" />;
}

/** Why the errors wait, under the greyed-out count. */
export const ERRORS_WAIT_AMBER = "Fix the amber flags first";
export const ERRORS_WAIT_GREY = "Check the grey flags first";
export const ERRORS_WAIT_POINTS = "Finish the points Publish lists first";

const errorsLeft = (count: number) =>
  `${count} ${count === 1 ? "error" : "errors"} left to mark`;

/** Publish's word; a practice copy's is submitted. */
export function publishButtonLabel(practice: boolean, pending: boolean) {
  if (practice) return pending ? "Submitting…" : "Submit";
  return pending ? "Publishing…" : "Publish";
}

/**
 * The header's count: a jump to the next error to mark. With `waiting`, the
 * same flag greyed out: it says how many are coming and what comes first, and
 * a click does nothing.
 */
export function LabelErrorCount({
  count,
  nextPointNumber,
  onNext,
  waiting = null,
  prompt = false,
}: {
  count: number;
  nextPointNumber: number;
  onNext: () => void;
  /** What has to be done before these can be marked; null once they can. */
  waiting?: string | null;
  /** `]` goes to these now: its keycap is drawn beside the count. */
  prompt?: boolean;
}) {
  const label = errorsLeft(count);
  const shape =
    "mono tabular inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-[5px] text-[10px] whitespace-nowrap focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";
  if (waiting !== null) {
    return (
      <ChromeTooltip label={label} detail={waiting} side="bottom">
        <button
          type="button"
          data-label-rail-errors=""
          data-errors-waiting=""
          aria-disabled="true"
          aria-label={`${label}. ${waiting}`}
          className={cn(shape, "cursor-default text-white/35")}
        >
          {/* The flag keeps a trace of its blue, so it is not the grey one. */}
          <span className="text-[var(--rail-blue)] opacity-50">
            <ErrorGlyph />
          </span>
          {count}
        </button>
      </ChromeTooltip>
    );
  }
  return (
    <ChromeTooltip
      label={`Next error · point ${nextPointNumber}`}
      detail={[ERROR_STOP_LABEL, label]}
      shortcut="]"
      side="bottom"
    >
      <button
        type="button"
        data-label-rail-errors=""
        aria-label={label}
        onClick={onNext}
        className={cn(
          shape,
          "cursor-pointer bg-[var(--rail-blue-wash)] text-[var(--rail-blue)]",
        )}
      >
        <ErrorGlyph />
        {count}
        {prompt ? <KeyCaps keys="]" className="ml-1" /> : null}
      </button>
    </ChromeTooltip>
  );
}

/**
 * The question, in the missed stroke's tray's place: one blue row, laid out as
 * the amber questions are (the arrow under the numbers, the answers at the
 * right, each with the key that says it). The film has just played the point's
 * last two strokes, and the court still places both ends.
 */
export function LabelErrorQuestion({
  count,
  onAnswer,
}: {
  /**
   * This error's place among every error in the match, from 1, while they are
   * walked; none where a point being checked asks its own.
   */
  count?: { index: number; total: number };
  onAnswer: (kind: LabelErrorKind) => void;
}) {
  return (
    <div
      data-error-question=""
      className="flex h-9 min-w-0 cursor-default items-center gap-1 bg-[var(--rail-blue-wash)] pr-2 pl-[14px] text-[11px] leading-[13px] font-medium"
    >
      <CornerDownRight
        aria-hidden="true"
        strokeWidth={1.6}
        className="mr-5 size-[10px] shrink-0 text-[var(--rail-blue)]"
      />
      <span className="min-w-0 truncate text-[var(--rail-blue)]">
        {ERROR_STOP_LABEL}
      </span>
      <span className="mono tabular mr-auto ml-2 shrink-0 text-[10px] font-normal text-white/45">
        {count ? `${count.index} of ${count.total}` : null}
      </span>
      <span
        role="group"
        aria-label={ERROR_STOP_LABEL}
        className="inline-flex shrink-0 items-center gap-1"
      >
        {ERROR_KIND_CHOICES.map(({ kind, label }) => {
          const key = kind === "forced" ? "E" : "U";
          return (
            <BlackTextAction
              key={kind}
              answer
              ink="plain"
              data-error-answer={kind}
              aria-keyshortcuts={key}
              onClick={(event) => {
                event.stopPropagation();
                onAnswer(kind);
              }}
            >
              {label}
              <AcceptKeyChip letter={key} />
            </BlackTextAction>
          );
        })}
      </span>
    </div>
  );
}

/** The strip's frame, under the rail's header. */
function Strip({
  title,
  detail,
  children,
  ...attrs
}: {
  title: string;
  detail: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...attrs}
      className="flex shrink-0 items-center gap-3 bg-white/[0.06] px-[14px] py-3 shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent)]"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[12px] leading-[18px] font-medium text-white">
          {title}
        </span>
        <span className="text-[11px] leading-[16.5px] text-white/45">
          {detail}
        </span>
      </div>
      {children}
    </div>
  );
}

/** A strip's quiet answer. */
const STRIP_QUIET =
  "h-8 shrink-0 cursor-pointer rounded-[var(--radius-button)] px-2 text-[12px] font-medium whitespace-nowrap text-white/70 transition-colors duration-150 hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

/** The moment it starts: nothing amber and errors are left. */
export function LabelErrorPrompt({
  count,
  onStart,
  onDismiss,
}: {
  count: number;
  onStart: () => void;
  onDismiss: () => void;
}) {
  return (
    <Strip
      data-error-prompt=""
      title={`Nothing left to fix first. ${errorsLeft(count)}.`}
      detail="Forced or unforced, one at a time. Skip it and the match reports plain Errors."
    >
      <button
        type="button"
        data-error-prompt-dismiss=""
        onClick={onDismiss}
        className={STRIP_QUIET}
      >
        Not now
      </button>
      <button
        type="button"
        data-error-prompt-start=""
        aria-keyshortcuts="]"
        onClick={onStart}
        className={advButton("primary", "sm")}
      >
        Start
        <KeyCaps keys="]" tone="primary" />
      </button>
    </Strip>
  );
}

/**
 * Every flag resolved, and something still left: the way to it, the points not
 * checked first, since each asks its own error (the user, 2026-12-26). Publish
 * is the footer's alone, so one screen never holds two (the user, 2026-12-26).
 */
export function LabelReadyToPublish({
  unchecked,
  total,
  unmarked,
  onNextUnchecked,
  onMarkErrors,
  onDismiss,
}: {
  /** Points not checked yet, of `total`. */
  unchecked: number;
  total: number;
  /** Errors not marked forced or unforced. */
  unmarked: number;
  /** Opens the first point not checked, and plays it. */
  onNextUnchecked: () => void;
  onMarkErrors: () => void;
  onDismiss: () => void;
}) {
  const left = [
    unchecked > 0 ? `${unchecked} of ${total} points not checked` : null,
    unmarked > 0 ? errorsLeft(unmarked) : null,
  ].filter((part) => part !== null);
  return (
    <Strip
      data-ready-to-publish=""
      title="Every flag is resolved."
      detail={`${left.join(", ")}.`}
    >
      <button
        type="button"
        data-ready-dismiss=""
        {...controlName("label_ready_not_now")}
        onClick={onDismiss}
        className={STRIP_QUIET}
      >
        Not now
      </button>
      <button
        type="button"
        data-ready-next=""
        {...controlName(
          unchecked > 0
            ? "label_ready_next_unchecked"
            : "label_ready_mark_errors",
        )}
        onClick={unchecked > 0 ? onNextUnchecked : onMarkErrors}
        className={advButton("primary", "sm")}
      >
        {unchecked > 0 ? "Next unchecked" : "Mark errors"}
      </button>
    </Strip>
  );
}

/** The moment it ends: every error marked, in this sitting. */
export function LabelErrorsDone({
  total,
  split,
  onDismiss,
}: {
  total: number;
  /** Every error the publish writes is marked (`allErrorsJudged`). */
  split: boolean;
  onDismiss: () => void;
}) {
  return (
    <Strip
      data-errors-done=""
      title={
        total === 1 ? "The error is marked." : `All ${total} errors marked.`
      }
      detail={
        split
          ? "This match will report forced and unforced."
          : "An error with no shots to mark keeps this match at plain Errors."
      }
    >
      <button
        type="button"
        data-errors-done-dismiss=""
        onClick={onDismiss}
        className={STRIP_QUIET}
      >
        Dismiss
      </button>
    </Strip>
  );
}
