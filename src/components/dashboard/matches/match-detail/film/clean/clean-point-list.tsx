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
  MoreHorizontal,
  PanelRightClose,
  Undo2,
} from "lucide-react";

import { pointSentence } from "@/components/admin/labels/label-black-format";
import {
  acceptedHint,
  pointHints,
} from "@/components/admin/labels/label-black-mark";
import { RAIL_PRESS } from "@/components/admin/labels/label-black-parts";
import { pointRowSlide } from "@/components/admin/labels/label-black-point-row";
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
  labelHands,
  placementLabel,
  pointSummary,
  RESULT_LABEL,
  sideOptions,
  spinLabel,
  spinOptions,
  STROKE_LABEL,
  STROKE_OPTIONS,
  type SideHands,
  type SideNames,
} from "@/components/admin/labels/label-format";
import { LabelGameBand } from "@/components/admin/labels/label-game-band";
import { pointMenuActions } from "@/components/admin/labels/label-point-menu";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import {
  allows,
  type LabelRowOperations,
  type PlayingWindow,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import {
  LabelStartScoreEditor,
  LabelStartScoreLine,
  zeroStartScore,
} from "@/components/admin/labels/label-start-score";
import { errorKindShotId } from "@/components/admin/labels/stroke-keys";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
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
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";
import { playedOnResult } from "@/lib/services/labels/shot-derived";
import { cn } from "@/lib/utils";

import { filmProgressWidth } from "../film-clock";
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
import { shotRowRevealDelay } from "../film-shots";
import { LIST_TONE, ROW_TONE } from "../point-list-tone";
import { useViewerMark } from "../use-viewer-mark";
import { directionOptions, directionPatch } from "./clean-direction";
import type { CleanSession } from "./use-clean-session";

/** The cleaning list's width: the console's rail less its time and positions. */
export const CLEAN_LIST_WIDTH = 420;

/** What the open rows read without re-rendering every row with it. */
interface ListContext {
  session: CleanSession;
  names: SideNames;
  hands: SideHands;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  ghosts: boolean;
}
const CleanListContext = createContext<ListContext | null>(null);
function useCleanList(): ListContext {
  const value = use(CleanListContext);
  if (!value) throw new Error("useCleanList is for CleanPointList's rows");
  return value;
}

/**
 * Clean match's list (Match Cleaning canvas, "The clean list" with "Clean
 * match, distilled", 2026-12-16): the label console's list at 420px, less its
 * time and coordinate columns, which a reviewer never sees. What it shares
 * with the console is the console's own — the game bands and their drag, the
 * tray under the picked shot, the suggestion row, the tick and the motion
 * (`film-shot-well-open`, `film-shot-row-in`, `label-check-in`, the score
 * sliding aside for the ⋯) — so the two read and move as one list.
 *
 * Every value of a shot is a menu: player, stroke, spin, direction and call.
 * The arrows are drawn on the picked shot and appear on hover on the others.
 * Each row ends in a tick that stays in view, the open row's too (⌘↩).
 *
 * On a verified match only forced / unforced may change: the list reads, with
 * no arrows, grips, Split or Delete, and the ticks are Advantage's.
 *
 * Everything writes through the in-browser session (`useCleanSession`); the
 * console's keys are `CleanRail`'s.
 */
export function CleanPointList({
  session,
  names,
  permissions,
  operations,
  verified,
  openPointId,
  playingPointId,
  playingShotId,
  playingWindow,
  pickedShotId,
  flagStops,
  onSelectPoint,
  onSelectShot,
  onShowShortcuts,
  onCollapse,
  onCompare,
  strip,
}: {
  session: CleanSession;
  names: SideNames;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  /** Verified by Advantage, and not being compared: ticks are not the reader's. */
  verified: boolean;
  openPointId: string | null;
  playingPointId: string | null;
  playingShotId: string | null;
  playingWindow: PlayingWindow | null;
  /** The shot picked in the list: its menus, its tray. Null while the film leads. */
  pickedShotId: string | null;
  /** The points to check (`cleanFlagStops`): the rows carry their questions. */
  flagStops: readonly FlagStop[];
  onSelectPoint: (pointId: string) => void;
  onSelectShot: (shotId: string) => void;
  onShowShortcuts: () => void;
  onCollapse?: () => void;
  /** Admins: start scoring against an analyst's labels. */
  onCompare?: () => void;
  /** Compare mode's strip, or the last refusal, under the header. */
  strip: React.ReactNode;
}) {
  const t = LIST_TONE.dark;
  const sides = useMatchSides();
  const workspace = useViewerMark();
  const youIsPlayer1 = sides.you.isPlayer1;
  const { rows, marks, scores, adScoring, startScore, moveGameBoundary } =
    session;
  const ghosts = drawsGhosts(marks);
  const hands = useMemo(() => labelHands(rows), [rows]);
  const canDrag = allows({ permissions }, "gameBoundary");

  // A point's flag: its first open question, or the score stop's words.
  const flagByPoint = useMemo(() => {
    const out = new Map<string, string>();
    for (const stop of flagStops) {
      if (out.has(stop.pointId)) continue;
      const words = "items" in stop ? stop.items[0]?.question : stop.label;
      if (words) out.set(stop.pointId, words);
    }
    return out;
  }, [flagStops]);

  const live = useMemo(
    () => rows.filter((p) => p.status !== "deleted"),
    [rows],
  );
  // Each game's band above its first point, the score read your way round.
  const bandBefore = useMemo(() => {
    const byKey = new Map(scores.games.map((g) => [gameKey(g), g]));
    const out = new Map<string, (typeof scores.games)[number]>();
    for (const point of live) {
      if (point.setNumber === null || point.gameNumber === null) continue;
      const key = gameKey(point as LabelGame);
      const band = byKey.get(key);
      if (!band) continue;
      byKey.delete(key);
      out.set(
        point.id,
        youIsPlayer1
          ? band
          : {
              ...band,
              gamesBefore: band.gamesBefore.split("–").reverse().join("–"),
            },
      );
    }
    return out;
  }, [live, scores, youIsPlayer1]);
  const firstBandId = live[0]?.id ?? null;

  // A game won early: its leftovers' question, on the bands.
  const { onShiftGameOverflow } = operations;
  const bandQuestions = useMemo(() => {
    if (!canDrag) return null;
    const asked = overflowBandQuestions(
      gameOverflow(rows, adScoring, null, startScore),
      scores.games,
      rows,
      marks.serveSides,
    );
    return new Map(
      [...asked].map(([key, q]) => [
        key,
        {
          text: q.text,
          title: q.title,
          actions: q.actions.map((a) => ({
            label: a.label,
            run:
              a.kind === "recheck"
                ? () => onSelectPoint(a.pointId)
                : () => onShiftGameOverflow(a.fromPointId),
          })),
        },
      ]),
    );
  }, [
    canDrag,
    rows,
    adScoring,
    startScore,
    scores.games,
    marks,
    onSelectPoint,
    onShiftGameOverflow,
  ]);

  // A band in the air and the point it would land above, as the console's
  // rail plans it (`gameDropPoints`): the gap nearest the cursor, and no line
  // where the band already sits.
  const [drag, setDrag] = useState<{
    game: LabelGame;
    before: string | null;
  } | null>(null);
  const dragged = drag?.game ?? null;
  const dropPoints = useMemo(
    () => (dragged ? gameDropPoints(rows, dragged) : null),
    [rows, dragged],
  );
  const dragHandlers = useMemo(
    () =>
      canDrag
        ? {
            onStart: (game: LabelGame, event: React.DragEvent) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", "");
              setDrag({ game, before: null });
            },
            onEnd: () => setDrag(null),
          }
        : undefined,
    [canDrag],
  );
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

  // Where the video starts: the saved line, or the editor once asked for.
  const [startEditing, setStartEditing] = useState(false);
  const firstGame = scores.games[0];
  const firstServer: LabelSide = firstGame?.server ?? "p1";
  const firstGameType = firstGame?.gameType ?? "game";

  // The open point stays in view as the flags and arrows move it.
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Once its shots have unfolded (250ms) they are brought in too, or, where
  // they are taller than the list, its row to the top.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!openPointId || !scroller) return;
    const row = scroller.querySelector<HTMLElement>(
      `[data-point-id="${CSS.escape(openPointId)}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
    const unfolded = window.setTimeout(() => {
      const group = row?.parentElement;
      if (!group) return;
      const under =
        group.getBoundingClientRect().bottom -
        scroller.getBoundingClientRect().bottom;
      const above =
        row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      if (under <= 0) return;
      scroller.scrollBy({
        top: Math.min(under + 8, above),
        behavior: reducedMotionNow() ? "auto" : "smooth",
      });
    }, 270);
    return () => window.clearTimeout(unfolded);
  }, [openPointId]);

  const context = useMemo<ListContext>(
    () => ({ session, names, hands, permissions, operations, ghosts }),
    [session, names, hands, permissions, operations, ghosts],
  );
  const { onSetChecked } = operations;
  const you = useMemo(
    () => ({
      initials: sides.you.initials,
      crestUrl: sides.you.player.crestUrl ?? null,
    }),
    [sides.you.initials, sides.you.player.crestUrl],
  );
  const opp = useMemo(
    () => ({
      initials: sides.opp.initials,
      crestUrl: sides.opp.player.crestUrl ?? null,
    }),
    [sides.opp.initials, sides.opp.player.crestUrl],
  );

  return (
    <CleanListContext value={context}>
      <section
        aria-label="Clean match"
        data-clean-list=""
        className={cn(
          RAIL_TONE_CLASS.dark,
          "flex min-h-0 flex-1 flex-col text-white",
        )}
      >
        <div className={t.header}>
          <HeaderIcon
            label="Undo"
            shortcut="⌘Z"
            disabled={!session.canUndo}
            onClick={session.undo}
          >
            <Undo2 className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
          </HeaderIcon>
          <div className="flex-1" />
          <SessionMenu
            canEdit={canDrag}
            changed={session.changed}
            startSet={startScore !== null}
            onSetStart={() => {
              setStartEditing(true);
              scrollerRef.current?.scrollTo({ top: 0 });
            }}
            onShowShortcuts={onShowShortcuts}
            onResetAll={session.resetAll}
            onCompare={session.compare ? undefined : onCompare}
          />
          {onCollapse ? (
            <ChromeTooltip
              label="Collapse point list"
              shortcut="P"
              side="bottom"
            >
              <button
                type="button"
                onClick={onCollapse}
                aria-label="Collapse point list"
                className={t.collapse}
              >
                <PanelRightClose
                  className={t.collapseIcon}
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
          ) : null}
        </div>

        {strip}

        {startScore !== null && !startEditing ? (
          <LabelStartScoreLine
            start={startScore}
            names={names}
            gameType={firstGameType}
            onEdit={canDrag ? () => setStartEditing(true) : undefined}
          />
        ) : null}

        <div
          ref={scrollerRef}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-2"
          onDragOver={
            drag
              ? (event) => {
                  const before = dropTarget(event);
                  if (before !== null) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }
                  if (before !== drag.before) {
                    setDrag({ game: drag.game, before });
                  }
                }
              : undefined
          }
          onDrop={
            drag
              ? (event) => {
                  const before = dropTarget(event);
                  setDrag(null);
                  if (before === null) return;
                  event.preventDefault();
                  moveGameBoundary(drag.game, before);
                }
              : undefined
          }
        >
          {startEditing ? (
            <LabelStartScoreEditor
              initial={startScore}
              defaultServer={firstServer}
              names={names}
              gameType={firstGameType}
              onCancel={() => setStartEditing(false)}
              onSave={(start) => {
                setStartEditing(false);
                session.setStartScore(start);
              }}
            />
          ) : null}
          {live.map((point) => {
            const band = bandBefore.get(point.id);
            const isOpen = point.id === openPointId;
            const isPlaying = point.id === playingPointId;
            const isYou =
              point.winner !== null && (point.winner === "p1") === youIsPlayer1;
            return (
              <div key={point.id}>
                {drag ? (
                  <div
                    data-game-gap={point.id}
                    data-game-drop={drag.before === point.id ? "" : undefined}
                    aria-hidden="true"
                    className="pointer-events-none relative h-0"
                  >
                    {drag.before === point.id ? (
                      <span className="absolute inset-x-2 -top-px h-0.5 rounded-full bg-[var(--blue)]" />
                    ) : null}
                  </div>
                ) : null}
                {band ? (
                  <LabelGameBand
                    band={band}
                    points={rows}
                    names={names}
                    drag={point.id === firstBandId ? undefined : dragHandlers}
                    gripTrack
                    dragging={
                      dragged?.setNumber === band.setNumber &&
                      dragged.gameNumber === band.gameNumber
                    }
                    question={bandQuestions?.get(gameKey(band))}
                  />
                ) : null}
                <CleanPointRow
                  point={point}
                  names={names}
                  hands={hands}
                  score={scores.points.get(point.id)?.scoreBefore ?? null}
                  flag={flagByPoint.get(point.id) ?? null}
                  who={isYou ? you : opp}
                  mark={isYou ? workspace : null}
                  isYou={isYou}
                  open={isOpen}
                  playingStart={
                    isPlaying ? (playingWindow?.start ?? null) : null
                  }
                  playingEnd={isPlaying ? (playingWindow?.end ?? null) : null}
                  verified={verified}
                  onSelect={onSelectPoint}
                  onSetChecked={onSetChecked}
                />
                {isOpen ? (
                  <OpenPoint
                    point={point}
                    playingShotId={playingShotId}
                    pickedShotId={pickedShotId}
                    onSelectShot={onSelectShot}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </CleanListContext>
  );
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

/* ── A point ───────────────────────────────────────────────────────────── */

/** The console's tracks: number · mark · the two lines · flag · score · tick. */
const POINT_GRID =
  "grid grid-cols-[22px_30px_minmax(0,1fr)_auto_auto_22px] items-center gap-x-[10px] min-h-[52px] px-[14px] py-1.5";

/** "Backspin Middle · 4 shot rally": the console's second line, less its time. */
function pointDetail(point: LabelPoint, hands: SideHands): string {
  const last = point.shots.filter((s) => s.status !== "deleted").at(-1);
  const how = last
    ? [spinLabel(last.stroke, last.spin), placementLabel(last, hands)]
        .filter(Boolean)
        .join(" ")
    : "";
  const { rally } = pointSummary(point);
  const serveOnly =
    rally === 0 || (rally === 1 && !!last && isServeStroke(last.stroke));
  return [how, serveOnly ? "serve only" : `${rally} shot rally`]
    .filter(Boolean)
    .join(" · ");
}

const CleanPointRow = memo(function CleanPointRow({
  point,
  names,
  hands,
  score,
  flag,
  who,
  mark,
  isYou,
  open,
  playingStart,
  playingEnd,
  verified,
  onSelect,
  onSetChecked,
}: {
  point: LabelPoint;
  names: SideNames;
  hands: SideHands;
  score: string | null;
  /** What the checks ask about this point, in place of its grey line. */
  flag: string | null;
  who: { initials: string; crestUrl: string | null };
  mark: ReturnType<typeof useViewerMark>;
  isYou: boolean;
  open: boolean;
  playingStart: number | null;
  playingEnd: number | null;
  verified: boolean;
  onSelect: (pointId: string) => void;
  onSetChecked: (pointId: string, checked: boolean) => void;
}) {
  const number = point.pointIndex + 1;
  const sentence = pointSentence(point, names);
  const checked = verified || point.checkedAt !== null;
  const slide = pointRowSlide(!verified, open);
  const justChecked = useJustChecked(checked);
  return (
    <div
      data-row="point"
      data-point-id={point.id}
      data-open={open ? "true" : undefined}
      onClick={(event) => {
        // A click that lands in a control is that control's.
        if ((event.target as Element).closest("[data-cell]")) return;
        onSelect(point.id);
      }}
      className={cn(
        POINT_GRID,
        "group/row relative cursor-pointer transition-colors duration-200",
        open ? "bg-white/[0.08]" : "hover:bg-white/[0.06]",
      )}
    >
      <span className="mono tabular text-[10px] text-white/35">{number}</span>
      {mark || who.crestUrl ? (
        <WorkspaceMark
          workspace={
            mark ?? { kind: "team", mark: who.initials, iconUrl: who.crestUrl }
          }
          className="size-[30px] rounded-[var(--radius-button)] text-[11px] tracking-[0.3px]"
        />
      ) : (
        <span aria-hidden="true" className={ROW_TONE.dark.mark}>
          {who.initials}
        </span>
      )}
      <button
        type="button"
        data-point-go=""
        aria-label={`Point ${number}: ${sentence}${isYou ? ", your point" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(point.id);
        }}
        className="flex min-w-0 cursor-pointer flex-col gap-px rounded-[var(--radius-button)] text-left focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      >
        <span className="truncate text-[12px] font-medium text-white">
          {sentence}
        </span>
        <span
          data-point-flag={flag ? "" : undefined}
          className={cn(
            "truncate text-[11px]",
            flag ? "text-[var(--rail-amber)]" : "text-white/45",
          )}
        >
          {flag ?? pointDetail(point, hands)}
        </span>
      </button>
      <span className={cn("inline-flex", slide)}>
        {flag ? (
          <Flag
            className="size-3 text-[var(--rail-amber)]"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : null}
      </span>
      <span
        className={cn(
          "mono tabular min-w-[34px] text-right text-[11px] text-white/85",
          slide,
        )}
      >
        {score ?? (
          <>
            <span aria-hidden="true" className="text-white/35">
              —
            </span>
            <span className="sr-only">No score</span>
          </>
        )}
      </span>
      {verified ? null : (
        <span
          data-row-actions=""
          data-cell=""
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute inset-y-0 right-[42px] inline-flex items-center",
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
      )}
      {verified ? (
        <span className="flex size-[22px] items-center justify-center text-[var(--success)]">
          <Check className="size-3.5" strokeWidth={2.2} aria-label="Verified" />
        </span>
      ) : (
        <ChromeTooltip
          label={checked ? "Uncheck point" : "Mark point checked"}
          shortcut={open ? "⌘↩" : undefined}
          side="top"
        >
          <button
            type="button"
            data-cell=""
            data-check-row=""
            // The glyph answers a tick made while the row is on screen, by
            // the click or by ⌘↩; a row that mounts ticked plays nothing.
            data-just-checked={justChecked ? "" : undefined}
            aria-pressed={checked}
            aria-label={`Point ${number} checked`}
            onClick={(event) => {
              event.stopPropagation();
              onSetChecked(point.id, !checked);
            }}
            className={cn(
              "flex size-[22px] cursor-pointer items-center justify-center rounded-[var(--radius-button)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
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
        </ChromeTooltip>
      )}
      {playingStart !== null && playingEnd !== null ? (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-0.5 bg-[var(--blue)]"
          style={{ width: filmProgressWidth(playingStart, playingEnd) }}
        />
      ) : null}
    </div>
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
  const close = useCallback(() => setOpen(false), []);
  const number = point.pointIndex + 1;
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label={`Point ${number}`}
      width={236}
      trigger={
        <button
          type="button"
          aria-label={`Point ${number} actions`}
          data-point-menu=""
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
      }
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

/** # · player · stroke · spin · direction · call. */
const SHOT_GRID =
  "grid grid-cols-[22px_50px_minmax(0,1fr)_66px_93px_42px] items-center gap-x-1.5 h-[34px] px-[14px] text-[11px] leading-[14px]";

function OpenPoint({
  point,
  playingShotId,
  pickedShotId,
  onSelectShot,
}: {
  point: LabelPoint;
  playingShotId: string | null;
  pickedShotId: string | null;
  onSelectShot: (shotId: string) => void;
}) {
  const { session, names, operations, permissions, ghosts } = useCleanList();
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
      data-clean-open-point=""
      data-shots-for={point.id}
      className="film-shot-well-open"
      onAnimationEnd={settleWellOnArrival}
      onPointerDownCapture={settleWellOnReach}
      onKeyDownCapture={settleWellOnReach}
    >
      <div className="min-h-0 overflow-hidden bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),inset_0_-1px_0_rgba(255,255,255,0.06)]">
        {shots.map((shot, i) => {
          const picked = shot.id === pickedShotId;
          const number = i + 1;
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
  next,
  point,
  number,
  order,
  picked,
  lit,
  onSelect,
}: {
  shot: LabelShot;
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
  const direction = placementLabel(shot, hands);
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
        picked || lit ? "bg-white/[0.12]" : "hover:bg-white/[0.06]",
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
          picked || lit ? "text-white/80" : "text-white/35",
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
    : picked || lit
      ? "text-white"
      : strong
        ? "text-white/72"
        : "text-white/45";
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
