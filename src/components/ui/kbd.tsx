"use client";

import {
  ArrowBigUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Command,
  CornerDownLeft,
  Delete,
  Option,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useWindowsKeys, windowsKeys } from "./key-names";

type KbdSize = "xs" | "sm" | "md";
type KbdVariant = "raised" | "flat" | "dark";

const SIZE_CLASSES: Record<KbdSize, string> = {
  xs: "min-w-[18px] h-[18px] px-[5px] text-[10px] rounded-[5px]",
  sm: "min-w-[16px] h-[16px] px-1 text-[10px] rounded-[3px]",
  md: "min-w-[24px] h-[24px] px-1.5 text-[11px] rounded-[5px]",
};

/**
 * `raised` is the help page's keycap — bordered, on the raised surface.
 * `flat` is the search palette's: no border, the subtle fill, muted ink, so a
 * row of them reads as hints rather than as buttons. Both here so the two
 * treatments sit side by side and stay deliberate; the palette used to keep
 * its own `<kbd>` and the two drifted without anyone deciding they should.
 * `dark` is the keycap on the film's and the court's dark surfaces.
 */
const VARIANT_CLASSES: Record<KbdVariant, string> = {
  raised:
    "bg-[var(--surface-raised)] border border-[var(--ink-200)] text-[var(--ink-700)]",
  flat: "bg-[var(--surface-subtle)] text-[var(--ink-500)]",
  dark: "border border-white/[0.12] bg-white/[0.08] text-white/80 shadow-none",
};

/** The keycap. A symbol (`⌘`, `←`) draws as its icon, in a square key. */
export function Kbd({
  children,
  size = "md",
  variant = "raised",
  mono = false,
  className,
}: {
  children: React.ReactNode;
  size?: KbdSize;
  variant?: KbdVariant;
  /** Prefix glyphs are machine values; the DS sets those in mono. */
  mono?: boolean;
  className?: string;
}) {
  const symbol = typeof children === "string" && children in KEY_SYMBOLS;
  return (
    <kbd
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        "leading-none font-medium",
        mono ? "font-mono" : "font-sans",
        "shadow-[var(--shadow-keycap)]",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        symbol && "px-0",
        className,
      )}
    >
      {symbol ? (
        <KeyLegend className={size === "md" ? "size-3" : "size-2.5"}>
          {children}
        </KeyLegend>
      ) : (
        children
      )}
    </kbd>
  );
}

/**
 * The keys whose legend is a symbol: its icon, and the key's name as spoken.
 * Inter has no glyph for most of them, so as text each came from a different
 * fallback font, at its own size and width.
 */
const KEY_SYMBOLS: Readonly<
  Record<string, { Icon: LucideIcon; name: string }>
> = {
  "↑": { Icon: ArrowUp, name: "up arrow" },
  "↓": { Icon: ArrowDown, name: "down arrow" },
  "←": { Icon: ArrowLeft, name: "left arrow" },
  "→": { Icon: ArrowRight, name: "right arrow" },
  "⇧": { Icon: ArrowBigUp, name: "shift" },
  "⌘": { Icon: Command, name: "command" },
  "⌥": { Icon: Option, name: "option" },
  "⌫": { Icon: Delete, name: "delete" },
  "↵": { Icon: CornerDownLeft, name: "enter" },
};

/**
 * One key's legend, for inside a chip: a symbol drawn as an icon, so all of
 * them share a size and a stroke; any other key as it is written.
 */
export function KeyLegend({
  children,
  className = "size-3",
}: {
  children: string;
  className?: string;
}) {
  const symbol = KEY_SYMBOLS[children];
  if (!symbol) return <>{children}</>;
  return (
    <>
      <symbol.Icon className={className} strokeWidth={1.75} aria-hidden />
      <span className="sr-only">{symbol.name}</span>
    </>
  );
}

/**
 * A shortcut's keys, a chip each: every one-symbol key is the same square,
 * and only a word (space, esc) is wider. Word keys are lowercase here, the
 * Windows names (`KeyNamesProvider`) among them.
 */
export function KeyChips({ keys }: { keys: readonly string[] }) {
  const windows = useWindowsKeys();
  const named = windows
    ? windowsKeys(keys).map((key) => (key.length > 1 ? key.toLowerCase() : key))
    : keys;
  return named.map((key) => (
    <Kbd key={key} className={key.length === 1 ? "w-6 px-0" : undefined}>
      {key}
    </Kbd>
  ));
}
