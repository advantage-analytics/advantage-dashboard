"use client";

import { Flag, Pencil } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type {
  LabelMark,
  LabelMarkCode,
  LabelMarks,
} from "@/lib/services/labels/marks";
import {
  HINT_ACTION_LABEL,
  MAKE_IT_NET_ACTION,
  hintLabel,
  lastCallAction,
  lastCallUnplacedHover,
  markHover,
  staleEndingAction,
  removeAfterLabel,
  REVIEW_ITEM_QUESTION,
} from "@/lib/services/labels/marks-copy";
import {
  drawsGhosts,
  endingContradiction,
  endingStale,
  hoverLine,
  lastBallNearNet,
  lastCallAnswer,
  lastLandingMissing,
  missingPointAdded,
  pointEndedEarly,
  placementMissing,
  approachPlacementMissing,
  returnInLandingOut,
  groundstrokeAtNet,
  pointRowMarkList,
  reviewChip,
  reviewFlag,
  reviewItemQuestion,
  secondServeAsFirst,
  firstServeAfterLet,
  hitBeforeServe,
  isStrokeDataCode,
  serveAfterServeIn,
  servesFromBothSides,
  withoutRepeatedLastCall,
  serveLandingHint,
  staleEndingPatch,
  stateHoverParts,
  strokeHintKey,
  type MarkState,
  type MarkTone,
  type ReviewItem,
} from "@/lib/services/labels/marks-state";
import {
  isLetServe,
  isMissedResult,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  isServeStroke,
} from "@/lib/services/labels/session";
import { shotsRemovedAfter } from "@/lib/services/labels/operations";
import {
  hintDismissKey,
  isSuggestionKey,
  pointEndedKey,
  volleyKey,
} from "@/lib/services/labels/suggestions";
import { cn } from "@/lib/utils";
import { STROKE_LABEL, type SideNames } from "./label-format";
import type { EditContext } from "./label-row-parts";

/**
 * The rail's marks: a point's review flag (`reviewFlag`, marks-state.ts) is
 * the one chip on its row (`MarkChip`) — amber when it is one to fix first,
 * grey when it is about the data. The open point's review step is asked in
 * the court panel (review-step.ts `reviewStep`). These components only draw:
 * `pointRowMarks` and `pointHints` decide what, with words and states from
 * marks-copy.ts and marks-state.ts.
 */

export interface MarkChipProps {
  /** The chip's words; null for the icon-only short form. */
  text: string | null;
  count: number;
  state: MarkState;
  /** Amber for one to fix first, grey for one worth a look. */
  tone?: MarkTone;
  /** The accessible name: a Radix tooltip renders nothing until it opens. */
  hover: string;
  /** The tooltip's first line: the chip's words, or a quiet mark's state. */
  name: string;
  /** The tooltip's second line; a line each for several items or marks. */
  detail?: string | readonly string[];
}

/**
 * One chip. Amber while its flag is open and one to fix first; grey,
 * filled, while it is only about the data (`tone`); a quiet outline, and no
 * words, once nothing on it is open. Under a 600px row (the nearest
 * `@container`) the words are not drawn and the chip is its icon, so the
 * point's two lines keep their room. Not a tab stop: a click on it is a click
 * on its row.
 */
export function MarkChip({
  text,
  count,
  state,
  tone = "score",
  hover,
  name,
  detail,
}: MarkChipProps) {
  const quiet = state !== "open";
  const words = quiet ? null : text;
  return (
    <ChromeTooltip
      label={name}
      detail={detail}
      side="top"
      wrap={detail !== undefined}
    >
      <span
        role="img"
        data-mark-chip=""
        data-mark-state={state}
        data-mark-tone={tone}
        data-mark-count={count}
        aria-label={hover}
        className={cn(
          "inline-flex h-[18px] shrink-0 items-center gap-[5px] rounded-full px-1.5 text-[10px] font-medium whitespace-nowrap",
          quiet
            ? "bg-transparent text-white/[0.38] shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-white)_14%,transparent)]"
            : tone === "data"
              ? "bg-white/[0.10] text-white/70"
              : "bg-[var(--rail-amber-wash)] text-[var(--rail-amber)]",
          words && "@min-[600px]:px-[7px]",
        )}
      >
        <Flag className="size-2.5" strokeWidth={1.8} aria-hidden="true" />
        {words ? (
          <span data-mark-text="" className="hidden @min-[600px]:inline">
            {words}
          </span>
        ) : null}
      </span>
    </ChromeTooltip>
  );
}

