"use client";

import { memo, useState } from "react";
import {
  ArrowLeftRight,
  Merge,
  Check,
  CornerDownRight,
  Plus,
} from "lucide-react";
import {
  FloatMenu,
  FloatMenuItem,
  FloatMenuLabel,
} from "@/components/ui/float-menu";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { filmProgressWidth } from "@/components/dashboard/matches/match-detail/film/film-clock";
import {
  FILM_ROW_ACTION_HELD,
  FILM_ROW_ACTION_ON_REACH,
  FILM_ROW_ACTION_TRANSITION,
  FILM_ROW_SLIDE_HELD,
  FILM_ROW_SLIDE_ON_REACH,
  FILM_ROW_SLIDE_TRANSITION,
} from "@/components/dashboard/matches/match-detail/film/film-row-reveal";
import { cn } from "@/lib/utils";
import type {
  GameOverflow,
  GameShiftSummary,
} from "@/lib/services/labels/game-shift";
import type { LabelMarks, LabelSuggestion } from "@/lib/services/labels/marks";
import { isUnseen } from "@/lib/services/labels/unseen";
import {
  isNonPointEnding,
  isWithdrawnAdd,
  type LabelPoint,
  type LabelSide,
} from "@/lib/services/labels/session";
import { amberFirst, waitingCodes } from "@/lib/services/labels/grey-wait";
import { pointChanged } from "@/lib/services/labels/marks-state";
import { pointResetScope } from "@/lib/services/labels/reset";
import { TIEBREAK_TARGET } from "@/lib/services/labels/score";
import {
  tiebreakFoldTitle,
  type TiebreakFold,
} from "@/lib/services/labels/tiebreak-fold";
import {
  tiebreakServeReason,
  type TiebreakServeOrder,
} from "@/lib/services/labels/tiebreak-serve";
import {
  gameServeRepeatReason,
  type GameServeRepeat,
} from "@/lib/services/labels/game-serve-order";
import { gameInSetOf, type LabelGame } from "@/lib/services/labels/operations";
import {
  courtEndSwapReason,
  type CourtEndSwap,
} from "@/lib/services/labels/court-end";
import { sharesVendorRally } from "@/lib/services/labels/point-split";
import { suggestionState } from "@/lib/services/labels/suggestions";
import {
  formatFileClockTime,
  pointDetail,
  pointSentence,
  withoutGhosts,
} from "./label-black-format";
import {
  MarkChip,
  PencilMark,
  pointRowMarks,
  type MarkChipProps,
} from "./label-black-mark";
import type { SideNames } from "./label-format";
import { PointMenu } from "./label-point-menu";
import { isCombinedTombstone } from "@/lib/services/labels/point-combine";
import {
  AMBER_SUGGESTION_INK,
  COMBINE_KEYS,
  REFUSE_KEY,
  AcceptKeyChip,
  BLACK_SLOT,
  SLOT_REASON,
  SLOT_TITLE,
  SLOT_WORDS,
  RAIL_PRESS,
  BlackTextAction,
  BlackUndoButton,
  gameSlot,
  playersSwitchDetail,
} from "./label-black-parts";
import { drawsGhosts } from "./label-black-shot-row";
import { pointSummary } from "./label-format";
import { railInk } from "./label-rail-tone";
import {
  allows,
  SIDES,
  sideInitial,
  type EditContext,
  type PlayingWindow,
} from "./label-row-parts";

/**
 * The rail's point rows: the film room's points rail (`film/point-list.tsx`)
 * carrying the labelling console's point in two lines. "White" in these classes
 * is the rail's ink (label-rail-tone.ts); the colour white is
 * `--rail-on-accent`.
 */

/**
 * The row's tracks: number · winner mark · the two lines · tail · score · tick.
 * The actions take no track: they overlay the score's right end
 * (`ACTIONS_RIGHT`) and are revealed as the Video tab reveals its bookmark
 * (`film-row-reveal.ts`), so no column re-lays.
 */
const ROW_GRID =
  "grid grid-cols-[22px_30px_minmax(0,1fr)_auto_52px_22px] items-center gap-x-[10px] min-h-[52px] px-[14px] py-1.5";

/** Past the row's 14px padding, the tick's 22px track and the 10px gap. */
const ACTIONS_RIGHT = "right-[46px]";

/**
 * The rail's two additions to the Video tab's slide. The score stays aside
 * while the row's ⋯ menu is open: the menu is portalled, so the row has neither
 * the pointer nor the focus by then. And under reduced motion the score still
 * moves aside, at once: a 22px button over it would hide it.
 */
const SCORE_ASIDE_FOR_MENU =
  "group-has-[[data-row-actions]_[aria-expanded=true]]/row:-translate-x-[26px]";
const SCORE_ASIDE_REDUCED =
  "motion-reduce:transition-none motion-reduce:group-focus-within/row:-translate-x-[26px] motion-reduce:group-hover/row:-translate-x-[26px]";

