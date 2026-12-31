"use client";

import { Fragment, useCallback, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
  FloatMenuLabel,
  FloatMenuNote,
  type FloatMenuTone,
} from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";

export interface MenuOption<T extends string> {
  value: T;
  label: string;
  /** One line on what choosing it means. The reason this is not a native select. */
  description?: string;
  /**
   * The section this option sits under. Options are rendered in the order
   * given; each run of a new `group` opens with its quiet `FloatMenuLabel`
   * (sentence case, 11px ink-400 — never an eyebrow inside a menu) and a
   * hairline closes the run before it. The Round menu on a tournament's
   * score page is the caller: two dozen codes read as a wall until the draw
   * each belongs to is written over them. Ungrouped lists render as before.
   */
  group?: string;
  /**
   * A hairline above this row, inside its group and without a new heading:
   * the label console's serve-result menu sets its "Let" apart from the
   * result the landing gives.
   */
  divider?: boolean;
  /** The key that picks it, a keycap at the row's right edge. */
  shortcut?: string;
  /** The keycaps to print instead, a character each: keys pressed in turn. */
  keys?: string;
}

/**
 * The select. There is no other: a native `<select>` cannot carry a second
 * line per option, and its underline on a radiused box is how a hairline
 * came to curl at both ends. Built on `FloatMenu`, so a select and an action
 * menu on the same page are visibly one family.
 *
 * Three triggers. `underline` is a form field — full width, the caption's
 * hairline beneath, no radius. `pill` is the control beside a
 * `SettingsCardRow` label — 30px, bordered. Both turn their edge Signal Blue
 * while open. `text` is a value inside a table row — the words and a small
 * chevron, no border, a wash on hover and while open — for dense rows where
 * a boxed control would set the row's height.
 */
