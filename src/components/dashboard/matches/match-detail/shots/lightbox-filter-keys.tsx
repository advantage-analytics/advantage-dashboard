"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { LegendMark } from "./legend-mark";
import { LifecycleChip } from "./lifecycle-chip";
import type { LegendItem } from "./viz-labels";

/*
 * The lightbox filters' two client pieces, kept out of `lightbox-filters.tsx`
 * so that module stays hook-free and server-safe
 * (`tests/shots-tab-chunks.spec.ts`): a toolbar chip in a tooltip (an
 * `asChild` Slot, `tests/server-slot-children.spec.ts`) and a legend key that
 * remembers its first name.
 */

/** A toolbar chip whose bare word needs its meaning beside it ("Short" is a
 *  rally length): the dialog's two-line tooltip over a `LifecycleChip`. */
export function TooltipChip({
  pressed,
  onClick,
  tooltip,
  onTooltipEscape,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  tooltip: { label: string; detail: string };
  onTooltipEscape?: () => void;
  children: ReactNode;
}) {
  return (
    <ChromeTooltip
      label={tooltip.label}
      detail={tooltip.detail}
      onEscapeKeyDown={onTooltipEscape}
    >
      <LifecycleChip pressed={pressed} onClick={onClick}>
        {children}
      </LifecycleChip>
    </ChromeTooltip>
  );
}

/** One legend key as a filter: its glyph, its word and its count. */
export function LegendKey({
  item,
  count,
  on,
  dimmed,
  onClick,
}: {
  item: LegendItem;
  count: number;
  on: boolean;
  /** Another key of its group is chosen. */
  dimmed: boolean;
  onClick: () => void;
}) {
  // Renamed since first paint (the player chips swapped whose win this key
  // names): the word and count re-mount on each rename and settle in
  // (globals.css `[data-legend-swap]`) — every rename, back and forth. Never
  // on first paint, and a count that moves under another filter keeps its
  // word and does not animate. The last name is kept in state and moved on
  // during render, so the very render that renames the key marks it.
  const [named, setNamed] = useState({ label: item.label, renamed: false });
  if (named.label !== item.label)
    setNamed({ label: item.label, renamed: true });
  const renamed = named.renamed || named.label !== item.label;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={count === 0 && !on}
      onClick={onClick}
      className={cn(
        "-mx-0.5 inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[var(--radius-button)] px-2 text-[11px] leading-[1.4] transition-[background-color,color,opacity] duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent",
        on ? "font-medium text-[var(--ink-900)]" : "text-[var(--ink-600)]",
        dimmed && "opacity-35",
      )}
    >
      {/* One baseline for glyph and word: `LegendMark` sets its glyph on the
          cap height's middle from the baseline it shares with the label. */}
      <span className="inline-flex items-baseline gap-1.5">
        <LegendMark item={item} glyphOnly />
        <span
          key={item.label}
          data-legend-swap={renamed ? "" : undefined}
          className="inline-flex items-baseline gap-1.5"
        >
          {item.label}
          <span className="font-normal text-[var(--ink-600)] tabular-nums">
            {count}
          </span>
        </span>
      </span>
    </button>
  );
}