/**
 * The slide the score and the tail before it (mark chip, pencil) share, so the
 * tail moves aside with the score instead of being crowded by it: held on the
 * playing row, on reach (hover, focus, the open menu) otherwise. Only an
 * editable rail slides; read-only there is no ⋯ to make room for.
 */
export function pointRowSlide(editable: boolean, playing: boolean): string {
  return cn(
    FILM_ROW_SLIDE_TRANSITION,
    editable &&
      (playing
        ? FILM_ROW_SLIDE_HELD
        : cn(
            FILM_ROW_SLIDE_ON_REACH,
            SCORE_ASIDE_FOR_MENU,
            SCORE_ASIDE_REDUCED,
          )),
  );
}

/** A point the labeller has changed: itself, or any of its strokes. */
export function pointChangedByYou(
  point: Pick<LabelPoint, "status" | "shots">,
): boolean {
  return (
    point.status === "edited" ||
    point.status === "added" ||
    point.shots.some(
      (shot) =>
        !isWithdrawnAdd(shot) &&
        (shot.status === "edited" ||
          shot.status === "added" ||
          shot.status === "deleted"),
    )
  );
}

/**
 * One point of the rail: number · winner mark (the menu that changes who won) ·
 * sentence over the deciding shot, time and rally · tail (mark chip, "changed"
 * pencil) · score before the point · actions (⋯, on hover, focus and the
 * playing row) · tick. The strokes arrive as `children` and are drawn under the
 * open row.
 *
 * The playing row's progress rule reads `--film-t`, so the row never re-renders
 * to move it. Memoised: only rows whose own props changed render when the film
 * crosses a stroke, which holds because the rail hands every row one `edit` and
 * identity-stable callbacks.
 */
export const BlackPointRow = memo(function BlackPointRow({
  point,
  open,
  playing,
  playingWindow = null,
  score,
  edit,
  rowEdit,
  marks = null,
  onToggle,
  children,
}: {
  point: LabelPoint;
  open: boolean;
  playing: boolean;
  /** The playing point's span in file seconds; only the playing row gets one. */
  playingWindow?: PlayingWindow | null;
  score: string | null;
  edit: EditContext;
  /**
   * The rail's stable context for the drawn row (`PointRowBody`): the same
   * object through edits and selections. Absent, `edit` stands in.
   */
  rowEdit?: EditContext;
  /** The session's marks. Null draws no chip at all. */
  marks?: LabelMarks | null;
  onToggle?: (pointId: string) => void;
  children?: React.ReactNode;
}) {
  const { operations, names } = edit;
  // The point as the rail reads it: without the strokes the site removed while
  // the well draws them as ghosts, so the sentence, the deciding stroke and the
  // rally count say what the rally is now.
  const shown = drawsGhosts(marks) ? withoutGhosts(point) : point;
  // A point the labeller just added: nothing on it yet, so the two lines say
  // what to do next.
  const fresh = isNewPoint(point);
  // Checked with a winner and no stroke: nobody can see it (unseen.ts).
  const unseen = point.checkedAt !== null && isUnseen(point);
  const sentence = fresh
    ? NEW_POINT_TITLE
    : unseen
      ? "Not on video"
      : pointSentence(shown, names);
  const detail = fresh
    ? newPointDetail(point, edit.points, edit.fileOffset)
    : unseen
      ? "score only"
      : pointDetail(shown, edit.fileOffset, edit.hands);
  // The rail's rows go along so a "Same side twice" question reads settled
  // once a point the labeller added sits between the two (marks-state.ts).
  const rowMarks = pointRowMarks(point, marks, names, sentence, edit.points);
  // ONE pencil: with marks it also counts a removed stroke the labeller put
  // back, the row's own rule when not.
  const changed = marks ? pointChanged(point) : pointChangedByYou(point);

  // The chip is a fresh object each time it is read: the body compares it
  // by what it says (`flagKey`), so the same chip never re-renders the row.
  const drawn = rowMarks?.flag ?? null;
  // The open point keeps its own, or its data flags would be asked with none.
  const flag =
    edit.amberLeft && !open && drawn?.tone === "data" && drawn.text !== null
      ? null
      : drawn;
  const flagKey = JSON.stringify(flag);
  // A tick leaves it unticked (`tickAmberFirst`), and its tooltip says so.
  const greyLeft = Boolean(
    edit.greyHeld &&
    marks &&
    point.checkedAt === null &&
    amberFirst(point, marks, edit.points) &&
    waitingCodes(point, marks, edit.points).size > 0,
  );
  const canReset =
    changed &&
    Boolean(operations) &&
    pointResetScope(point, sharesVendorRally(point, edit.points)) !== null;

  return (
    <PointRowBody
      point={point}
      open={open}
      playing={playing}
      playingWindow={playingWindow}
      score={score}
      edit={rowEdit ?? edit}
      ghosts={drawsGhosts(marks)}
      onToggle={onToggle}
      fresh={fresh}
      sentence={sentence}
      detail={detail}
      flag={flag}
      flagKey={flagKey}
      greyLeft={greyLeft}
      changed={changed}
      canReset={canReset}
    >
      {children}
    </PointRowBody>
  );
});

