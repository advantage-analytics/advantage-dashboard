"use client";

import {
  ArrowLeftRight,
  CornerDownRight,
  Merge,
  Scale,
  type LucideIcon,
} from "lucide-react";
import {
  AMBER_SUGGESTION_INK,
  BLACK_SLOT,
  KeyCaps,
  SLOT_REASON,
  SLOT_TITLE,
  SLOT_WORDS,
} from "@/components/admin/labels/label-black-parts";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import type { GuideQuestion } from "@/lib/labels/guide-content";
import { cn } from "@/lib/utils";

const ICONS: Record<GuideQuestion["icon"], LucideIcon> = {
  hook: CornerDownRight,
  combine: Merge,
  switch: ArrowLeftRight,
  score: Scale,
};

/**
 * One of the console's questions, drawn with the classes its own row wears: a
 * picture of the row, so nothing in it can be pressed. A client file because
 * those classes come from one; a server file would read them as references.
 */
export function LabelGuideQuestion({ question }: { question: GuideQuestion }) {
  const Icon = ICONS[question.icon];
  return (
    <div
      className={cn(
        "overflow-hidden rounded-[var(--radius-button)] bg-[var(--surface-dark)]",
        RAIL_TONE_CLASS.dark,
      )}
    >
      <div className={BLACK_SLOT}>
        <Icon
          className="size-[11px]"
          style={{ color: AMBER_SUGGESTION_INK }}
          strokeWidth={2}
          aria-hidden="true"
        />
        <h4 className={SLOT_WORDS}>
          <span className={SLOT_TITLE} style={{ color: AMBER_SUGGESTION_INK }}>
            {question.title}
          </span>
          {question.reason ? (
            <span className={cn(SLOT_REASON, "font-normal")}>
              {question.reason}
            </span>
          ) : null}
        </h4>
        <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
          {question.answers.map((answer) => (
            <span
              key={answer.label}
              className={cn(
                "inline-flex h-[22px] items-center px-1.5 leading-none font-medium whitespace-nowrap",
                answer.quiet ? "text-white/60" : "text-white",
              )}
            >
              {answer.label}
              {answer.keys ? (
                <KeyCaps keys={answer.keys} className="ml-1.5" />
              ) : null}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}