/** One answer a hint offers: a text action after its word. */
export interface PointHintAction {
  label: string;
  /** The answer's own key, where it has one besides the accept key. */
  shortcut?: string;
  run: () => void;
  /** The answer Y gives, where it is not simply the first. */
  likely?: boolean;
  /** What the answer does, when its word alone does not say. */
  says?: string;
}

/** One hint of the open point: its label, its sentence and its answers. */
export interface PointHint {
  code: LabelMarkCode;
  /** The hint's words — `hintLabel`. */
  label: string;
  /** Its hover sentence — `markHover`, with the players' names. */
  detail: string;
  /** Quiet words after the label, where there is room for them. */
  note?: string;
  /** The answers the hint offers, when the console can write them. */
  actions: readonly PointHintAction[];
  /**
   * The stroke the hint is about, when it is one: "Point ended here" sits
   * under the stroke that ended the point, "Second serve?" under its serve,
   * not on a line away from it. "Was the last ball in?" names none: the
   * court panel asks it as item 4 (`reviewStep`).
   */
  afterShotId?: string;
  /** The key Dismiss stores, for a hint the labeller can wave away. */
  dismissKey?: string;
}

/**
 * The blue "Changed by you" pencil. With `reset` it is the row's Reset as well:
 * a button the size of the glyph that only asks (the console opens the
 * confirm); a click on it is not a click on its row. Without `reset` it is the
 * plain indicator, with no tooltip. Either way it is 11px wide.
 */
export function PencilMark({
  reset,
}: {
  reset?: { label: string; onClick: () => void };
} = {}) {
  const glyph = (
    <Pencil
      className="size-[11px] text-[var(--blue)]"
      strokeWidth={2}
      aria-hidden="true"
    />
  );
  if (!reset) {
    return (
      <span
        role="img"
        data-pencil=""
        aria-label="Changed by you"
        className="inline-flex"
      >
        {glyph}
      </span>
    );
  }
  return (
    <ChromeTooltip label="Changed by you" detail="Click to reset" side="top">
      <button
        type="button"
        data-pencil=""
        data-reset-pencil=""
        data-cell=""
        aria-label={reset.label}
        onClick={(event) => {
          event.stopPropagation();
          reset.onClick();
        }}
        className="inline-flex shrink-0 cursor-pointer items-center rounded-[var(--radius-button)] transition-[color,background-color,scale] duration-200 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.96] active:duration-100 motion-reduce:active:scale-100 [&>svg]:transition-colors [&>svg]:duration-200 hover:[&>svg]:text-[var(--blue-hover)]"
      >
        {glyph}
      </button>
    </ChromeTooltip>
  );
}

// ── What a row shows ───────────────────────────────────────────────────────

export interface PointRowMarks {
  flag: MarkChipProps | null;
}

/** What a chip's hover says: its accessible name and the tooltip's lines. */
type ChipHover = Pick<MarkChipProps, "hover" | "name" | "detail">;

/** A hover's two parts, with the accessible name as `hoverLine` reads them. */
function chipHover(name: string, lines: readonly string[]): ChipHover {
  const detail =
    lines.length === 0 ? undefined : lines.length === 1 ? lines[0] : lines;
  return {
    hover: hoverLine({ name, detail: lines.length ? lines.join(" ") : null }),
    name,
    detail,
  };
}

/** `lines` with each said once, in order. */
const once = (lines: readonly string[]) => [...new Set(lines)];

/**
 * An item's open members' evidence lines (`markHover`), each said once. With
 * no landing on the last ball, "Was the last ball in?" says the vendor's call
 * alone (`lastCallUnplacedHover`): its own line reads the call against a
 * landing the well shows as empty.
 */