interface PointRowBodyProps {
  point: LabelPoint;
  open: boolean;
  playing: boolean;
  playingWindow: PlayingWindow | null;
  score: string | null;
  edit: EditContext;
  ghosts: boolean;
  onToggle?: (pointId: string) => void;
  fresh: boolean;
  sentence: string;
  detail: string;
  flag: MarkChipProps | null;
  /** `flag`, spelled out: what the row is compared by in its place. */
  flagKey: string;
  /** Holds a grey question that waits for the amber ones. */
  greyLeft: boolean;
  changed: boolean;
  canReset: boolean;
  children?: React.ReactNode;
}

/** Every prop by identity, but the chip by what it says. */
function sameRowBody(a: PointRowBodyProps, b: PointRowBodyProps): boolean {
  for (const key of Object.keys(b) as (keyof PointRowBodyProps)[]) {
    if (key === "flag") continue;
    if (!Object.is(a[key], b[key])) return false;
  }
  return Object.keys(a).length === Object.keys(b).length;
}

/**
 * The row as it is drawn. `BlackPointRow` reads what the row says off the
 * session — its sentence, its chip, whether it can be reset — and hands this
 * the answers, so an edit to another point, which changes the session's rows
 * and marks but none of these, re-renders no menus, tooltips or cells here.
 * `edit` is the rail's stable context (`rowEdit`): the session's rows are
 * read through it only once the point's menu is open.
 */
const PointRowBody = memo(function PointRowBody({
  point,
  open,
  playing,
  playingWindow,
  score,
  edit,
  ghosts,
  onToggle,
  fresh,
  sentence,
  detail,
  flag,
  greyLeft,
  changed,
  canReset,
  children,
}: PointRowBodyProps) {
  const { operations } = edit;
  const tone = edit.tone ?? "dark";
  const number = point.pointIndex + 1;
  const checked = point.checkedAt !== null;
  const slide = pointRowSlide(Boolean(operations), playing);
  // A let or a non-point counts for nothing, so its words step back.
  const uncounted = isNonPointEnding(point.ending);
  // A point past its game's end says so in its own score ("Game–30").
  const pastGame = !fresh && (score?.includes("Game") ?? false);

  return (
    <>
      <div
        data-row="point"
        data-point-id={point.id}
        data-point-new={fresh ? "" : undefined}
        data-playing={playing ? "true" : undefined}
        onClick={(event) => {
          // A click that lands in a control is that control's, not a toggle.
          if ((event.target as Element).closest("[data-cell]")) return;
          onToggle?.(point.id);
        }}
        className={cn(
          ROW_GRID,
          // A size container: a mark's words give way under 600px of row.
          "group/row @container relative cursor-pointer transition-colors duration-200",
          playing ? "bg-white/[0.08]" : "hover:bg-white/[0.06]",
        )}
        data-open={open ? "" : undefined}
        data-uncounted={uncounted ? "" : undefined}
      >
        <span
          data-point-number=""
          className="mono tabular inline-flex items-center text-[10px] text-white/35"
        >
          {number}
        </span>

        <BlackWinnerCell
          point={point}
          number={number}
          edit={edit}
          fresh={fresh}
        />

        <button
          type="button"
          data-point-go=""
          onClick={(event) => {
            event.stopPropagation();
            onToggle?.(point.id);
          }}
          className={cn(
            uncounted && "opacity-50",
            "flex min-w-0 cursor-pointer flex-col gap-px rounded-[var(--radius-button)] text-left focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          )}
        >
          <span
            data-point-sentence=""
            className={cn(
              "truncate text-[12px] font-medium",
              fresh ? "text-[var(--blue)]" : "text-white",
            )}
          >
            {sentence}
          </span>
          <span
            data-point-detail=""
            className="truncate text-[11px]"
            style={{ color: DETAIL_INK }}
          >
            {detail}
          </span>
        </button>

        {/* The tail: the one chip, then the pencil, which is also the
            point's Reset when its own fields have changed and it has a
            seed. A chip's words go before the two lines do (see
            `MarkChip`), so the tail never takes the score's room. It slides
            with the score (`pointRowSlide`), so the ⋯ never crowds it. */}
        <span
          data-row-tail=""
          className={cn("inline-flex items-center gap-2", slide)}
        >
          {flag ? <MarkChip {...flag} /> : null}
          {changed ? (
            <PencilMark
              reset={
                operations && canReset
                  ? {
                      label: `Reset point ${number}`,
                      onClick: () => operations.onAskResetPoint(point.id),
                    }
                  : undefined
              }
            />
          ) : null}
        </span>

        {/* A new point has no score of its own until its winner is set. */}
        <span
          data-point-score=""
          data-past-score={pastGame ? "" : undefined}
          className={cn(
            "mono tabular truncate text-right text-[11px]",
            uncounted && "opacity-50",
            slide,
          )}
          style={{ color: pastGame ? "var(--rail-amber)" : SCORE_INK }}
        >
          {(fresh ? null : score) ?? (
            <>
              <span aria-hidden="true" className="text-white/35">
                —
              </span>
              <span className="sr-only">No score</span>
            </>
          )}
        </span>

        <span
          data-row-actions=""
          data-cell=""
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute inset-y-0 inline-flex items-center gap-0.5",
            ACTIONS_RIGHT,
            FILM_ROW_ACTION_TRANSITION,
            playing
              ? FILM_ROW_ACTION_HELD
              : cn(
                  FILM_ROW_ACTION_ON_REACH,
                  "has-[[aria-expanded=true]]:opacity-100",
                ),
          )}
        >
          {operations ? (
            <PointMenu
              point={point}
              number={number}
              edit={edit}
              operations={operations}
              menu={tone}
              ghosts={ghosts}
            />
          ) : null}
        </span>

        <ChromeTooltip
          label={
            checked
              ? "Uncheck point"
              : greyLeft
                ? "Data flags come next"
                : "Mark point checked"
          }
          side="top"
        >
          <button
            type="button"
            data-cell=""
            data-check-row=""
            aria-pressed={checked}
            aria-label={`Point ${number} checked`}
            disabled={!operations}
            onClick={(event) => {
              event.stopPropagation();
              // The glyph answers this click (`label-check-in`, globals.css):
              // the mark is set here, on the element, so a row that mounts
              // already checked plays nothing.
              if (checked) delete event.currentTarget.dataset.justChecked;
              else event.currentTarget.dataset.justChecked = "";
              operations?.onSetChecked(point.id, !checked);
            }}
            className={cn(
              "flex size-[22px] items-center justify-center rounded-[var(--radius-button)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
              RAIL_PRESS,
              operations && "cursor-pointer",
              checked
                ? "text-[var(--success)]"
                : playing
                  ? "text-white/50"
                  : "text-white/[0.22] group-hover/row:text-white/50",
              operations && !checked && "hover:text-white",
            )}
          >
            <Check
              className="label-check-in size-3.5"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          </button>
        </ChromeTooltip>

        {/* The playing row's rule: out of the grid's flow, so it takes no
            track. */}
        {playing && playingWindow ? (
          <span
            aria-hidden="true"
            data-playing-rule=""
            className="absolute bottom-0 left-0 h-0.5 bg-[var(--blue)]"
            style={{
              width: filmProgressWidth(playingWindow.start, playingWindow.end),
            }}
          />
        ) : null}
      </div>

      {open ? <div data-shots-for={point.id}>{children}</div> : null}
    </>
  );
}, sameRowBody);

