"use client";

import { CornerDownRight } from "lucide-react";

import type { PointHint } from "@/components/admin/labels/label-black-mark";
import {
  AcceptKeyChip,
  ACCEPT_KEY,
  AMBER_SUGGESTION_INK,
  RAIL_PRESS,
  REFUSE_KEY,
} from "@/components/admin/labels/label-black-parts";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { LabelSide } from "@/lib/services/labels/session";
import { cn } from "@/lib/utils";

/**
 * Check match's questions, each a row of the shot table on a faint yellow
 * ground: the question under the player's name, its answers together on the
 * right, the last one under the call. The label console draws the same hints its own way
 * (`BlackEndedSuggestion`), in its own words.
 */

/* ── The words ─────────────────────────────────────────────────────────── */

const WORDS: Readonly<Record<string, string>> = {
  "Was the last ball in?": "Last ball in?",
  "Was the last ball out?": "Last ball out?",
  "Was the last ball in the net?": "Last ball in the net?",
  "Into the net?": "Last ball in the net?",
  "Remove the shot after this?": "Remove the next shot?",
  "Serve after a serve in play": "New point at this serve?",
  "Serves from both sides": "New point at this serve?",
  "Winner was guessed": "Who won this point?",
  "No ending yet": "How did it end?",
  "How did the last ball end?": "How did it end?",
  "Who won?": "Who won this point?",
  "Game & serve order": "Right game and server?",
};

/**
 * A question of the checks in this room's words, its evidence left to the
 * hover: "Second serve? The first was out" asks "Second serve?".
 */
export function askedWords(
  words: string,
  names: Record<LabelSide, string>,
): string {
  const end = words.indexOf("?");
  const asked = end === -1 ? words : words.slice(0, end + 1);
  const known = WORDS[asked];
  if (known) return known;
  for (const [side, other] of [
    ["p1", "p2"],
    ["p2", "p1"],
  ] as const) {
    if (asked === `Did ${names[side]} miss this?`)
      return `${names[other]}’s point?`;
    if (asked === `Was ${names[side]}’s last shot in?`)
      return "Where did the last ball go?";
  }
  return asked.replace(
    /^Remove the (\d+) shots after this\?$/,
    "Remove the next $1 shots?",
  );
}

/**
 * Its answers in the same words, each with the key that gives it. The
 * volley's own keys stay on them; Out and Net have none, since O and N are
 * Overhead and No.
 */
export function answersOf(hint: PointHint) {
  if (hint.actions.some((action) => action.shortcut)) {
    return hint.actions
      .toSorted((a, b) => b.label.localeCompare(a.label))
      .map((action) => ({
        ...action,
        words: action.label.replace(" volley", ""),
        letter: action.shortcut,
      }));
  }
  const where = hint.actions.length > 1;
  const ends = /^Was this (shot|serve) out\?/.test(hint.label);
  return hint.actions.map((action, i) => ({
    ...action,
    words:
      where && i === 0
        ? "In"
        : where
          ? action.label
          : ends
            ? "Yes, end point"
            : "Yes",
    letter: i === 0 ? ACCEPT_KEY : undefined,
  }));
}

/* ── The row ───────────────────────────────────────────────────────────── */

export function CleanQuestion({
  hint,
  names,
  accepted,
  answerKeys = accepted,
  onRefuse,
}: {
  hint: PointHint;
  names: Record<LabelSide, string>;
  /** The question the keys are on. */
  accepted: boolean;
  /** Its answers' keys, where another shot holds them for itself. */
  answerKeys?: boolean;
  /** No; absent where one of the answers has to be right. */
  onRefuse?: () => void;
}) {
  const question = askedWords(hint.label, names);
  const answer = (
    words: string,
    letter: string | undefined,
    keyed: boolean,
    run: () => void,
    refuses = false,
  ) => {
    return (
      <button
        key={words}
        type="button"
        data-question-answer={words}
        aria-label={`${words}: ${question}`}
        onClick={(event) => {
          event.stopPropagation();
          run();
        }}
        className={cn(
          // 22px to look at, the row's whole height to press.
          "relative inline-flex h-[22px] shrink-0 cursor-pointer items-center rounded-[var(--radius-button)] px-1.5 leading-none whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-white/[0.1] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          refuses ? "text-white/60" : "text-white/85",
          RAIL_PRESS,
        )}
      >
        {words}
        {/* Only on the question the keys answer: held open elsewhere, the gap
            left No short of the edge every other row ends on. */}
        {letter && keyed ? (
          <span aria-hidden="true">
            <AcceptKeyChip letter={letter} />
          </span>
        ) : null}
      </button>
    );
  };
  return (
    // The shot rows' own height, edges and columns, so it reads as the next
    // line of the table: the arrow under the numbers, the question under the
    // names, the last answer ending where the calls do.
    <div
      role="group"
      aria-label={question}
      data-row="question"
      data-point-hint={hint.code}
      className="flex h-[34px] min-w-0 items-center bg-[rgb(252,211,77)]/[0.08] pr-2 pl-[14px] text-[10px] leading-[13px] font-medium"
    >
      <ChromeTooltip label={question} detail={hint.detail} side="top" wrap>
        <span
          className="mr-auto inline-flex min-w-0 items-center pr-4"
          style={{ color: AMBER_SUGGESTION_INK }}
        >
          <CornerDownRight
            className="mr-2.5 size-[10px] shrink-0"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="min-w-0 truncate">{question}</span>
        </span>
      </ChromeTooltip>
      <span className="flex shrink-0 items-center gap-1">
        {answersOf(hint).map((action) =>
          answer(action.words, action.letter, answerKeys, action.run),
        )}
        {onRefuse ? answer("No", REFUSE_KEY, accepted, onRefuse, true) : null}
      </span>
    </div>
  );
}
