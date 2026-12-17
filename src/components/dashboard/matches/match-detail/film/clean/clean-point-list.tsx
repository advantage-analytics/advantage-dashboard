"use client";

import {
  createContext,
  Fragment,
  memo,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronDown,
  Flag,
  GripVertical,
  MoreHorizontal,
  Undo2,
} from "lucide-react";

import {
  acceptedHint,
  pointHints,
} from "@/components/admin/labels/label-black-mark";
import { RAIL_PRESS } from "@/components/admin/labels/label-black-parts";
import {
  BlackEndedSuggestion,
  settleWellOnArrival,
  settleWellOnReach,
  ShotTray,
  shotResultMenu,
  shotResultPatch,
  shotTrayActions,
  strokeChangePatch,
  TRAY_ACTION_PERMISSION,
} from "@/components/admin/labels/label-black-shot-row";
import {
  RESULT_LABEL,
  sideOptions,
  spinLabel,
  spinOptions,
  STROKE_LABEL,
  STROKE_OPTIONS,
  type SideHands,
  type SideNames,
} from "@/components/admin/labels/label-format";
import { pointMenuActions } from "@/components/admin/labels/label-point-menu";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import {
  allows,
  type LabelRowOperations,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import {
  LabelStartScoreEditor,
  LabelStartScoreLine,
  zeroStartScore,
} from "@/components/admin/labels/label-start-score";
import { errorKindShotId } from "@/components/admin/labels/stroke-keys";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { LabelShotPatch } from "@/lib/services/labels/edit";
import type { FlagStop } from "@/lib/services/labels/flag-nav";
import {
  gameDropPoints,
  gameStartPoint,
  nearestGameDrop,
} from "@/lib/services/labels/game-boundary";
import { gameOverflow } from "@/lib/services/labels/game-shift";
import {
  drawsGhosts,
  isStrokeDataCode,
} from "@/lib/services/labels/marks-state";
import { gameInSetOf, type LabelGame } from "@/lib/services/labels/operations";
import { overflowBandQuestions } from "@/lib/services/labels/overflow-questions";
import { gameKey } from "@/lib/services/labels/score";
import {
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";
import { playedOnResult } from "@/lib/services/labels/shot-derived";
import { cn } from "@/lib/utils";

import { reducedMotionNow } from "../film-motion";
import {
  FilmDarkMenu,
  FilmDarkMenuDivider,
  FilmDarkMenuItem,
  FilmDarkMenuNote,
} from "../film-dark-menu";
import {
  FILM_ROW_ACTION_HELD,
  FILM_ROW_ACTION_ON_REACH,
  FILM_ROW_ACTION_TRANSITION,
} from "../film-row-reveal";
import {
  rallyNumbering,
  shotRowCells,
  shotRowRevealDelay,
  UNMEASURED,
} from "../film-shots";
import type { PointListTools } from "../point-list";
import { WELL_TONE } from "../point-list-tone";
import { directionOptions, directionPatch } from "./clean-direction";
import type { CleanSession } from "./use-clean-session";

/** The cleaning list's width: the console's rail less its time and positions. */
export const CLEAN_LIST_WIDTH = 420;

/** What the tools in the rows read. */
interface CleanContext {
  session: CleanSession;
  names: SideNames;
  hands: SideHands;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  ghosts: boolean;
  /** Verified by Advantage, and not being compared: ticks are not the reader's. */
  verified: boolean;
  flags: ReadonlyMap<string, string>;
  rowById: ReadonlyMap<string, LabelPoint>;
  filmById: ReadonlyMap<string, MatchPoint>;
  playingShotId: string | null;
  /** The shot picked in the list: its arrows, its tray. Null while the film leads. */
  pickedShotId: string | null;
  onSelectShot: (shotId: string) => void;
}
export const CleanListContext = createContext<CleanContext | null>(null);
function useCleanList(): CleanContext {
  const value = use(CleanListContext);
  if (!value) throw new Error("useCleanList is for the cleaning tools");
  return value;
}

/**
 * Clean match's tools for the room's points list (`PointListTools`; Match
 * Cleaning canvas, "The clean list" and "Clean match, distilled"). There is
 * one list: the one the viewer was watching. Cleaning widens it from 320 to
 * 420px and adds to the rows already there — a flag or the point's ⋯ and a
 * tick at each row's end, menus on the open point's shots, a handle on each
 * game — so nothing on screen changes places but the sheet's left edge.
 *
 * The parts are the label console's where the console has them: the shot
 * tray, the suggestion row, the game drag, the tick and its motion. On a
 * verified match only forced / unforced may change: no menus, handles, Split
 * or Delete, and the ticks are Advantage's.
 *
 * Everything writes through the in-browser session (`useCleanSession`); the
 * console's keys are `CleanRail`'s.
 */
export function useCleanTools({
  on,
  session,
  names,
  permissions,
  operations,
  verified,
  pickedShotId,
  playingShotId,
  flagStops,
  onSelectPoint,
  onSelectShot,
  onShowShortcuts,
  onCompare,
  strip,
}: {
  on: boolean;
  session: CleanSession;
  names: SideNames;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  verified: boolean;
  pickedShotId: string | null;
  playingShotId: string | null;
  /** The points to check (`cleanFlagStops`): the rows carry their questions. */
  flagStops: readonly FlagStop[];
  onSelectPoint: (pointId: string) => void;
  onSelectShot: (shotId: string) => void;
  onShowShortcuts: () => void;
  /** Admins: start scoring against an analyst's labels. */
  onCompare?: () => void;
  /** Compare mode's strip, or the last refusal, under the header. */
  strip: React.ReactNode;
}): { tools: PointListTools; context: CleanContext } {
  const { rows, points, marks, scores, adScoring, startScore } = session;
  const { moveGameBoundary } = session;
  const ghosts = drawsGhosts(marks);
  const canDrag = allows({ permissions }, "gameBoundary");
  // The hands the list's own words use, so a direction reads one way.
  const { context: filterContext } = useMatchFilters();
  const { player1, player2 } = filterContext.hands;
  const hands = useMemo<SideHands>(
    () => ({ p1: player1, p2: player2 }),
    [player1, player2],
  );
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const filmById = useMemo(
    () => new Map(points.map((p) => [p.id, p])),
    [points],
  );

  // A point's flag: its first open question, or the score stop's words.
  const flags = useMemo(() => {
    const out = new Map<string, string>();
    for (const stop of flagStops) {
      if (out.has(stop.pointId)) continue;
      const words = "items" in stop ? stop.items[0]?.question : stop.label;
      if (words) out.set(stop.pointId, words);
    }
    return out;
  }, [flagStops]);

  // A game won early: its leftovers' question, in the game's header.
  const { onShiftGameOverflow } = operations;
  const questions = useMemo(
    () =>
      on && canDrag
        ? overflowBandQuestions(
            gameOverflow(rows, adScoring, null, startScore),
            scores.games,
            rows,
            marks.serveSides,
          )
        : null,
    [on, canDrag, rows, adScoring, startScore, scores.games, marks],
  );

  // A game's header in the air and the point it would land above, as the
  // console's rail plans it (`gameDropPoints`): the gap nearest the cursor,
  // and no line where the game already starts.
  const [drag, setDrag] = useState<{
    game: LabelGame;
    before: string | null;
  } | null>(null);
  const dragged = drag?.game ?? null;
  const dropPoints = useMemo(
    () => (dragged ? gameDropPoints(rows, dragged) : null),
    [rows, dragged],
  );

  // Where the video starts: the saved line, or the editor once asked for.
  const [startEditing, setStartEditing] = useState(false);

  const tools = useMemo<PointListTools>(() => {
    const gameOf = (pointId: string): LabelGame | null => {
      const row = rowById.get(pointId);
      return row && row.setNumber !== null && row.gameNumber !== null
        ? { setNumber: row.setNumber, gameNumber: row.gameNumber }
        : null;
    };
    const first = scores.games[0];
    const firstType = first?.gameType ?? "game";
    const same = (a: LabelGame | null, b: LabelGame | null) =>
      a !== null &&
      b !== null &&
      a.setNumber === b.setNumber &&
      a.gameNumber === b.gameNumber;
    const movable = (pointId: string) =>
      canDrag && !same(gameOf(pointId), first ?? null);
    const dropTarget = (event: React.DragEvent): string | null => {
      if (!dragged || !dropPoints || dropPoints.size === 0) return null;
      const start = gameStartPoint(rows, dragged);
      const gaps = [
        ...event.currentTarget.querySelectorAll<HTMLElement>("[data-game-gap]"),
      ].flatMap((gap) => {
        const pointId = gap.dataset.gameGap;
        return pointId && (dropPoints.has(pointId) || pointId === start)
          ? [{ pointId, y: gap.getBoundingClientRect().top }]
          : [];
      });
      const nearest = nearestGameDrop(gaps, event.clientY);
      return nearest === start ? null : nearest;
    };
    return {
      on,
      flags,
      RowEnd,
      RowLead,
      Shots,
      header: (
        <CleanHeader
          canEdit={canDrag}
          canUndo={session.canUndo}
          onUndo={session.undo}
          changed={session.changed}
          startSet={startScore !== null}
          onSetStart={() => setStartEditing(true)}
          onShowShortcuts={onShowShortcuts}
          onResetAll={session.resetAll}
          onCompare={session.compare ? undefined : onCompare}
        />
      ),
      strip: (
        <>
          {strip}
          {startScore !== null && !startEditing ? (
            <div className={RAIL_TONE_CLASS.dark}>
              <LabelStartScoreLine
                start={startScore}
                names={names}
                gameType={firstType}
                onEdit={canDrag ? () => setStartEditing(true) : undefined}
              />
            </div>
          ) : null}
          {startEditing ? (
            <div className={RAIL_TONE_CLASS.dark}>
              <LabelStartScoreEditor
                initial={startScore}
                defaultServer={first?.server ?? "p1"}
                names={names}
                gameType={firstType}
                onCancel={() => setStartEditing(false)}
                onSave={(start) => {
                  setStartEditing(false);
                  session.setStartScore(start);
                }}
              />
            </div>
          ) : null}
        </>
      ),
      bandProps: (pointId) => {
        const game = gameOf(pointId);
        if (!game || !movable(pointId)) return {};
        return {
          draggable: true,
          "data-game-draggable": "",
          "data-dragging": same(dragged, game) ? "" : undefined,
          onDragStart: (event: React.DragEvent) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", "");
            setDrag({ game, before: null });
          },
          onDragEnd: () => setDrag(null),
        } as React.HTMLAttributes<HTMLDivElement>;
      },
      bandLead: (pointId) =>
        movable(pointId) ? (
          <GripVertical
            data-game-grip=""
            className="label-court-view-in size-3.5 text-white/35 transition-colors duration-[var(--duration-hover)] group-hover/band:text-white/80"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : canDrag ? (
          // The first game starts where the film does: no game before it to
          // trade a point with.
          <ChromeTooltip label="The first game can’t be moved" side="top">
            <span
              data-game-fixed=""
              role="img"
              aria-label="The first game can’t be moved"
              className="label-court-view-in -my-1 flex size-[22px] items-center justify-center text-white/[0.14]"
            >
              <GripVertical
                className="size-3.5"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </span>
          </ChromeTooltip>
        ) : null,
      bandEnd: (pointId) => {
        const game = gameOf(pointId);
        const q = game ? questions?.get(gameKey(game)) : undefined;
        if (!q) return null;
        return (
          <span
            data-game-question=""
            className="mono tabular flex items-center gap-2 text-[10px] text-[rgb(252,211,77)]"
          >
            <ChromeTooltip label={q.title} side="bottom" wrap>
              <span>{q.text}</span>
            </ChromeTooltip>
            {q.actions.map((a) => (
              <button
                key={a.label}
                type="button"
                draggable={false}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={
                  a.kind === "recheck"
                    ? () => onSelectPoint(a.pointId)
                    : () => onShiftGameOverflow(a.fromPointId)
                }
                className="cursor-pointer rounded-[4px] underline underline-offset-[3px] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none"
              >
                {a.label}
              </button>
            ))}
          </span>
        );
      },
      gap: (pointId) =>
        drag ? (
          <div
            data-game-gap={pointId}
            data-game-drop={drag.before === pointId ? "" : undefined}
            aria-hidden="true"
            className="pointer-events-none relative z-[1] h-0"
          >
            {drag.before === pointId ? (
              <span className="absolute inset-x-2 -top-px h-0.5 rounded-full bg-[var(--blue)]" />
            ) : null}
          </div>
        ) : null,
      scroller: drag
        ? {
            onDragOver: (event) => {
              const before = dropTarget(event);
              if (before !== null) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }
              if (before !== drag.before) setDrag({ game: drag.game, before });
            },
            onDrop: (event) => {
              const before = dropTarget(event);
              setDrag(null);
              if (before === null) return;
              event.preventDefault();
              moveGameBoundary(drag.game, before);
            },
          }
        : {},
    };
  }, [
    on,
    rowById,
    rows,
    scores.games,
    canDrag,
    dragged,
    dropPoints,
    drag,
    flags,
    questions,
    names,
    session,
    startScore,
    startEditing,
    strip,
    onShowShortcuts,
    onCompare,
    onSelectPoint,
    onShiftGameOverflow,
    moveGameBoundary,
  ]);

  const context = useMemo<CleanContext>(
    () => ({
      session,
      names,
      hands,
      permissions,
      operations,
      ghosts,
      verified,
      flags,
      rowById,
      filmById,
      playingShotId,
      pickedShotId,
      onSelectShot,
    }),
    [
      session,
      names,
      hands,
      permissions,
      operations,
      ghosts,
      verified,
      flags,
      rowById,
      filmById,
      playingShotId,
      pickedShotId,
      onSelectShot,
    ],
  );
  return { tools, context };
}

/* ── The header ────────────────────────────────────────────────────────── */

const HEADER_ICON =
  "mb-[7px] inline-flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white [&>svg]:opacity-70 hover:bg-white/[0.08] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent";

function HeaderIcon({
  label,
  shortcut,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <ChromeTooltip label={label} shortcut={shortcut} side="bottom">
      {/* A span carries the tooltip: a disabled button fires no hover. */}
      <span className="inline-flex">
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          className={cn(HEADER_ICON, RAIL_PRESS)}
        >
          {children}
        </button>
      </span>
    </ChromeTooltip>
  );
}

/** Undo and the ⋯, beside the list's own count and collapse. */
function CleanHeader({
  canUndo,
  onUndo,
  ...menu
}: {
  canUndo: boolean;
  onUndo: () => void;
} & React.ComponentProps<typeof SessionMenu>) {
  return (
    <span className="label-court-view-in flex items-center gap-0.5">
      <HeaderIcon
        label="Undo"
        shortcut="⌘Z"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
      </HeaderIcon>
      <SessionMenu {...menu} />
    </span>
  );
}

/** The header's ⋯: what a clean needs once, kept out of the way. */
function SessionMenu({
  canEdit,
  changed,
  startSet,
  onSetStart,
  onShowShortcuts,
  onResetAll,
  onCompare,
}: {
  canEdit: boolean;
  changed: number;
  startSet: boolean;
  onSetStart: () => void;
  onShowShortcuts: () => void;
  onResetAll: () => void;
  onCompare?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label="Cleaning"
      width={250}
      trigger={
        <button
          type="button"
          aria-label="More"
          data-clean-more=""
          className={cn(HEADER_ICON, RAIL_PRESS, open && "bg-white/[0.12]")}
        >
          <MoreHorizontal
            className="size-3.5"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </button>
      }
    >
      <FilmDarkMenuItem
        label="Keyboard shortcuts"
        onSelect={pick(onShowShortcuts)}
      />
      {canEdit && !startSet ? (
        <FilmDarkMenuItem
          label="Where the video starts…"
          description="For a film that starts after 0–0"
          onSelect={pick(onSetStart)}
        />
      ) : null}
      {onCompare ? (
        <FilmDarkMenuItem
          label="Compare with the analyst"
          onSelect={pick(onCompare)}
        />
      ) : null}
      {changed > 0 ? (
        <>
          <FilmDarkMenuDivider />
          <FilmDarkMenuItem
            label="Undo all changes"
            description="Back to Advantage's reading"
            onSelect={pick(onResetAll)}
          />
        </>
      ) : null}
      <FilmDarkMenuNote>
        Prototype: changes last until you leave the page.
      </FilmDarkMenuNote>
    </FilmDarkMenu>
  );
}

/* ── A row's own tools ─────────────────────────────────────────────────── */

/** Before the score: the flag or, reached for, the point's ⋯ in its place. */
const RowLead = memo(function RowLead({
  pointId,
  open,
}: {
  pointId: string;
  open: boolean;
}) {
  const { rowById, flags, verified } = useCleanList();
  const point = rowById.get(pointId);
  if (!point || verified) return null;
  return (
    <RowLeadParts point={point} open={open} flagged={flags.has(pointId)} />
  );
});

const RowLeadParts = memo(function RowLeadParts({
  point,
  open,
  flagged,
}: {
  point: LabelPoint;
  open: boolean;
  flagged: boolean;
}) {
  return (
    <span className="relative flex size-[22px] shrink-0 items-center justify-center">
      {flagged ? (
        <Flag
          className={cn(
            "absolute size-3 text-[rgb(252,211,77)] transition-opacity duration-[var(--duration-hover)]",
            open
              ? "opacity-0"
              : "group-focus-within/row:opacity-0 group-hover/row:opacity-0 touch:opacity-0",
          )}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      ) : null}
      <span
        className={cn(
          FILM_ROW_ACTION_TRANSITION,
          open
            ? FILM_ROW_ACTION_HELD
            : cn(
                FILM_ROW_ACTION_ON_REACH,
                "has-[[aria-expanded=true]]:opacity-100",
              ),
        )}
      >
        <PointMenu point={point} />
      </span>
    </span>
  );
});

/** After the score: the tick. */
const RowEnd = memo(function RowEnd({
  pointId,
  open,
}: {
  pointId: string;
  open: boolean;
}) {
  const { rowById, verified, operations } = useCleanList();
  const point = rowById.get(pointId);
  if (!point) return null;
  return (
    <RowEndParts
      point={point}
      open={open}
      verified={verified}
      onSetChecked={operations.onSetChecked}
    />
  );
});

const RowEndParts = memo(function RowEndParts({
  point,
  open,
  verified,
  onSetChecked,
}: {
  point: LabelPoint;
  open: boolean;
  verified: boolean;
  onSetChecked: (pointId: string, checked: boolean) => void;
}) {
  const checked = point.checkedAt !== null;
  const justChecked = useJustChecked(checked);
  const number = point.pointIndex + 1;
  if (verified) {
    return (
      <span className="flex size-[22px] shrink-0 items-center justify-center text-[var(--success)]">
        <Check className="size-3.5" strokeWidth={2.2} aria-label="Verified" />
      </span>
    );
  }
  const tick = (
    <button
      type="button"
      data-check-row=""
      // The glyph answers a tick made while the row is on screen, by the
      // click or by ⌘↩; a row that mounts ticked plays nothing.
      data-just-checked={justChecked ? "" : undefined}
      aria-pressed={checked}
      aria-label={`Point ${number} checked`}
      onClick={() => onSetChecked(point.id, !checked)}
      className={cn(
        "flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        RAIL_PRESS,
        checked
          ? "text-[var(--success)]"
          : open
            ? "text-white/50 hover:text-white"
            : "text-white/[0.22] group-hover/row:text-white/50 hover:text-white",
      )}
    >
      <Check
        className="label-check-in size-3.5"
        strokeWidth={2.2}
        aria-hidden="true"
      />
    </button>
  );
  // The open row's tick alone has a tooltip: one on every row is much of what
  // a match's list costs, and the others carry its words for a reader who
  // needs them.
  if (!open) return tick;
  return (
    <ChromeTooltip
      label={checked ? "Uncheck point" : "Mark point checked"}
      shortcut="⌘↩"
      side="top"
    >
      {tick}
    </ChromeTooltip>
  );
});

/** True from the moment a mounted row is ticked until it is unticked. */
function useJustChecked(checked: boolean): boolean {
  const [was, setWas] = useState(checked);
  const [just, setJust] = useState(false);
  if (was !== checked) {
    setWas(checked);
    setJust(checked);
  }
  return just;
}

/* ── The point's ⋯ ─────────────────────────────────────────────────────── */

function PointMenu({ point }: { point: LabelPoint }) {
  const [open, setOpen] = useState(false);
  // The menu's own machinery arrives with the first press.
  const [made, setMade] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const number = point.pointIndex + 1;
  const trigger = (
    <button
      type="button"
      aria-label={`Point ${number} actions`}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-point-menu=""
      onClick={
        made
          ? undefined
          : () => {
              setMade(true);
              setOpen(true);
            }
      }
      className={cn(
        "inline-flex size-[22px] cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-white/75 hover:bg-white/[0.14] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        RAIL_PRESS,
        open && "bg-white/[0.14] text-white",
      )}
    >
      <MoreHorizontal
        className="size-3.5"
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </button>
  );
  if (!made) return trigger;
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label={`Point ${number}`}
      width={236}
      trigger={trigger}
    >
      {/* Planned only while open: it scans every row. */}
      {open ? <PointMenuItems point={point} close={close} /> : null}
    </FilmDarkMenu>
  );
}