const openEvidence = (item: ReviewItem, names: SideNames) => {
  const open = item.members.filter((member) => member.state === "open");
  const unplaced = open.some(
    (member) => member.mark.code === "last_landing_missing",
  );
  return once(
    open.map(({ mark }) =>
      unplaced && mark.code === "last_call_overruled"
        ? lastCallUnplacedHover(mark.params.vendorCall)
        : markHover(mark, names),
    ),
  );
};

/**
 * What the point row draws of its review flag (`reviewFlag`, through
 * `reviewChip`), or null when the session has no marks. `point` is the row as
 * stored, ghosts and all; `sentence` is the point as the row reads it;
 * `points` lets a "Same side twice" question read settled once a point was
 * added between the two.
 *
 * The hover's name is the chip's words. One open item has its open members'
 * evidence under it, a line each; several name
 * the others, a line each. With nothing open, the members say what became of them
 * (`stateHoverParts`).
 */
export function pointRowMarks(
  point: LabelPoint,
  marks: LabelMarks | null | undefined,
  names: SideNames,
  sentence: string,
  points: readonly LabelPoint[],
): PointRowMarks | null {
  if (!marks) return null;
  const flag = reviewFlag(point, marks, points);
  const chip = flag ? reviewChip(flag) : null;
  if (!flag || !chip) return { flag: null };
  const { open, text, ...drawn } = chip;
  let hover: ChipHover;
  if (text !== null && open.length === 1) {
    const [item] = open;
    // "Are the serves right?" and "Right game and server?" are broad: with
    // one thing open, the hover leads with that thing instead.
    const asked = item.members.filter((member) => member.state === "open");
    const topic = item.id === 3 || item.id === 6;
    hover = chipHover(
      topic && asked.length === 1 ? hintLabel(asked[0].mark, names) : text,
      openEvidence(item, names),
    );
  } else if (text !== null) {
    hover = chipHover(
      text,
      open.slice(1).map((item) => `Also: ${reviewItemQuestion(item)}`),
    );
  } else {
    const pointAdded = missingPointAdded(point, marks.suggestions, points);
    const parts = flag.items.flatMap((item) =>
      item.members.map((member) =>
        stateHoverParts(member.mark, member.state, names, sentence, pointAdded),
      ),
    );
    const lines = once(parts.map(hoverLine));
    hover =
      lines.length === 1
        ? {
            hover: lines[0],
            name: parts[0].name,
            detail: parts[0].detail ?? undefined,
          }
        : chipHover(
            "Nothing left to check",
            once(
              parts.map((part) =>
                part.detail ? `${part.name} — ${part.detail}` : part.name,
              ),
            ),
          );
  }
  return { flag: { ...drawn, text, ...hover } };
}

/**
 * What a hint's answers write through. `onRemoveShotsAfter` drops the live
 * strokes after one of the point's shots — "Point ended here"'s "Remove N".
 */
export type HintEdit = Pick<
  EditContext,
  "onPatchPoint" | "onPatchShot" | "onRemoveShotsAfter" | "operations"
>;

/**
 * The open point's hints: the marks' own, then the six read off the rows —
 * "Point ended here", "Different ending?", "Second serve?", "No landing on
 * the last shot" and "Serve after a serve in play". Each carries its answers
 * when `edit` can write them (`hintActions`). Nothing without marks: a
 * session labelled blind reads none of these, and its ghosts are strokes,
 * which is why `ghosts` is true here.
 */
