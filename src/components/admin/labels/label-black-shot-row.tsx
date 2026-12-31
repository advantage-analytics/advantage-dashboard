"use client";

import { Fragment, useState } from "react";
import {
  ArrowUpToLine,
  Check,
  CornerDownRight,
  EyeOff,
  Plus,
  RotateCcw,
  Split,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { shotRowRevealDelay } from "@/components/dashboard/matches/match-detail/film/film-shots";
import { controlName } from "@/lib/ui/control-name";
import { cn } from "@/lib/utils";
import { SHOT_GLIDER } from "./shot-row-motion";
import {
  isLiveShot,
  isGhostShot,
  isLetServe,
  isServeStroke,
  isWithdrawnAdd,
  liveShotsInOrder,
  type LabelErrorKind,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
  isNonPointEnding,
} from "@/lib/services/labels/session";
import {
  labelShotValues,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import type { LabelMarks, LabelSuggestion } from "@/lib/services/labels/marks";
import {
  contactMissingOn,
  hoverLine,
  isStrokeDataCode,
  landingMissingOn,
  placementAskedShots,
} from "@/lib/services/labels/marks-state";
import {
  ADD_SHOT_AT_START,
  isLabelDeleteReason,
  planAddedShot,
} from "@/lib/services/labels/operations";
import { canSplitAtShot } from "@/lib/services/labels/point-split";
import { canResetShot } from "@/lib/services/labels/reset";
import {
  deriveShotResult,
  landingMiss,
  playedOnResult,
} from "@/lib/services/labels/shot-derived";
import {
  landingGapMetres,
  landingLink,
  landingTakesContact,
  withFilledLanding,
} from "@/lib/services/labels/volley-link";
import type { LabelShotResult } from "@/lib/services/labels/seed";
import {
  doubleFaultAt,
  suggestionState,
} from "@/lib/services/labels/suggestions";
import { missingShotAt } from "@/lib/services/labels/review-target";
import {
  AcceptKeyChip,
  ACCEPT_KEY,
  REFUSE_KEY,
  QUESTION_GROUND,
  AMBER_SUGGESTION_INK,
  RAIL_PRESS,
  BlackTextAction,
  BlackUndoButton,
  KeyCaps,
} from "./label-black-parts";
import {
  PencilMark,
  firstHintAction,
  hintTakesNo,
  otherHintAction,
  pointHints,
  shownHint,
  type PointHint,
} from "./label-black-mark";
import {
  directionWords,
  PLACE_LABEL,
  type UnplacedEnd,
  unplacedWords,
} from "./shot-position-words";
import {
  EditableCell,
  SelectEditor,
  TextEditor,
  type SelectOption,
} from "./label-cells";
import {
  DELETE_REASON_LABEL,
  RESULT_LABEL,
  STROKE_LABEL,
  formatFileTime,
  isFault,
  parseFileTime,
  sideOptions,
  placementLabel,
  spinLabel,
} from "./label-format";
import { railInk, type RailTone } from "./label-rail-tone";
import {
  allows,
  sideLabel,
  type EditContext,
  type LabelRowOperations,
  type RailAction,
} from "./label-row-parts";
import {
  missingChoice,
  serveIsDue,
  spinChoices,
  strokeChoices,
  type MissingChoice,
} from "./shot-choices";
import {
  ERROR_KIND_CHOICES,
  errorKindShotId,
  hasEarlierServe,
  nextErrorKind,
} from "./stroke-keys";

/**
 * The rail's strokes: the open point's shots in a recessed well, each edited in
 * place with a single-field write. No header row. A row says the ball's
 * direction, never its coordinates: those are the court panel's. An ink set by
 * style is `railInk(alpha)` (label-rail-tone.ts), never a literal white.
 */

/**
 * The well's one set of tracks: number · time · player · stroke · spin ·
 * direction · result. Every row kind (stroke, ghost, suggestion, Add shot) is
 * laid on `SHOT_TRACKS`, so columns line up by construction and ghost or
 * suggestion text spans tracks.
 *
 * The word tracks are fractions with floors, not `minmax(min, Npx)`: the rail
 * resizes 520–880 and fixed maxima left all the slack in the last track. Floors
 * + gaps + padding (`SHOT_FLOORS_PX` + `SHOT_GAPS_PX` + `SHOT_PADDING_PX`) fit
 * in 520, so nothing passes the edge at the narrowest.
 *
 * The result's floor leaves room for the pencil tail (`SHOT_TAIL_PX`, set once
 * on the well as `--shot-tail`).
 */
/** The result cell's tail, of which the pencil takes 11px. */
export const SHOT_TAIL_PX = 33;
/** What the result track adds around the tail: the cell's 3px gap and 2px. */
export const SHOT_TAIL_AIR_PX = 5;

// The time's floor holds a match past the hour whole: "1:02:03.4" is nine
// 6px mono figures.
export const SHOT_FLOORS_PX = [
  22,
  56,
  48,
  80,
  56,
  104,
  SHOT_TAIL_PX + SHOT_TAIL_AIR_PX,
] as const;
/** The 6 gaps between 7 tracks, at `gap-x-2`. */
export const SHOT_GAPS_PX = 6 * 8;
/** `px-[14px]`, both sides. */
export const SHOT_PADDING_PX = 2 * 14;

// A literal: Tailwind only emits a class it can read whole in the source, so
// the two numbers (`SHOT_TAIL_PX`, `SHOT_TAIL_AIR_PX`) are written out here.
export const SHOT_TRACKS =
  "grid-cols-[22px_minmax(56px,0.3fr)_minmax(48px,0.6fr)_minmax(80px,0.8fr)_minmax(56px,0.6fr)_minmax(104px,1fr)_minmax(calc(var(--shot-tail,33px)_+_5px),0.35fr)]";

// `text-[11px] leading-[14px]`: every cell's own line box is the size of its
// text, so a value centres on the row instead of hanging from a 16px strut.
const ROW_BOX =
  "relative grid items-center gap-x-2 h-[34px] px-[14px] text-[11px] leading-[14px]";

/** A well row's grid. */
const ROW_GRID = `${SHOT_TRACKS} ${ROW_BOX}`;

/** A stroke before the two an error is judged on, while it is asked about. */
const EARLIER_SHOT =
  "[&>*:not([data-select-quiet])]:opacity-40 [&>[data-select-quiet]>*]:opacity-40 [&>*]:transition-opacity [&>[data-select-quiet]>*]:transition-opacity [&:focus-within>*:not([data-select-quiet])]:opacity-100 [&:focus-within>[data-select-quiet]>*]:opacity-100 [&:hover>*:not([data-select-quiet])]:opacity-100 [&:hover>[data-select-quiet]>*]:opacity-100";

/** Adds a stroke. */
const ADD_KEY = "A";

const WELL_STYLE = {
  "--shot-tail": `${SHOT_TAIL_PX}px`,
} as React.CSSProperties;

/**
 * The end of a stroke the labeller still has to place, the hit first, as the
 * court opens on it. Null when both are placed or called unclear, and for a
 * landing a missed or let serve can go without.
 */
export function unplacedEnd(shot: LabelShot): UnplacedEnd | null {
  if (contactMissingOn(shot)) return "hit";
  if (isFault(shot) || isLetServe(shot)) return null;
  return landingMissingOn(shot) ? "landing" : null;
}

// ── The rally arriving ───────────────────────────────────────────────────

/**
 * Same classes as the Video tab's `ShotWell` (film/point-list.tsx):
 * `film-shot-well-open` unfolds the well, rows arrive on `film-shot-row-in` via
 * `shotRowRevealDelay`. `order` is the row's 1-based place in the well (stagger
 * only); undefined means no arrival. Rows are keyed by stroke id, so edits and
 * clock ticks replay nothing.
 */
function rowArrival(order: number | undefined): {
  className: string | undefined;
  style: React.CSSProperties | undefined;
} {
  if (order === undefined) return { className: undefined, style: undefined };
  return {
    className: "film-shot-row-in",
    style: { animationDelay: `${shotRowRevealDelay(order)}ms` },
  };
}

/**
 * The rally has arrived: mark the well on the element (no state). From here a
 * row that mounts in it is an edit, and globals.css (`[data-well-settled]`)
 * takes the stagger and the rise off it; only a tombstone still rises in.
 */
function settleWell(well: HTMLElement) {
  well.dataset.wellSettled = "";
}

/** Settled when the LAST row's arrival ends — or, reduced, the well's fade. */
export function settleWellOnArrival(
  event: React.AnimationEvent<HTMLDivElement>,
) {
  const well = event.currentTarget;
  if (event.animationName === "film-shot-well-fade") {
    if (event.target === well) settleWell(well);
    return;
  }
  if (event.animationName !== "film-shot-row-in") return;
  if (event.target === well.firstElementChild?.lastElementChild) {
    settleWell(well);
  }
}

/** Reaching into the well ends the arrival: nothing holds a row from a click. */
export function settleWellOnReach(event: React.SyntheticEvent<HTMLDivElement>) {
  settleWell(event.currentTarget);
}

const EMPTY_INK = railInk(0.25);
/** Times, and a faulted serve's stroke and numbers. */
const QUIET_INK = railInk(0.45);
/** The stroke word and the numbers. */
const VALUE_INK = railInk(0.72);
const REASON_INK = railInk(0.5);
const GONE_INK = railInk(0.32);

/** Whether a site-removed stroke is drawn as a ghost: only with marks. */
export function drawsGhosts(marks: LabelMarks | null | undefined): boolean {
  return marks !== null && marks !== undefined;
}

/**
 * The open point's strokes, inside the point row's `data-shots-for` wrapper.
 * Strokes are numbered 1…n among the live ones: a tombstone takes no number,
 * nor does a ghost while it is drawn as one (`drawsGhosts`). The hint line
 * (`PointHintLine`) is the first row, but for a hint about one stroke
 * ("Point ended here"), which sits under that stroke; a suggested stroke
 * (`openShotSuggestions`) is a yellow row after the stroke it would follow,
 * with no number.
 */
export function BlackShotsWell({
  point,
  edit,
  marks = null,
  playingShotId = null,
  animate = true,
  inline: inlineBlock = null,
}: {
  point: LabelPoint;
  edit: EditContext;
  /**
   * The console's inline review block (`ReviewInlineBlock`), drawn under the
   * row of `afterShotId` — after that stroke's hint and suggestion rows — or
   * at the well's end when null or not one of this point's strokes.
   */
  inline?: {
    afterShotId: string | null;
    node: React.ReactNode;
    /** A note and not a question: drawn only when the well asks nothing. */
    note?: boolean;
  } | null;
  /** Animate the well's opening. Off for the point open on page load. */
  animate?: boolean;
  /** The session's marks; null draws no hint line, slot or ghost. */
  marks?: LabelMarks | null;
  /** The stroke the film is on, when it is one of this point's. */
  playingShotId?: string | null;
}) {
  const { operations } = edit;
  const pointNumber = point.pointIndex + 1;
  const ghosts = drawsGhosts(marks);
  const suggested = openShotSuggestions(point, marks);
  const rows: React.ReactNode[] = [];
  let n = 0;
  // The next row's place in the well, for the stagger; none when the well
  // does not animate.
  const arrive = () => (animate ? rows.length + 1 : undefined);
  // The point's hints. One about a stroke is a yellow row under it;
  // the rest are asked one at a time in the court panel. Nothing leads
  // the well: a line above the first stroke read as part of the point's
  // header, and its answers as words rather than buttons. Their answers write
  // through the console only where it can write at all.
  const hints = pointHints(
    point,
    marks,
    edit.names,
    edit.editable ? edit : undefined,
  );
  const live = new Set(
    point.shots.filter((s) => s.status !== "deleted").map((s) => s.id),
  );
  // One thing asked at a time (`shownHint`), wearing the keys that answer it.
  // The slot a flag jump armed is that one thing while it is armed.
  const armed = suggested.some(
    (s) => s.afterShotId === edit.armedSlotAfterShotId,
  );
  const shown = armed
    ? null
    : shownHint(hints, point, edit.selectedShotId, suggested.length > 0);
  // Where A adds, so the "Missing shot?" it fills wears it (label-console.tsx
  // `addShotKey`): after the selected stroke; with none, in the gap asked
  // about; else at the end. The row wears A alone, never Y: adding a shot has
  // its own key (the user, 2026-12-27).
  const picked =
    edit.selectedShotId !== null && live.has(edit.selectedShotId)
      ? edit.selectedShotId
      : null;
  // The one gap Y fills and N dismisses while no other question takes them:
  // the slot a flag jump armed, else the console's own pick.
  const asked = armed
    ? edit.armedSlotAfterShotId
    : marks
      ? (missingShotAt(point, marks, edit.selectedShotId)?.afterShotId ?? null)
      : null;
  const addsAfter = picked ?? asked;
  const hintLineAfter = (shotId: string) => {
    if (!shown || shown.afterShotId !== shotId) return;
    rows.push(
      <BlackEndedSuggestion
        key={`hint-${shown.code}-${shotId}`}
        hint={shown}
        point={point}
        edit={edit}
        arrive={arrive()}
        accepted={edit.editable}
        asks={hintTakesNo(shown)}
        refuseKey
        otherKey
      />,
    );
  };
  // The strokes that went as dead balls after the point, at the end of the
  // rally: from each of them, Undo puts back every one to the end at once.
  const runStart = deadBallRunStart(point.shots);
  const inline =
    inlineBlock?.note && (armed || shown !== null) ? null : inlineBlock;
  // The review block's row: the stroke it is about, else the well's end.
  const inlineAfter =
    inline && point.shots.some((shot) => shot.id === inline.afterShotId)
      ? inline.afterShotId
      : null;
  const inlineRow = inline ? (
    <Fragment key="review-inline">{inline.node}</Fragment>
  ) : null;
  // A double fault with strokes after it: a "Point over" line above the first
  // of them, and each a step quieter. They stay rows — the labeller deletes
  // them — but ask for no missing shot (`suggestionState`). "After" is rally
  // order (`liveShotsInOrder`, as `doubleFaultAt` reads it), not the order
  // the rows are stored in, so an untimed stroke is judged where it plays.
  const inOrder = liveShotsInOrder(point, ghosts);
  const placementAsked = placementAskedShots(point, ghosts);
  const overAt = doubleFaultAt(inOrder, point.ending);
  const pastEnd = new Set(
    overAt === null ? [] : inOrder.slice(overAt + 1).map((shot) => shot.id),
  );
  const nextOf = new Map(inOrder.map((shot, i) => [shot.id, inOrder[i + 1]]));
  // The rail numbers rows as they are stored, which an untimed stroke can set
  // apart from rally order.
  const numberOf = new Map(
    point.shots
      .filter((shot) => isLiveShot(shot, ghosts))
      .map((shot, i) => [shot.id, i + 1]),
  );
  let overDrawn = false;
  // While the errors are being stepped through, the rally before the last two
  // strokes steps back, like the other points: the shot before the miss is
  // what decides it, and the ones before stay there to look up at.
  const askedAt = edit.errorWalking
    ? inOrder.findIndex((shot) => shot.id === edit.errorAskedShotId)
    : -1;
  const earlier = new Set(
    inOrder.slice(0, Math.max(0, askedAt - 1)).map((shot) => shot.id),
  );
  for (const [i, shot] of point.shots.entries()) {
    // A stroke the labeller added and then deleted leaves no row.
    if (isWithdrawnAdd(shot)) continue;
    if (shot.status === "deleted") {
      const run =
        i >= runStart && point.shots.length - i >= 2
          ? { pointId: point.id, ids: point.shots.slice(i).map((s) => s.id) }
          : undefined;
      rows.push(
        <BlackDeletedShot
          key={shot.id}
          shot={shot}
          edit={edit}
          run={run}
          arrive={arrive()}
        />,
      );
      continue;
    }
    if (ghosts && isGhostShot(shot)) {
      rows.push(
        <BlackGhostShot
          key={shot.id}
          shot={shot}
          edit={edit}
          arrive={arrive()}
        />,
      );
    } else {
      n += 1;
      const next = nextOf.get(shot.id);
      if (pastEnd.has(shot.id) && !overDrawn) {
        overDrawn = true;
        rows.push(<PointOverLine key="point-over" arrive={arrive()} />);
      }
      rows.push(
        <BlackShotRow
          key={shot.id}
          shot={shot}
          next={next ?? null}
          nextNumber={next ? numberOf.get(next.id) : undefined}
          number={n}
          point={point}
          pointNumber={pointNumber}
          edit={edit}
          playing={shot.id === playingShotId}
          placementAsked={placementAsked.has(shot.id)}
          pastEnd={pastEnd.has(shot.id)}
          earlier={earlier.has(shot.id)}
          serveDue={serveIsDue(point, shot.id, ghosts)}
          earlierServe={hasEarlierServe(point, shot.id, ghosts)}
          arrive={arrive()}
        />,
      );
    }
    // The rows drawn so far: the inline note joins the selected stroke's
    // block only when nothing has come between them (below).
    const afterRow = rows.length;
    if (live.has(shot.id)) hintLineAfter(shot.id);
    for (const suggestion of suggested) {
      if (suggestion.afterShotId !== shot.id) continue;
      rows.push(
        <BlackSuggestedShot
          key={suggestion.key}
          suggestion={suggestion}
          point={point}
          edit={edit}
          arrive={arrive()}
          addKey={suggestion.afterShotId === addsAfter}
          refuseKey={suggestion.afterShotId === asked && !shown}
        />,
      );
    }
    if (inlineAfter !== null && inlineAfter === shot.id && inline) {
      // Right under the selected stroke and its tray, with no hint or
      // suggestion row between: the note takes the row's wash, so the three
      // read as one block. Anything between, and a wash would only band. A
      // question has its own ground.
      rows.push(
        inline.note &&
          shot.id === edit.selectedShotId &&
          rows.length === afterRow ? (
          <div
            key="review-inline"
            data-review-inline-wash=""
            className="bg-white/[0.12]"
          >
            {inline.node}
          </div>
        ) : (
          inlineRow
        ),
      );
    }
  }
  if (inlineRow && inlineAfter === null) rows.push(inlineRow);
  const addArrival = rowArrival(arrive());
  return (
    <div
      data-shots-well={point.id}
      data-well-animate={animate ? "" : undefined}
      className={animate ? "film-shot-well-open" : undefined}
      style={WELL_STYLE}
      onAnimationEnd={animate ? settleWellOnArrival : undefined}
      onPointerDownCapture={animate ? settleWellOnReach : undefined}
      onKeyDownCapture={animate ? settleWellOnReach : undefined}
    >
      <div className="relative isolate flex min-h-0 flex-col overflow-hidden bg-white/[0.035] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_6%,transparent),inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_6%,transparent)]">
        {/* The selected row's wash while it travels (shot-row-motion.ts). */}
        <span
          {...{ [SHOT_GLIDER]: "" }}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-px origin-top bg-white/[0.12] opacity-0"
        />
        {rows}
        {/* Only a point with no shots needs a button here: any other shot is
            added from a row's tray, or with A (the user, 2026-12-24). */}
        {live.size === 0 &&
        edit.editable &&
        operations &&
        allows(edit, "addShot") ? (
          <button
            type="button"
            data-add-shot=""
            aria-keyshortcuts={ADD_KEY}
            onClick={() => operations.onAddShot(point.id, null)}
            style={addArrival.style}
            // The row's own tracks, so the plus sits under the numbers and
            // the words under the times, at any rail width.
            className={cn(
              ROW_GRID,
              addArrival.className,
              "w-full cursor-pointer text-left text-[11px] font-medium text-white/70 transition-colors duration-200 hover:bg-white/[0.06] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            )}
          >
            <Plus
              className="size-2.5"
              style={{ color: QUIET_INK }}
              strokeWidth={2}
              aria-hidden="true"
            />
            <span className="col-[2/-1] flex min-w-0 items-center">
              Add shot
              <AcceptKeyChip letter={ADD_KEY} />
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Point over · double fault": the line above the first stroke after a double
 * fault's second serve, starting where the rows' words start (44px), a
 * hairline running out to the right. Quiet: it explains the dimmed rows
 * under it and asks nothing.
 */
function PointOverLine({ arrive }: { arrive?: number }) {
  const arrival = rowArrival(arrive);
  return (
    <div
      data-point-over=""
      style={arrival.style}
      className={cn(
        arrival.className,
        "flex h-[26px] items-center gap-2 pr-[14px] pl-[44px] text-[11px] text-white/45",
      )}
    >
      <span className="shrink-0">Point over · double fault</span>
      <span aria-hidden="true" className="h-px flex-1 bg-white/[0.08]" />
    </div>
  );
}

/**
 * The row a pointer is pressing on: its cell takes focus before the click
 * lands, and that focus is the click's selection, seek and all — so the
 * click after it finds the row selected and makes no second one. One press
 * at a time, so one id; a focus or click spends it.
 */
let pressedShotId: string | null = null;

/**
 * One stroke: number · time · hitter · stroke · spin · derived direction and
 * result · blue pencil when changed or added.
 *
 * Time, Player, Stroke and Spin are `EditableCell`s. Where the ball was hit and
 * landed is placed on the court panel; until it is, the direction's cell names
 * the end to place, which is the one the court opens on (`unplacedEnd`). The row carries no hover actions: its requests (Split
 * point here, Add shot after, Reset, Delete) sit in a tray (`ShotTray`)
 * drawn right under the row while it is selected, where the console can
 * write, and each runs at once. On the point's last live stroke, while the point ended in an
 * error (`errorKindShotId`), the tray also carries the error toggle, which
 * writes the point's `error_kind` at once. While the rail asks about that
 * stroke (`errorAskedShotId`) the question stands in the tray's place.
 *
 * LIT (selected, or the stroke the film is on) washes the row; a FAULT is a
 * step quieter.
 */
export function BlackShotRow({
  shot,
  next = null,
  nextNumber,
  number,
  point,
  pointNumber,
  edit,
  playing = false,
  placementAsked = true,
  pastEnd = false,
  earlier = false,
  serveDue = false,
  earlierServe = false,
  arrive,
  resultMenuOpen = false,
}: {
  shot: LabelShot;
  /**
   * The point's next live stroke in rally order, or null for its last: a
   * stroke it played reads In when no result is stored (`playedOnResult`).
   */
  next?: LabelShot | null;
  /** The rail's number for `next`; by default the row after this one. */
  nextNumber?: number;
  number: number;
  arrive?: number;
  /**
   * A gap here is asked for now; false in the middle of a rally, or behind an
   * amber question, drawn quiet.
   */
  placementAsked?: boolean;
  /** After a double fault (`PointOverLine`): the row a step quieter. */
  pastEnd?: boolean;
  /** Before the two strokes the rail asks forced or unforced about. */
  earlier?: boolean;
  /** No serve has gone in before it (`serveIsDue`): its strip offers serves. */
  serveDue?: boolean;
  /** A serve comes before it (`hasEarlierServe`): what S makes it. */
  earlierServe?: boolean;
  /**
   * The Result menu's state when the row first draws: false but for a
   * spec, which cannot reach a menu's open state any other way.
   */
  resultMenuOpen?: boolean;
  /**
   * The stroke's point, for "Split point here", its ending (nothing on a double
   * fault is filled In) and the error toggle. Absent, neither the split nor
   * the toggle is offered.
   */
  point?: Pick<
    LabelPoint,
    "id" | "status" | "shots" | "winner" | "ending" | "endedBy" | "errorKind"
  >;
  /** The point's number, for the labels its controls are read by. */
  pointNumber: number;
  edit: EditContext;
  playing?: boolean;
}) {
  const { names, editable, onSelectShot, onPatchShot } = edit;
  const tone = edit.tone ?? "dark";
  const operations = editable ? edit.operations : undefined;
  const selected = shot.id === edit.selectedShotId;
  // One lit row: the film plays into a stroke from just before it, so picking
  // one while paused lit the row above it as well.
  const lit = selected || (playing && edit.selectedShotId === null);
  const fault = isFault(shot);
  const changed = shot.status === "edited" || shot.status === "added";
  // A click on the row already selected (the one a flag jump landed on) is
  // the labeller taking it over: review mode ends, the selection stays.
  // A click seeks the film to the stroke; a focus the keyboard moved here
  // (Tab into a cell) selects it and leaves the film where it is.
  const select = (seek: boolean) => {
    if (!selected) {
      if (seek) onSelectShot?.(shot.id);
      else onSelectShot?.(shot.id, undefined, { seek: false });
    } else edit.onExitReview?.();
  };
  const clickRow = () => {
    pressedShotId = null;
    select(true);
  };
  // The time cell is where a stroke's time is set, often from the frame the
  // film stands on: reaching for it selects the row and leaves the film there.
  const clickTime = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    pressedShotId = null;
    select(false);
  };
  const focusRow = () => {
    const pressed = pressedShotId === shot.id;
    pressedShotId = null;
    select(pressed);
  };
  const patch = (value: LabelShotPatch) => onPatchShot?.(shot.id, value);
  const cell = { editable, rowSelected: selected };
  /** A value cell, editable only where the rail allows that field. */
  const field = (action: RailAction) => ({
    ...cell,
    editable: editable && allows(edit, action),
  });
  const selectField = (action: RailAction) => ({
    ...field(action),
    menu: tone,
  });
  const time =
    shot.videoTime !== null
      ? formatFileTime(shot.videoTime, edit.fileOffset)
      : null;
  // The landing the next air stroke gives it (volley-link.ts), drawn and read
  // for placement. Its result stays the stored one: a filled landing calls
  // nothing.
  const landed = withFilledLanding(shot, next);
  const link = landingLink(shot, next);
  const linkedNumber = nextNumber ?? number + 1;
  const gap = link === "apart" && next ? landingGapMetres(shot, next) : null;
  // Inside Out / Inside In when the stroke came from its other wing's half.
  const direction = placementLabel(landed, edit.hands);
  const unplaced = field("positions").editable ? unplacedEnd(landed) : null;
  const resultMenu = shotResultMenu(
    shot,
    landingTakesContact(shot, next, false) ? linkedNumber : null,
  );
  // An empty result the next stroke settles: it played the ball, so In.
  const result = playedOnResult(shot, next, point?.ending);
  /** The words' ink, a step down on a fault. */
  const words = fault ? "text-white/35" : "text-white/50";
  const arrival = rowArrival(arrive);
  // The tray: only under the selected row, and only where the console writes.
  // The question takes its place while it is asked; the keys go on working.
  const trayActions =
    selected && operations && edit.errorAskedShotId !== shot.id
      ? shotTrayActions({
          shot,
          number,
          point,
          pointNumber,
          operations,
        }).filter((action) => allows(edit, TRAY_ACTION_PERMISSION[action.key]))
      : null;
  // Its stroke or spin still to give: the strip offers those first.
  const missing =
    trayActions && missingChoice(shot, { serveDue, earlierServe });
  const choice: ShotTrayChoice | null =
    missing && onPatchShot && allows(edit, missing.field)
      ? {
          ...missing,
          pick: (value) =>
            patch(
              missing.field === "stroke"
                ? strokeChangePatch(shot, value as LabelShotPatch["stroke"])
                : { spin: value as LabelShotPatch["spin"] },
            ),
        }
      : null;
  // Forced or unforced: on the stroke that ended the point in an error alone.
  const onPatchPoint = edit.onPatchPoint;
  const errorKind: ShotTrayErrorKind | null =
    trayActions &&
    point &&
    onPatchPoint &&
    allows(edit, "errorKind") &&
    errorKindShotId(point) === shot.id
      ? {
          kind: point.errorKind,
          toggle: () =>
            onPatchPoint(point.id, {
              error_kind: nextErrorKind(point.errorKind),
            }),
        }
      : null;
  return (
    <>
      {/* Selecting is a pointer convenience; the keyboard selects by focusing
          any cell in the row, which bubbles here and selects without a seek.
          A press's own focus is the click's selection (`pressedShotId`). */}
      <div
        data-row="shot"
        data-shot-id={shot.id}
        {...controlName("label_rail_shot_row")}
        data-selected={selected ? "" : undefined}
        data-playing={playing ? "true" : undefined}
        data-fault={fault ? "" : undefined}
        data-past-end={pastEnd ? "" : undefined}
        data-earlier={earlier ? "" : undefined}
        onPointerDown={(event?: { target: EventTarget | null }) => {
          // A press on the time cell is not a seeking press (`clickTime`).
          const quiet = (event?.target as Element | null)?.closest?.(
            "[data-select-quiet]",
          );
          pressedShotId = quiet ? null : shot.id;
        }}
        onClick={clickRow}
        onFocus={focusRow}
        style={arrival.style}
        className={cn(
          ROW_GRID,
          arrival.className,
          "group/row @container transition-colors duration-200",
          lit
            ? "bg-white/[0.12]"
            : editable && "cursor-pointer hover:bg-white/[0.06]",
          // Dimmed on its cells, not the row, so the arrival and the focus
          // ring keep their own opacity; lit, it reads at full strength.
          pastEnd && !lit && "*:opacity-45",
          // As far back as the other points, and up again on reach. The time
          // sits in a `contents` span, which takes no opacity of its own.
          earlier && !lit && EARLIER_SHOT,
          // A let or a non-point counts for nothing, so its shots step back
          // with its row. The one in use reads in full.
          point &&
            isNonPointEnding(point.ending) &&
            !lit &&
            !pastEnd &&
            !earlier &&
            "[&:focus-within>*]:opacity-100 [&:hover>*]:opacity-100 [&>*]:opacity-50 [&>*]:transition-opacity",
        )}
      >
        <span data-shot-number="" className="flex h-[22px] items-center">
          <span
            className={cn(
              "mono tabular text-[10px]",
              lit ? "text-white/80" : "text-white/35",
            )}
          >
            {number}
            {playing ? <span className="sr-only">, playing</span> : null}
          </span>
        </span>
        <span data-select-quiet="" className="contents" onClick={clickTime}>
          <EditableCell
            {...field("time")}
            label={`Shot ${number} time`}
            valueText={time ?? "Not set"}
            textClassName={TEXT_AFFORDANCE}
            display={
              time ? (
                <span
                  className="mono tabular text-[10px]"
                  style={{ color: QUIET_INK }}
                >
                  {time}
                </span>
              ) : (
                <Dash label="Not set" />
              )
            }
            editor={
              <TextEditor
                label={`Shot ${number} time`}
                text={time ?? ""}
                draftKey={shot.id}
                parse={(text) => parseFileTime(text, edit.fileOffset)}
                onCommit={(value) =>
                  patch({ video_time: value as number | null })
                }
                quiet
              />
            }
          />
        </span>
        <BlackSelectCell
          {...selectField("hitter")}
          label={`Shot ${number} player`}
          value={shot.hitter}
          text={sideLabel(shot.hitter, names)}
          options={sideOptions(names)}
          className={cn("text-[11px]", words)}
          onChange={(value) => patch({ hitter: value as LabelSide | null })}
        />
        <BlackSelectCell
          {...selectField("stroke")}
          label={`Shot ${number} stroke`}
          value={shot.stroke}
          text={shot.stroke ? STROKE_LABEL[shot.stroke] : null}
          options={strokeChoices(shot, earlierServe)}
          className={cn("text-[11px] font-medium", lit && "text-white")}
          style={lit ? undefined : { color: fault ? QUIET_INK : VALUE_INK }}
          onChange={(value) =>
            patch(strokeChangePatch(shot, value as LabelShotPatch["stroke"]))
          }
        />
        <BlackSelectCell
          {...selectField("spin")}
          label={`Shot ${number} spin`}
          value={shot.spin}
          text={spinLabel(shot.stroke, shot.spin)}
          options={spinChoices(shot.stroke)}
          className={cn("text-[11px]", words)}
          onChange={(value) => patch({ spin: value as LabelShotPatch["spin"] })}
        />
        <span
          data-calculated="placement"
          className="flex min-w-0 text-[11px]"
          style={{ color: fault ? QUIET_INK : VALUE_INK }}
        >
          {unplaced ? (
            <ChromeTooltip {...unplacedWords(unplaced, landed)} side="top" wrap>
              <span
                data-unplaced={unplaced}
                className={cn(
                  "min-w-0 truncate",
                  // "Shot placement" is a grey question: it waits as they do.
                  // One nothing asks for stays quiet.
                  !placementAsked
                    ? "text-white/45"
                    : "text-[var(--rail-amber)]",
                )}
              >
                {PLACE_LABEL[unplaced]}
              </span>
            </ChromeTooltip>
          ) : direction ? (
            <ChromeTooltip
              {...directionWords(direction, landed, {
                filledFrom: link === "filled" ? linkedNumber : null,
                apart:
                  gap === null ? null : { shot: linkedNumber, metres: gap },
              })}
              side="top"
              wrap
            >
              <span className="min-w-0 truncate">{direction}</span>
            </ChromeTooltip>
          ) : (
            <Dash label="No direction" />
          )}
        </span>
        {/* The word, then a fixed right-aligned slot for the pencil: the word
          truncates before the pencil is touched. The gap between them is
          3px; at 4 the pencil's last pixel was clipped. Any typed stroke's
          word is its Result select (`shotResultMenu`). */}
        <span
          data-calculated={resultMenu ? undefined : "result"}
          data-result-menu={resultMenu ? "" : undefined}
          className={cn(
            "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-[3px] overflow-hidden text-[11px] whitespace-nowrap",
            resultMenu && RESULT_REACH,
            words,
          )}
        >
          {resultMenu ? (
            <ResultCell
              {...selectField("result")}
              label={`Shot ${number} result`}
              value={result}
              options={resultMenu.options}
              initialOpen={resultMenuOpen}
              onChange={(value) =>
                patch(shotResultPatch(value, resultMenu.derived))
              }
            />
          ) : (
            <span className="min-w-0 truncate">
              {result ? RESULT_LABEL[result] : <Dash label="No result" />}
            </span>
          )}
          {changed ? (
            <span
              data-shot-marks=""
              className="inline-flex shrink-0 items-center gap-1 justify-self-end"
            >
              {/* The pencil is the row's Reset too, when there is one to
                offer — the same ask as the tray's Reset shot. */}
              <PencilMark
                reset={
                  operations && canResetShot(shot)
                    ? {
                        label: `Reset shot ${number}`,
                        onClick: () =>
                          operations.onAskResetShot(
                            shot.id,
                            number,
                            pointNumber,
                          ),
                      }
                    : undefined
                }
              />
            </span>
          ) : null}
        </span>
      </div>
      {trayActions && (trayActions.length > 0 || errorKind) ? (
        <ShotTray
          number={number}
          actions={trayActions}
          choice={choice}
          errorKind={errorKind}
        />
      ) : null}
    </>
  );
}

/**
 * Where the rally's trailing run of dead-ball tombstones (`dead_ball_after_point`,
 * or `dead_ball_after_fault` behind a double fault) starts: the index of its
 * first row, or `shots.length` when the last row is anything else. A
 * tombstone with another reason, or a live row, ends it.
 */
export function deadBallRunStart(shots: readonly LabelShot[]): number {
  let start = shots.length;
  while (
    start > 0 &&
    shots[start - 1].status === "deleted" &&
    (shots[start - 1].deleteReason === "dead_ball_after_point" ||
      shots[start - 1].deleteReason === "dead_ball_after_fault")
  ) {
    start -= 1;
  }
  return start;
}

/**
 * A deleted stroke: one quiet line (a dash, "Deleted shot", its time and why it
 * went) with Undo on a track of its own, so the words truncate first. In a
 * `run` — this row and every one after it went as dead balls after the point
 * (`deadBallRunStart`) — Undo reads "Undo N" and puts the whole run back in
 * one call (`onRestoreShots`), where the console can take one; a run of one
 * is the plain Undo.
 */
export function BlackDeletedShot({
  shot,
  edit,
  run,
  arrive,
}: {
  shot: LabelShot;
  edit: EditContext;
  /** The run from this row to the end of the rally, two or more rows. */
  run?: { pointId: string; ids: readonly string[] };
  /** Its place in the well; a tombstone also rises (`label-row-arrive`). */
  arrive?: number;
}) {
  const arrival = rowArrival(arrive);
  const { operations, onRestoreShots } = edit;
  const time =
    shot.videoTime !== null
      ? formatFileTime(shot.videoTime, edit.fileOffset)
      : null;
  const reason = isLabelDeleteReason(shot.deleteReason)
    ? DELETE_REASON_LABEL[shot.deleteReason]
    : null;
  const facts = [time, reason].filter(Boolean).join(" · ");
  const batch =
    run && run.ids.length >= 2 && onRestoreShots
      ? { ...run, restore: onRestoreShots }
      : null;
  return (
    <div
      data-row="deleted-shot"
      data-tombstone-id={shot.id}
      data-well-tombstone=""
      style={arrival.style}
      className={cn(
        "grid h-[30px] grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-2 px-[14px]",
        arrival.className,
        arrival.className && "label-row-arrive",
      )}
    >
      <span
        aria-hidden="true"
        className="mono text-[10px]"
        style={{ color: EMPTY_INK }}
      >
        –
      </span>
      <span className="min-w-0 truncate text-[11px] text-white/45">
        Deleted shot
        {facts ? <span className="text-white/35"> · {facts}</span> : null}
      </span>
      {batch ? (
        <BlackUndoButton
          label={`Undo delete of the ${batch.ids.length} shots after the point`}
          count={batch.ids.length}
          onClick={() => batch.restore(batch.pointId, [...batch.ids])}
        />
      ) : operations ? (
        <BlackUndoButton
          label={time ? `Undo delete shot at ${time}` : "Undo delete shot"}
          onClick={() => operations.onRestoreShot(shot.id)}
        />
      ) : null}
    </div>
  );
}

/**
 * A ghost row's reason spans the direction and result tracks, and truncates
 * where they are narrow.
 */
const GHOST_TAIL = "col-[6/-1]";

/**
 * The affordance on an editable cell's text while it is text: a cursor, and
 * class-coloured words stepping up to white. No border and no ground: those are
 * the field's.
 */
const TEXT_AFFORDANCE =
  "cursor-pointer transition-colors duration-200 hover:text-white";

/**
 * A ghost: a stroke the site removed before the transcript was built, neither
 * restored nor deleted by the labeller. At rest it is one quiet line that
 * says which stroke, with Show and Undo, which writes
 * `site_removal_restored_at`; it takes no shot number and the rally count
 * skips it. Shown (`openGhostIds`), the stroke comes back faint under it.
 */
export function BlackGhostShot({
  shot,
  edit,
  arrive,
}: {
  shot: LabelShot;
  edit: EditContext;
  /** The line's place in the well (`rowArrival`); its shown row shares it. */
  arrive?: number;
}) {
  const arrival = rowArrival(arrive);
  const { names, operations, onToggleGhost } = edit;
  const open = edit.openGhostIds?.has(shot.id) ?? false;
  const rowId = `label-ghost-${shot.id}`;
  const time =
    shot.videoTime !== null
      ? formatFileTime(shot.videoTime, edit.fileOffset)
      : null;
  const hitter = sideLabel(shot.hitter, names);
  // Who hit what and when, to find it on the film without opening it. The end
  // of the sentence gives way first where the rail is narrow.
  const stroke = shot.stroke ? STROKE_LABEL[shot.stroke].toLowerCase() : "shot";
  const words = `1 shot removed: ${hitter ? `${hitter} ${stroke}` : stroke}${
    time ? ` at ${time}` : ""
  }, after the fault`;
  return (
    <>
      <div
        data-row="ghost-shot"
        data-shot-ghost={shot.id}
        className={cn(
          "flex h-[26px] items-center gap-[7px] pr-[14px] pl-[44px] text-[11px]",
          arrival.className,
        )}
        style={{ color: QUIET_INK, ...arrival.style }}
      >
        <WandSparkles
          className="size-[11px] shrink-0"
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{words}</span>
        {onToggleGhost ? (
          <BlackTextAction
            ink="plain"
            data-ghost-toggle=""
            aria-expanded={open}
            aria-controls={open ? rowId : undefined}
            aria-label={`${open ? "Hide" : "Show"} the removed shot${time ? ` at ${time}` : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleGhost(shot.id);
            }}
          >
            {open ? "Hide" : "Show"}
          </BlackTextAction>
        ) : null}
        {operations ? (
          <BlackUndoButton
            label={`Put back the removed shot${time ? ` at ${time}` : ""}`}
            onClick={() => operations.onRestoreSiteRemoval(shot.id)}
          />
        ) : null}
      </div>
      {open ? (
        <div
          id={rowId}
          data-row="ghost-shot-row"
          data-shot-ghost-row={shot.id}
          style={arrival.style}
          className={cn(ROW_GRID, arrival.className, "bg-white/[0.03]")}
        >
          <span
            aria-hidden="true"
            className="mono text-[10px]"
            style={{ color: EMPTY_INK }}
          >
            –
          </span>
          <Gone label="Not set" className="mono tabular text-[10px]">
            {time}
          </Gone>
          <Gone label="Not set" className="text-[11px]">
            {hitter}
          </Gone>
          <Gone label="Not set" className="text-[11px] font-medium">
            {shot.stroke ? STROKE_LABEL[shot.stroke] : null}
          </Gone>
          <Gone label="Not set" className="text-[11px]">
            {spinLabel(shot.stroke, shot.spin)}
          </Gone>
          <span
            data-ghost-reason=""
            className={cn(GHOST_TAIL, "min-w-0 truncate text-[11px]")}
            style={{ color: REASON_INK }}
          >
            Hit after the fault
          </span>
        </div>
      ) : null}
    </>
  );
}

type ShotSuggestion = Extract<LabelSuggestion, { kind: "missing_shot" }>;

/** The point's stroke suggestions still open (`suggestionState`). */
function openShotSuggestions(
  point: LabelPoint,
  marks: LabelMarks | null | undefined,
): ShotSuggestion[] {
  if (!marks) return [];
  return marks.suggestions.filter(
    (s): s is ShotSuggestion =>
      s.kind === "missing_shot" &&
      s.pointId === point.id &&
      suggestionState(s, point) === "open",
  );
}

/**
 * A suggested stroke: two strokes in a row by one player, so the other's is
 * probably missing between them. Asked as the table's other questions are
 * (`BlackEndedSuggestion`): the arrow, the words, then its answers, on the
 * same faint yellow ground, and a step shorter than a shot: nothing is there
 * yet. Its time and player are what "Add" will write (`planAddedShot`); when
 * that rule refuses there is no row.
 */
function BlackSuggestedShot({
  suggestion,
  point,
  edit,
  arrive,
  addKey,
  refuseKey,
}: {
  suggestion: ShotSuggestion;
  point: LabelPoint;
  edit: EditContext;
  arrive?: number;
  /** A adds the shot here: the button wears it. */
  addKey: boolean;
  /** N dismisses this one: its No wears it. */
  refuseKey: boolean;
}) {
  const arrival = rowArrival(arrive);
  const plan = planAddedShot(point, suggestion.afterShotId);
  if ("error" in plan) return null;
  const operations = edit.editable ? edit.operations : undefined;
  const seconds = plan.write.video_time ?? suggestion.videoTime;
  const time =
    seconds !== null ? formatFileTime(seconds, edit.fileOffset) : null;
  const name = sideLabel(plan.write.hitter ?? suggestion.hitter, edit.names);
  const words = name
    ? `A shot by ${name} is probably missing here`
    : "A shot is probably missing here";
  const where = time ? ` at ${time}` : "";
  // A flag jump landed on this slot: Y adds it.
  const armed = edit.armedSlotAfterShotId === suggestion.afterShotId;
  return (
    <div
      data-row="suggested-shot"
      data-shot-suggestion={suggestion.key}
      data-slot-armed={armed ? "" : undefined}
      style={arrival.style}
      className={cn(
        "flex h-[28px] min-w-0 cursor-default items-center pr-2 pl-[14px] text-[10px] leading-[13px] font-medium",
        QUESTION_GROUND,
        arrival.className,
      )}
    >
      <CornerDownRight
        className="mr-5 size-[10px] shrink-0"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={1.6}
        aria-hidden="true"
      />
      <ChromeTooltip label={words} side="top" wrap>
        <span
          data-suggestion-text=""
          className="mr-auto min-w-0 truncate pr-3"
          style={{ color: AMBER_SUGGESTION_INK }}
        >
          {name ? `Missing shot by ${name}?` : "Missing shot?"}
        </span>
      </ChromeTooltip>
      {operations ? (
        <span
          data-suggestion-actions=""
          className="flex shrink-0 items-center gap-1"
        >
          <BlackTextAction
            answer
            small
            ink="plain"
            data-suggestion-add=""
            aria-label={
              name
                ? `Add the missing shot by ${name}${where}`
                : `Add the missing shot${where}`
            }
            onClick={(event) => {
              event.stopPropagation();
              operations.onAddShot(point.id, suggestion.afterShotId);
            }}
          >
            Add
            {addKey ? <AcceptKeyChip letter={ADD_KEY} /> : null}
          </BlackTextAction>
          <BlackTextAction
            answer
            small
            ink="muted"
            data-suggestion-dismiss=""
            aria-label={`No missing shot${where}`}
            onClick={(event) => {
              event.stopPropagation();
              operations.onDismissSuggestion(point.id, suggestion.key);
            }}
          >
            No
            {refuseKey ? <AcceptKeyChip letter={REFUSE_KEY} /> : null}
          </BlackTextAction>
        </span>
      ) : null}
    </div>
  );
}

/**
 * A hint with a stroke of its own or an answer to click — "Point ended here"
 * under the stroke that ended the point, "Was the last ball in?" under the
 * last ball, "Different ending?" under the rally: a suggestion, so
 * it is a row of the shot table on Check match's faint yellow ground
 * (`CleanQuestion`) — grey for one about a stroke's data — the arrow under the
 * numbers, the question under the times, and its answers together at the
 * right, Dismiss last. Dismiss stores the hint's key
 * on the point (`pointEndedKey`), so it stays gone.
 */
export function BlackEndedSuggestion({
  hint,
  point,
  edit,
  arrive,
  accepted = false,
  asks = false,
  refuseKey = false,
  otherKey = false,
}: {
  hint: PointHint;
  point: LabelPoint;
  edit: Pick<EditContext, "editable" | "operations">;
  arrive?: number;
  /** The row the accept key answers: its first answer wears the key. */
  accepted?: boolean;
  /** A yes-or-no question: waving it away is its "No". */
  asks?: boolean;
  /** N dismisses it here, though it reads "Dismiss". */
  refuseKey?: boolean;
  /** ⇧Y gives its other answer here (`otherHintAction`). */
  otherKey?: boolean;
}) {
  const arrival = rowArrival(arrive);
  const operations = edit.editable ? edit.operations : undefined;
  const first = accepted ? firstHintAction(hint) : null;
  const other = accepted && otherKey ? otherHintAction(hint) : null;
  // "Shot placement" and "Volley?" can't move the score: never the amber.
  const grey = isStrokeDataCode(hint.code);
  return (
    <div
      data-row="suggested-end"
      data-point-hint={hint.code}
      style={arrival.style}
      className={cn(
        arrival.className,
        "flex h-[34px] min-w-0 cursor-default items-center gap-1 pr-2 pl-[14px] text-[10px] leading-[13px] font-medium",
        grey ? "bg-white/[0.06] text-white/75" : QUESTION_GROUND,
      )}
    >
      <ChromeTooltip label={hint.label} detail={hint.detail} side="top" wrap>
        <span
          data-suggestion-text=""
          aria-label={hoverLine({ name: hint.label, detail: hint.detail })}
          className="mr-auto inline-flex min-w-0 shrink items-center pr-3"
          style={grey ? undefined : { color: AMBER_SUGGESTION_INK }}
        >
          <CornerDownRight
            className="mr-5 size-[10px] shrink-0"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="min-w-0 truncate">{hint.label}</span>
          {hint.note ? (
            <span className="ml-2 hidden min-w-0 shrink-[99] truncate font-normal text-white/50 @min-[420px]:inline">
              {hint.note}
            </span>
          ) : null}
        </span>
      </ChromeTooltip>
      {/* As the hint lists them: its yes first (`firstHintAction`), then the split. */}
      {hint.actions.map((action) => {
        const button = (
          <BlackTextAction
            key={action.label}
            answer
            ink="plain"
            shrinks={!asks}
            small
            data-point-hint-action={hint.code}
            aria-label={`${action.label}: ${action.says ?? hint.detail}`}
            onClick={(event) => {
              event.stopPropagation();
              action.run();
            }}
          >
            {action.label}
            {action.shortcut && accepted ? (
              <AcceptKeyChip letter={action.shortcut} />
            ) : action === first ? (
              <AcceptKeyChip />
            ) : action === other ? (
              <AcceptKeyChip letter={`⇧${ACCEPT_KEY}`} />
            ) : null}
          </BlackTextAction>
        );
        return action.says ? (
          <ChromeTooltip key={action.label} label={action.says} side="top" wrap>
            {button}
          </ChromeTooltip>
        ) : (
          button
        );
      })}
      {operations && hint.dismissKey ? (
        <BlackTextAction
          answer
          ink="muted"
          small
          data-suggestion-dismiss=""
          aria-label={`Dismiss: ${hint.label}`}
          onClick={(event) => {
            event.stopPropagation();
            operations.onDismissSuggestion(point.id, hint.dismissKey!);
          }}
        >
          {asks ? "No" : "Dismiss"}
          {accepted && (asks || refuseKey) ? (
            <AcceptKeyChip letter={REFUSE_KEY} />
          ) : null}
        </BlackTextAction>
      ) : null}
    </div>
  );
}

/** A ghost row's value in the gone ink, or an em dash for none. */
function Gone({
  children,
  className,
  label,
}: {
  children: string | null;
  className?: string;
  /** What is missing, for a screen reader, when `children` is null. */
  label: string;
}) {
  return (
    <span
      className={cn("min-w-0 truncate", className)}
      style={children ? { color: GONE_INK } : undefined}
    >
      {children ?? <Dash label={label} />}
    </span>
  );
}

/** One of a stroke's tray actions, as plain data. */
export type ShotTrayAction = {
  key: "before" | "split" | "add" | "reset" | "delete";
  label: string;
  /** The button's name, naming the stroke ("Delete shot 2"). */
  ariaLabel: string;
  description?: string;
  /** Why it can't be done on this shot: drawn greyed, saying so on hover. */
  blocked?: string;
  /** Its key, drawn after its words. */
  shortcut?: string;
  run: () => void;
};

/**
 * What a selected stroke's tray can ask for, in its order: Add shot before
 * (on the rally's first live stroke alone — a serve the vendor missed, which
 * the well's Add shot cannot reach), Split point here (when the point can
 * split at this stroke), Add shot after (whenever the row knows its point —
 * the well's own Add shot row, placed right after this stroke), Reset shot
 * (when there is a seed to go back to), and Delete shot, always and last.
 * Each carries its key, in Check match's words (`CleanShotTray`).
 * Every one runs at once.
 */
export function shotTrayActions({
  shot,
  number,
  point,
  pointNumber,
  operations,
}: {
  shot: LabelShot;
  number: number;
  point?: Pick<LabelPoint, "id" | "status" | "shots">;
  pointNumber: number;
  operations: LabelRowOperations;
}): ShotTrayAction[] {
  const actions: ShotTrayAction[] = [];
  if (point?.shots.find((s) => s.status !== "deleted")?.id === shot.id) {
    actions.push({
      key: "before",
      label: "Add before",
      shortcut: "⇧A",
      ariaLabel: `Add shot before shot ${number}`,
      run: () => operations.onAddShot(point.id, ADD_SHOT_AT_START),
    });
  }
  if (point && canSplitAtShot(point, shot.id)) {
    actions.push({
      key: "split",
      label: "Split here",
      shortcut: "X",
      ariaLabel: `Split point at shot ${number}`,
      description: `Shot ${number} and those after it become a new point`,
      run: () => operations.onSplitPoint(point.id, shot.id),
    });
  }
  if (point) {
    actions.push({
      key: "add",
      // Two adds on a point's first shot, so each says which side.
      label: actions.some((a) => a.key === "before") ? "Add after" : "Add shot",
      shortcut: ADD_KEY,
      ariaLabel: `Add shot after shot ${number}`,
      run: () => operations.onAddShot(point.id, shot.id),
    });
  }
  if (canResetShot(shot)) {
    actions.push({
      key: "reset",
      label: "Reset shot",
      shortcut: "R",
      ariaLabel: `Reset shot ${number}`,
      run: () => operations.onAskResetShot(shot.id, number, pointNumber),
    });
  }
  actions.push({
    key: "delete",
    label: "Delete",
    shortcut: "⌫",
    ariaLabel: `Delete shot ${number}`,
    run: () => operations.onAskDeleteShot(shot.id, number, pointNumber),
  });
  return actions;
}

/** The permission each tray action needs (`RailAction`). */
export const TRAY_ACTION_PERMISSION: Record<ShotTrayAction["key"], RailAction> =
  {
    before: "addShot",
    add: "addShot",
    split: "splitPoint",
    reset: "resetShot",
    delete: "deleteShot",
  };

/** The tray's keycaps as `aria-keyshortcuts` spells them. */
const ARIA_KEY: Record<string, string> = {
  "⇧A": "Shift+A",
  X: "X",
  A: "A",
  R: "R",
  "⌫": "Backspace",
};

const SHOT_TRAY_ICON = {
  before: ArrowUpToLine,
  split: Split,
  add: Plus,
  reset: RotateCcw,
  delete: X,
} as const;

/**
 * The tray's error toggle: the point's stored kind (null unmarked) and the
 * write that moves it on.
 */
export type ShotTrayErrorKind = {
  kind: LabelErrorKind | null;
  toggle: () => void;
};

/** The three calls the Result menu offers every stroke; a let is a serve's. */
export const SHOT_CALLS = ["in", "out", "net"] as const;

/**
 * The selected stroke's actions, on a 28px strip right under its row: the
 * row's own wash with a hairline between, so the two read as one block. The
 * words start past the number and the time, as the hint lines do; Delete sits
 * alone at the right edge, a step quieter, behind a spacer. When the rail is
 * too narrow, the labels truncate before Delete moves. A click here never
 * reaches the row or the point under it.
 *
 * On a point that ended in an error one toggle follows Reset shot, ahead of
 * the spacer and Delete: "Error type", then Forced, then Unforced, on E. It is
 * the quick way in while there are amber flags to fix; the question itself
 * (`LabelErrorQuestion`) comes after them and takes the tray's place.
 *
 * Width: the words are short because each carries its key, and the fullest
 * run (a missed last stroke: Split, Add, Reset, Unforced, Delete)
 * has to fit the rail's 640px default. Every label is `whitespace-nowrap` on
 * one unwrapping flex line, so a narrower rail truncates the first three
 * before anything wraps.
 *
 * While the stroke has no stroke or no spin (`choice`), the strip is where it
 * is picked, one click each, with Delete kept at the right, and Add beside the
 * spins; five strokes leave it no room. The others come back with the last
 * pick, and their keys work throughout. A rail too narrow for the answers and
 * their keys draws the answers alone.
 *
 * No hooks: a spec calls it and reads its buttons off the tree.
 */
export function ShotTray({
  number,
  actions: all,
  choice = null,
  errorKind: anyErrorKind = null,
}: {
  number: number;
  actions: readonly ShotTrayAction[];
  choice?: ShotTrayChoice | null;
  errorKind?: ShotTrayErrorKind | null;
}) {
  const actions = choice
    ? all.filter(
        ({ key }) =>
          key === "delete" || (key === "add" && choice.field === "spin"),
      )
    : all;
  const errorKind = choice ? null : anyErrorKind;
  return (
    <div
      data-shot-tray=""
      role="group"
      aria-label={`Shot ${number} actions`}
      onClick={(event) => event.stopPropagation()}
      // 32px tall with 10px type, a step quieter than the 34px row above it,
      // so the actions sit clear of the hairline without crowding the row.
      className="@container/tray flex h-[32px] min-w-0 flex-nowrap items-center gap-3 bg-white/[0.12] pr-[14px] pl-[44px] text-[10px] leading-[13px] font-medium shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_6%,transparent)]"
    >
      {choice ? (
        <>
          <ShotChoices number={number} choice={choice} />
          <span aria-hidden="true" className="min-w-0 flex-1" />
        </>
      ) : null}
      {actions.map((action) => (
        <Fragment key={action.key}>
          {action.key === "delete" && errorKind ? (
            <ErrorKindToggle number={number} errorKind={errorKind} />
          ) : null}
          {action.key === "delete" && !choice ? (
            <span
              data-shot-tray-spacer=""
              aria-hidden="true"
              className="min-w-0 flex-1"
            />
          ) : null}
          {action.blocked ? (
            <ChromeTooltip label={action.blocked} side="top">
              <BlackTextAction
                ink="plain"
                icon={SHOT_TRAY_ICON[action.key]}
                shrinks
                small
                data-shot-action={action.key}
                aria-disabled="true"
                aria-label={`${action.ariaLabel}. ${action.blocked}`}
                onClick={(event) => event.stopPropagation()}
              >
                {action.label}
              </BlackTextAction>
            </ChromeTooltip>
          ) : (
            <BlackTextAction
              ink={action.key === "delete" || choice ? "muted" : "plain"}
              icon={SHOT_TRAY_ICON[action.key]}
              // Delete holds its place; the others give way first.
              shrinks={action.key !== "delete"}
              small
              data-shot-action={action.key}
              aria-keyshortcuts={action.shortcut && ARIA_KEY[action.shortcut]}
              aria-label={action.ariaLabel}
              onClick={(event) => {
                event.stopPropagation();
                // The strip's last answer gives its place to these: a double
                // click on it must not add, split or delete a stroke.
                if (event.detail > 1) return;
                action.run();
              }}
            >
              {/* The five strokes and their keys need Delete's own key's room:
                  "Backspace" on Windows. The key still works. */}
              {action.shortcut && choice?.field !== "stroke" ? (
                <>
                  {action.label}
                  <AcceptKeyChip letter={action.shortcut} />
                </>
              ) : (
                action.label
              )}
            </BlackTextAction>
          )}
        </Fragment>
      ))}
      {/* With no Delete to sit before (a reviewer's tray), the toggle goes last. */}
      {errorKind && !actions.some((action) => action.key === "delete") ? (
        <>
          <span aria-hidden="true" className="min-w-0 flex-1" />
          <ErrorKindToggle number={number} errorKind={errorKind} />
        </>
      ) : null}
    </div>
  );
}

/** The strip's pick: what is missing, and the write a click makes. */
export type ShotTrayChoice = MissingChoice & { pick: (value: string) => void };

/** The missing stroke or spin, an answer each, with the key that says it. */
function ShotChoices({
  number,
  choice,
}: {
  number: number;
  choice: ShotTrayChoice;
}) {
  const word = choice.field === "stroke" ? "Stroke" : "Spin";
  return (
    <span
      role="group"
      aria-label={`Shot ${number} ${choice.field}`}
      className="inline-flex shrink-0 items-center gap-1.5"
    >
      <span aria-hidden="true" className="mr-0.5 shrink-0 text-white/55">
        {word}
      </span>
      {choice.choices.map(
        ({ value, label, short, shortcut, keys = shortcut }) => (
          <BlackTextAction
            key={value}
            ink="full"
            small
            data-shot-choice={value}
            {...controlName(`label_strip_${choice.field}`)}
            aria-keyshortcuts={shortcut}
            aria-label={`Shot ${number} ${choice.field}: ${label}`}
            onClick={(event) => {
              event.stopPropagation();
              // A double click's second click lands on whatever took this
              // answer's place: the spins, or the next stroke's strip.
              if (event.detail > 1) return;
              choice.pick(value);
            }}
          >
            {short}
            {keys ? (
              <KeyCaps
                keys={keys}
                className="ml-1 hidden @min-[550px]/tray:inline-flex"
              />
            ) : null}
          </BlackTextAction>
        ),
      )}
    </span>
  );
}

/**
 * The error's kind as one toggle: "Error type" until it is said, then the
 * stored kind in full ink. A click, like E, moves it on (`nextErrorKind`).
 */
function ErrorKindToggle({
  number,
  errorKind,
}: {
  number: number;
  errorKind: ShotTrayErrorKind;
}) {
  const said = ERROR_KIND_CHOICES.find(({ kind }) => kind === errorKind.kind);
  return (
    <BlackTextAction
      ink={said ? "plain" : "quiet"}
      small
      data-error-kind={errorKind.kind ?? ""}
      aria-keyshortcuts="E"
      aria-label={
        said
          ? `Shot ${number}: ${said.label.toLowerCase()} error. Switch it`
          : `Shot ${number}: mark the error forced`
      }
      onClick={(event) => {
        event.stopPropagation();
        // Nor may a double click on the spin that stood here say a kind.
        if (event.detail > 1) return;
        errorKind.toggle();
      }}
    >
      <span className={said ? "text-white" : undefined}>
        {said?.label ?? "Error type"}
      </span>
      <AcceptKeyChip letter="E" />
    </BlackTextAction>
  );
}

/** One em dash, and what is missing in words. */
function Dash({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true" style={{ color: EMPTY_INK }}>
        —
      </span>
      <span className="sr-only">{label}</span>
    </>
  );
}

/** The calculated item's second line in the Result menu. */
export const RESULT_LANDED = "From where it landed";
/** The Let item's second line. */
export const RESULT_LET =
  "Replayed. Not a fault, so the next serve is still a first serve.";
/** The No result item's second line, in the calculated item's slot. */
export const RESULT_UNPLACED = "Its landing is not placed yet";
/**
 * The No result item's value: a `MenuOption<string>` value cannot be null,
 * so `shotResultPatch` maps this back to a null result.
 */
export const RESULT_NONE = "none";

/**
 * A stroke's Result menu, or null for a stroke with no type yet. First the
 * result `deriveShotResult` reads off the coordinates, saying so ("From
 * where it landed · 0.3 m wide", `landingMiss`); with no landing to read,
 * "No result" takes that slot. Then, past a hairline, the other calls of
 * In · Out · Net as overrides, written alone so the landing stays where it
 * was placed (`effectiveShotResult` lets the labeller's call outrank it).
 * A serve adds Let past a second hairline.
 *
 * Settled 2026-10-26: this replaced the tray's In · Out · Net toggle, which
 * the labeller never used; the cell already said the call, so the override
 * moved into it.
 */
export function shotResultMenu(
  shot: LabelShot,
  /** The stroke that met it in the air: that landing calls nothing, and says so. */
  metBy: number | null = null,
): { derived: LabelShotResult | null; options: SelectOption[] } | null {
  if (shot.stroke === null) return null;
  const serve = isServeStroke(shot.stroke);
  const group = serve ? "Serve result" : "Result";
  const geometry = labelShotValues(shot);
  const derived = metBy === null ? deriveShotResult(geometry) : null;
  const options: SelectOption[] = [];
  if (derived && derived !== "let") {
    const miss = landingMiss(geometry);
    options.push({
      value: derived,
      label: RESULT_LABEL[derived],
      description: miss ? `${RESULT_LANDED} · ${miss}` : RESULT_LANDED,
      group,
    });
  } else {
    options.push({
      value: RESULT_NONE,
      label: "No result",
      description:
        metBy === null
          ? RESULT_UNPLACED
          : `Shot ${metBy} met it in the air, so its landing calls nothing`,
      group,
    });
  }
  SHOT_CALLS.filter((call) => call !== derived).forEach((call, index) => {
    options.push({
      value: call,
      label: RESULT_LABEL[call],
      group,
      ...(index === 0 ? { divider: true } : {}),
    });
  });
  // Any serve, not read off the match's "Let serves" setting: that is often the
  // team's default, and the film showed lets replayed in matches set to play
  // on (2026-12-26).
  if (isServeStroke(shot.stroke)) {
    options.push({
      value: "let",
      label: RESULT_LABEL.let,
      description: RESULT_LET,
      group,
      divider: true,
    });
  }
  return { derived, options };
}

/**
 * What retyping a stroke writes. A let is a serve's alone, so a let serve
 * retyped to a rally stroke takes the result its coordinates give (or none)
 * with it — the server refuses a let left on a non-serve (edit.ts
 * `letResultError`).
 */
export function strokeChangePatch(
  shot: LabelShot,
  stroke: LabelShotPatch["stroke"],
): LabelShotPatch {
  if (shot.result !== "let" || isServeStroke(stroke ?? null)) return { stroke };
  return {
    stroke,
    result: deriveShotResult({
      ...labelShotValues(shot),
      stroke: stroke ?? null,
    }),
    result_called: false,
  };
}

/**
 * What picking a Result menu item writes: No result's sentinel is null. Any
 * call other than `derived` (the menu's first item, what the landing reads)
 * is the labeller's override and is flagged so (`result_called`): it then
 * outranks the landing even where it equals the vendor's seeded call. The
 * first item and No result hand the call back to the ends.
 */
export function shotResultPatch(
  value: string | null,
  derived: LabelShotResult | null = null,
): LabelShotPatch {
  if (value === RESULT_NONE || value === null) {
    return { result: null, result_called: false };
  }
  return {
    result: value as LabelShotResult,
    result_called: value !== derived,
  };
}

/**
 * The Result cell's clip, reached 5px into the 8px column gap so the
 * select trigger's shared -5px nudge (`SELECT_TRIGGER_DARK`) is not cut off.
 */
const RESULT_REACH = "-ml-[5px] pl-[5px]";

/**
 * A stroke's result: its word, and the Result select once reached for.
 * It keeps the menu's open state so the cell can say so (`data-menu-open`).
 */
function ResultCell({
  editable,
  rowSelected,
  menu,
  label,
  value,
  options,
  initialOpen,
  onChange,
}: {
  editable: boolean;
  rowSelected: boolean;
  menu: RailTone;
  label: string;
  value: LabelShotResult | null;
  options: readonly SelectOption[];
  initialOpen: boolean;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  // The editor mounts only on the selected row, and unmounting it never
  // reports the menu closed: deselecting closes it here, so a row selected
  // again does not reopen a menu nobody asked for.
  const [wasSelected, setWasSelected] = useState(rowSelected);
  if (wasSelected !== rowSelected) {
    setWasSelected(rowSelected);
    if (!rowSelected) setOpen(false);
  }
  const shown = open && rowSelected;
  // No result is an item only where nothing can be calculated; there, a serve
  // with no result selects it, so the menu shows which of it and Let is stored.
  const selected =
    value === null && options.some((o) => o.value === RESULT_NONE)
      ? RESULT_NONE
      : value;
  return (
    <span
      data-menu-open={shown ? "" : undefined}
      className="flex min-w-0 items-center"
    >
      <EditableCell
        editable={editable}
        rowSelected={rowSelected}
        label={label}
        valueText={value ? RESULT_LABEL[value] : "No result"}
        textClassName={TEXT_AFFORDANCE}
        className="w-full"
        display={
          value ? (
            <span className="truncate">{RESULT_LABEL[value]}</span>
          ) : (
            <Dash label="No result" />
          )
        }
        editor={
          <SelectEditor
            menu={menu}
            label={label}
            value={selected}
            options={options}
            onChange={onChange}
            open={shown}
            onOpenChange={setOpen}
            // A stored result with no landing to calculate from is not an
            // item, but the trigger still says it.
            placeholder={value ? RESULT_LABEL[value] : undefined}
            quiet
          />
        }
      />
    </span>
  );
}

/** Player, Stroke or Spin: its word, and the menu select once reached for. */
function BlackSelectCell({
  editable,
  rowSelected,
  menu,
  label,
  value,
  text,
  options,
  className,
  style,
  onChange,
}: {
  editable: boolean;
  rowSelected: boolean;
  menu: RailTone;
  label: string;
  value: string | null;
  text: string | null;
  options: readonly SelectOption[];
  className: string;
  style?: React.CSSProperties;
  onChange: (value: string | null) => void;
}) {
  return (
    <EditableCell
      editable={editable}
      rowSelected={rowSelected}
      label={label}
      valueText={text ?? "Not set"}
      textClassName={TEXT_AFFORDANCE}
      display={
        text ? (
          <span className={className} style={style}>
            {text}
          </span>
        ) : (
          <Dash label="Not set" />
        )
      }
      editor={
        <SelectEditor
          menu={menu}
          label={label}
          value={value}
          options={options}
          onChange={onChange}
          quiet
        />
      }
    />
  );
}