function PointMenuItems({
  point,
  close,
}: {
  point: LabelPoint;
  close: () => void;
}) {
  const { session, names, operations, permissions, ghosts } = useCleanList();
  const may = (action: RailAction) => allows({ permissions }, action);
  const plan = pointMenuActions(
    point,
    {
      points: session.rows,
      names,
      adScoring: session.adScoring,
      matchTiebreakSet: null,
      startScore: session.startScore,
      onPatchPoint: session.patchPoint,
      ghosts,
    },
    operations,
  );
  const item = (
    label: string,
    run: (() => void) | null | undefined,
    description?: string,
  ) =>
    run ? (
      <FilmDarkMenuItem
        key={label}
        label={label}
        description={description}
        onSelect={() => {
          close();
          run();
        }}
      />
    ) : null;
  const groups = [
    [
      ...(may("gameBoundary") ? gameMoves(point, session) : []).map((m) =>
        item(m.label, m.run, m.description),
      ),
      may("combinePoints")
        ? item("Combine with point above", plan.combineAbove?.run)
        : null,
      may("combinePoints")
        ? item("Combine with point below", plan.combineBelow?.run)
        : null,
      may("switchPlayers")
        ? item(
            "Switch players",
            plan.switchPlayers?.run,
            plan.switchPlayers?.contradicts
              ? plan.switchPlayers.description
              : undefined,
          )
        : null,
    ],
    may("letOrNotAPoint")
      ? [
          item("Mark as a let", plan.markLet),
          item("Not a point", plan.markNotAPoint),
          item("Count this point", plan.countPoint),
        ]
      : [],
    may("resetPoint") ? [item("Reset point", plan.reset)] : [],
  ]
    .map((group) => group.filter((node) => node !== null))
    .filter((group) => group.length > 0);
  return groups.map((group, i) => (
    <Fragment key={i}>
      {i > 0 ? <FilmDarkMenuDivider /> : null}
      {group}
    </Fragment>
  ));
}

