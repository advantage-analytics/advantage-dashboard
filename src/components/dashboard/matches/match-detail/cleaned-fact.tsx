"use client";

import { useState } from "react";
import { UserRoundCheck } from "lucide-react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  CLEANED_NOT_VERIFIED,
  cleanedCount,
  cleanedLabel,
  cleanedScope,
  type CleanedBy,
} from "@/lib/data/match-verification";
import { cn } from "@/lib/utils";

/**
 * The last fact of the report's details line on a match its own people
 * cleaned in the film room and Advantage has not verified (`isCleanedMatch`).
 * The slot `VerifiedFact` and `PendingFact` take, and their trigger and
 * popover, but never their mark: the verified check is Advantage's word, and
 * a cleaning is a person's. An ink person with a check, the facts line's own
 * kind of glyph, says someone went through it without claiming the badge. It
 * names who cleaned it as far as the reader may know (`cleanedLabel`).
 */
export function CleanedFact({ by }: { by?: CleanedBy }) {
  const [open, setOpen] = useState(false);
  // Who cleaned it, as this reader may know: "you", a name, or neither.
  const label = cleanedLabel(by);
  // "61 of 101 points were checked": what the word covers, said plainly.
  const count = cleanedCount(by);
  const mark = (
    <UserRoundCheck
      className="size-[13px] shrink-0 text-[var(--ink-700)]"
      strokeWidth={1.5}
      aria-hidden="true"
    />
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-cleaned-fact=""
          className={cn(
            "-mx-1.5 -my-1 inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-button)] px-1.5 text-[11px] leading-[1.4] whitespace-nowrap text-[var(--ink-700)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            open && "bg-[var(--surface-subtle)]",
          )}
        >
          {mark}
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        className="flex w-[230px] flex-col gap-1.5 rounded-[var(--radius-dropdown)] border-[var(--border-medium)] bg-[var(--surface-card)] px-4 pt-3.5 pb-3 shadow-[var(--shadow-dropdown)]"
      >
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-900)]">
          {mark}
          {label}
        </span>
        <p className="m-0 text-[11px] leading-[1.55] text-[var(--ink-700)]">
          {cleanedScope(by)}
        </p>
        {count ? (
          <p
            data-cleaned-count=""
            className="m-0 text-[11px] leading-[1.55] text-[var(--ink-700)]"
          >
            {count}
          </p>
        ) : null}
        <p className="m-0 text-[11px] leading-[1.55] text-[var(--ink-700)]">
          {CLEANED_NOT_VERIFIED}
        </p>
      </PopoverContent>
    </Popover>
  );
}