export function pointHints(
  point: LabelPoint,
  marks: LabelMarks | null | undefined,
  names: SideNames,
  edit?: HintEdit,
): PointHint[] {
  if (!marks) return [];
  const ghosts = drawsGhosts(marks);
  const live: (LabelMark | null)[] = [
    pointEndedEarly(point, ghosts),
    endingStale(point, ghosts),
    endingContradiction(point, ghosts),
    secondServeAsFirst(point, ghosts),
    firstServeAfterLet(point, ghosts),
    lastLandingMissing(point, ghosts),
    serveAfterServeIn(point, ghosts),
    hitBeforeServe(point, ghosts),
    servesFromBothSides(point, ghosts),
    serveLandingHint(point, ghosts, marks.contactSlips),
    placementMissing(point, ghosts),
    approachPlacementMissing(point, ghosts),
    returnInLandingOut(point, ghosts),
    groundstrokeAtNet(point, ghosts),
  ];
  const { hints: own, count } = pointRowMarkList(point, marks);
  // "Into the net?" off the landing, unless the derivation already asks it.
  if (![...own, ...count].some((mark) => mark.code === "net_by_trajectory")) {
    live.push(lastBallNearNet(point, ghosts));
  }
  // The ball the last-ball answers are written to.
  const lastBallId = liveShotsInOrder(point, ghosts)
    .filter((shot) => !isLetServe(shot))
    .at(-1)?.id;
  // "Was the last ball in?" is a counted mark; its answer is offered (in the
  // court panel's current item) until the labeller changes the last ball's
  // result.
  const lastCall = lastCallAnswer(point, count, ghosts);
  const hints = [
    ...count.filter((mark) => mark.code === "let_or_fault"),
    // Asked before the last ball's call: it is about whether that ball is one.
    // Only while that shot is still the last: once it is gone, the shot before
    // it is not in question.
    ...count.filter(
      (mark) =>
        mark.code === "last_shot_untracked" &&
        liveShotsInOrder(point, ghosts).at(-1)?.eventId === mark.params.eventId,
    ),
    ...(lastCall ? [lastCall.mark] : []),
    // "Net or out?" asks about the same last ball; with that answer offered
    // it is one question too many.
    // …and a locked game's "Was the last ball out?" is the same question.
    ...(lastCall
      ? withoutRepeatedLastCall(own, lastCall).filter(
          (mark) => mark.code !== "net_hit_contradicts_height",
        )
      : own),
    ...live.filter((mark): mark is LabelMark => mark !== null),
  ];
  // "Different ending?" sits under the last ball too, with its one answer —
  // unless that ball is already asked about: its call settles the ending.
  const lastBallAsked = hints.some((mark) =>
    LAST_BALL_QUESTIONS.has(mark.code),
  );
  return hints.flatMap((mark) => {
    // "Point ended here" is a suggestion: once dismissed it is not drawn.
    const ended =
      mark.code === "shot_after_point_end" ? mark.params.shotId : undefined;
    const key = strokeHintKey(mark);
    // A draft stroke has no id to store yet: no Dismiss until it lands.
    const actions = hintActions(
      mark,
      point,
      edit,
      lastCall?.shotId,
      lastBallId,
    );
    const afterShotId =
      ended ??
      (mark.code === "ending_stale"
        ? lastBallAsked
          ? undefined
          : lastBallId
        : hintShotId(mark, lastCall?.shotId, lastBallId));
    // Every hint drawn as a question (a row of its own: one with an answer,
    // or about one stroke) can be answered "no": Dismiss stores its code.
    const asked = actions.length > 0 || afterShotId !== undefined;
    const candidate = key ?? (asked ? hintDismissKey(mark.code) : undefined);
    const dismissKey =
      candidate && isSuggestionKey(candidate) ? candidate : undefined;
    if (dismissKey && point.dismissed.includes(dismissKey)) return [];
    return [
      {
        code: mark.code,
        // As the point's chip asks it, so its yes is the deletion.
        label:
          mark.code === "last_shot_untracked"
            ? REVIEW_ITEM_QUESTION[2]
            : hintLabel(mark, names),
        detail: markHover(mark, names),
        ...(mark.code === "let_or_fault"
          ? { note: `Served again ${mark.params.gap} s later` }
          : {}),
        actions,
        afterShotId,
        dismissKey,
      },
    ];
  });
}

/**
 * The stroke a hint asks about, for the hints that name one: its row sits
 * under that stroke in the well. The two last-ball questions sit under the
 * ball they would re-call, so "Yes, make it out" is one click on a point the
 * labeller opened themself — until 2026-11-11 they were asked only in the
 * court panel after a flag jump, and an opened point showed the chip with no
 * answer anywhere.
 */
