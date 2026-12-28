"use client";

import { ArrowDown, ArrowUp, type LucideIcon } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { FloatMenuTone } from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";

const INK: Record<
  FloatMenuTone,
  Record<"icon" | "label" | "way" | "noWay" | "warns", string>
> = {
  dark: {
    icon: "text-white/50",
    label: "text-white",
    way: "bg-white/[0.08] text-white/85 hover:bg-white/[0.16]",
    noWay: "bg-white/[0.03] text-white/20",
    warns: "text-[rgb(252,211,77)]",
  },
  light: {
    icon: "text-[var(--ink-500)]",
    label: "text-[var(--ink-900)]",
    way: "bg-[var(--surface-subtle)] text-[var(--ink-900)] hover:bg-[var(--border-hairline)]",
    noWay: "text-[var(--ink-300)]",
    warns: "text-[var(--warning-text)]",
  },
};

/** One way of a paired row: what it does, and what its arrow says on hover. */
export interface PairWay {
  run: () => void;
  /** The move in a sentence, for the arrow's tooltip. */
  says?: string;
  /** It changes whose point it is: the arrow is amber. */
  warns?: boolean;
}

/**
 * An action with a direction, as one menu row: its words once, and an arrow
 * each way. A way that does not apply is dimmed in place, so the arrows stay
 * where the hand learned them. Check match's point menu and the label
 * console's both draw it.
 */
export function MenuPairRow({
  label,
  Icon,
  above,
  below,
  close,
  tone = "dark",
}: {
  label: string;
  Icon: LucideIcon;
  above: PairWay | null;
  below: PairWay | null;
  close: () => void;
  /** The menu's own tone (`FloatMenu`). */
  tone?: FloatMenuTone;
}) {
  const ink = INK[tone];
  const arrow = (where: "above" | "below", to: PairWay | null) => {
    const Glyph = where === "above" ? ArrowUp : ArrowDown;
    const name = `${label} ${where}`;
    const button = (
      <button
        key={where}
        type="button"
        role="menuitem"
        data-menu-way={where}
        aria-label={name}
        aria-disabled={to === null || undefined}
        tabIndex={to === null ? -1 : undefined}
        onClick={
          to
            ? () => {
                close();
                to.run();
              }
            : undefined
        }
        className={cn(
          "flex size-[22px] items-center justify-center rounded-[var(--radius-cell)] transition-colors duration-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          to ? cn("cursor-pointer", ink.way) : cn("cursor-default", ink.noWay),
          to?.warns && ink.warns,
        )}
      >
        <Glyph className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
    );
    return to?.says ? (
      <ChromeTooltip key={where} label={to.says} side="left" wrap>
        {button}
      </ChromeTooltip>
    ) : (
      button
    );
  };
  return (
    <div
      role="group"
      aria-label={label}
      data-menu-pair=""
      className="flex items-center gap-2.5 py-[3px] pr-[5px] pl-[9px]"
    >
      <span className="w-3 shrink-0">
        <Icon
          className={cn("-mt-px size-3", ink.icon)}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </span>
      <span className={cn("min-w-0 flex-1 text-[12px]", ink.label)}>
        {label}
      </span>
      <span className="flex gap-1">
        {arrow("above", above)}
        {arrow("below", below)}
      </span>
    </div>
  );
}