/**
 * "Move to game N": a game's first point back into the game before it, or
 * its last point on into the next — by moving that game's start
 * (`moveGameBoundary`), as dragging the band does. Only within a set, and
 * only while the game keeps a point.
 */
export function gameMoves(
  row: LabelPoint,
  session: Pick<CleanSession, "rows" | "moveGameBoundary">,
): { label: string; description: string; run: () => void }[] {
  if (row.setNumber === null || row.gameNumber === null) return [];
  const live = session.rows.filter((p) => p.status !== "deleted");
  const at = live.findIndex((p) => p.id === row.id);
  const same = (p: LabelPoint | undefined) =>
    p !== undefined &&
    p.setNumber === row.setNumber &&
    p.gameNumber === row.gameNumber;
  const before = live[at - 1];
  const after = live[at + 1];
  const gameOf = (p: LabelPoint): LabelGame => ({
    setNumber: p.setNumber!,
    gameNumber: p.gameNumber!,
  });
  const nameOf = (p: LabelPoint) =>
    `game ${gameInSetOf(session.rows, gameOf(p))}`;
  const out: { label: string; description: string; run: () => void }[] = [];
  if (
    before &&
    !same(before) &&
    before.setNumber === row.setNumber &&
    same(after)
  ) {
    out.push({
      label: `Move to ${nameOf(before)}`,
      description: `The next point then starts ${nameOf(row)}`,
      run: () => session.moveGameBoundary(gameOf(row), after!.id),
    });
  }
  if (
    after &&
    !same(after) &&
    after.setNumber === row.setNumber &&
    same(before)
  ) {
    out.push({
      label: `Move to ${nameOf(after)}`,
      description: `This point then starts ${nameOf(after)}`,
      run: () => session.moveGameBoundary(gameOf(after), row.id),
    });
  }
  return out;
}