function hintShotId(
  mark: LabelMark,
  lastCallShotId?: string,
  lastBallId?: string,
): string | undefined {
  switch (mark.code) {
    case "net_by_trajectory":
    case "last_shot_untracked":
      return lastBallId;
    case "last_call_overruled":
      return lastCallShotId;
    case "last_ball_against_game":
    case "let_or_fault":
      return mark.params.shotId;
    case "second_serve_as_first":
    case "first_serve_after_let":
    case "hit_before_serve":
    case "serve_after_serve_in":
    case "serves_from_both_sides":
    case "serve_in_landing_out":
    case "return_in_landing_out":
    case "placement_missing":
    case "groundstroke_at_net":
      return mark.params.shotId;
    default:
      return undefined;
  }
}

/** The hints that ask about the last ball's call. */
export const LAST_BALL_QUESTIONS: ReadonlySet<LabelMarkCode> = new Set([
  "last_call_overruled",
  "last_ball_against_game",
  "net_by_trajectory",
]);

/**
 * The hint the accept key answers: the one with an answer under the selected
 * stroke, else the first with an answer down the rally (one about no stroke
 * last). Null with none. The well marks that row with the key, so what Y will
 * do is always on screen.
 */
export function acceptedHint(
  hints: readonly PointHint[],
  point: Pick<LabelPoint, "shots">,
  selectedShotId: string | null,
): PointHint | null {
  // Only a hint drawn as a row: Y never does what is not on screen.
  const answerable = hints.filter(
    (hint) => hint.actions.length > 0 && hint.afterShotId !== undefined,
  );
  const selected = answerable.find(
    (hint) => selectedShotId !== null && hint.afterShotId === selectedShotId,
  );
  if (selected) return selected;
  const order = new Map(point.shots.map((shot, i) => [shot.id, i]));
  const at = (hint: PointHint) =>
    (hint.afterShotId === undefined
      ? undefined
      : order.get(hint.afterShotId)) ?? Infinity;
  return answerable.toSorted((a, b) => at(a) - at(b))[0] ?? null;
}

/**
 * The one hint the console's well draws, so a point asks one thing at a time:
 * the next takes its place once this one is answered. The selected stroke's
 * comes first, since the flag keys select the stroke they ask about; then one
 * with an answer, then the earliest in the rally, amber and grey alike. A grey
 * note with no answer waits for the point's missing-shot rows (`slotOpen`)
 * unless its stroke is selected. Y, ⇧Y and N answer exactly this row. Check match draws them
 * all and asks `acceptedHint`.
 */
export function shownHint(
  hints: readonly PointHint[],
  point: Pick<LabelPoint, "shots">,
  selectedShotId: string | null,
  slotOpen = false,
): PointHint | null {
  const order = new Map(
    point.shots
      .filter((shot) => shot.status !== "deleted")
      .map((shot, i) => [shot.id, i]),
  );
  const rank = (hint: PointHint): number[] => {
    const answers = hint.actions.length > 0;
    const selected = hint.afterShotId === selectedShotId;
    return [
      selected ? 0 : 1,
      answers ? 0 : 1,
      order.get(hint.afterShotId!) ?? 0,
    ];
  };
  return (
    hints
      .filter(
        (hint) =>
          hint.afterShotId !== undefined &&
          order.has(hint.afterShotId) &&
          !(
            slotOpen &&
            hint.afterShotId !== selectedShotId &&
            hint.actions.length === 0 &&
            isStrokeDataCode(hint.code)
          ),
      )
      .toSorted((a, b) => {
        const [x, y] = [rank(a), rank(b)];
        const at = x.findIndex((value, i) => value !== y[i]);
        return at === -1 ? 0 : x[at] - y[at];
      })[0] ?? null
  );
}

/**
 * Whether F and B answer the volley question: with its shot picked, or none.
 * With another shot picked they are that shot's own Forehand and Backhand.
 */
export function volleyKeysOn(
  hint: PointHint,
  pickedShotId: string | null,
): boolean {
  return (
    hint.code === "groundstroke_at_net" &&
    (pickedShotId === null || pickedShotId === hint.afterShotId)
  );
}

/** What F or B answers on `hint`, the one the keys are on. */
export function volleyKeyAction(
  hint: PointHint | null,
  key: string,
  pickedShotId: string | null,
): PointHint["actions"][number] | null {
  if (!hint || !volleyKeysOn(hint, pickedShotId)) return null;
  return hint.actions.find((a) => a.shortcut === key.toUpperCase()) ?? null;
}