/** The second line's ink. */
const DETAIL_INK = railInk(0.45);
const SCORE_INK = railInk(0.85);

// ── A new point ────────────────────────────────────────────────────────────

const NEW_POINT_TITLE = "New point";
const NEW_POINT_DETAIL = "Set who won, then add its shots";

/** A point the labeller added and left: no winner and no live stroke. */
function isNewPoint(
  point: Pick<LabelPoint, "status" | "winner" | "shots">,
): boolean {
  return (
    point.status === "added" &&
    point.winner === null &&
    !point.shots.some((shot) => shot.status !== "deleted")
  );
}

/**
 * The new point's detail line: "Set who won, then add its shots · between {t1}
 * and {t2}", from the last live stroke of the live point before it and the
 * first of the one after (`formatFileClockTime`), on the playing file's clock
 * (`fileOffset`). With one neighbour timed it reads "after t1" / "before t2";
 * with neither, the words alone.
 */
function newPointDetail(
  point: Pick<LabelPoint, "id">,
  points: readonly LabelPoint[],
  fileOffset = 0,
): string {
  const at = points.findIndex((p) => p.id === point.id);
  if (at === -1) return NEW_POINT_DETAIL;
  const live = (p: LabelPoint) =>
    p.shots.filter((shot) => shot.status !== "deleted");
  const isLive = (p: LabelPoint) => p.status !== "deleted";
  const before = points.slice(0, at).findLast(isLive);
  const after = points.slice(at + 1).find(isLive);
  const t1 = before
    ? (live(before).findLast((shot) => shot.videoTime !== null)?.videoTime ??
      null)
    : null;
  const t2 = after
    ? (live(after).find((shot) => shot.videoTime !== null)?.videoTime ?? null)
    : null;
  const clock = (t: number) => formatFileClockTime(t, fileOffset);
  if (t1 !== null && t2 !== null) {
    return `${NEW_POINT_DETAIL} · between ${clock(t1)} and ${clock(t2)}`;
  }
  if (t1 !== null) return `${NEW_POINT_DETAIL} · after ${clock(t1)}`;
  if (t2 !== null) return `${NEW_POINT_DETAIL} · before ${clock(t2)}`;
  return NEW_POINT_DETAIL;
}

// ── A suggested point ──────────────────────────────────────────────────────