/**
 * The checks' questions a reviewer is asked on the open point, each under its
 * shot: the ones that can move the score and can be answered. The greys (a
 * placement, a volley) are the console's own business. Y reads the same list.
 */
export function cleanHints(
  point: LabelPoint,
  marks: CleanSession["marks"],
  names: SideNames,
  edit: Parameters<typeof pointHints>[3],
): ReturnType<typeof pointHints> {
  return pointHints(point, marks, names, edit).filter(
    (hint) => !isStrokeDataCode(hint.code) && hint.actions.length > 0,
  );
}

/** "Did the point end here? 1 shot follows": the question alone fits 420px. */
function asQuestion<T extends { label: string }>(hint: T): T {
  const end = hint.label.indexOf("?");
  return end === -1 ? hint : { ...hint, label: hint.label.slice(0, end + 1) };
}

/* ── The open point's shots ────────────────────────────────────────────── */

/**
 * # · player · stroke · spin · direction · call: the watching list's columns,
 * on its tracks (12px, then 57px, 8px apart), with spin let in. The rows are
 * as wide as the cleaning list from the first frame, so as the sheet opens it
 * uncovers the columns instead of squeezing them.
 */
const SHOT_GRID =
  "grid min-w-[420px] grid-cols-[12px_57px_minmax(0,1fr)_62px_92px_40px] items-center gap-x-2 h-[34px] px-[14px] text-[11px] leading-[14px]";

