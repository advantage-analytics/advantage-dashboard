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
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Ban,
  Check,
  ChevronDown,
  CornerDownRight,
  Flag,
  GripVertical,
  ListOrdered,
  Merge,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trophy,
  Undo2,
  VideoOff,
  type LucideIcon,
} from "lucide-react";

import {
  acceptedHint,
  type PointHint,
  pointHints,
} from "@/components/admin/labels/label-black-mark";
import { RAIL_PRESS } from "@/components/admin/labels/label-black-parts";
import {
  settleWellOnArrival,
  settleWellOnReach,
  shotResultMenu,
  shotResultPatch,
  shotTrayActions,
  type ShotTrayAction,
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
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

import { CleanShotTray } from "./clean-shot-tray";
import { serveHitterPatch } from "./clean-edits";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { LabelShotPatch } from "@/lib/services/labels/edit";
import {
  gameDropPoints,
  gameStartPoint,
  nearestGameDrop,
} from "@/lib/services/labels/game-boundary";
import {
  gameOverflow,
  planGameCombine,
  planGameSplit,
} from "@/lib/services/labels/game-shift";
import {
  drawsGhosts,
  isStrokeDataCode,
} from "@/lib/services/labels/marks-state";
import {
  destinationServerIn,
  gameInSetOf,
  planPointMove,
  type LabelGame,
} from "@/lib/services/labels/operations";
import { overflowBandQuestions } from "@/lib/services/labels/overflow-questions";
import { countsFromFirstPoint, gameKey } from "@/lib/services/labels/score";
import {
  isMissedResult,
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
  orderLabelShots,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
  type MatchScore,
} from "@/lib/services/labels/session";
import {
  labellerCall,
  playedOnResult,
} from "@/lib/services/labels/shot-derived";
import { hintDismissKey } from "@/lib/services/labels/suggestions";
import { withFilledLanding } from "@/lib/services/labels/volley-link";
import { cn } from "@/lib/utils";

import { reducedMotionNow } from "../film-motion";
import {
  FilmDarkMenu,
  FilmDarkMenuDivider,
  FilmDarkMenuItem,
  FilmDarkMenuLabel,
  FilmDarkMenuNote,
} from "../film-dark-menu";
import {
  rallyNumbering,
  shotRowCells,
  shotRowRevealDelay,
  UNMEASURED,
} from "../film-shots";
import type { PointListTools } from "../point-list";
import {
  SHOT_TRACKS,
  SHOT_WELL_CONTAINER,
  WELL_TONE,
} from "../point-list-tone";
import { useWellTurn } from "../use-well-turn";
import {
  ChangedWord,
  Fold,
  ShotWash,
  useDrawnShots,
  type WashPlace,
} from "./clean-shot-motion";
import {
  directionOptions,
  directionPatch,
  serveSideByOrder,
  type HitGuess,
} from "./clean-direction";
import {
  CHECK_CODE,
  checkQuestion,
  endingCheck,
  VOLLEY_QUESTION,
  volleyCheck,
  type EndingCheck,
  type VendorCalls,
} from "./clean-checks";
import {
  GUESSED_STOP,
  unreadScores,
  type CleanGuide,
  type UnreadScore,
} from "./clean-flags";
import { withAirLanding } from "./clean-label-points";
import { GAME_RIGHT_KEY, oneWinnerExplains, unlocked } from "./clean-games";
import { isUnseen, isUnseenGame } from "./clean-unseen";
import { asksAboutAd, NO_AD_KEY } from "./clean-scoring";
import { askedWords, CleanQuestion } from "./clean-question";
import { CleanScoringStrip } from "./clean-scoring-strip";
import type { CleanSession } from "./use-clean-session";

/** The cleaning list's width: the console's rail less its time and positions. */
export const CLEAN_LIST_WIDTH = 420;

/** What the tools in the rows read. */
interface CleanContext {
  session: CleanSession;
  names: SideNames;
  hands: SideHands;
  /** Where each shot's ball was last tracked, for a hit nobody placed. */
  ballEnds?: ReadonlyMap<string, { x: number; y: number }>;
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
  /** The last-shot question answered, and the tick it held up with it. */
  onAnswerLastShot: CleanAnswer;
  /** Fold the open point shut, or open again: it was settled, or is back. */
  onFold: (pointId: string, folded: boolean) => void;
  /** This point is done with, nothing to watch in it: open the one after. */
  goPast: (pointId: string) => void;
}
type CleanAnswer = (
  ...answer: Parameters<CleanSession["answerLastShot"]>
) => void;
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
 * verified match nothing may change: no menus, handles, Split
 * or Delete, and the ticks are Advantage's.
 *
 * Everything writes through the in-browser session (`useCleanSession`); the
 * console's keys are `CleanRail`'s.
 */
/** The key that does what a tray action does, drawn on it. */
const TRAY_KEY: Partial<Record<ShotTrayAction["key"], string>> = {
  before: "⇧A",
  split: "X",
  add: "A",
  delete: "⌫",
};

const TRAY_WORDS: Partial<Record<ShotTrayAction["key"], string>> = {
  before: "Add before",
  split: "Split here",
  delete: "Delete",
};

export function useCleanTools({
  on,
  session,
  names,
  permissions,
  operations,
  verified,
  pickedShotId,
  playingShotId,
  guide,
  onSelectPoint,
  onSelectShot,
  onAnswerLastShot,
  onFold,
  onShowShortcuts,
  onCompare,
  onExport,
  onUndoSave,
  ballEnds,
  strip,
  matchScore,
}: {
  on: boolean;
  session: CleanSession;
  names: SideNames;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  verified: boolean;
  pickedShotId: string | null;
  playingShotId: string | null;
  /** The points to check (`cleanGuide`): the rows carry their questions. */
  guide: CleanGuide | null;
  onSelectPoint: (pointId: string) => void;
  onSelectShot: (shotId: string) => void;
  onAnswerLastShot: CleanAnswer;
  onFold: (pointId: string, folded: boolean) => void;
  onShowShortcuts: () => void;
  /** Admins: start scoring against an analyst's labels. */
  onCompare?: () => void;
  /** The cleaning as a file. */
  onExport: () => void;
  /** Take back the last save; absent with none to take back. */
  onUndoSave?: () => void;
  ballEnds?: ReadonlyMap<string, { x: number; y: number }>;
  /** Compare mode's strip, or the last refusal, under the header. */
  strip: React.ReactNode;
  /** The score entered on the match: only ever read. */
  matchScore: MatchScore | null;
}): { tools: PointListTools; context: CleanContext } {
  const { rows, points, marks, scores, adScoring, startScore } = session;
  const { moveGameBoundary, dismissSuggestion } = session;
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

  // Where the analysis lost the score (`unreadScores`): the list says it once,
  // over the first game it touches, and not on each of its points.
  const unread = useMemo(
    () => unreadScores(rows, session.source),
    [rows, session.source],
  );
  // The question a point opens on, as its row asks it: "Second serve?" rather
  // than the group it belongs to.
  const shotQuestion = useCallback(
    (pointId: string): string | null => {
      const row = rowById.get(pointId);
      if (!row) return null;
      const hint = acceptedHint(
        cleanHints(row, marks, names, {
          onPatchPoint: session.patchPoint,
          onPatchShot: session.patchShot,
          onEndPointAt: session.endPointAt,
          calls: session.calls,
          onCallShot: session.callShot,
          onSettlePoint: session.settlePoint,
          onAnswerLastShot,
          operations,
        }),
        row,
        null,
      );
      return hint?.label ?? null;
    },
    [rowById, marks, names, session, onAnswerLastShot, operations],
  );
  // A point's flag: its first open question, or the score stop's words.
  const flags = useMemo(() => {
    const out = new Map<string, string>();
    for (const stop of guide?.stops ?? []) {
      if (out.has(stop.pointId)) continue;
      // Said once for the whole stretch, not on each of its points.
      if (
        "label" in stop &&
        stop.label === GUESSED_STOP &&
        unread.pointIds.has(stop.pointId)
      )
        continue;
      const words = "items" in stop ? stop.items[0]?.question : stop.label;
      if (words)
        out.set(
          stop.pointId,
          askedWords(shotQuestion(stop.pointId) ?? words, names),
        );
    }
    return out;
  }, [guide, unread, names, shotQuestion]);

  // A game won early: its leftovers' question, in the game's header.
  const { onShiftGameOverflow } = operations;
  const questions = useMemo(() => {
    if (!on || !canDrag) return null;
    // A dragged start says nothing about a game adding up.
    const over = gameOverflow(unlocked(rows), adScoring, null, startScore);
    const asked = overflowBandQuestions(
      over,
      scores.games,
      rows,
      marks.serveSides,
      // The room's list shows no point numbers.
      false,
    );
    // One wrong winner explains a long game: its last points are its own, so
    // the next game does not offer to take them.
    const own = new Set(
      over
        .filter((g) => oneWinnerExplains(rows, g, adScoring, startScore))
        .flatMap((g) => g.leftovers.map((p) => p.id)),
    );
    for (const [key, { actions }] of asked) {
      if (actions.every((a) => a.kind === "move" && own.has(a.fromPointId)))
        asked.delete(key);
    }
    return asked;
  }, [on, canDrag, rows, adScoring, startScore, scores.games, marks]);

  // Ad or no-ad: asked about where the points say the match was filed wrong,
  // and changed at any time from the ⋯.
  const mayScore = canDrag && !verified && session.compare === null;
  const { setAdScoring } = session;
  const asksAd = useMemo(
    () => mayScore && asksAboutAd(rows, adScoring, startScore),
    [mayScore, rows, adScoring, startScore],
  );
  const firstPointId = rows.find((r) => r.status !== "deleted")?.id;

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

  const goPast = useCallback(
    (pointId: string) => {
      const live = rows.filter((p) => p.status !== "deleted");
      const next = live[live.findIndex((p) => p.id === pointId) + 1];
      if (next) onSelectPoint(next.id);
      else onFold(pointId, true);
    },
    [rows, onSelectPoint, onFold],
  );
  // The games nobody can see, each one row (`isUnseenGame`).
  const unseenGames = useMemo(() => {
    const byGame = new Map<string, LabelPoint[]>();
    for (const row of rows) {
      if (row.status === "deleted") continue;
      const key = gameKey(row);
      const inGame = byGame.get(key);
      if (inGame) inGame.push(row);
      else byGame.set(key, [row]);
    }
    const games = new Map<string, { detail: string }>();
    for (const band of scores.games) {
      const inGame = byGame.get(gameKey(band)) ?? [];
      if (!band.winner || !isUnseenGame(inGame)) continue;
      const left = inGame.filter(isUnseen).length;
      games.set(gameKey(band), {
        detail: `${names[band.winner]} won · ${left} ${left === 1 ? "point" : "points"} left out`,
      });
    }
    return games;
  }, [rows, scores.games, names]);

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
      title: verified
        ? "Read only"
        : session.compare
          ? "Comparing"
          : "Checking",
      // The two keys a first clean needs: the walk through what is left, and
      // where the rest are. Nothing to walk on a match nobody may change.
      hint: verified ? null : (
        <span
          data-clean-hint=""
          className="flex min-w-0 items-center gap-2.5 text-[11px] text-white/45"
        >
          <span className="inline-flex shrink-0 items-center gap-1">
            <HintKey>]</HintKey>
            Next to check
          </span>
          <button
            type="button"
            onClick={onShowShortcuts}
            aria-label="Keyboard shortcuts"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-cell)] hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
          >
            <HintKey>?</HintKey>
            Keys
          </button>
        </span>
      ),
      header: (
        <CleanHeader
          canEdit={canDrag}
          canUndo={session.canUndo}
          onUndo={session.undo}
          changed={session.changed}
          adScoring={adScoring}
          onScoring={
            mayScore ? (ad) => setAdScoring(ad, matchScore) : undefined
          }
          startSet={startScore !== null}
          startsLate={startsAfterLoveAll(session.source[0])}
          onSetStart={() => setStartEditing(true)}
          onShowShortcuts={onShowShortcuts}
          onResetAll={session.resetAll}
          onCompare={session.compare ? undefined : onCompare}
          // Ours, for measuring a cleaning: offered where compare is.
          onExport={
            onCompare && (session.changed > 0 || session.checked > 0)
              ? onExport
              : undefined
          }
          // Not over edits still unsaved: an undo starts the list over.
          onUndoSave={
            session.unsaved || session.compare ? undefined : onUndoSave
          }
        />
      ),
      strip: (
        <>
          {strip}
          {mayScore ? (
            <CleanScoringStrip
              asks={asksAd}
              adScoring={adScoring}
              changed={session.scoringChanged}
              onAnswer={(ad) => {
                if (ad) setAdScoring(true, matchScore);
                else if (firstPointId)
                  dismissSuggestion(firstPointId, NO_AD_KEY);
              }}
              onUndo={session.undo}
            />
          ) : null}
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
      bandAbove: (pointId) => {
        const game = gameOf(pointId);
        const lost =
          game && !verified ? unread.byGame.get(gameKey(game)) : undefined;
        return lost ? <UnreadScoreNotice {...lost} /> : null;
      },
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
      bandName: (pointId, name) =>
        canDrag && !verified ? (
          <GameMenu pointId={pointId} name={name} />
        ) : (
          <span className="mono text-[9px] tracking-[1.4px] text-[var(--on-dark-muted)] uppercase">
            {name}
          </span>
        ),
      unseenGame: (pointId) => {
        const game = gameOf(pointId);
        return (game && unseenGames.get(gameKey(game))) ?? null;
      },
      UnseenGameEnd,
      bandEnd: (pointId) => {
        const game = gameOf(pointId);
        if (!game) return null;
        const key = gameKey(game);
        const issue = guide?.games.issues.find((g) => g.key === key);
        const short = guide?.games.short;
        const theirs = short?.games.find((g) => g.key === key);
        // A game the cleaner called right asks nothing more about its points.
        const asked = questions?.get(key);
        const q =
          issue || asked?.actions.some((a) => a.kind === "move")
            ? asked
            : undefined;
        // At rest the header keeps its score and server, which every game
        // is read by, and a game with a question adds only a flag beside
        // them: a game's question is often wrong, and must not cost the
        // fact that is always right. With the pointer on the header (or the
        // keyboard in it) the question takes their place, flag first, with
        // its answers (point-list.tsx fades the score out for as long).
        //
        // The swap is a crossfade, the question settling in from 4px to its
        // right: it arrives 75ms after the pointer does, so a pointer on its
        // way down the list does not set every header flickering, and it
        // leaves at once and faster than it came (200ms against 300ms, on
        // the gentle curve: the expo one finishes a fade before it is seen).
        // With reduced motion it only fades.
        //
        // A finger has no hover (`touch:`): there the question is simply
        // shown, in the score's place, so its answers can be reached.
        //
        // `look` goes to the point to look at. It is what the flag and the
        // question's own words do when pressed, and nothing else ever is: an
        // answer that changes the match (moving a point on) is always a
        // labelled link beside them.
        const ask = (
          text: string,
          /** Why, and what a press does: short lines, never wrapped. */
          [why, ...then]: string[],
          look: (() => void) | null,
          actions: { label: string; run: () => void }[],
        ) => (
          <>
            <button
              type="button"
              data-game-flag=""
              aria-label={look ? `${text}. Check` : text}
              draggable={false}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={look ?? undefined}
              className="mr-1.5 flex size-[22px] cursor-pointer items-center justify-center rounded-[var(--radius-cell)] text-[rgb(252,211,77)] transition-opacity duration-[var(--duration-hover)] ease-[var(--ease-primary)] group-focus-within/band:opacity-0 group-focus-within/band:delay-75 group-hover/band:opacity-0 group-hover/band:delay-75 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hidden"
            >
              <Flag className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
            <span
              data-game-question=""
              // From past the game's name to the row's end: longer words are cut,
              // never drawn over the name. Raised: the score and server it
              // replaces come after it, and faded out they still took its
              // clicks ("It’s right" could not be pressed).
              className="mono tabular invisible absolute right-[14px] bottom-[5px] left-[184px] z-[1] flex h-[22px] translate-x-1 items-center justify-end gap-2 text-[10px] whitespace-nowrap text-[rgb(252,211,77)] opacity-0 transition-[opacity,translate,visibility] duration-[var(--duration-hover)] ease-[var(--ease-primary)] group-focus-within/band:visible group-focus-within/band:translate-x-0 group-focus-within/band:opacity-100 group-focus-within/band:delay-75 group-focus-within/band:duration-[var(--duration-enter)] group-hover/band:visible group-hover/band:translate-x-0 group-hover/band:opacity-100 group-hover/band:delay-75 group-hover/band:duration-[var(--duration-enter)] motion-reduce:translate-x-0 motion-reduce:transition-[opacity,visibility] touch:visible touch:translate-x-0 touch:opacity-100"
            >
              <Flag
                className="size-3 shrink-0"
                strokeWidth={2}
                aria-hidden="true"
              />
              {/* Pressing the words goes to the point to look at, so
                  "Check" need not be spelled beside them in a header this
                  narrow. */}
              {/* Why it is asked, and what a press does: under the words it
                  explains, flush with the row's end. */}
              <ChromeTooltip
                label={why}
                detail={then}
                side="bottom"
                align="end"
                sideOffset={8}
              >
                <button
                  type="button"
                  data-game-check=""
                  draggable={false}
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={look ?? undefined}
                  className="min-w-0 cursor-pointer truncate rounded-[var(--radius-cell)] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none"
                >
                  {text}
                </button>
              </ChromeTooltip>
              {actions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  draggable={false}
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={a.run}
                  className="shrink-0 cursor-pointer rounded-[var(--radius-cell)] underline underline-offset-[3px] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none"
                >
                  {a.label}
                </button>
              ))}
            </span>
          </>
        );
        const right = (g: { firstPointId: string }) => ({
          label: "It’s right",
          run: () => dismissSuggestion(g.firstPointId, GAME_RIGHT_KEY),
        });
        if (issue) {
          return ask(
            issue.text,
            issue.kind === "over"
              ? [
                  ...(q?.title.split("\n") ?? ["The game was won earlier."]),
                  "Click to check the point that won it.",
                ]
              : ["These points don’t finish the game.", "Click to check them."],
            () => onSelectPoint(issue.lookId ?? issue.pointId),
            [right(issue)],
          );
        }
        if (short && theirs) {
          const name = names[short.side];
          return ask(
            `Did ${name} win this game?`,
            [
              `${name} is ${short.by} ${short.by === 1 ? "game" : "games"} short in this set.`,
              "Click to check who won this one.",
            ],
            () => onSelectPoint(theirs.pointId),
            [],
          );
        }
        if (!q) return null;
        // The first "recheck" is the look; a move is never the words' own.
        const recheck = q.actions.find((a) => a.kind === "recheck");
        return ask(
          q.text,
          q.title.split("\n"),
          recheck ? () => onSelectPoint(recheck.pointId) : null,
          q.actions
            .filter((a) => a !== recheck)
            .map((a) => ({
              label: a.label,
              run:
                a.kind === "recheck"
                  ? () => onSelectPoint(a.pointId)
                  : () => onShiftGameOverflow(a.fromPointId),
            })),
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
            // Safari takes a drop made as the pointer crosses into another
            // element only where entering it was answered too.
            onDragEnter: (event) => {
              if (dropTarget(event) !== null) event.preventDefault();
            },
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
    verified,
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
    unread,
    onShowShortcuts,
    onCompare,
    onExport,
    onUndoSave,
    onSelectPoint,
    onShiftGameOverflow,
    moveGameBoundary,
    dismissSuggestion,
    guide,
    unseenGames,
    adScoring,
    asksAd,
    firstPointId,
    matchScore,
    mayScore,
    setAdScoring,
  ]);

  const context = useMemo<CleanContext>(
    () => ({
      session,
      names,
      hands,
      ballEnds,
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
      onAnswerLastShot,
      onFold,
      goPast,
    }),
    [
      session,
      names,
      hands,
      ballEnds,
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
      onAnswerLastShot,
      onFold,
      goPast,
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

/**
 * The match's first point is played at something other than 0–0 in games or
 * sets: a film that starts after the match did, whose count needs to be told
 * where it starts.
 */
function startsAfterLoveAll(
  first: Pick<MatchPoint, "setScore" | "gameScore"> | undefined,
): boolean {
  return first !== undefined && !countsFromFirstPoint(null, first);
}

/** A key in the header's hint: the tray's keycap, a shade quieter. */
function HintKey({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      aria-hidden="true"
      className="inline-flex h-4 min-w-4 items-center justify-center rounded-[var(--radius-cell)] bg-white/[0.1] px-[3px] font-sans text-[10px] leading-none font-medium text-white/65"
    >
      {children}
    </kbd>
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
  adScoring,
  onScoring,
  startSet,
  startsLate,
  onSetStart,
  onShowShortcuts,
  onResetAll,
  onCompare,
  onExport,
  onUndoSave,
}: {
  canEdit: boolean;
  changed: number;
  adScoring: boolean;
  /** Absent where the scoring is not this viewer's to change. */
  onScoring?: (adScoring: boolean) => void;
  startSet: boolean;
  /** The film's first point is not at 0–0: only then is a start worth asking. */
  startsLate: boolean;
  onSetStart: () => void;
  onShowShortcuts: () => void;
  onResetAll: () => void;
  onCompare?: () => void;
  onExport?: () => void;
  onUndoSave?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Undo last save asks once more, in the menu itself: the room is a
  // fullscreen element, where a browser dialog does not show (Safari).
  const [sure, setSure] = useState(false);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSure(false);
      }}
      label="Checking"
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
      {onScoring ? (
        <>
          <FilmDarkMenuLabel>Scoring</FilmDarkMenuLabel>
          <FilmDarkMenuItem
            label="Ad"
            chosen={adScoring}
            onSelect={pick(() => onScoring(true))}
          />
          <FilmDarkMenuItem
            label="No-ad"
            description="One point at 40–40"
            chosen={!adScoring}
            onSelect={pick(() => onScoring(false))}
          />
          <FilmDarkMenuDivider />
        </>
      ) : null}
      <FilmDarkMenuItem
        label="Keyboard shortcuts"
        onSelect={pick(onShowShortcuts)}
      />
      {canEdit && !startSet && startsLate ? (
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
      {onExport ? (
        <FilmDarkMenuItem
          label="Export my changes"
          description="Downloads a file of your changes"
          onSelect={pick(onExport)}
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
      {onUndoSave ? (
        <>
          <FilmDarkMenuDivider />
          <FilmDarkMenuItem
            label={sure ? "Yes, undo last save" : "Undo last save"}
            description={
              sure
                ? "This can't be taken back"
                : "The match as it was before it"
            }
            onSelect={
              sure
                ? pick(() => {
                    setSure(false);
                    onUndoSave();
                  })
                : () => setSure(true)
            }
          />
        </>
      ) : null}
      <FilmDarkMenuNote>
        Save progress keeps your fixes and updates the stats.
      </FilmDarkMenuNote>
    </FilmDarkMenu>
  );
}

/* ── A row's own tools ─────────────────────────────────────────────────── */

/** Over the first game whose score was not read: once for all its points. */
function UnreadScoreNotice({ set, whole, left }: UnreadScore) {
  const where = whole ? `Set ${set}` : `part of Set ${set}`;
  return (
    <ChromeTooltip
      label={`We couldn’t read the score in ${where}`}
      detail="Each winner here comes from the last shot alone, so some may be wrong. Check each point and tick it. When they’re right, the games add up to the score you entered."
      side="top"
      wrap
    >
      <p
        data-unread-score=""
        tabIndex={0}
        className="mt-3 flex items-center gap-3 bg-[rgb(252,211,77)]/[0.08] px-[14px] py-2 text-[11px] leading-[14px] text-[rgb(252,211,77)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      >
        {/* The rows' own columns: the glyph under their badges. */}
        <span className="flex w-[34px] shrink-0 justify-center">
          <Flag className="size-3" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="min-w-0 truncate">
          Score not read in {where}.{" "}
          {left === 1 ? "Check 1 winner." : `Check these ${left} winners.`}
        </span>
      </p>
    </ChromeTooltip>
  );
}

/** Before the score: the flag. It steps aside with it. */
const RowLead = memo(function RowLead({ pointId }: { pointId: string }) {
  const { flags, verified } = useCleanList();
  if (verified || !flags.has(pointId)) return null;
  return (
    <span className="film-clean-aside flex size-[22px] shrink-0 items-center justify-center">
      <Flag
        className="size-3 text-[rgb(252,211,77)]"
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </span>
  );
});

/** After the score: the point's ⋯ as the row is reached for, and its tick. */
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
    <>
      {verified ? null : (
        // Over the place the score leaves, as the bookmark while watching.
        <span className="film-clean-reach absolute top-1/2 right-[40px] -translate-y-1/2">
          <PointMenu point={point} />
        </span>
      )}
      <RowEndParts
        point={point}
        open={open}
        verified={verified}
        onSetChecked={operations.onSetChecked}
      />
    </>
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
  const { session, names, operations, permissions, ghosts, onFold, goPast } =
    useCleanList();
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
  // The console menu's glyphs (`label-point-menu.tsx`). A row is its words
  // and nothing under them: a label says what it does, and Undo covers a
  // wrong guess. The one thing a label cannot say, that a move gives the
  // point to the other player, is two amber words at the row's end (`tag`).
  const item = (
    label: string,
    Icon: LucideIcon,
    run: (() => void) | null | undefined,
    tag?: string,
  ) =>
    run ? (
      <MenuItem
        key={label}
        label={label}
        Icon={Icon}
        tag={tag}
        onSelect={() => {
          close();
          run();
        }}
      />
    ) : null;
  // An action with a direction is one row: its words once, and an arrow each
  // way. A way that does not apply is dimmed in place, so the arrows stay
  // where the hand learned them.
  const pair = (
    label: string,
    Icon: LucideIcon,
    above: PairWay | null | undefined,
    below: PairWay | null | undefined,
  ) =>
    above || below ? (
      <PairRow
        key={label}
        label={label}
        Icon={Icon}
        above={above ?? null}
        below={below ?? null}
        close={close}
      />
    ) : null;
  const games = may("gameBoundary") ? gameMoves(point, session, names) : [];
  const shape = may("gameBoundary")
    ? structureMoves(point, session, names)
    : [];
  // A paired row's two ways are found by the direction each move carries,
  // never by its words: a reworded label must not dim an arrow.
  const added = (side: Way) => {
    const move = shape.find((m) => m.adds === side);
    return move ? { run: move.run } : null;
  };
  const isUnseenPoint = isUnseen(point);
  const mayMark = may("letOrNotAPoint") && !isNonPointEnding(point.ending);
  const groups: { name: string; rows: React.ReactNode[] }[] = [
    {
      name: "seen",
      rows: [
        mayMark && point.winner !== null ? (
          <MenuItem
            key="unseen"
            label="Can’t see this point"
            Icon={VideoOff}
            chosen={isUnseenPoint}
            onSelect={() => {
              close();
              if (session.toggleUnseenPoint(point.id) && !isUnseenPoint) {
                goPast(point.id);
              }
            }}
          />
        ) : null,
      ],
    },
    {
      name: "winner",
      rows: mayMark
        ? SIDES.map((side) => (
            <MenuItem
              key={side}
              label={`${shortName(names[side])} won this point`}
              Icon={Trophy}
              chosen={point.winner === side}
              onSelect={() => {
                close();
                session.winPoint(point.id, side);
              }}
            />
          ))
        : [],
    },
    {
      name: "point",
      rows: [
        pair("Add a point", Plus, added("above"), added("below")),
        may("combinePoints")
          ? pair(
              "Combine with point",
              Merge,
              plan.combineAbove && { run: plan.combineAbove.run },
              plan.combineBelow && { run: plan.combineBelow.run },
            )
          : null,
        may("switchPlayers")
          ? item(
              "Switch players",
              ArrowLeftRight,
              plan.switchPlayers?.run,
              // The serve was hit by the player who is not the point's
              // server: the cue that this is the point to switch.
              plan.switchPlayers?.contradicts ? "serve disagrees" : undefined,
            )
          : null,
        ...(may("letOrNotAPoint")
          ? [
              item("Mark as a let", RotateCcw, plan.markLet),
              item(
                "Not a point",
                Ban,
                plan.markNotAPoint &&
                  (() => {
                    plan.markNotAPoint?.();
                    onFold(point.id, true);
                  }),
              ),
              item(
                "Count this point",
                Undo2,
                plan.countPoint &&
                  (() => {
                    plan.countPoint?.();
                    onFold(point.id, false);
                  }),
              ),
            ]
          : []),
        may("resetPoint") ? item("Reset point", RotateCcw, plan.reset) : null,
      ],
    },
    {
      // Which game this one point is in. What is done to a whole game is in
      // the menu on the game's own name (`GameMenuItems`).
      name: "game",
      rows: games
        .filter((m) => m.combines === undefined)
        .map((m) => item(m.label, CornerDownRight, m.run, m.tag)),
    },
  ];
  return <MenuGroups groups={groups} />;
}

/** Groups of rows, a rule between them; one with nothing to offer is left out. */
function MenuGroups({
  groups,
}: {
  groups: { name: string; rows: React.ReactNode[] }[];
}) {
  return groups
    .map((g) => ({ ...g, rows: g.rows.filter((node) => node !== null) }))
    .filter((g) => g.rows.length > 0)
    .map((g, i) => (
      <Fragment key={g.name}>
        {i > 0 ? <FilmDarkMenuDivider /> : null}
        {g.rows}
      </Fragment>
    ));
}

const SIDES = ["p1", "p2"] as const satisfies readonly LabelSide[];

/** Cut at 14 letters: a menu's row is one line, 236px wide. */
const shortName = (name: string) =>
  name.length > 14 ? `${name.slice(0, 13)}…` : name;

/** One row of these menus: its glyph, its words, and a check where it is so. */
function MenuItem({
  label,
  Icon,
  chosen,
  tag,
  onSelect,
}: {
  label: string;
  Icon: LucideIcon;
  /** Left out on a row that only does something. */
  chosen?: boolean;
  tag?: string;
  onSelect: () => void;
}) {
  return (
    <FilmDarkMenuItem
      label={label}
      chosen={chosen}
      // `meta`, not `trailing`: that slot is 12px wide for a glyph, and a
      // tag drawn in it ran out past the menu's edge.
      meta={
        tag ? (
          <span
            data-menu-tag=""
            className="text-[11px] whitespace-nowrap text-[rgb(252,211,77)]"
          >
            {tag}
          </span>
        ) : undefined
      }
      icon={
        <Icon
          className="-mt-px size-3 text-white/50"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      }
      onSelect={onSelect}
    />
  );
}

/* ── The game's name ───────────────────────────────────────────────────── */

/**
 * The game's name on its header, as the menu of what is done to the whole
 * game. It reads as it always did: the chevron is there only while the header
 * is reached for or the menu is open, over no other word, so nothing moves.
 */
function GameMenu({ pointId, name }: { pointId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const trigger = (
    <button
      type="button"
      data-game-menu=""
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`${name} actions`}
      onClick={
        made
          ? undefined
          : () => {
              setMade(true);
              setOpen(true);
            }
      }
      className={cn(
        "mono relative cursor-pointer rounded-[var(--radius-cell)] text-[9px] tracking-[1.4px] uppercase transition-colors duration-[var(--duration-hover)] after:absolute after:-inset-x-1.5 after:-inset-y-1.5 hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        open ? "text-white" : "text-[var(--on-dark-muted)]",
      )}
    >
      {name}
      <ChevronDown
        className={cn(
          "absolute top-1/2 left-full ml-0.5 size-3 -translate-y-1/2 transition-opacity duration-[var(--duration-hover)] group-focus-within/band:opacity-100 group-hover/band:opacity-100 touch:opacity-100",
          open ? "opacity-100" : "opacity-0",
        )}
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
      label={name}
      width={236}
      align="start"
      trigger={trigger}
    >
      {/* Planned only while open: it scans every row. */}
      {open ? <GameMenuItems pointId={pointId} close={close} /> : null}
    </FilmDarkMenu>
  );
}

function GameMenuItems({
  pointId,
  close,
}: {
  pointId: string;
  close: () => void;
}) {
  const { session, names, rowById, goPast } = useCleanList();
  const first = rowById.get(pointId);
  if (!first) return null;
  const key = gameKey(first);
  const live = session.rows.filter(
    (p) => p.status !== "deleted" && gameKey(p) === key,
  );
  const last = live[live.length - 1] ?? first;
  const winner = session.scores.games.find((g) => gameKey(g) === key)?.winner;
  const unseen = isUnseenGame(live);
  // A game joins the one above from its first point, the one below from its
  // last: `gameMoves` plans each from the point beside the other game.
  const way = (row: LabelPoint, side: Way): PairWay | null => {
    const move = gameMoves(row, session, names).find(
      (m) => m.combines === side,
    );
    return move
      ? { run: move.run, says: move.description, warns: move.tag !== undefined }
      : null;
  };
  const above = way(first, "above");
  const below = way(last, "below");
  const does = (run: () => void) => () => {
    close();
    run();
  };
  const shape = structureMoves(first, session, names).filter(
    (m) => m.adds === undefined,
  );
  const row = (m: StructureMove) => (
    <MenuItem
      key={m.label}
      label={m.label}
      Icon={m.server ? ArrowLeftRight : ListOrdered}
      onSelect={does(m.run)}
    />
  );
  return (
    <MenuGroups
      groups={[
        {
          name: "seen",
          rows: [
            <MenuItem
              key="unseen"
              label="Can’t see this game"
              Icon={VideoOff}
              chosen={unseen}
              onSelect={does(() => {
                if (session.toggleUnseenGame(first.id) && !unseen) {
                  goPast(last.id);
                }
              })}
            />,
          ],
        },
        {
          name: "winner",
          rows: SIDES.map((side) => (
            <MenuItem
              key={side}
              label={`${shortName(names[side])} won this game`}
              Icon={Trophy}
              chosen={winner === side}
              onSelect={does(() => session.winGame(first.id, side))}
            />
          )),
        },
        {
          name: "shape",
          rows: [
            ...shape.filter((m) => m.server).map(row),
            above || below ? (
              <PairRow
                key="combine"
                label="Combine with game"
                Icon={Merge}
                above={above}
                below={below}
                close={close}
              />
            ) : null,
            ...shape.filter((m) => !m.server).map(row),
          ],
        },
      ]}
    />
  );
}

/** The one row of a game nobody can see: checked. Its menu is the game's. */
const UnseenGameEnd = memo(function UnseenGameEnd() {
  return (
    <span className="flex size-[22px] shrink-0 items-center justify-center text-[var(--success)]">
      <Check className="size-3.5" strokeWidth={2.2} aria-label="Checked" />
    </span>
  );
});

/** One way of a paired row: what it does, and what its arrow says on hover. */
interface PairWay {
  run: () => void;
  /** The move in a sentence, for the arrow's tooltip. */
  says?: string;
  /** It changes whose point it is: the arrow is amber. */
  warns?: boolean;
}

function PairRow({
  label,
  Icon,
  above,
  below,
  close,
}: {
  label: string;
  Icon: LucideIcon;
  above: PairWay | null;
  below: PairWay | null;
  close: () => void;
}) {
  const arrow = (where: "above" | "below", to: PairWay | null) => {
    const Glyph = where === "above" ? ArrowUp : ArrowDown;
    const name = `${label} ${where}`;
    const button = (
      <button
        key={where}
        type="button"
        role="menuitem"
        data-menu-way={where}
        aria-label={name}
        aria-disabled={to === null || undefined}
        tabIndex={to === null ? -1 : undefined}
        onClick={
          to
            ? () => {
                close();
                to.run();
              }
            : undefined
        }
        className={cn(
          "flex size-[22px] items-center justify-center rounded-[var(--radius-cell)] transition-colors duration-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
          to
            ? "cursor-pointer bg-white/[0.08] hover:bg-white/[0.16]"
            : "cursor-default bg-white/[0.03]",
          to === null
            ? "text-white/20"
            : to.warns
              ? "text-[rgb(252,211,77)]"
              : "text-white/85",
        )}
      >
        <Glyph className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
    );
    return to?.says ? (
      <ChromeTooltip key={where} label={to.says} side="left" wrap>
        {button}
      </ChromeTooltip>
    ) : (
      button
    );
  };
  return (
    <div
      role="group"
      aria-label={label}
      data-menu-pair=""
      className="flex items-center gap-2.5 py-[3px] pr-[5px] pl-[9px]"
    >
      <span className="w-3 shrink-0">
        <Icon
          className="-mt-px size-3 text-white/50"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </span>
      <span className="min-w-0 flex-1 text-[12px] text-white">{label}</span>
      <span className="flex gap-1">
        {arrow("above", above)}
        {arrow("below", below)}
      </span>
    </div>
  );
}

/**
 * What the analysis got wrong about the match's shape, beyond where a game
 * starts: a point it never saw (added above or below this one), and a
 * tiebreak it read as ordinary games (this game and the rest of its set
 * made one tiebreak; a set's first game, a match tiebreak), or the reverse.
 */
export function structureMoves(
  row: LabelPoint,
  session: Pick<CleanSession, "rows"> &
    Partial<
      Pick<
        CleanSession,
        "insertPoint" | "makeTiebreak" | "makeOrdinaryGame" | "switchGameServer"
      >
    >,
  /** The players' names, for "Kim serves this game". */
  names?: SideNames,
): StructureMove[] {
  const out: StructureMove[] = [];
  const { insertPoint, makeTiebreak, makeOrdinaryGame, switchGameServer } =
    session;
  if (row.setNumber !== null && row.gameNumber !== null) {
    const game = { setNumber: row.setNumber, gameNumber: row.gameNumber };
    // Who serves the game: the other player, for a game filed under the
    // wrong one. A tiebreak's whole order turns with its first server.
    const first = session.rows.find(
      (p) =>
        p.status !== "deleted" &&
        p.setNumber === row.setNumber &&
        p.gameNumber === row.gameNumber &&
        p.server !== null,
    );
    if (switchGameServer && first?.server) {
      const other = first.server === "p1" ? "p2" : "p1";
      const who = names ? names[other] : "The other player";
      out.push({
        label: names
          ? `Switch server to ${shortName(who)}`
          : "Switch the game’s server",
        description:
          row.gameType === "game"
            ? `${who} serves this game`
            : `${who} serves first`,
        server: true,
        run: () => switchGameServer(row.id),
      });
    }
    if (row.gameType !== "game") {
      if (makeOrdinaryGame) {
        out.push({
          label: "Make it an ordinary game",
          description: "One player serves it",
          run: () => makeOrdinaryGame(row.id),
        });
      }
    } else if (makeTiebreak) {
      const first = gameInSetOf(session.rows, game) === 1;
      out.push(
        first
          ? {
              label: "Make it a match tiebreak",
              description: "The whole set, first to 10",
              run: () => makeTiebreak(row.id, "match_tiebreak"),
            }
          : {
              label: "Make it a tiebreak",
              description: "With the rest of the set",
              run: () => makeTiebreak(row.id, "tiebreak"),
            },
      );
    }
  }
  if (insertPoint) {
    out.push(
      {
        label: "Add a point above",
        adds: "above",
        run: () => insertPoint(row.id, "before"),
      },
      {
        label: "Add a point below",
        adds: "below",
        run: () => insertPoint(row.id, "after"),
      },
    );
  }
  return out;
}

/** The tag on a move that gives a point's strokes and winner to the other player. */
export const PLAYERS_SWITCH = "players switch";

/** The two game moves the menu draws as one row with an arrow each way. */
const COMBINE_GAME = {
  above: "Combine with game above",
  below: "Combine with game below",
} as const;

/**
 * One game move: its words, the sentence that says what it does (read out
 * for the row, shown on a paired row's arrow), and a short `tag` the menu
 * prints beside the label when the move changes whose point it is.
 */
export interface GameMove {
  label: string;
  description: string;
  tag?: string;
  /** "Combine with game", and which way: the menu's paired row reads this. */
  combines?: Way;
  run: () => void;
}

/** A direction a paired row's arrow stands for. */
export type Way = "above" | "below";

/** A move on the match's shape; `adds` a point, and on which side. */
export interface StructureMove {
  label: string;
  description?: string;
  adds?: Way;
  /** It changes who serves the game. */
  server?: true;
  run: () => void;
}

/**
 * "Move to game N": a game's first point back into the game before it, or
 * its last point on into the next — by moving that game's start
 * (`moveGameBoundary`), as dragging the band does. Only within a set, and
 * only while the game keeps a point.
 */
export function gameMoves(
  row: LabelPoint,
  session: Pick<CleanSession, "rows" | "moveGameBoundary"> &
    Partial<
      Pick<
        CleanSession,
        | "startGame"
        | "combineGames"
        | "movePointToGame"
        | "adScoring"
        | "startScore"
      >
    >,
  /** With the players' names, a move says when it switches a point's players. */
  names?: SideNames,
): GameMove[] {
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
  const cap = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
  const out: GameMove[] = [];
  // Ordinary games of one set trade points and starts; a tiebreak's are the
  // tiebreak moves' own, and a set's edge is the score's to say.
  const pairs = (p: LabelPoint | undefined): p is LabelPoint =>
    p !== undefined &&
    !same(p) &&
    p.setNumber === row.setNumber &&
    p.gameNumber !== null &&
    p.gameType === "game" &&
    row.gameType === "game";
  const alone = !same(before) && !same(after);
  const { combineGames, movePointToGame } = session;
  // A point takes the server of the game it joins. Where its strokes say the
  // old server served it, every hitter and the winner go to the other player
  // (`planPlayerSwap`): the console asks first, and here the move says so
  // before it is chosen, since it is who the point belongs to that changes.
  const switchNote = (to: LabelPoint): { note: string; tag?: string } => {
    if (!names) return { note: "" };
    const game = gameOf(to);
    const server = destinationServerIn(session.rows, row.id, game);
    if (server === null || server === row.server) return { note: "" };
    const plan = planPointMove(row, game, server, true);
    if ("error" in plan) return { note: "" };
    return plan.shots.length > 0 || plan.write.winner !== undefined
      ? {
          note: `. ${names[server]} serves that game, so this point’s players switch`,
          tag: PLAYERS_SWITCH,
        }
      : {
          note: `. ${names[server]} serves that game, and becomes this point’s server`,
          tag: "server changes",
        };
  };
  const combineNote = (
    direction: "above" | "below",
  ): { note: string; tag?: string } => {
    const plan = planGameCombine(
      session.rows,
      gameKey(gameOf(row)),
      direction,
      session.adScoring ?? false,
      session.startScore ?? null,
    );
    if ("error" in plan) return { note: "" };
    if (plan.summary.swapped === 0) {
      // No stroke changes hands, but the joining points may still take the
      // other game's server: a single point's move says so, and so does this.
      const server = new Map(session.rows.map((p) => [p.id, p.server]));
      return plan.writes.some((w) => server.get(w.id) !== w.server)
        ? { note: "", tag: "server changes" }
        : { note: "" };
    }
    const n = plan.summary.swapped;
    // Above, the points join the other game; below, the other's join this.
    const whose = direction === "above" ? "that" : "this";
    return {
      note: `. ${n} ${n === 1 ? "point’s" : "points’"} players switch to follow ${whose} game’s server`,
      tag: PLAYERS_SWITCH,
    };
  };
  if (alone && movePointToGame) {
    // The game's only point: moved, its game holds nothing and is gone.
    const gone = `${cap(nameOf(row))} has no other point, so it is removed and the games after it move up`;
    for (const to of [before, after]) {
      if (!pairs(to)) continue;
      const { note, tag } = switchNote(to);
      out.push({
        label: `Move to ${nameOf(to)}`,
        description: `${gone}${note}`,
        tag,
        run: () => movePointToGame(row.id, gameOf(to)),
      });
    }
  }
  if (
    before &&
    !same(before) &&
    before.setNumber === row.setNumber &&
    same(after)
  ) {
    const { note, tag } = switchNote(before);
    out.push({
      label: `Move to ${nameOf(before)}`,
      description: `The next point then starts ${nameOf(row)}${note}`,
      tag,
      run: () => session.moveGameBoundary(gameOf(row), after!.id),
    });
  }
  if (
    after &&
    !same(after) &&
    after.setNumber === row.setNumber &&
    same(before)
  ) {
    const { note, tag } = switchNote(after);
    out.push({
      label: `Move to ${nameOf(after)}`,
      description: `This point then starts ${nameOf(after)}${note}`,
      tag,
      run: () => session.moveGameBoundary(gameOf(after), row.id),
    });
  }
  if (!alone && combineGames) {
    // A game start that is not one: the two games are one again.
    if (pairs(before)) {
      const { note, tag } = combineNote("above");
      out.push({
        label: COMBINE_GAME.above,
        description: `This game’s points join ${nameOf(before)}${note}`,
        tag,
        combines: "above",
        run: () => combineGames(gameOf(row), "above"),
      });
    }
    if (pairs(after)) {
      const { note, tag } = combineNote("below");
      out.push({
        label: COMBINE_GAME.below,
        description: `${cap(nameOf(after))}’s points join this game${note}`,
        tag,
        combines: "below",
        run: () => combineGames(gameOf(row), "below"),
      });
    }
  }
  // Two games the analysis filed as one: a game started in the middle. Not
  // on a game's first point (it starts one already) or inside a tiebreak.
  const startGame = session.startGame;
  if (startGame && !("error" in planGameSplit(session.rows, row.id))) {
    out.push({
      label: "Start a game here",
      description: "From this point on",
      run: () => startGame(row.id),
    });
  }
  return out;
}

/**
 * The checks' questions a reviewer is asked on the open point, each under its
 * shot: the ones that can move the score and can be answered, then whether a
 * shot at the net was a volley. The other grey (a placement) is the console's
 * own business. Y reads the same list.
 */
export function cleanHints(
  point: LabelPoint,
  marks: CleanSession["marks"],
  names: SideNames,
  edit: CleanHintEdit,
): PointHint[] {
  const hints = pointHints(point, marks, names, edit)
    .filter((hint) => !isStrokeDataCode(hint.code) && hint.actions.length > 0)
    .map((hint) => {
      // Yes ends the point: the ball is out, and what follows goes with it.
      const shotId = hint.afterShotId;
      return hint.code === "shot_after_point_end" && shotId
        ? endedHereHint(hint, point, shotId, () =>
            edit.onEndPointAt(point.id, shotId),
          )
        : hint;
    });
  const check = endingCheck(point, edit.calls);
  if (check?.kind === "last_shot") {
    // The one question its check waits on: nothing else asked of that ball,
    // or of the ending it settles, stands beside it.
    return [
      ...hints.filter(
        (hint) =>
          hint.code !== "ending_stale" && hint.afterShotId !== check.shotId,
      ),
      {
        code: CHECK_CODE[check.kind],
        label: checkQuestion(check, names),
        afterShotId: check.shotId,
        ...checkAnswer(check, point, names, edit),
      },
    ];
  }
  if (check && !hints.some((hint) => hint.afterShotId === check.shotId)) {
    hints.push({
      code: CHECK_CODE[check.kind],
      label: checkQuestion(check, names),
      afterShotId: check.shotId,
      dismissKey: hintDismissKey(CHECK_CODE[check.kind]),
      ...checkAnswer(check, point, names, edit),
    });
  }
  // A shot already asked about waits: whether it counts comes first.
  const volley = volleyCheck(point);
  if (volley && !hints.some((hint) => hint.afterShotId === volley.shotId)) {
    const { shotId, stroke, noBounce, dismissKey } = volley;
    const answer = (side: "forehand" | "backhand") => ({
      label: side === "forehand" ? "Forehand volley" : "Backhand volley",
      shortcut: side === "forehand" ? "F" : "B",
      run: () => edit.onPatchShot(shotId, { stroke: `${side}_volley` }),
    });
    hints.push({
      code: VOLLEY_CODE,
      label: VOLLEY_QUESTION,
      detail: noBounce
        ? "The ball before it has no bounce."
        : "It was hit from inside the service line.",
      afterShotId: shotId,
      dismissKey,
      // The side the analysis read comes first: it is what Y takes.
      actions:
        stroke === "forehand"
          ? [answer("forehand"), answer("backhand")]
          : [answer("backhand"), answer("forehand")],
    });
  }
  return hints;
}

const VOLLEY_CODE = "groundstroke_at_net";

/**
 * Whether F and B answer the volley question: with its shot picked, or none.
 * With another shot picked they are that shot's own Forehand and Backhand.
 */
function volleyKeysOn(hint: PointHint, pickedShotId: string | null): boolean {
  return (
    hint.code === VOLLEY_CODE &&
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
 * "Did the point end here?" in the room's words. The console asks one thing
 * of two situations, and a player reads each as its own question:
 *
 * - the ball reads out and nobody has called it: was it out?
 * - the player called it a miss and shots still follow: what of them? Asking
 *   whether it was out would ask what they just said.
 *
 * The yes is the same write for all of them (`endPointRows`): what follows
 * goes, and a serve among it starts a point of its own.
 */
function endedHereHint(
  hint: PointHint,
  point: LabelPoint,
  shotId: string,
  run: () => void,
): PointHint {
  const live = liveShotsInOrder(point, false);
  const at = live.findIndex((shot) => shot.id === shotId);
  if (at === -1) return hint;
  const shot = live[at];
  const after = live.slice(at + 1);
  const serve = after.findIndex((s) => isServeStroke(s.stroke));
  const goes = serve === -1 ? after.length : serve;
  // Beside a serve that starts the next point: the shots before it go.
  const between =
    goes === 0
      ? ""
      : goes === 1
        ? " The shot in between is removed."
        : ` The ${goes} shots in between are removed.`;
  const follow =
    goes === 1 ? "another shot follows" : `${goes} more shots follow`;
  const ask = (label: string, yes: string, detail: string): PointHint => ({
    ...hint,
    label,
    detail,
    actions: [{ label: yes, run }],
  });
  if (!(isMissedResult(shot.result) && labellerCall(shot))) {
    return ask(
      `Was this ${isServeStroke(shot.stroke) ? "serve" : "shot"} out?`,
      "Yes, out",
      serve !== -1
        ? `It looks out, but a serve follows. Yes ends the point here and starts a new one at that serve.${between}`
        : `It looks out, but ${follow}. Yes ends the point here and removes ${goes === 1 ? "it" : "them"}.`,
    );
  }
  const called = `You called this ${shot.result === "net" ? "in the net" : "out"}, so the point is over`;
  return serve !== -1
    ? ask(
        "New point at the next serve?",
        "Yes, new point",
        `${called}, but a serve follows.${between}`,
      )
    : ask(
        goes === 1
          ? "Remove the shot after this?"
          : `Remove the ${goes} shots after this?`,
        `Yes, remove ${goes}`,
        `${called}, but ${follow}.`,
      );
}

/** What a check says on hover, and what its yes writes. */
function checkAnswer(
  check: EndingCheck,
  point: LabelPoint,
  names: SideNames,
  edit: CleanHintEdit,
): Pick<PointHint, "detail" | "actions"> {
  switch (check.kind) {
    case "double_fault":
      return {
        detail: "The second serve may have missed, and the return played on.",
        actions: [
          {
            label: "Yes",
            run: () => edit.onEndPointAt(point.id, check.shotId, check.call),
          },
        ],
      };
    case "last_ball":
      return {
        detail:
          check.by !== null
            ? `It landed ${check.by.toFixed(1)} m out of the court.`
            : `The ball tracking first called it ${check.call === "net" ? "in the net" : "out"}.`,
        actions: [
          {
            label: check.call === "net" ? "Yes, net" : "Yes, out",
            run: () =>
              edit.onCallShot(check.shotId, {
                result: check.call,
                result_called: true,
              }),
          },
        ],
      };
    case "missed_but_won": {
      const other = check.missedBy === "p1" ? "p2" : "p1";
      return {
        detail: `The point went to ${names[check.missedBy]} all the same. Yes gives it to ${names[other]}.`,
        actions: [{ label: "Yes", run: () => edit.onSettlePoint(point.id) }],
      };
    }
    case "last_shot": {
      const answer = (label: string, result: "in" | "out" | "net") => ({
        label,
        run: () => edit.onAnswerLastShot(point.id, check.shotId, result),
      });
      return {
        detail: "It decides who won the point and how it ended.",
        actions: [
          answer("Yes", "in"),
          answer("Out", "out"),
          answer("Net", "net"),
        ],
      };
    }
  }
}

type CleanHintEdit = Required<
  Pick<
    NonNullable<Parameters<typeof pointHints>[3]>,
    "onPatchPoint" | "onPatchShot" | "operations"
  >
> & {
  calls: VendorCalls;
  onEndPointAt: CleanSession["endPointAt"];
  onCallShot: CleanSession["callShot"];
  onSettlePoint: CleanSession["settlePoint"];
  onAnswerLastShot: CleanAnswer;
};

/* ── The open point's shots ────────────────────────────────────────────── */

const SHOT_GRID =
  "grid items-center gap-x-2 h-[34px] px-[14px] text-[11px] leading-[14px]";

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
    onAnswerLastShot,
  } = useCleanList();
  // Opened by the reader, its shots are brought into view once unfolded
  // (250ms); or, where they are taller than the list, its row to the top.
  const wellRef = useRef<HTMLDivElement>(null);
  const [unfolds] = useState(!still);
  useWellTurn(wellRef, still);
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
  // A shot deleted here keeps its place, greyed, until Done.
  const places = new Map(shots.map((s, i) => [s.id, i]));
  const drawn = useDrawnShots(
    orderLabelShots(point.shots)
      .filter((row) => places.has(row.id) || isCut(row))
      .map((row, order) => {
        const i = places.get(row.id);
        return {
          id: row.id,
          row,
          cut: i === undefined,
          film: filmShots.get(row.id) ?? null,
          next: i === undefined ? null : (shots[i + 1] ?? null),
          number: numbering.numbers.get(row.id) ?? (i ?? order) + 1,
          order: order + 1,
        };
      }),
  );
  const washRef = useRef<WashPlace | null>(null);
  const edit = {
    editable: true,
    onPatchPoint: session.patchPoint,
    onPatchShot: session.patchShot,
    onEndPointAt: session.endPointAt,
    calls: session.calls,
    onCallShot: session.callShot,
    onSettlePoint: session.settlePoint,
    onAnswerLastShot,
    operations,
  };
  const hints = may("stroke")
    ? cleanHints(point, session.marks, names, edit)
    : [];
  const accepted = acceptedHint(hints, point, pickedShotId);
  const volley = hints.find((h) => h.code === VOLLEY_CODE) ?? null;
  const shotIds = new Set(shots.map((s) => s.id));
  const hintRows = (shotId: string | null) =>
    hints
      .filter((h) =>
        shotId === null
          ? !h.afterShotId || !shotIds.has(h.afterShotId)
          : h.afterShotId === shotId,
      )
      .map((hint) => (
        <div
          key={hint.code}
          // C passes through Out on its way to Net: a question it raises
          // waits for the call to settle before it opens.
          className={
            hint.code === "shot_after_point_end"
              ? "film-clean-ask-in"
              : undefined
          }
        >
          <div>
            <CleanQuestion
              hint={hint}
              names={names}
              accepted={hint === accepted}
              answerKeys={
                hint === accepted &&
                (hint !== volley || volleyKeysOn(hint, pickedShotId))
              }
              onRefuse={
                hint.dismissKey
                  ? () => session.dismissSuggestion(point.id, hint.dismissKey!)
                  : undefined
              }
            />
          </div>
        </div>
      ));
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
      <div className={cn(WELL_TONE.dark.inner, SHOT_WELL_CONTAINER)}>
        {drawn.map(({ shot: item, leaving, arrived }) => {
          const { row: shot, number } = item;
          if (item.cut && !leaving) {
            return (
              <Fold key={shot.id} open passes>
                <CutShotRow
                  shot={shot}
                  onRestore={
                    may("deleteShot")
                      ? () => session.restoreShot(shot.id)
                      : undefined
                  }
                />
              </Fold>
            );
          }
          const picked = !leaving && shot.id === pickedShotId;
          const lit =
            !leaving && pickedShotId === null && shot.id === playingShotId;
          const questioned =
            !leaving && hints.some((h) => h.afterShotId === shot.id);
          // Reset shot is R and Undo: the tray keeps to the two that matter.
          const actions = shotTrayActions({
            shot,
            number,
            point,
            pointNumber: point.pointIndex + 1,
            operations,
          })
            .filter(
              (a) => a.key !== "reset" && may(TRAY_ACTION_PERMISSION[a.key]),
            )
            // Four fit the 420px list only in fewer words; the button's
            // name (`ariaLabel`) still says all of it.
            .map((a, _i, all) => ({
              ...a,
              // One Add on most shots. A point's first shot has two, so
              // each says which side of it.
              label:
                a.key === "add"
                  ? all.some((other) => other.key === "before")
                    ? "Add after"
                    : "Add shot"
                  : (TRAY_WORDS[a.key] ?? a.label),
              ...(TRAY_KEY[a.key] ? { shortcut: TRAY_KEY[a.key] } : {}),
            }));
          // The first shot has no split. Add before takes its place in the
          // tray; where that is not offered either, a greyed Split keeps it.
          if (
            may("splitPoint") &&
            !actions.some((a) => a.key === "split" || a.key === "before")
          ) {
            actions.unshift({
              key: "split",
              label: "Split here",
              ariaLabel: `Split point at shot ${number}`,
              blocked: "The point already starts here",
              run: () => {},
            });
          }
          return (
            <Fold key={shot.id} open={!leaving} arrives={arrived} passes>
              {/* The row and its tray on one wash, which travels between
                  shots; the tray's own paint gives way to it. */}
              <div className="relative isolate [&_[data-shot-tray]]:bg-transparent">
                {picked ? <ShotWash lastRef={washRef} /> : null}
                <CleanShotRow
                  shot={shot}
                  film={item.film}
                  point={point}
                  next={item.next}
                  number={number}
                  order={item.order}
                  picked={picked}
                  lit={lit}
                  onSelect={onSelectShot}
                />
                {questioned ? hintRows(shot.id) : null}
                <Fold open={picked && actions.length > 0}>
                  <CleanShotTray number={number} actions={actions} />
                </Fold>
              </div>
              {questioned ? null : hintRows(shot.id)}
            </Fold>
          );
        })}
        {hintRows(null)}
      </div>
    </div>
  );
}

/** Deleted by the cleaner: not a stroke the site took out before them. */
function isCut(shot: LabelShot): boolean {
  return shot.status === "deleted" && shot.siteRemoval === null;
}

/**
 * A deleted shot, in its place until Done: what it read, all in one faint
 * ink, and "Deleted" where its call was. Reached for, that becomes Put back.
 */
function CutShotRow({
  shot,
  onRestore,
}: {
  shot: LabelShot;
  onRestore?: () => void;
}) {
  const { names } = useCleanList();
  const stroke = shot.stroke ? STROKE_LABEL[shot.stroke] : "Shot";
  return (
    <div
      data-row="cut-shot"
      data-shot-id={shot.id}
      className={cn(
        SHOT_GRID,
        SHOT_TRACKS,
        "film-cut-shot-in group/cut relative text-white/40",
      )}
    >
      <span aria-hidden="true" className="mono text-[10px]">
        –
      </span>
      <span className="truncate">{shot.hitter ? names[shot.hitter] : "—"}</span>
      <span className="truncate">{stroke}</span>
      <span className="truncate">{spinLabel(shot.stroke, shot.spin)}</span>
      <span
        className={cn(
          "absolute right-[14px]",
          onRestore &&
            "transition-opacity duration-[var(--duration-hover)] group-focus-within/cut:opacity-0 group-hover/cut:opacity-0 touch:opacity-0",
        )}
      >
        Deleted
      </span>
      {onRestore ? (
        <button
          type="button"
          data-restore-shot=""
          aria-label={`Put back ${stroke.toLowerCase()}`}
          onClick={onRestore}
          className="absolute top-1/2 right-[9px] inline-flex h-6 -translate-y-1/2 cursor-pointer items-center gap-[5px] rounded-[var(--radius-button)] px-[5px] text-[11px] font-medium text-white/80 opacity-0 transition-opacity duration-[var(--duration-hover)] group-hover/cut:opacity-100 hover:bg-white/[0.12] hover:text-white focus-visible:opacity-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:opacity-100"
        >
          <Undo2 className="size-[11px]" strokeWidth={1.6} aria-hidden="true" />
          Put back
        </button>
      ) : null}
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
  const { session, names, hands, ballEnds, permissions } = useCleanList();
  // What a direction reads when the shot has nowhere it was hit.
  const guess = (): HitGuess => ({
    pointShots:
      session.rows.find((point) => point.id === shot.labelPointId)?.shots ?? [],
    ballEnds,
    serveSide: serveSideByOrder(session.rows, shot.labelPointId),
    hitterFar: session.hitterFar(shot.id),
  });
  const may = (action: RailAction) => allows({ permissions }, action);
  const patch = (values: LabelShotPatch | null) => {
    if (values) session.patchShot(shot.id, values);
  };
  const select = () => onSelect(shot.id);
  // In the watching list's own words, so nothing is renamed as it turns.
  const side = shot.hitter;
  const placed = film
    ? shotRowCells(
        withAirLanding(film, shot, next),
        number,
        "",
        null,
        side ? hands[side] : null,
      ).placement
    : null;
  // Its direction is picked from where it reads now, a volley's hit included.
  const read = withFilledLanding(shot, next);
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
        // Anywhere on the row goes to the shot, the space beside a word
        // included; the word itself answers for its own click, and a menu's
        // click arrives here through its portal.
        const at = event.target as Element;
        if (!event.currentTarget.contains(at)) return;
        if (at.closest("[data-value-menu]")) return;
        select();
      }}
      style={{ animationDelay: `${shotRowRevealDelay(order)}ms` }}
      className={cn(
        SHOT_GRID,
        SHOT_TRACKS,
        "film-shot-row-in group/shot cursor-pointer transition-colors duration-200",
        // The film's own shot changes in place, as in the list watched: only
        // a shot picked by hand has the wash that travels.
        lit ? WELL_TONE.dark.lit : !picked && WELL_TONE.dark.rest,
        // A let or a non-point counts for nothing, so its shots step back
        // with its row. The one in use reads in full: they can all be edited.
        isNonPointEnding(point.ending) &&
          !picked &&
          !lit &&
          "[&:focus-within>*]:opacity-100 [&:hover>*]:opacity-100 [&>*]:opacity-50 [&>*]:transition-opacity",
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
          patch({
            ...strokeChangePatch(shot, value as LabelShotPatch["stroke"]),
            ...serveHitterPatch(
              value,
              shot.hitter,
              session.rows.find((point) => point.id === shot.labelPointId)
                ?.server ?? null,
            ),
          })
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
                directionOptions(read, hands, guess()).map((d) => ({
                  value: d,
                  label: d,
                }))
            : null
        }
        onPick={(value) => patch(directionPatch(read, value, hands, guess()))}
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
        onPick={(value) =>
          session.callShot(shot.id, shotResultPatch(value, results?.derived))
        }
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
 * One value of a shot. On the picked shot it is a menu, with a ground under
 * the pointer and nothing else; on any other, a click goes to the shot, as a
 * click anywhere on its row does. Without `options` it only reads.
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
    ? "text-[color-mix(in_oklab,var(--danger)_70%,white)]"
    : picked || (lit && strong)
      ? "text-white"
      : strong
        ? "text-white/[0.72]"
        : "text-white/50";
  const words = (
    <span className="min-w-0 truncate">
      {text !== null ? (
        <ChangedWord word={text} />
      ) : (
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
    <span
      data-cell=""
      className={cn(
        "flex min-w-0",
        end && "justify-end",
        // Its track opens as the sheet widens.
        name === "spin" && "film-shot-spin-in",
      )}
    >
      <FilmDarkMenu
        open={open}
        onOpenChange={(next) => {
          // The first click on a shot goes to it, wherever it lands.
          if (next && !picked) onReach();
          else setOpen(next);
        }}
        label={`Shot ${number} ${name}`}
        width={name === "call" ? 232 : name === "direction" ? 150 : 176}
        align={end ? "end" : "start"}
        trigger={
          <button
            type="button"
            data-value-menu={name}
            aria-label={`Shot ${number} ${name}: ${text ?? "not set"}`}
            // Reached by Tab on the picked shot alone, where it is a menu.
            tabIndex={picked ? undefined : -1}
            className={cn(
              "inline-flex h-6 max-w-[calc(100%+10px)] min-w-0 shrink-0 cursor-pointer items-center rounded-[var(--radius-button)] px-[5px] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
              end ? "-mr-[5px]" : "-ml-[5px]",
              strong && "font-medium",
              ink,
              RAIL_PRESS,
              picked && "hover:bg-white/[0.12]",
              open && "bg-white/[0.12]",
            )}
          >
            {words}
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