type PointSuggestion = Extract<LabelSuggestion, { kind: "missing_point" }>;

/**
 * The missing-point suggestions worth asking (`asked`) and still open, by the flagged point's id: both
 * points of the pair are live rows and the suggestion is neither dismissed nor
 * answered (`suggestionState`).
 */
export function openPointSuggestions(
  points: readonly LabelPoint[],
  marks: LabelMarks | null | undefined,
): ReadonlyMap<string, PointSuggestion> {
  const open = new Map<string, PointSuggestion>();
  if (!marks) return open;
  const byId = new Map(points.map((point) => [point.id, point]));
  for (const suggestion of marks.suggestions) {
    if (suggestion.kind !== "missing_point" || !suggestion.asked) continue;
    const flagged = byId.get(suggestion.pointId);
    const before = byId.get(suggestion.beforePointId);
    if (!flagged || flagged.status === "deleted") continue;
    if (!before || before.status === "deleted") continue;
    if (suggestionState(suggestion, flagged, points) !== "open") continue;
    if (!open.has(flagged.id)) open.set(flagged.id, suggestion);
  }
  return open;
}

/**
 * A suggested point: two points of a game were served from the same side, so
 * they are most likely one point the vendor cut (a fault filed apart from its
 * second serve). A yellow row between theirs asks "Combine {a} and {b}?",
 * drawn as every other question is: the reason beside it, Yes
 * (`onCombinePoints` on the earlier, below) and No. The two rarer answers, a
 * point missing between them and a let, are in the point's own menu ("Add a
 * point", "Mark as a let"), and the hover says so.
 *
 * When the earlier point reads as a replayed serve (`replayGap`), the reason
 * is that. Where the points can't be combined, the row asks for the missing
 * point instead.
 */
export const BlackSuggestedPoint = memo(function BlackSuggestedPoint({
  suggestion,
  point,
  edit,
  acceptKey = false,
  combineKey = false,
}: {
  /** The row Y and N answer: its answers wear the keys. */
  acceptKey?: boolean;
  /** ⇧X combines this pair, while Y is on another question. */
  combineKey?: boolean;
  suggestion: PointSuggestion;
  /** The flagged point — the second of the pair, whose row follows the slot. */
  point: LabelPoint;
  edit: EditContext;
}) {
  const operations = edit.editable ? edit.operations : undefined;
  // The pair as the rail numbers them NOW — a point added or removed above
  // moves both — falling back to the marks' reading.
  const before = edit.points.find((p) => p.id === suggestion.beforePointId);
  const a = before ? before.pointIndex + 1 : suggestion.pointNumbers[0];
  const b = point.pointIndex + 1;
  const replayGap = before ? suggestion.replayGap : undefined;
  const combines = before !== undefined && allows(edit, "combinePoints");
  const title = combines ? `Combine ${a} and ${b}?` : "Point missing here?";
  const reason =
    replayGap !== undefined
      ? `Point ${a} looks like a let, served again ${replayGap} s later`
      : `Both served from the ${suggestion.side} side`;
  const Icon = combines ? Merge : Plus;
  return (
    <div
      data-row="suggested-point"
      data-point-suggestion={point.id}
      className={BLACK_SLOT}
    >
      <Icon
        className="size-[11px]"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={2}
        aria-hidden="true"
      />
      <ChromeTooltip
        label={reason}
        detail={
          combines
            ? "For a missing point or a let, use the point’s ⋯ menu"
            : undefined
        }
        side="top"
        wrap
      >
        <span className={SLOT_WORDS}>
          <span
            data-point-suggestion-title=""
            className={SLOT_TITLE}
            style={{ color: AMBER_SUGGESTION_INK }}
          >
            {title}
          </span>
          <span data-point-suggestion-detail="" className={SLOT_REASON}>
            {reason}
          </span>
        </span>
      </ChromeTooltip>
      {operations ? (
        <span
          data-point-suggestion-actions=""
          className="flex shrink-0 items-center justify-end gap-1"
        >
          {combines ? (
            <BlackTextAction
              answer
              ink="amber"
              data-point-suggestion-combine=""
              aria-label={`Yes, combine points ${a} and ${b} into one point`}
              onClick={(event) => {
                event.stopPropagation();
                operations.onCombinePoints(before.id, "below");
              }}
            >
              Yes
              {acceptKey ? (
                <AcceptKeyChip />
              ) : combineKey ? (
                <AcceptKeyChip letter={COMBINE_KEYS} />
              ) : null}
            </BlackTextAction>
          ) : allows(edit, "insertPoint") ? (
            <BlackTextAction
              answer
              ink="amber"
              data-point-suggestion-add=""
              aria-label={`Add a point between points ${a} and ${b}`}
              onClick={(event) => {
                event.stopPropagation();
                operations.onInsertPoint(point.id);
              }}
            >
              Add point
              {acceptKey ? <AcceptKeyChip /> : null}
            </BlackTextAction>
          ) : null}
          <BlackTextAction
            answer
            ink="quiet"
            data-point-suggestion-dismiss=""
            aria-label={
              combines
                ? `No, points ${a} and ${b} are two points`
                : `No, no point is missing between points ${a} and ${b}`
            }
            onClick={(event) => {
              event.stopPropagation();
              operations.onDismissSuggestion(point.id, suggestion.key);
            }}
          >
            No
            {acceptKey ? <AcceptKeyChip letter={REFUSE_KEY} /> : null}
          </BlackTextAction>
        </span>
      ) : null}
    </div>
  );
});

