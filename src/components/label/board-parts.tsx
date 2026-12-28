"use client";

import { useEffect, useRef } from "react";
import { INTENT_DWELL_MS } from "@/components/dashboard/shared/intent-link";
import { hours, matchesWord } from "@/lib/services/labels/board-words";
import { isOverdue, labelDueText } from "@/lib/services/labels/queue";
import { controlName } from "@/lib/ui/control-name";
import { cn } from "@/lib/utils";

/**
 * What the labeller's board (`label-board.tsx`) and the admin's
 * (`components/admin/labels/labels-board.tsx`) both draw: the lane, the first
 * line of a card, and the card that lifts and opens.
 */

/** The To do lane shows this many before "Show N more". */
export const TODO_VISIBLE = 8;

/** Video | Urgency | (due or labeller) | trailing slot. */
export const ROW_GRID =
  "grid grid-cols-[56px_96px_minmax(0,1fr)_auto] items-center gap-x-2";

export function laneCount(rows: readonly { videoSeconds: number }[]): string {
  const seconds = rows.reduce((sum, row) => sum + row.videoSeconds, 0);
  return `${matchesWord(rows.length)} · ${hours(seconds)} h`;
}

export function Hours({ seconds }: { seconds: number }) {
  return (
    <span className="text-[14px] font-medium whitespace-nowrap text-[var(--ink-900)] tabular-nums">
      {hours(seconds)}{" "}
      <span className="font-normal text-[var(--ink-600)]">h</span>
    </span>
  );
}

export function DueText({ dueAt, now }: { dueAt: string; now: number }) {
  const overdue = isOverdue(dueAt, now);
  return (
    <span
      data-label-overdue={overdue ? "true" : "false"}
      className={cn(
        "text-[12px] whitespace-nowrap tabular-nums",
        overdue
          ? "font-semibold text-[var(--ink-900)]"
          : "text-[var(--ink-600)]",
      )}
    >
      {labelDueText(dueAt, now)}
    </span>
  );
}

export function Lane({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  /** "N matches · H.HH h" — or, in the admin board's skeleton, its bar. */
  count: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      data-label-lane={id}
      {...controlName(id.replace(/-/g, "_"))}
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-3 rounded-[var(--radius-card)] bg-[var(--surface-subtle)] px-2 pt-4 pb-2"
    >
      <h2
        id={id}
        className="flex items-baseline justify-between gap-3 px-3 text-[13px] font-semibold text-[var(--ink-900)]"
      >
        <span>{title}</span>
        <span className="text-[12px] font-normal text-[var(--ink-600)] tabular-nums">
          {count}
        </span>
      </h2>
      {children}
    </section>
  );
}

/** The rest of a long lane, one press away. */
export function ShowMore({
  hidden,
  onClick,
}: {
  hidden: number;
  onClick: () => void;
}) {
  if (hidden <= 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="self-start rounded-[var(--radius-element)] px-3 pt-1 pb-2 text-[12px] font-medium text-[var(--ink-700)] outline-none hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)]"
    >
      Show {hidden} more
    </button>
  );
}

export function LaneEmpty({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex min-h-[44px] items-center rounded-[var(--radius-element)] border border-dashed border-[var(--border-field)] px-3 text-[12px] text-[var(--ink-600)]">
      {children}
    </p>
  );
}

/** How far a match has got: the flags resolved since it was first opened. */
export function FlagBar({
  resolved,
  total,
}: {
  resolved: number;
  total: number;
}) {
  return (
    <div
      role="progressbar"
      aria-label="Flags resolved"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={resolved}
      className="h-1.5 overflow-hidden rounded-full bg-[var(--ink-200)]"
    >
      <div
        className="h-full rounded-full bg-[var(--blue)]"
        style={{ width: `${total > 0 ? (resolved / total) * 100 : 100}%` }}
      />
    </div>
  );
}

/**
 * A card that opens something: all of it is the button, and all of it lifts.
 * A card that lifts always opens; one that does nothing stays flat.
 *
 * It rises on the long deceleration and settles back a little quicker.
 * `translate` is named because Tailwind's `-translate-y` sets that property,
 * not `transform`. `z-index` waits out the way down, so the fading shadow is
 * not cut off by the next card.
 */
export const CARD_RAISE = cn(
  "group relative z-0 [transition:translate_var(--duration-hover)_var(--ease-out-expo),box-shadow_var(--duration-hover)_var(--ease-out-expo),z-index_0s_var(--duration-hover)]",
  "hover:z-10 hover:shadow-[var(--shadow-card-emphasis)] hover:[transition:translate_var(--duration-enter)_var(--ease-out-expo),box-shadow_var(--duration-enter)_var(--ease-out-expo),z-index_0s]",
  "active:[transition:translate_75ms_ease-out] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0",
);

/**
 * The button that covers a card. Whatever else on the card can be pressed is
 * `relative`, so it sits above this. While the card is up, the strip under it
 * keeps the 2px it left, or a cursor on the bottom edge makes it flutter.
 */
export function OpenCard({
  label,
  onOpen,
  onNear,
}: {
  label: string;
  onOpen: () => void;
  /** The pointer rests or the keyboard is on the card: a press may follow. */
  onNear?: () => void;
}) {
  // A pointer crossing the board passes each card in less than this.
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (dwell.current) clearTimeout(dwell.current);
    dwell.current = null;
  };
  useEffect(() => cancel, []);
  return (
    <button
      type="button"
      data-open-card=""
      aria-label={label}
      aria-haspopup="dialog"
      onClick={onOpen}
      onPointerEnter={() => {
        cancel();
        if (onNear) dwell.current = setTimeout(onNear, INTENT_DWELL_MS);
      }}
      onPointerLeave={cancel}
      onFocus={onNear}
      className="absolute inset-0 cursor-pointer rounded-[var(--radius-element)] outline-none after:absolute after:inset-x-0 after:top-full after:h-0.5 focus-visible:shadow-[var(--focus-ring)] motion-safe:group-hover:after:content-['']"
    />
  );
}
