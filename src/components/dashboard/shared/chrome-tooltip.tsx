"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";

/**
 * The dark label the shell's chrome answers hover with.
 *
 * One primitive for both edges — the collapsed rail's rows and the header
 * cluster's icon buttons — because a control that names itself one way on the
 * left and another way on the right reads as two systems. Float role, so it
 * carries the same shadow as menus and modals.
 *
 * The reveal is deliberate rather than instant: these label controls you can
 * already see, so the tooltip is the second half of the answer — the shortcut,
 * what the control covers, what is moving — not a puzzle to be solved by
 * hovering each one. Wrap a cluster in `TooltipProvider` to let neighbours
 * share the skip-delay timer, so only the first hover pays the delay.
 */

/** The system's reveal duration. */
export const CHROME_TOOLTIP_DELAY_MS = 400;

const SURFACE =
  "flex flex-col items-start gap-0.5 rounded-[var(--radius-dropdown)] border-0 bg-[var(--ink-900)] px-2.5 py-[7px] " +
  "text-[12px] font-medium text-white shadow-[var(--shadow-dropdown)]";

export function ChromeTooltip({
  label,
  detail,
  shortcut,
  side = "bottom",
  align = "center",
  sideOffset = 6,
  hidden = false,
  wrap = false,
  onEscapeKeyDown,
  children,
}: {
  label: string;
  /**
   * Second line, for controls whose name alone is not the whole story. An
   * array is one line each — a chip standing for several marks lists them.
   */
  detail?: string | readonly string[];
  /** Sits beside the label, in mono. */
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  /** An open menu, or an expanded panel — the control already says its name. */
  hidden?: boolean;
  /**
   * The sentence wraps inside 280px instead of running on one line. With a
   * `detail`, the sentence is the detail: the label stays a one-line name
   * (12px/500) and each detail line wraps under it. Without one, the label
   * itself is the sentence — the whole of a text the row had to cut.
   */
  wrap?: boolean;
  /**
   * Esc while this tooltip is open. An open tooltip is the topmost dismissable
   * layer, so Radix gives it Esc and the dialog under it never hears the key:
   * a dialog whose icon buttons carry tooltips passes its own Esc step here,
   * so Esc still closes the dialog when the pointer happens to rest on one.
   * The tooltip closes as well, as it always has.
   */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  children: React.ReactNode;
}) {
  const lines = (typeof detail === "string" ? [detail] : (detail ?? [])).filter(
    Boolean,
  );
  const labelWraps = wrap && lines.length === 0;
  // On a finger the tooltip opens on press-and-hold (the `Tooltip` primitive
  // does that). A hidden one is pinned shut instead, which also takes the
  // hold off the trigger: an expanded rail row says its own name, so a long
  // press there should neither open an invisible label nor swallow the tap.
  // With a mouse `open` stays undefined and `hidden` works as it always has.
  const coarse = useCoarsePointer();
  return (
    <Tooltip
      delayDuration={CHROME_TOOLTIP_DELAY_MS}
      open={coarse && hidden ? false : undefined}
    >
      {/* Focus opens it only when the keyboard moved there. A dialog focuses its
          first control as it opens, often its Close, and a tooltip over a
          button nobody reached for reads as a stuck label. That focus comes
          from outside the dialog; a Tab comes from inside it. */}
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          const dialog = event.currentTarget.closest(
            '[role="dialog"], [role="alertdialog"]',
          );
          const arrived =
            dialog !== null && !dialog.contains(event.relatedTarget);
          if (arrived || !event.currentTarget.matches(":focus-visible"))
            event.preventDefault();
        }}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        showArrow={false}
        hidden={hidden}
        onEscapeKeyDown={onEscapeKeyDown}
        className={SURFACE}
      >
        <span
          className={
            labelWraps
              ? "block max-w-[280px] font-normal whitespace-normal"
              : "flex items-center gap-2.5 whitespace-nowrap"
          }
        >
          {label}
          {shortcut && (
            <span className="font-mono text-[11px] font-normal text-[var(--on-dark)]">
              {shortcut}
            </span>
          )}
        </span>
        {lines.map((line, i) => (
          <span
            key={i}
            className={
              wrap
                ? "block max-w-[280px] text-[11px] font-normal whitespace-normal text-[var(--on-dark)]"
                : "text-[11px] font-normal whitespace-nowrap text-[var(--on-dark)]"
            }
          >
            {line}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