const Shots = memo(function Shots({
  pointId,
  still,
}: {
  pointId: string;
  still: boolean;
}) {
  const { rowById, filmById } = useCleanList();
  const point = rowById.get(pointId);
  const film = filmById.get(pointId);
  return point && film ? (
    <OpenPoint key={pointId} point={point} film={film} still={still} />
  ) : null;
});

function OpenPoint({
  point,
  film,
  still,
}: {
  point: LabelPoint;
  film: MatchPoint;
  /** Already open as the list turned: the shots are simply there. */
  still: boolean;
}) {
  const {
    session,
    names,
    operations,
    permissions,
    ghosts,
    pickedShotId,
    playingShotId,
    onSelectShot,
  } = useCleanList();
  // Opened by the reader, its shots are brought into view once unfolded
  // (250ms); or, where they are taller than the list, its row to the top.
  const wellRef = useRef<HTMLDivElement>(null);
  const [unfolds] = useState(!still);
  useEffect(() => {
    if (!unfolds) return;
    const unfolded = window.setTimeout(() => {
      const well = wellRef.current;
      const scroller = well?.closest<HTMLElement>(".overflow-y-auto");
      if (!well || !scroller) return;
      const box = scroller.getBoundingClientRect();
      const at = well.getBoundingClientRect();
      const under = at.bottom - box.bottom;
      if (under <= 0) return;
      scroller.scrollBy({
        top: Math.min(under + 8, at.top - 52 - box.top),
        behavior: reducedMotionNow() ? "auto" : "smooth",
      });
    }, 270);
    return () => window.clearTimeout(unfolded);
  }, [unfolds]);
  const numbering = useMemo(() => rallyNumbering(film.shots), [film]);
  const filmShots = new Map((film.shots ?? []).map((s) => [s.id, s]));
  const may = (action: RailAction) => allows({ permissions }, action);
  const shots = liveShotsInOrder(point, ghosts);
  const edit = {
    editable: true,
    onPatchPoint: session.patchPoint,
    onPatchShot: session.patchShot,
    operations,
  };
  const hints = may("stroke")
    ? cleanHints(point, session.marks, names, edit)
    : [];
  const accepted = acceptedHint(hints, point, pickedShotId);
  const shotIds = new Set(shots.map((s) => s.id));
  const hintRows = (shotId: string | null) =>
    hints
      .filter((h) =>
        shotId === null
          ? !h.afterShotId || !shotIds.has(h.afterShotId)
          : h.afterShotId === shotId,
      )
      .map((hint) => (
        <BlackEndedSuggestion
          key={hint.code}
          hint={asQuestion(hint)}
          point={point}
          edit={edit}
          accepted={hint === accepted}
        />
      ));
  const errorShotId = errorKindShotId(point);
  return (
    <div
      ref={wellRef}
      data-clean-open-point=""
      className={cn(
        RAIL_TONE_CLASS.dark,
        unfolds ? "film-shot-well-open" : "film-shot-well-still",
      )}
      onAnimationEnd={unfolds ? settleWellOnArrival : undefined}
      onPointerDownCapture={unfolds ? settleWellOnReach : undefined}
      onKeyDownCapture={unfolds ? settleWellOnReach : undefined}
    >
      <div className={WELL_TONE.dark.inner}>
        {shots.map((shot, i) => {
          const picked = shot.id === pickedShotId;
          const number = numbering.numbers.get(shot.id) ?? i + 1;
          const errorKind =
            errorShotId === shot.id && may("errorKind")
              ? {
                  kind: point.errorKind,
                  pick: (kind: "forced" | "unforced") => {
                    if (kind !== point.errorKind) {
                      session.patchPoint(point.id, { error_kind: kind });
                    }
                  },
                }
              : null;
          // Reset shot is R and Undo: the tray keeps to the two that matter.
          const actions = picked
            ? shotTrayActions({
                shot,
                number,
                point,
                pointNumber: point.pointIndex + 1,
                operations,
              }).filter(
                (a) => a.key !== "reset" && may(TRAY_ACTION_PERMISSION[a.key]),
              )
            : [];
          return (
            <div key={shot.id}>
              <CleanShotRow
                shot={shot}
                film={filmShots.get(shot.id) ?? null}
                point={point}
                next={shots[i + 1] ?? null}
                number={number}
                order={i + 1}
                picked={picked}
                lit={pickedShotId === null && shot.id === playingShotId}
                onSelect={onSelectShot}
              />
              {picked && (actions.length > 0 || errorKind) ? (
                <ShotTray
                  number={number}
                  actions={actions}
                  errorKind={errorKind}
                />
              ) : null}
              {hintRows(shot.id)}
            </div>
          );
        })}
        {hintRows(null)}
      </div>
    </div>
  );
}

