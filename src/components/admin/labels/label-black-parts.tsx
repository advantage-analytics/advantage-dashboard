"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { KeyLegend } from "@/components/ui/kbd";
import { useWindowsKeys, windowsKeys } from "@/components/ui/key-names";
import { SCORE_MISMATCH_ANSWERS } from "@/lib/services/labels/marks-copy";
import { cn } from "@/lib/utils";
import { railAmber } from "./label-rail-tone";

/**
 * The pieces the rail's rows share: a text action, the dashed amber slot's
 * class and the rail's amber (`--rail-amber`, label-rail-tone.ts). Inside a
 * Tailwind class an ink has to be a whole literal so the class is generated;
 * those live in the class constants below.
 */

/** The key that takes a suggestion's answer, on the row and in the sheet. */
export const ACCEPT_KEY = "Y";

/**
 * The key that answers a question "No" in the film room, beside Y. The
 * console's N calls the selected shot into the net, so its rows never wear it.
 */
export const REFUSE_KEY = "N";

const KEY_CAP_TONE = {
  dark: "bg-white/[0.08] text-white/80 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] group-hover/keys:text-white",
  /** On the blue primary button, where the dark cap's ink would sink. */
  primary:
    "bg-white/20 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]",
} as const;

/** Typed marks that hang below the line: lifted to sit mid-key. */
const HANGS = new Set(["]", "[", "/"]);

/** Keys drawn as one word. */
const NAMED_KEYS: Record<string, string[]> = { "⇧": ["Shift"], esc: ["Esc"] };

/**
 * A shortcut as keycaps, one per key: "⇧A" is Shift, then A. The one chip of
 * the label console and Check match, so a key looks the same in both. A
 * hairline all round draws the key; the fill alone blurred into the rail.
 * Shift on its own is spelled out: with no letter after it, its arrow reads as
 * the up key. So is "esc": the key is one word, not three letters.
 */
export function KeyCaps({
  keys,
  tone = "dark",
  className,
}: {
  keys: string;
  tone?: keyof typeof KEY_CAP_TONE;
  className?: string;
}) {
  const windows = useWindowsKeys();
  const caps = NAMED_KEYS[keys] ?? [...keys];
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 gap-[2px]", className)}
    >
      {(windows ? windowsKeys(caps) : caps).map((key, i) => (
        <kbd
          key={i}
          className={cn(
            "inline-flex h-4 min-w-4 items-center justify-center rounded-[var(--radius-cell)] px-[3px] font-sans text-[10px] leading-none font-medium",
            KEY_CAP_TONE[tone],
          )}
        >
          {HANGS.has(key) ? (
            <span className="-translate-y-[0.5px]">{key}</span>
          ) : (
            <KeyLegend className="size-2.5">{key}</KeyLegend>
          )}
        </kbd>
      ))}
    </span>
  );
}

/**
 * The key on the answer Y takes: drawn on the one suggestion row the accept
 * key would answer, so what the key does is on screen before it is pressed.
 */
export function AcceptKeyChip({ letter = ACCEPT_KEY }: { letter?: string }) {
  return <KeyCaps keys={letter} className="ml-1.5" />;
}

/**
 * A rail control's pressed state: the button dips to 0.96 under the pointer,
 * 100ms in and 200ms back out. It stands in for `transition-colors` (one
 * `transition-property` per element) and names `scale` because that is the
 * property Tailwind's `scale-*` sets. Reduced motion drops the dip. Whole
 * literals: the classes are read off this string.
 */
export const RAIL_PRESS =
  "transition-[color,background-color,scale] duration-200 active:scale-[0.96] active:duration-100 motion-reduce:active:scale-100";

export const AMBER_SLOT_ICON_INK = railAmber(0.8);
export const AMBER_SUGGESTION_INK = railAmber(0.75);

/**
 * A text action's resting ink: amber for the slot's one answer, quiet for its
 * other answers, plain for Undo / Show / Hide, muted for a stroke's Delete in
 * its tray, full for the strip's stroke and spin. Every one goes to full
 * strength on hover.
 */
export type BlackTextActionInk = "amber" | "quiet" | "plain" | "muted" | "full";

const TEXT_ACTION_INK: Record<BlackTextActionInk, string> = {
  amber: "text-[var(--rail-amber)]",
  quiet: "text-white/50",
  plain: "text-white/70",
  muted: "text-white/55",
  full: "text-white",
};

/**
 * The faint yellow ground of a question, in the shot table and between the
 * points: Check match's own (`CleanQuestion`), with no frame round it.
 */
export const QUESTION_GROUND = "bg-[rgb(252,211,77)]/[0.08]";

/** An answer on a question's row: 22px to look at, the row's height to press. */
const ANSWER_CLASS =
  "relative inline-flex h-[22px] items-center rounded-[var(--radius-button)] px-1.5 leading-none before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-white/[0.1]";

/**
 * A text action in the rail. Its `onClick` is the caller's own, so a click that
 * must not reach the row under it stops propagation there, where a spec can see
 * it. With `icon`, an 11px glyph leads the words, 5px before them; with
 * `shrinks`, the button gives way in a crowded row and its words truncate.
 * With `pressed`, it is one half of a segmented pair (`aria-pressed`): the
 * pressed one takes the court panel's pressed wash (`bg-white/[0.16]`, full
 * ink), the other keeps its resting ink. With `answer`, it is one of a
 * question's answers, drawn as Check match draws them: white words, the
 * lesser ones (`quiet`, `muted`) fainter.
 */
