"use client";

import {
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { ChevronDown } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ChosenCheck } from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";

/**
 * The pill beside a list's view chips that cuts it to one program or one
 * player: `Chip`'s height, edge and ink, with a 16px mark once something is
 * picked and the chevron that says it opens a menu.
 */
export function CutPickerPill({
  label,
  mark,
  picked,
  engaged = false,
  className,
  ...props
}: Omit<ComponentPropsWithRef<"button">, "title"> & {
  label: string;
  /** The picked one's crest or photo, 16px. */
  mark?: ReactNode;
  /** Something other than "all" is picked. */
  picked: boolean;
  /** The menu is open. */
  engaged?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-[26px] max-w-[240px] min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border pr-2 text-[12px]",
        mark ? "pl-[5px]" : "pl-[11px]",
        "transition-colors duration-[var(--duration-hover)] outline-none focus-visible:shadow-[var(--focus-ring)]",
        engaged || picked
          ? "border-[var(--border-medium)] bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
          : "border-[var(--border-hairline)] font-normal text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]",
        className,
      )}
    >
      {mark}
      <span className="truncate">{label}</span>
      <ChevronDown
        className="size-3 shrink-0 text-[var(--ink-400)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}

/** The hairline between the view chips and the pill. */
export function CutPickerHairline() {
  return (
    <span
      aria-hidden="true"
      className="mx-1 hidden h-4 w-px bg-[var(--border-hairline)] sm:block"
    />
  );
}

/**
 * One choice in the pill's menu: `FloatMenuItem`'s geometry with a mark where
 * that has a 12px glyph, and how many rows picking it would leave. One with
 * none is quiet but still there to pick. Names never wrap: one the row has to
 * cut says itself in full on hover.
 */
export function CutPickerRow({
  label,
  mark,
  count,
  noun,
  chosen,
  onSelect,
}: {
  label: string;
  mark?: ReactNode;
  count: number;
  /** What is counted, for a screen reader: one, then several. */
  noun: readonly [one: string, many: string];
  chosen: boolean;
  onSelect: () => void;
}) {
  // Measured as the pointer or focus arrives, so a name that fits stays quiet.
  const [cut, setCut] = useState(false);
  const measure = (event: SyntheticEvent<HTMLButtonElement>) => {
    const name = event.currentTarget.querySelector("[data-cut-name]");
    setCut(name !== null && name.scrollWidth > name.clientWidth);
  };
  return (
    <ChromeTooltip label={label} side="right" wrap hidden={!cut}>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={chosen}
        aria-label={`${label}, ${count} ${noun[count === 1 ? 0 : 1]}`}
        onPointerEnter={measure}
        onFocus={measure}
        onClick={onSelect}
        className={cn(
          "flex min-h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 py-1.5 text-left transition-colors duration-100",
          "focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none",
          !chosen && "hover:bg-[var(--surface-subtle)]",
        )}
      >
        {mark}
        <span
          data-cut-name=""
          className={cn(
            "min-w-0 flex-1 truncate text-[12px]",
            count === 0 ? "text-[var(--ink-600)]" : "text-[var(--ink-900)]",
          )}
        >
          {label}
        </span>
        <span className="tabular shrink-0 text-[11px] text-[var(--ink-600)]">
          {count}
        </span>
        <ChosenCheck chosen={chosen} />
      </button>
    </ChromeTooltip>
  );
}