// ── A game that runs over ──────────────────────────────────────────────────

/**
 * A game already won with rows still sitting in it (`game-shift.ts`). The same
 * yellow row as the suggested point, before the first leftover, with one
 * answer: "Move to game {m}" (`onShiftGameOverflow`). No Dismiss: the score
 * column keeps reading "Game–30" until the rows move. The tooltip says how far
 * a cascade goes and on how many points the players switch. Drawn with marks on
 * or off.
 */
export const BlackGameOverflow = memo(function BlackGameOverflow({
  overflow,
  summary,
  point,
  edit,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  overflow: GameOverflow;
  /** `planGameShift` from the first leftover; null when it cannot be planned. */
  summary: GameShiftSummary | null;
  /** The first leftover — the row that follows the slot. */
  point: LabelPoint;
  edit: EditContext;
}) {
  const operations = edit.editable ? edit.operations : undefined;
  const count = overflow.leftovers.length;
  const gameInSet = edit.scores.get(point.id)?.gameInSet ?? null;
  const title =
    gameInSet === null
      ? "This game is already won"
      : `Game ${gameInSet} is already won`;
  const reason =
    count === 1
      ? "1 point after it belongs to the next game"
      : `${count} points after it belong to the next game`;
  const to = summary?.nextGame.gameInSet ?? (gameInSet ?? 0) + 1;
  const move = `Move to game ${to}`;
  const cascades = summary !== null && summary.games > 1;
  // What the button's tooltip warns of: a cascade past one game, and any
  // moved point whose players switch with its server (player-swap.ts).
  const details: string[] = [];
  if (summary !== null && cascades) {
    details.push(
      `Moves ${summary.points} points across ${summary.games} games`,
    );
  }
  if (summary !== null && summary.swapped > 0) {
    details.push(playersSwitchDetail(summary.swapped));
  }
  const button = (
    <BlackTextAction
      answer
      ink="amber"
      data-game-overflow-move=""
      aria-label={`${move}: ${reason}`}
      onClick={(event) => {
        event.stopPropagation();
        operations?.onShiftGameOverflow(point.id);
      }}
    >
      {move}
      {acceptKey ? <AcceptKeyChip /> : null}
    </BlackTextAction>
  );
  return gameSlot({
    icon: CornerDownRight,
    row: "game-overflow",
    anchor: point.id,
    title,
    reason,
    action: operations ? button : null,
    actionLabel: move,
    details,
  });
});

/**
 * A set's tiebreak (6–6, or 7–7 in an 8-game pro set), or the entered match
 * tiebreak (tiebreak-fold.ts): a slot above the game after the level score —
 * or above the deciding set the entered score spells as a 10-point match
 * tiebreak — saying which of the vendor's games the tiebreak spans and the
 * count they make, player 1 first. "Make
 * it a tiebreak" / "Make it a match tiebreak" folds them into one tiebreak
 * game with its 1-2-2 serve order.
 */
export const BlackTiebreakFold = memo(function BlackTiebreakFold({
  fold,
  points,
  edit,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  fold: TiebreakFold;
  points: readonly LabelPoint[];
  edit: EditContext;
}) {
  const operations = edit.editable ? edit.operations : undefined;
  const first = gameInSetOf(points, fold.game);
  const last = gameInSetOf(points, fold.games.at(-1) ?? fold.game);
  const games = first === last ? `Game ${first}` : `Games ${first}–${last}`;
  const count = `${fold.points.p1}–${fold.points.p2}`;
  const match = fold.type === "match_tiebreak";
  const target = TIEBREAK_TARGET[fold.type];
  const reason = fold.winner
    ? `${games} make ${count}, ${edit.names[fold.winner]} first to ${target}`
    : `${games} make ${count}, nobody to ${target} yet`;
  const details = [
    "The first server serves one point, then two each in turn",
    "Ends change after every six points",
  ];
  if (fold.games.length > 1) {
    details.push(`Folds ${fold.games.length} games into one`);
  }
  const label = match ? "Make it a match tiebreak" : "Make it a tiebreak";
  const button = (
    <BlackTextAction
      answer
      ink="amber"
      data-tiebreak-fold-make={fold.type}
      aria-label={`${label}: ${reason}`}
      onClick={(event) => {
        event.stopPropagation();
        operations?.onFoldTiebreak?.(fold.setNumber);
      }}
    >
      {label}
      {acceptKey ? <AcceptKeyChip /> : null}
    </BlackTextAction>
  );
  return gameSlot({
    icon: Merge,
    row: "tiebreak-fold",
    anchor: fold.pointIds[0] ?? "",
    title: tiebreakFoldTitle(fold),
    reason,
    action: operations?.onFoldTiebreak ? button : null,
    actionLabel: label,
    details,
  });
});