/**
 * What L gives "Let or fault?": its Let, which joins the replay too. Null with
 * another serve selected (`selected`): L is that serve's then.
 */
export function letHintAction(
  hint: PointHint | null,
  selected: Pick<LabelShot, "id" | "stroke"> | null = null,
): PointHintAction | null {
  if (hint?.code !== "let_or_fault") return null;
  if (
    selected &&
    selected.id !== hint.afterShotId &&
    isServeStroke(selected.stroke)
  ) {
    return null;
  }
  return hint.actions.find((a) => a.shortcut === "L") ?? null;
}

/** The hint's other answer, which ⇧Y gives: "Fault" where Y is "Let". */
export function otherHintAction(hint: PointHint): PointHintAction | null {
  const first = firstHintAction(hint);
  return hint.actions.find((action) => action !== first) ?? null;
}

/**
 * The answer the accept key gives a hint: its yes — "Yes, remove N" under
 * "Did the point end here?", not the split its row draws before it. A split
 * is the answer only where it is the one offered.
 */
export function firstHintAction(hint: PointHint): PointHintAction | null {
  return (
    hint.actions.find((action) => action.likely) ?? hint.actions[0] ?? null
  );
}

/**
 * Whether waving the hint away is an answer to it, "No", rather than a
 * Dismiss. "Let or fault?" always is: the serve was good. So is "Volley?":
 * the ball bounced first.
 */
export function hintTakesNo(hint: PointHint): boolean {
  return (
    hint.code === "let_or_fault" ||
    hint.code === "groundstroke_at_net" ||
    hint.code === "last_shot_untracked"
  );
}

/**
 * A hint's answers, each only where the console has the write for it: the
 * derived ending as a point patch (the winner only when the rows settle one),
 * `{ stroke: "second_serve" }` on the serve, the strokes after the out ball
 * removed, and a split at the first stroke of the second point.
 */