export function BlackTextAction({
  ink,
  icon: Icon,
  shrinks = false,
  small = false,
  large = false,
  answer = false,
  pressed,
  children,
  ...props
}: {
  ink: BlackTextActionInk;
  icon?: LucideIcon;
  shrinks?: boolean;
  /** One of a segmented pair: whether it is the chosen one. */
  pressed?: boolean;
  /** 10px type and icon, for the shot tray's quieter actions. */
  small?: boolean;
  /** 13px type, for the court panel's review answers. */
  large?: boolean;
  /** One of a question's answers, on its yellow row. */
  answer?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "className">) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={pressed}
      className={cn(
        shrinks ? "min-w-0" : "shrink-0",
        Icon && "inline-flex items-center gap-[5px]",
        answer ? ANSWER_CLASS : "rounded-[var(--radius-button)] px-1",
        "cursor-pointer font-medium whitespace-nowrap hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        small ? "text-[10px]" : large ? "text-[13px]" : "text-[11px]",
        pressed
          ? "bg-white/[0.16] text-white"
          : answer
            ? ink === "amber" || ink === "plain"
              ? "text-white/85"
              : "text-white/60"
            : TEXT_ACTION_INK[ink],
        RAIL_PRESS,
        "aria-disabled:cursor-default aria-disabled:text-white/25 aria-disabled:hover:text-white/25 aria-disabled:active:scale-100",
      )}
    >
      {Icon ? (
        <>
          <Icon
            className={cn("shrink-0", small ? "size-[10px]" : "size-[11px]")}
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="min-w-0 truncate">{children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

/**
 * Undo, in the rail. It never reaches the row under it. With `count`, "Undo
 * N": one click puts that many rows back.
 */
export function BlackUndoButton({
  label,
  count,
  onClick,
}: {
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <BlackTextAction
      ink="plain"
      data-undo-delete=""
      data-undo-count={count}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {count === undefined ? "Undo" : `Undo ${count}`}
    </BlackTextAction>
  );
}

/**
 * The row a question between two points sits on: the shot questions' yellow
 * ground from edge to edge, a glyph on the number track, then the question,
 * its reason beside it on the one line, and the answers at the right. The
 * game slots draw it through `gameSlot`; the suggested point keeps its own
 * markup and shares these classes.
 */
export const BLACK_SLOT = `grid h-[36px] grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-[10px] pr-2 pl-[14px] text-[11px] ${QUESTION_GROUND}`;

/** The slot's words: the reason gives way first, and hovering either says it whole. */
export const SLOT_WORDS = "flex min-w-0 items-baseline gap-2 pr-2";
export const SLOT_TITLE = "max-w-full shrink-0 truncate font-medium";
export const SLOT_REASON = "min-w-0 truncate text-[10px] text-white/50";

/** "Players switch on 1 point" — a tooltip detail of a move or a pull. */
export function playersSwitchDetail(count: number): string {
  return count === 1
    ? "Players switch on 1 point"
    : `Players switch on ${count} points`;
}

/**
 * "Video ends early": the answer of a row that says points are missing when
 * the recording stops before them. A plain function, as `gameSlot` is.
 */
export function endsEarlyAnswer(
  onVideoEndsEarly: () => void,
  ink: "amber" | "quiet",
) {
  const { label, description } = SCORE_MISMATCH_ANSWERS.endsEarly;
  return (
    <BlackTextAction
      answer
      ink={ink}
      data-video-ends-early=""
      aria-label={`${label}: ${description}`}
      onClick={(event) => {
        event.stopPropagation();
        onVideoEndsEarly();
      }}
    >
      {label}
    </BlackTextAction>
  );
}

/**
 * A game slot's markup (the one that runs over, the one that ends short, the
 * locked one that does not add up): the
 * yellow row with a glyph, a title beside its reason and the one answer at the
 * right, whose tooltip carries `details` when there are any. `row` names it
 * (`data-row`, and its `data-{row}-title` / `-detail` / `-actions` hooks);
 * `anchor` is the `data-{row}` value and `rootData` any further root hooks.
 *
 * A plain function, not a component: the specs read each slot by walking its
 * element tree, which stops at a component boundary.
 */
export function gameSlot({
  icon: Icon,
  row,
  anchor,
  rootData,
  title,
  reason,
  action,
  actionLabel,
  details,
}: {
  icon: LucideIcon;
  row:
    | "game-overflow"
    | "game-underflow"
    | "game-imbalance"
    | "tiebreak-fold"
    | "tiebreak-serve"
    | "game-serve-repeat"
    | "court-end-swap"
    | "set-score"
    | "start-score-prompt";
  anchor: string;
  rootData?: Record<string, string>;
  title: string;
  reason: string;
  /** The answer's button; null draws no actions column. */
  action: ReactNode | null;
  /** The button's words, for its tooltip. */
  actionLabel: string;
  details: readonly string[];
}) {
  return (
    <div
      data-row={row}
      {...{ [`data-${row}`]: anchor }}
      {...rootData}
      className={BLACK_SLOT}
    >
      <Icon
        className="size-[11px]"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={2}
        aria-hidden="true"
      />
      <ChromeTooltip label={reason} side="top" wrap>
        <span className={SLOT_WORDS}>
          <span
            {...{ [`data-${row}-title`]: "" }}
            className={SLOT_TITLE}
            style={{ color: AMBER_SUGGESTION_INK }}
          >
            {title}
          </span>
          <span {...{ [`data-${row}-detail`]: "" }} className={SLOT_REASON}>
            {reason}
          </span>
        </span>
      </ChromeTooltip>
      {action ? (
        <span
          {...{ [`data-${row}-actions`]: "" }}
          className="flex shrink-0 items-center justify-end"
        >
          {details.length > 0 ? (
            <ChromeTooltip
              label={actionLabel}
              detail={details.join(" · ")}
              side="top"
              align="end"
              wrap
            >
              {action}
            </ChromeTooltip>
          ) : (
            action
          )}
        </span>
      ) : null}
    </div>
  );
}