/**
 * A tiebreak off its serve order (tiebreak-serve.ts): a slot above the first
 * point that is off it — a `server` the one-then-two-each order does not
 * give, or a serve hit by the other player. "Fix serve order" rewrites every
 * point's `server` from the order's first server, and a point whose strokes
 * contradict its own switches players.
 */
export const BlackTiebreakServe = memo(function BlackTiebreakServe({
  order,
  names,
  onFix,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  order: TiebreakServeOrder;
  names: SideNames;
  /** The console's fix; absent, the slot only reads. */
  onFix?: (game: LabelGame) => void;
}) {
  const name = order.type === "tiebreak" ? "Tiebreak" : "Match tiebreak";
  const reason = tiebreakServeReason(order, names);
  const details = [
    `${names[order.first]} serves first, then two points each in turn`,
  ];
  if (order.switched > 0) details.push(playersSwitchDetail(order.switched));
  const label = "Fix serve order";
  return gameSlot({
    icon: ArrowLeftRight,
    row: "tiebreak-serve",
    anchor: order.off[0].pointId,
    title: `${name} serve order is off`,
    reason,
    action: onFix ? (
      <BlackTextAction
        answer
        ink="amber"
        data-tiebreak-serve-fix=""
        aria-label={`${label}: ${reason}`}
        onClick={(event) => {
          event.stopPropagation();
          onFix(order.game);
        }}
      >
        {label}
        {acceptKey ? <AcceptKeyChip /> : null}
      </BlackTextAction>
    ) : null,
    actionLabel: label,
    details,
  });
});

/**
 * Points of a game whose strokes sit at the other player's end (court-end.ts):
 * a slot above the first of them. "Switch N points" is "Switch players" on
 * each — winner and ended by flip with the strokes, `server` stays — as one
 * action, so one ⌘Z takes it back.
 */
export const BlackCourtEndSwap = memo(function BlackCourtEndSwap({
  swap,
  onSwitch,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  swap: CourtEndSwap;
  /** The console's switch; absent, the slot only reads. */
  onSwitch?: (pointIds: readonly string[]) => void;
}) {
  const n = swap.pointIds.length;
  const reason = courtEndSwapReason(swap);
  const label = n === 1 ? "Switch players" : `Switch ${n} points`;
  return gameSlot({
    icon: ArrowLeftRight,
    row: "court-end-swap",
    anchor: swap.pointId,
    title: "Players at the wrong end",
    reason,
    action: onSwitch ? (
      <BlackTextAction
        answer
        ink="amber"
        data-court-end-fix=""
        aria-label={`${label}: ${reason}`}
        onClick={(event) => {
          event.stopPropagation();
          onSwitch(swap.pointIds);
        }}
      >
        {label}
        {acceptKey ? <AcceptKeyChip /> : null}
      </BlackTextAction>
    ) : null,
    actionLabel: label,
    details: [
      "Ends change after game 1 and every two games, and every six tiebreak points",
      playersSwitchDetail(n),
    ],
  });
});

/**
 * Two games in a row served by one player (game-serve-order.ts): a slot above
 * the first point of the later game: the one before it is taken as right. "Give it to
 * {name}" is the game band's server change — every point's `server`, and the
 * players switched on each point whose serve contradicts it.
 */
export const BlackGameServeRepeat = memo(function BlackGameServeRepeat({
  repeat,
  names,
  onAnswer,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  repeat: GameServeRepeat;
  names: SideNames;
  /** The console's server change over the whole run; absent, it only reads. */
  onAnswer?: (run: GameServeRepeat["run"]) => void;
}) {
  const reason = gameServeRepeatReason(repeat, names);
  const details = [
    `Servers change every game: game ${repeat.gameInSet} is ${names[repeat.expected]}’s`,
  ];
  if (repeat.switched > 0) details.push(playersSwitchDetail(repeat.switched));
  const label = `${names[repeat.expected]} serves`;
  return gameSlot({
    icon: ArrowLeftRight,
    row: "game-serve-repeat",
    anchor: repeat.pointId,
    title: "Same server two games in a row",
    reason,
    action: onAnswer ? (
      <BlackTextAction
        answer
        ink="amber"
        data-game-serve-fix=""
        aria-label={`${label} game ${repeat.gameInSet}: ${reason}`}
        onClick={(event) => {
          event.stopPropagation();
          onAnswer(repeat.run);
        }}
      >
        {label}
        {acceptKey ? <AcceptKeyChip /> : null}
      </BlackTextAction>
    ) : null,
    actionLabel: label,
    details,
  });
});

// ── A deleted point ────────────────────────────────────────────────────────

