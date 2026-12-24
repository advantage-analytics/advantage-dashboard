"use client";

import { ArrowUpToLine, Plus, RotateCcw, Split, X } from "lucide-react";

import { RAIL_PRESS } from "@/components/admin/labels/label-black-parts";
import type { ShotTrayAction } from "@/components/admin/labels/label-black-shot-row";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { KeyLegend } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

/**
 * Clean match: what can be done to the picked shot, under its row. The
 * console's tray (`ShotTray`) draws the same actions at 10px for a labeller
 * who knows them by heart; a cleaner meets them for the first time, so here
 * each is a button with room to press, and the key that does the same sits
 * on it as keycaps. Split and the adds on the left, Delete alone on the
 * right.
 */
const ICON = {
  before: ArrowUpToLine,
  split: Split,
  add: Plus,
  reset: RotateCcw,
  delete: X,
} as const;

const BUTTON =
  "inline-flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-button)] pr-1.5 pl-2 text-[11px] leading-none font-medium whitespace-nowrap text-white/75 hover:bg-white/[0.08] hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none aria-disabled:cursor-default aria-disabled:text-white/25 aria-disabled:hover:bg-transparent aria-disabled:hover:text-white/25 aria-disabled:active:scale-100";

/** Typed marks that hang below the line: lifted to sit mid-key. */
const HANGS = new Set(["]", "[", "/"]);

/**
 * One small keycap on the rail: the tray's, and the header's hints. A
 * hairline all round draws the key; the fill alone blurred into the rail.
 */
export function RailKey({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden="true"
      className="inline-flex size-4 items-center justify-center rounded-[var(--radius-cell)] bg-white/[0.08] font-sans text-[10px] leading-none font-medium text-white/80 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] group-hover/keys:text-white"
    >
      {HANGS.has(children) ? (
        <span className="-translate-y-[0.5px]">{children}</span>
      ) : (
        <KeyLegend className="size-2.5">{children}</KeyLegend>
      )}
    </kbd>
  );
}

/** A shortcut as keycaps, one per key: "⇧A" is Shift, then A. */
function Keys({ keys }: { keys: string }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 gap-[2px]">
      {[...keys].map((key, i) => (
        <RailKey key={i}>{key}</RailKey>
      ))}
    </span>
  );
}

export function CleanShotTray({
  number,
  actions,
}: {
  number: number;
  actions: readonly ShotTrayAction[];
}) {
  const button = (action: ShotTrayAction) => {
    const Icon = ICON[action.key];
    const inner = (
      <>
        <Icon
          className="size-3 shrink-0"
          strokeWidth={1.7}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate">{action.label}</span>
        {action.shortcut && !action.blocked ? (
          <Keys keys={action.shortcut} />
        ) : null}
      </>
    );
    if (action.blocked) {
      return (
        <ChromeTooltip key={action.key} label={action.blocked} side="top">
          <button
            type="button"
            data-shot-action={action.key}
            aria-disabled="true"
            aria-label={`${action.ariaLabel}. ${action.blocked}`}
            onClick={(event) => event.stopPropagation()}
            className={cn(BUTTON, "pr-2")}
          >
            {inner}
          </button>
        </ChromeTooltip>
      );
    }
    return (
      <button
        key={action.key}
        type="button"
        data-shot-action={action.key}
        aria-label={action.ariaLabel}
        onClick={(event) => {
          event.stopPropagation();
          action.run();
        }}
        className={cn(
          BUTTON,
          RAIL_PRESS,
          !action.shortcut && "pr-2",
          action.key === "delete" && "shrink-0 text-white/55",
        )}
      >
        {inner}
      </button>
    );
  };
  const left = actions.filter((action) => action.key !== "delete");
  const right = actions.filter((action) => action.key === "delete");
  return (
    <div
      data-shot-tray=""
      role="group"
      aria-label={`Shot ${number} actions`}
      onClick={(event) => event.stopPropagation()}
      className="flex h-9 min-w-0 flex-nowrap items-center gap-0.5 bg-white/[0.12] pr-2 pl-[26px] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_6%,transparent)]"
    >
      {left.map(button)}
      <span aria-hidden="true" className="min-w-0 flex-1" />
      {right.map(button)}
    </div>
  );
}