function CleanShotRow({
  shot,
  film,
  next,
  point,
  number,
  order,
  picked,
  lit,
  onSelect,
}: {
  shot: LabelShot;
  /** The same shot as the film reads it: where it went. */
  film: MatchShot | null;
  /** The shot that answered it, if any. */
  next: LabelShot | null;
  point: LabelPoint;
  number: number;
  order: number;
  picked: boolean;
  /** The film is on this shot, and none is picked. */
  lit: boolean;
  onSelect: (shotId: string) => void;
}) {
  const { session, names, hands, permissions } = useCleanList();
  const may = (action: RailAction) => allows({ permissions }, action);
  const patch = (values: LabelShotPatch | null) => {
    if (values) session.patchShot(shot.id, values);
  };
  const select = () => onSelect(shot.id);
  // In the watching list's own words, so nothing is renamed as it turns.
  const side = shot.hitter;
  const placed = film
    ? shotRowCells(film, number, "", null, side ? hands[side] : null).placement
    : null;
  const direction = placed && placed !== UNMEASURED ? placed : null;
  // An empty call the next shot settles: it played the ball, so it was in.
  const result = playedOnResult(shot, next, point.ending);
  const results = shotResultMenu(shot, false);
  const cell = { picked, lit, number, onReach: select };
  return (
    <div
      data-row="shot"
      data-shot-id={shot.id}
      data-selected={picked ? "" : undefined}
      onClick={(event) => {
        if ((event.target as Element).closest("[data-cell]")) return;
        select();
      }}
      style={{ animationDelay: `${shotRowRevealDelay(order)}ms` }}
      className={cn(
        SHOT_GRID,
        "film-shot-row-in group/shot cursor-pointer transition-colors duration-200",
        picked || lit ? WELL_TONE.dark.lit : WELL_TONE.dark.rest,
      )}
    >
      <button
        type="button"
        aria-label={`Shot ${number}`}
        aria-pressed={picked}
        onClick={(event) => {
          event.stopPropagation();
          select();
        }}
        className={cn(
          "mono tabular h-[22px] cursor-pointer rounded-[var(--radius-button)] text-left text-[10px] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          "text-white/35",
        )}
      >
        {number}
      </button>
      <ValueMenu
        {...cell}
        name="player"
        text={shot.hitter ? names[shot.hitter] : null}
        value={shot.hitter}
        options={
          may("hitter") ? sideOptions(names).filter((o) => o.value) : null
        }
        onPick={(value) => patch({ hitter: value as LabelSide })}
      />
      <ValueMenu
        {...cell}
        name="stroke"
        strong
        text={shot.stroke ? STROKE_LABEL[shot.stroke] : null}
        value={shot.stroke}
        options={may("stroke") ? STROKE_OPTIONS : null}
        onPick={(value) =>
          patch(strokeChangePatch(shot, value as LabelShotPatch["stroke"]))
        }
      />
      <ValueMenu
        {...cell}
        name="spin"
        text={spinLabel(shot.stroke, shot.spin)}
        value={shot.spin}
        options={may("spin") ? spinOptions(shot.stroke) : null}
        onPick={(value) => patch({ spin: value as LabelShotPatch["spin"] })}
      />
      <ValueMenu
        {...cell}
        name="direction"
        text={direction}
        value={direction}
        options={
          may("positions")
            ? () =>
                directionOptions(shot, hands).map((d) => ({
                  value: d,
                  label: d,
                }))
            : null
        }
        onPick={(value) => patch(directionPatch(shot, value, hands))}
      />
      <ValueMenu
        {...cell}
        name="call"
        end
        missed={
          (result === "out" || result === "net") &&
          point.shots.filter((s) => s.status !== "deleted").at(-1)?.id ===
            shot.id
        }
        text={result ? RESULT_LABEL[result] : null}
        value={result}
        options={may("result") && results ? results.options : null}
        onPick={(value) => patch(shotResultPatch(value, results?.derived))}
      />
    </div>
  );
}