/**
 * A deleted point: one quiet line (a dash, "Deleted point" and where it was on
 * the film) with Undo at the right edge. A tombstone with no shot rows is what
 * a combine leaves (`isCombinedTombstone`): it reads "Combined into the point
 * above" and offers no Undo.
 */
export const BlackDeletedPoint = memo(function BlackDeletedPoint({
  point,
  edit,
}: {
  point: LabelPoint;
  edit: EditContext;
}) {
  const { operations } = edit;
  const time = pointSummary(point, edit.fileOffset).time;
  const combined = isCombinedTombstone(point);
  return (
    <div
      data-row="deleted-point"
      data-tombstone-id={point.id}
      data-combined={combined ? "" : undefined}
      className="grid h-[30px] grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-[10px] px-[14px]"
    >
      <span aria-hidden="true" className="mono text-[10px] text-white/25">
        –
      </span>
      <span className="min-w-0 truncate text-[11px] text-white/45">
        {combined ? "Combined into the point above" : "Deleted point"}
        {time ? <span className="text-white/35"> · {time}</span> : null}
      </span>
      {operations && !combined ? (
        <BlackUndoButton
          label={`Undo delete point ${point.pointIndex + 1}`}
          onClick={() => operations.onRestorePoint(point.id)}
        />
      ) : null}
    </div>
  );
});

// ── The winner mark ────────────────────────────────────────────────────────

/**
 * A 30px square with the winner's initial: p1 on `--blue` (its letter
 * `--rail-on-accent`), p2 on a white wash. No winner yet is the wash with a
 * dash, or on a point just added (`fresh`) a "?" in a `--blue` ring.
 */
function BlackWinnerMark({
  side,
  names,
  fresh = false,
}: {
  side: LabelSide | null;
  names: SideNames;
  fresh?: boolean;
}) {
  return (
    <span
      data-winner-mark={side ?? (fresh ? "new" : "none")}
      aria-hidden="true"
      className={cn(
        "flex size-[30px] shrink-0 items-center justify-center rounded-[var(--radius-button)] text-[11px] leading-none font-medium tracking-[0.3px]",
        side === "p1"
          ? "bg-[var(--blue)] text-[var(--rail-on-accent)]"
          : side === null && fresh
            ? "bg-transparent text-[var(--blue)] shadow-[inset_0_0_0_1px_var(--blue)]"
            : "bg-white/[0.14] text-white/90",
      )}
    >
      {side ? sideInitial(side, names) : fresh ? "?" : "—"}
    </span>
  );
}

/** The winner mark as the menu that changes it; read-only, the mark alone. */
function BlackWinnerCell({
  point,
  number,
  edit,
  fresh = false,
}: {
  point: LabelPoint;
  number: number;
  edit: EditContext;
  /** A point just added: the mark is the "?" (`BlackWinnerMark`). */
  fresh?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { names } = edit;
  const name = point.winner
    ? `Point ${number} won by ${names[point.winner]}`
    : `Point ${number} winner not labelled`;
  // A let or a non-point keeps its winner — so counting it again restores a
  // whole point — but nobody won it: the mark steps back.
  const uncounted = isNonPointEnding(point.ending);
  if (!edit.editable) {
    return (
      <span
        role="img"
        aria-label={name}
        className={cn("flex", uncounted && "opacity-40")}
      >
        <BlackWinnerMark side={point.winner} names={names} fresh={fresh} />
      </span>
    );
  }
  return (
    // `data-cell` keeps the row from toggling; the stopPropagation catches
    // clicks inside the menu, which portals out of the row's DOM but still
    // bubbles through its React tree.
    <span
      data-cell=""
      data-winner-uncounted={uncounted ? "" : undefined}
      className={cn("flex", uncounted && "opacity-40")}
      onClick={(event) => event.stopPropagation()}
    >
      <FloatMenu
        open={open}
        onOpenChange={setOpen}
        align="start"
        sideOffset={8}
        width={260}
        tone={edit.tone ?? "dark"}
        label={`Who won point ${number}`}
        trigger={
          <button
            type="button"
            aria-label={name}
            aria-haspopup="menu"
            aria-expanded={open}
            className={cn(
              "cursor-pointer rounded-[var(--radius-button)] transition-shadow duration-200 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
              open &&
                "shadow-[0_0_0_1.5px_color-mix(in_oklab,var(--color-white)_50%,transparent)]",
            )}
          >
            <BlackWinnerMark side={point.winner} names={names} fresh={fresh} />
          </button>
        }
      >
        <FloatMenuLabel>Won the point</FloatMenuLabel>
        {SIDES.map((side) => {
          const chosen = side === point.winner;
          return (
            <FloatMenuItem
              key={side}
              label={names[side]}
              description={
                chosen ? undefined : "Recalculates the scores after this point"
              }
              chosen={chosen}
              onSelect={() => {
                setOpen(false);
                if (!chosen) edit.onPatchPoint?.(point.id, { winner: side });
              }}
            />
          );
        })}
      </FloatMenu>
    </span>
  );
}