export function MenuSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  variant = "pill",
  note,
  disabled = false,
  className,
  width,
  placeholder,
  align,
  scroll = false,
  tone = "light",
  open: openProp,
  onOpenChange,
  invalid = false,
  container,
}: {
  /** Accessible name — the visible caption or row label sits beside it. */
  label: string;
  /**
   * `undefined` is a real, renderable state — an unanswered required field —
   * not a bug. It draws no row as chosen and shows `placeholder` in the
   * empty-field ink, rather than guessing an option or falling back to
   * printing the raw value. Callers that can pass `undefined` must supply
   * `placeholder`.
   */
  value: T | undefined;
  options: readonly MenuOption<T>[];
  onChange: (next: T) => void;
  variant?: "pill" | "underline" | "text";
  /** Sentence under a hairline at the menu's foot. */
  note?: string;
  disabled?: boolean;
  /** Extra trigger classes — a row control narrower than the default, say. */
  className?: string;
  /** Menu width. Defaults to the trigger's width for `underline`, 232px for `pill`. */
  width?: number | "trigger";
  /** Shown, in the empty-field ink, when `value` is unset. */
  placeholder?: string;
  /**
   * Opens toward the trigger's start edge instead of the variant's default.
   * A pill that leads a row of controls, rather than ending one, wants its
   * menu to open under itself and not back across the page.
   */
  align?: "start" | "end";
  /**
   * Caps the menu at 360px (or the room left in the viewport, whichever is
   * less) and scrolls the rest. For option lists a data set decides the
   * length of — a division's conferences run to forty — rather than a design.
   */
  scroll?: boolean;
  /**
   * The MENU's tone, handed straight to `FloatMenu`: `"dark"` for a select on
   * a black surface (the label console's rail in its dark tone), where a white
   * menu would be the brightest thing in the room. The trigger is not
   * touched — a dark surface styles its own through `className`. Default
   * `"light"`.
   */
  tone?: FloatMenuTone;
  /**
   * Controlled open state, for a caller that answers the menu being open
   * (the label console's shot row steps its actions aside). Absent, the
   * select keeps its own.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * A required answer someone tried to move past: the trigger's rule turns
   * form red (`--error`) until the menu opens, when focus blue takes over as
   * it does for any field. The caller prints the sentence under it.
   */
  invalid?: boolean;
  /** Where the menu mounts; see `FloatMenu`'s `container`. */
  container?: HTMLElement | null;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (openProp === undefined) setOwnOpen(next);
      onOpenChange?.(next);
    },
    [openProp, onOpenChange],
  );
  const current = options.find((option) => option.value === value);

  // A scrolling list opens on its chosen row, not its first. Radix focuses
  // the first row by default, which in a long list — a date of birth's
  // hundred-odd years, newest first — leaves the answer already given
  // scrolled out of sight. Short lists keep the default: the chosen row is
  // on screen anyway.
  //
  // The scroll waits for the list to overflow, checked once a frame: the
  // surface's height cap reads `--radix-popover-content-available-height`,
  // which Radix sets only once it has positioned the surface — asynchronously,
  // a frame or several later — so scrolled at mount the list has no cap yet,
  // nothing to scroll, and stays at the top. Waiting on the overflow itself
  // rather than a frame count holds on a slow device. It gives up after about
  // a second (a list that never overflows has nothing to scroll) or as soon
  // as the menu closes. Only the list scrolls — never the page behind it.
  const openOnChosen = useCallback((event: Event) => {
    const list = event.target as HTMLElement | null;
    const chosen = list?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!list || !chosen) return;
    event.preventDefault();
    chosen.focus({ preventScroll: true });
    let frames = 0;
    const centreWhenCapped = () => {
      if (!list.isConnected) return;
      if (list.scrollHeight <= list.clientHeight) {
        if (++frames < 60) requestAnimationFrame(centreWhenCapped);
        return;
      }
      const offset =
        chosen.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += offset - (list.clientHeight - chosen.offsetHeight) / 2;
    };
    requestAnimationFrame(centreWhenCapped);
  }, []);

  // One handler for every row rather than a closure per option per render;
  // the row passes its own value back.
  const pick = useCallback(
    (next: T) => {
      setOpen(false);
      if (next !== value) onChange(next);
    },
    // `value` may be `undefined`; `next !== value` is still exactly the
    // "did this actually change" check.
    [onChange, value, setOpen],
  );

  const trigger = (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      // The underline trigger is drawn as a field — a hairline in a row of
      // underline inputs — so it answers focus the way they do: the rule goes
      // 2px blue, and that is the only mark. The button ring on top of it was
      // a second one. `focus.css` honours this attribute on actionables for
      // exactly this case; the pill keeps its ring, since its border does not
      // change on focus and a box with no change would be a box with no mark.
      data-focus-ring={variant === "underline" ? "none" : undefined}
      className={cn(
        "flex cursor-pointer items-center justify-between gap-2 text-left transition-colors duration-[var(--duration-fast)]",
        "focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
        variant === "text"
          ? cn(
              "-mx-1.5 h-7 w-fit max-w-full shrink-0 justify-start gap-1 rounded-[var(--radius-cell)] px-1.5 text-[12px] text-[var(--ink-900)] hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)]",
              open && "bg-[var(--surface-subtle)]",
            )
          : variant === "underline"
            ? // 34px, the underline family's one height (`advField("underline")`,
              // `SettingsUnderlineInput`): this trigger sat at 32 and read as a
              // 2px mistake beside any underline input in the same row.
              "h-[34px] w-full rounded-none border-b bg-transparent text-[13px] text-[var(--ink-900)] focus-visible:border-b-2 focus-visible:border-[var(--blue)]"
            : "h-[30px] shrink-0 rounded-[var(--radius-button)] border bg-[var(--surface-card)] px-3 text-[12px] text-[var(--ink-900)] hover:bg-[var(--surface-subtle)]",
        variant !== "text" &&
          (open
            ? variant === "underline"
              ? "border-b-2 border-[var(--blue)]"
              : "border-[var(--blue)]"
            : invalid
              ? "border-[var(--error)]"
              : "border-[var(--border-field)]"),
        className,
      )}
    >
      <span className={cn("truncate", !current && "text-[var(--ink-400)]")}>
        {current ? current.label : (placeholder ?? value)}
      </span>
      <ChevronDown
        className="size-3 shrink-0 text-[var(--ink-500)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );

  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      label={label}
      tone={tone}
      container={container}
      onOpenAutoFocus={scroll ? openOnChosen : undefined}
      align={align ?? (variant === "underline" ? "start" : "end")}
      width={width ?? (variant === "underline" ? "trigger" : 232)}
      className={
        scroll
          ? "max-h-[min(360px,var(--radix-popover-content-available-height))] overflow-y-auto"
          : undefined
      }
    >
      {options.map((option, index) => {
        const previous = index > 0 ? options[index - 1].group : undefined;
        const opensGroup =
          option.group !== undefined && option.group !== previous;
        return (
          <Fragment key={option.value}>
            {(opensGroup || option.divider) && index > 0 ? (
              <FloatMenuDivider />
            ) : null}
            {opensGroup ? (
              <FloatMenuLabel>{option.group}</FloatMenuLabel>
            ) : null}
            <MenuSelectRow
              option={option}
              chosen={option.value === value}
              onPick={pick}
            />
          </Fragment>
        );
      })}
      {note ? <FloatMenuNote>{note}</FloatMenuNote> : null}
    </FloatMenu>
  );
}

/**
 * A row that knows its own value, so the parent needs one stable `onPick`
 * rather than a fresh arrow per option on every render.
 */
function MenuSelectRow<T extends string>({
  option,
  chosen,
  onPick,
}: {
  option: MenuOption<T>;
  chosen: boolean;
  onPick: (value: T) => void;
}) {
  const select = useCallback(
    () => onPick(option.value),
    [onPick, option.value],
  );
  return (
    <FloatMenuItem
      label={option.label}
      description={option.description}
      chosen={chosen}
      shortcut={option.shortcut}
      keys={option.keys}
      onSelect={select}
    />
  );
}
