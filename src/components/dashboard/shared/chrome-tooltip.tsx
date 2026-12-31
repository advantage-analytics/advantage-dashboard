"use client";

import { useWindowsKeys, windowsKeys } from "@/components/ui/key-names";
import {
  ArrowBigUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronUp,
  Command,
  CornerDownLeft,
  Option,
  type LucideIcon,
} from "lucide-react";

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

/**
 * Keys drawn as glyphs, each with the name a screen reader says instead.
 * The Unicode arrows sat low and thin beside the letters; lucide's sit on the
 * same centre line as a capital, so a combo reads as keys, not a squiggle.
 */
const KEY_GLYPHS: Record<string, { icon: LucideIcon; name: string }> = {
  "←": { icon: ArrowLeft, name: "Left arrow" },
  "→": { icon: ArrowRight, name: "Right arrow" },
  "↑": { icon: ArrowUp, name: "Up arrow" },
  "↓": { icon: ArrowDown, name: "Down arrow" },
  "⇧": { icon: ArrowBigUp, name: "Shift" },
  "⌘": { icon: Command, name: "Command" },
  "⌥": { icon: Option, name: "Option" },
  "⌃": { icon: ChevronUp, name: "Control" },
  "↵": { icon: CornerDownLeft, name: "Return" },
};

const MODIFIERS = new Set(["⇧", "⌘", "⌥", "⌃"]);

/**
 * One shortcut string → its keys. Words separated by spaces are keys already
 * (`Ctrl Shift O`); otherwise leading modifier glyphs come off one at a time
 * and whatever is left is the key (`⇧⌘Z` → ⇧ · ⌘ · Z, `Esc`, `space`, `]`).
 */
function shortcutKeys(shortcut: string): string[] {
  const trimmed = shortcut.trim();
  if (trimmed === "") return [];
  if (/\s/.test(trimmed)) return trimmed.split(/\s+/);
  const keys: string[] = [];
  let rest = trimmed;
  while (rest.length > 1 && MODIFIERS.has(rest[0])) {
    keys.push(rest[0]);
    rest = rest.slice(1);
  }
  keys.push(rest);
  return keys;
}

/**
 * A key per cap: a 16px chip, white at 10% on the tooltip's ink with a hairline
 * edge, so the keys read second to the label and never compete with it. Caps
 * sit 3px apart — one combo — and 10px from the label — a different thing.
 */
function ShortcutKeys({ shortcut }: { shortcut: string }) {
  const windows = useWindowsKeys();
  const written = shortcutKeys(shortcut);
  const keys = windows ? windowsKeys(written) : written;
  if (keys.length === 0) return null;
  return (
    <kbd className="flex items-center gap-[3px] font-sans">
      {keys.map((key, i) => {
        const glyph = KEY_GLYPHS[key];
        const Icon = glyph?.icon;
        return (
          <span
            key={i}
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-[var(--radius-cell)] bg-white/10 px-1 text-[10px] leading-none font-medium text-[var(--on-dark-strong)] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
          >
            {Icon ? (
              <>
                <Icon
                  className="h-[10px] w-[10px]"
                  strokeWidth={2.25}
                  aria-hidden="true"
                />
                <span className="sr-only">{glyph.name}</span>
              </>
            ) : (
              key
            )}
          </span>
        );
      })}
    </kbd>
  );
}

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
  /**
   * Sits beside the label, one keycap per key. Glyphs (← → ↑ ↓ ⇧ ⌘ ⌥ ⌃ ↵)
   * draw as icons; anything else is the key's own text.
   */
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  /** An open menu, or an expanded panel — the control already says its name. */
  hidden?: boolean;
  /**
   * The sentence wraps inside 260px instead of running on one line,
   * each line filled: balanced lines (the primitive's own `text-balance`)
   * leave the box as wide as its cap with a blank strip down the right. With a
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
              ? "block max-w-[260px] font-normal text-wrap whitespace-normal"
              : "flex items-center gap-2.5 whitespace-nowrap"
          }
        >
          {label}
          {shortcut && <ShortcutKeys shortcut={shortcut} />}
        </span>
        {lines.map((line, i) => (
          <span
            key={i}
            className={
              wrap
                ? "block max-w-[260px] text-[11px] leading-[15px] font-normal text-wrap whitespace-normal text-[var(--on-dark)]"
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
