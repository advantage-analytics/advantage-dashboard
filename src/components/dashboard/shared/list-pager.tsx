"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { cn } from "@/lib/utils";

const BUTTON =
  "flex size-7 items-center justify-center rounded-[var(--radius-element)] text-[12px] tabular outline-none transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)]";

/** Every page up to seven; past that, the ends and the current page's neighbours. */
export function pageItems(page: number, pages: number): (number | "gap")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const from = Math.max(2, Math.min(page - 1, pages - 4));
  const to = Math.min(pages - 1, Math.max(page + 1, 5));
  const middle = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return [
    1,
    ...(from > 2 ? (["gap"] as const) : []),
    ...middle,
    ...(to < pages - 1 ? (["gap"] as const) : []),
    pages,
  ];
}

/** The list's footer: which rows these are, and the way to the others. */
export function ListPager({
  page,
  pageSize,
  total,
  noun,
  whole,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  /** What the range counts, plural: "matches". */
  noun: string;
  /** The line when everything fits one page: "8 matches · 1 draft". */
  whole: string;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) {
    return <p className="text-micro tabular flex h-7 items-center">{whole}</p>;
  }
  const step = (label: string, to: number, Icon: typeof ChevronLeft) => {
    const off = to < 1 || to > pages;
    return (
      <ChromeTooltip label={label} side="top" hidden={off}>
        <button
          type="button"
          aria-label={label}
          aria-disabled={off || undefined}
          onClick={() => !off && onPage(to)}
          className={cn(
            BUTTON,
            off
              ? "cursor-default text-[var(--ink-300)]"
              : "text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]",
          )}
        >
          <Icon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </ChromeTooltip>
    );
  };
  return (
    <nav className="flex h-7 items-center justify-between" aria-label="Pages">
      <span className="text-micro tabular" aria-live="polite">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of{" "}
        {total} {noun}
      </span>
      <div className="flex items-center gap-0.5">
        {step("Previous page", page - 1, ChevronLeft)}
        {pageItems(page, pages).map((item, i) =>
          item === "gap" ? (
            <span
              key={`gap-${i}`}
              aria-hidden="true"
              className="flex size-7 items-center justify-center text-[12px] text-[var(--ink-400)]"
            >
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              aria-label={`Page ${item}`}
              aria-current={item === page ? "page" : undefined}
              onClick={() => onPage(item)}
              className={cn(
                BUTTON,
                item === page
                  ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
                  : "text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]",
              )}
            >
              {item}
            </button>
          ),
        )}
        {step("Next page", page + 1, ChevronRight)}
      </div>
    </nav>
  );
}