interface ValueOption {
  value: string;
  label: string;
  description?: string;
  divider?: boolean;
}

/**
 * One value of a shot, and its menu. On the picked shot all five wear a
 * quiet arrow, so it reads as a row of menus; on any other, only the value
 * under the pointer answers (or under focus), with a ground that holds its
 * word and its arrow. Pointing at a row never lights all of it. Opening one
 * picks the shot. Without `options` it only reads.
 */
function ValueMenu({
  name,
  number,
  text,
  value,
  options,
  picked,
  lit,
  strong = false,
  missed = false,
  end = false,
  onReach,
  onPick,
}: {
  name: string;
  number: number;
  text: string | null;
  value: string | null;
  options: readonly ValueOption[] | (() => readonly ValueOption[]) | null;
  picked: boolean;
  lit: boolean;
  strong?: boolean;
  missed?: boolean;
  /** The call: on the row's right edge, under the tick. */
  end?: boolean;
  onReach: () => void;
  onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ink = missed
    ? "text-[#F87171]"
    : picked || (lit && strong)
      ? "text-white"
      : strong
        ? "text-white/[0.72]"
        : "text-white/50";
  const words = (
    <span className="min-w-0 truncate">
      {text ?? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">Not set</span>
        </>
      )}
    </span>
  );
  if (!options) {
    return (
      <span
        className={cn(
          "flex min-w-0",
          strong && "font-medium",
          end && "justify-end",
          ink,
        )}
      >
        {words}
      </span>
    );
  }
  return (
    <span data-cell="" className={cn("flex min-w-0", end && "justify-end")}>
      <FilmDarkMenu
        open={open}
        onOpenChange={(next) => {
          if (next && !picked) onReach();
          setOpen(next);
        }}
        label={`Shot ${number} ${name}`}
        width={name === "call" ? 232 : name === "direction" ? 150 : 176}
        align={end ? "end" : "start"}
        trigger={
          <button
            type="button"
            data-value-menu={name}
            aria-label={`Shot ${number} ${name}: ${text ?? "not set"}`}
            className={cn(
              "group/value inline-flex h-6 max-w-[calc(100%+15px)] min-w-0 shrink-0 cursor-pointer items-center gap-[3px] rounded-[var(--radius-button)] px-[5px] hover:bg-white/[0.1] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
              end ? "-mr-[5px]" : "-ml-[5px]",
              strong && "font-medium",
              ink,
              RAIL_PRESS,
              open && "bg-white/[0.1] text-white",
            )}
          >
            {words}
            <ChevronDown
              className={cn(
                "size-2.5 shrink-0 text-white/45 transition-opacity duration-[var(--duration-hover)]",
                picked || open
                  ? "opacity-100"
                  : end
                    ? // The call keeps the arrow's room, so it never shifts.
                      "opacity-0 group-hover/value:opacity-100 group-focus-visible/value:opacity-100"
                    : // The others have their whole track for words at rest.
                      "hidden group-hover/value:block group-focus-visible/value:block",
              )}
              strokeWidth={2}
              aria-hidden="true"
            />
          </button>
        }
      >
        {open
          ? (typeof options === "function" ? options() : options).map(
              (option) => (
                // A fragment: a row is as wide as the menu only as its child.
                <Fragment key={option.value}>
                  {option.divider ? <FilmDarkMenuDivider /> : null}
                  <FilmDarkMenuItem
                    label={option.label}
                    description={option.description}
                    chosen={option.value === value}
                    onSelect={() => {
                      setOpen(false);
                      if (option.value !== value) onPick(option.value);
                    }}
                  />
                </Fragment>
              ),
            )
          : null}
      </FilmDarkMenu>
    </span>
  );
}