function hintActions(
  mark: LabelMark,
  point: LabelPoint,
  edit: HintEdit | undefined,
  lastCallShotId?: string,
  lastBallId?: string,
): PointHintAction[] {
  if (!edit) return [];
  const { onPatchPoint, onPatchShot, onRemoveShotsAfter, operations } = edit;
  const splitAt = (label: string, shotId: string): PointHintAction[] =>
    operations
      ? [{ label, run: () => operations.onSplitPoint(point.id, shotId) }]
      : [];
  switch (mark.code) {
    case "ending_stale": {
      if (!onPatchPoint) return [];
      return [
        {
          label: staleEndingAction(mark.params.ending),
          run: () => onPatchPoint(point.id, staleEndingPatch(mark.params)),
        },
      ];
    }
    case "last_call_overruled": {
      if (!onPatchShot || !lastCallShotId) return [];
      const { vendorCall } = mark.params;
      return [
        {
          label: lastCallAction(vendorCall),
          // The vendor's call, chosen over the landing: the labeller's call
          // now, so it outranks the landing it equals the seed of.
          run: () =>
            onPatchShot(lastCallShotId, {
              result: vendorCall,
              result_called: true,
            }),
        },
      ];
    }
    case "net_by_trajectory": {
      if (!onPatchShot || !lastBallId) return [];
      return [
        {
          label: MAKE_IT_NET_ACTION,
          // The labeller's call, as the N key and the Result menu write it.
          run: () =>
            onPatchShot(lastBallId, { result: "net", result_called: true }),
        },
      ];
    }
    case "last_shot_untracked": {
      if (!onRemoveShotsAfter || !lastBallId) return [];
      const live = liveShotsInOrder(point, true);
      const before = live.at(-2);
      // Only the last shot goes: never a serve, nor the replay after a let.
      if (
        !before ||
        live.at(-1)?.id !== lastBallId ||
        isServeStroke(live.at(-1)?.stroke) ||
        shotsRemovedAfter(point.shots, before.id, true).length !== 1
      ) {
        return [];
      }
      return [
        {
          label: "Yes, delete it",
          run: () => onRemoveShotsAfter(point.id, before.id),
        },
      ];
    }
    case "let_or_fault": {
      if (!operations) return [];
      const answer = (call: "let" | "out") => () =>
        operations.onCombinePoints(point.id, "below", call);
      // The two never swap places; only the likely one takes Y.
      return [
        {
          label: "Let",
          shortcut: "L",
          likely: mark.params.likely === "let",
          says: "Marks this serve a let. The next serve joins this point.",
          run: answer("let"),
        },
        {
          label: "Fault",
          likely: mark.params.likely === "fault",
          says: "Marks this serve a fault. The next serve joins this point as the second serve.",
          run: answer("out"),
        },
      ];
    }
    case "last_ball_against_game": {
      if (!onPatchShot) return [];
      const { shotId, call } = mark.params;
      return [
        {
          label: lastCallAction(call),
          // The labeller's call: the ending and winner follow the write.
          run: () => onPatchShot(shotId, { result: call, result_called: true }),
        },
      ];
    }
    case "second_serve_as_first": {
      if (!onPatchShot) return [];
      const { shotId } = mark.params;
      return [
        {
          label: HINT_ACTION_LABEL.second_serve_as_first,
          run: () => onPatchShot(shotId, { stroke: "second_serve" }),
        },
      ];
    }
    case "first_serve_after_let": {
      if (!onPatchShot) return [];
      const { shotId } = mark.params;
      return [
        {
          label: HINT_ACTION_LABEL.first_serve_after_let,
          run: () => onPatchShot(shotId, { stroke: "first_serve" }),
        },
      ];
    }
    case "hit_before_serve": {
      if (!onRemoveShotsAfter) return [];
      const { shotId, strokes } = mark.params;
      return [
        {
          label: removeAfterLabel(strokes.length),
          // After a let or a fault, "after" stops at the next serve
          // (operations.ts `shotsRemovedAfter`): the replay stays.
          run: () => onRemoveShotsAfter(point.id, shotId),
        },
      ];
    }
    case "shot_after_point_end": {
      const { shotId, after } = mark.params;
      // Yes: the ball is out as stored, not only by its landing. Marking it
      // out takes the stroke after it in the same write (operations.ts
      // `deadBallsAfterMiss`) and settles the ending; one stored as a miss
      // already has only the stroke after it left to go.
      const stored = point.shots.find((shot) => shot.id === shotId)?.result;
      const marksOut = onPatchShot && !isMissedResult(stored);
      return [
        ...(onRemoveShotsAfter
          ? [
              {
                label: removeAfterLabel(after.length),
                run: () =>
                  marksOut
                    ? onPatchShot(shotId, {
                        result: "out",
                        result_called: true,
                      })
                    : onRemoveShotsAfter(point.id, shotId),
              },
            ]
          : []),
        // Split also answers the question for good: the strokes after go to
        // a new point, so nothing after this one is left to say it was seen.
        ...(operations
          ? [
              {
                label: HINT_ACTION_LABEL.shot_after_point_end,
                run: () => {
                  const key = pointEndedKey(shotId);
                  if (isSuggestionKey(key)) {
                    operations.onDismissSuggestion(point.id, key);
                  }
                  operations.onSplitPoint(point.id, after[0]);
                },
              },
            ]
          : []),
      ];
    }
    case "serve_after_serve_in":
    case "serves_from_both_sides":
      return splitAt(HINT_ACTION_LABEL[mark.code], mark.params.shotId);
    case "groundstroke_at_net": {
      if (!onPatchShot) return [];
      const { shotId, stroke } = mark.params;
      const answer = (side: "forehand" | "backhand"): PointHintAction => ({
        label: STROKE_LABEL[`${side}_volley`],
        shortcut: side === "forehand" ? "F" : "B",
        likely: side === stroke,
        run: () => {
          // Answered for good: retyping it back to a groundstroke after
          // watching the clip does not ask again. Stored first, so the first
          // undo takes back the stroke.
          const key = volleyKey(shotId);
          if (operations && isSuggestionKey(key)) {
            operations.onDismissSuggestion(point.id, key);
          }
          // The volley link follows the write (volley-link.ts).
          onPatchShot(shotId, { stroke: `${side}_volley` });
        },
      });
      // The two never swap places; Y takes the side the analysis read.
      return [answer("forehand"), answer("backhand")];
    }
    default:
      return [];
  }
}
