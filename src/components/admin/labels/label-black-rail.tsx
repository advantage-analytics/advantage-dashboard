"use client";

import { missingShotAt } from "@/lib/services/labels/review-target";
import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Keyboard,
  PanelRightClose,
  MoreHorizontal,
  Scale,
  Redo2,
  Undo2,
} from "lucide-react";
import { reducedMotionNow } from "@/components/dashboard/matches/match-detail/film/film-motion";
import type { FollowAffordance } from "@/components/dashboard/matches/match-detail/film/film-timeline";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { IntentLink } from "@/components/dashboard/shared/intent-link";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { combineNeighbour } from "@/lib/services/labels/point-combine";
import type {
  LabelPointPatch,
  LabelShotPatch,
} from "@/lib/services/labels/edit";
import {
  gameCombineOptions,
  gameOverflow,
  planGameShift,
  type GameCombineDirection,
  type GameOverflow,
  type GameShiftSummary,
} from "@/lib/services/labels/game-shift";
import type { LabelMarks } from "@/lib/services/labels/marks";
import {
  SCORE_MISMATCH_ANSWERS,
  SCORE_STALLED_LABEL,
  scoreStalledDetail,
  THIN_TRACKING_LABEL,
  thinTrackingDetail,
} from "@/lib/services/labels/marks-copy";
import { drawsGhosts, thinTracking } from "@/lib/services/labels/marks-state";
import {
  type FlagList,
  openFlags,
  scoreStop,
  type ScoreStop,
} from "@/lib/services/labels/flag-nav";
import type { LabelGame } from "@/lib/services/labels/operations";
import {
  bandsBeforePoints,
  gameKey,
  type LabelScores,
} from "@/lib/services/labels/score";
import {
  isWithdrawnPointAdd,
  type LabelGameType,
  type LabelPoint,
  type LabelSide,
  type LabelStartScore,
  type MatchScore,
} from "@/lib/services/labels/session";
import {
  courtEndSwapBeforePoints,
  sessionCourtEndSwaps,
  type CourtEndSwap,
} from "@/lib/services/labels/court-end";
import {
  enteredScore,
  lastGameOwed,
  sessionScoreMismatch,
  type LabelScoreMismatch,
} from "@/lib/services/labels/set-scores";
import { cn } from "@/lib/utils";
import { LabelFollowPill } from "./label-follow-pill";
import { useRowPlace } from "./use-row-in-view";
import { LabelFlagSummary } from "./label-flag-summary";
import { acceptedHint, pointHints } from "./label-black-mark";
import {
  BlackTextAction,
  endsEarlyAnswer,
  gameSlot,
  KeyCaps,
} from "./label-black-parts";
import {
  gameDropPoints,
  gameStartPoint,
  nearestGameDrop,
  planGameBoundary,
} from "@/lib/services/labels/game-boundary";
import { tiebreakFolds } from "@/lib/services/labels/tiebreak-fold";
import {
  tiebreakServeBeforePoints,
  tiebreakServeOrders,
} from "@/lib/services/labels/tiebreak-serve";
import {
  foldedPointIds,
  askedServeRepeats,
  gameServeRepeatBeforePoints,
  gameServeRepeats,
  type GameServeRepeat,
} from "@/lib/services/labels/game-serve-order";
import { overflowBandQuestions } from "@/lib/services/labels/overflow-questions";
import { LabelGameBand } from "./label-game-band";
import {
  BlackGameLocked,
  checkStepper,
  lockedSlotsAtPoints,
  type LockedGameSlot,
} from "./label-game-locked";
import {
  BlackGameUnderflow,
  underflowAfterPoints,
  type UnderflowSlot,
} from "./label-game-underflow";
import {
  BlackDeletedPoint,
  BlackGameOverflow,
  BlackTiebreakFold,
  BlackTiebreakServe,
  BlackCourtEndSwap,
  BlackGameServeRepeat,
  BlackPointRow,
  BlackSuggestedPoint,
  openPointSuggestions,
} from "./label-black-point-row";
import { BlackShotsWell } from "./label-black-shot-row";
import { useShotRowMotion } from "./shot-row-motion";
import { labelHands, type SideHands, type SideNames } from "./label-format";
import { RAIL_TONE_CLASS, type RailTone } from "./label-rail-tone";
import {
  allows,
  type EditContext,
  type LabelRowOperations,
  type PlayingWindow,
  type RailAction,
} from "./label-row-parts";
import { LabelSaveStatus } from "./label-save-status";
import {
  LabelStartScoreEditor,
  LabelStartScoreLine,
  formatStartScore,
  isZeroStart,
  startScorePrompt,
  zeroStartScore,
} from "./label-start-score";
import type { SaveStatus } from "./save-status";

/**
 * The points rail: the Video tab's list in a dark or light tone, carrying
 * labels.
 *
 * A 46px header (title, checked count, the match's total of open count marks,
 * score chip, save line, full-screen buttons) over the ONE scroller
 * (`data-label-rail-scroller`) that the console's follow scroll moves. Rows are
 * built for 520px and up; the scroller never scrolls sideways.
 *
 * Stateless but for its memos and the chip's open state: every callback is the
 * console's, unchanged. The rail hands its memoised rows one `edit`,
 * identity-stable callbacks, and the playhead only as each row's own `playing`
 * / `playingWindow` and the open well's `playingShotId`.
 *
 * `tone` (label-rail-tone.ts) is `dark`, the console's, or `light`: the rail
 * wears the palette on a `display: contents` wrapper and passes the tone to its
 * rows (`edit.tone`) and to every menu it portals.
 */

const HEADER_BUTTON =
  "flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-white transition-[background-color,scale] duration-200 [&>svg]:opacity-70 [&>svg]:transition-opacity [&>svg]:duration-200 hover:bg-white/[0.08] hover:[&>svg]:opacity-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.96] active:duration-100 motion-reduce:active:scale-100";

export function LabelBlackRail({
  player1Name,
  player2Name,
  checked,
  total,
  saveStatus,
  onUndo,
  onRedo,
  onShowShortcuts,
  onShowDetails,
  onShowNews,
  onShowTour,
  onCollapse,
  acceptRowRef,
  missingShots = 0,
  onAddMissingShots,
  canUndo = false,
  canRedo = false,
  tone = "dark",
  permissions,
  overflowOnBands = false,
  exit,
  links,
  statusActions,
  scrollerRef,
  onFocusCapture,
  affordance,
  onFollow,
  points,
  enteredHands,
  scores,
  adScoring = true,
  matchTiebreakSet = null,
  playOnLets,
  fileOffset = 0,
  names,
  marks = null,
  expandedPointId,
  onTogglePoint,
  editable = false,
  selectedShotId = null,
  armedSlotAfterShotId = null,
  reviewInline = null,
  onSelectShot,
  onExitReview,
  onPatchPoint,
  errorCount = null,
  errorStrip = null,
  errorAskedShotId = null,
  errorWalking = false,
  onPatchShot,
  operations,
  onRemoveShotsAfter,
  onRestoreShots,
  onSetGameServer,
  onAnswerServeRepeat,
  onFixTiebreakServe,
  onSwitchPlayersByEnd,
  onMoveGameBoundary,
  slotStops,
  amberLeft = false,
  nextPointHint = false,
  holdNewFlags = false,
  pickedServers,
  onSetGameType,
  openGhostIds = NO_IDS,
  onToggleGhost,
  playingPointId = null,
  playingShotId = null,
  playingWindow = null,
  finalScore = null,
  videoEndsEarly = null,
  matchScore = null,
  startScore = null,
  onSaveStartScore,
  onVideoEndsEarly,
  onGoToPoint,
  onClearEnteredScore,
  onPullGame,
  onCombineGames,
  onAddPoint,
}: {
  player1Name: string;
  player2Name: string;
  /** `labelProgress(points)`. */
  checked: number;
  total: number;
  saveStatus: SaveStatus;
  /**
   * The console's Undo, for the view with no page header over the rail (full
   * screen). Absent, there is no button; `canUndo` false draws it disabled.
   */
  onUndo?: () => void;
  /** The header's Redo (⌘⇧Z); absent, no button. */
  onRedo?: () => void;
  /**
   * Opens the shortcut sheet (`LabelShortcutsDialog`), from a keyboard
   * button before Undo. Absent, there is no button.
   */
  onShowShortcuts?: () => void;
  /** Open What's new and the tour again, from the same ⋯. */
  onShowNews?: () => void;
  /** The upload's details, to read and change (`LabelDetailsDialog`). */
  onShowDetails?: () => void;
  onShowTour?: () => void;
  /**
   * Hide the rail (the film room's drawer, which it fills in clean mode).
   * Absent: no button — the console's rail does not hide.
   */
  onCollapse?: () => void;
  /**
   * Where the rail leaves the accept key's answer for the row between points
   * at the open point (`acceptRow`), or null with none: the console's Y calls
   * its `accept`, and N its `refuse`, once the point's own suggestions have
   * none to take. ⇧X calls `combine` whatever else is asked.
   */
  acceptRowRef?: { current: RailKeys | null };
  /** Open "Missing shot?" slots "Add shot" can fill; with the handler, "Add all". */
  missingShots?: number;
  onAddMissingShots?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  tone?: RailTone;
  /** `EditContext.permissions`: what this rail may change. Absent: everything. */
  permissions?: ReadonlySet<RailAction>;
  /**
   * Ask "game won, a point still after it" on the game bands (variant D,
   * `overflow-questions.ts`) instead of the console's own row. The film
   * room's review.
   */
  overflowOnBands?: boolean;
  /** The way out of the console. Absent, there is no button for it. */
  exit?: { href: string; label: string };
  /** More of this match's pages, in the ⋯. */
  links?: readonly { href: string; label: string }[];
  /** Publish, Submit and Reopen, by the console. */
  statusActions?: ReactNode;
  /** Lands on the scroller, for the console's follow scroll. */
  scrollerRef?: RefObject<HTMLDivElement | null>;
  /** The console's editor-focus hold, on the rows' frame. */
  onFocusCapture?: (event: FocusEvent<HTMLDivElement>) => void;
  /** The "Now playing" pill's words while held; null for no pill. */
  affordance: FollowAffordance | null;
  onFollow: () => void;
  points: readonly LabelPoint[];
  /** `session.enteredHands`: they win over the hands read off the rows. */
  enteredHands?: SideHands;
  /** `labelScores(points, adScoring)`, computed once by the console. */
  scores: LabelScores;
  adScoring?: boolean;
  /**
   * The deciding set the entered score spells as a match tiebreak
   * (set-scores.ts `matchTiebreakSet`), computed once by the console: the
   * fold offers it and the shift and pull slots leave it alone.
   */
  matchTiebreakSet?: number | null;
  /** `session.playOnLets`: shown with the match's format. */
  playOnLets?: boolean;
  /** `LabelVideo.startTimeSeconds`: rows print times on the file's clock. */
  fileOffset?: number;
  names: SideNames;
  /** The session's marks. Null draws no chip, hover line or suggestion. */
  marks?: LabelMarks | null;
  expandedPointId: string | null;
  onTogglePoint?: (pointId: string) => void;
  editable?: boolean;
  selectedShotId?: string | null;
  /** The "Missing shot?" slot a flag jump armed (`EditContext`). */
  armedSlotAfterShotId?: string | null;
  /** The header's count of errors to mark (`LabelErrorCount`); null: none. */
  errorCount?: React.ReactNode;
  /** The strip under the header: the errors' prompt, or their end. */
  errorStrip?: React.ReactNode;
  /** The stroke being asked about (`EditContext.errorAskedShotId`). */
  errorAskedShotId?: string | null;
  /** The errors are being stepped through (`EditContext.errorWalking`). */
  errorWalking?: boolean;
  /**
   * The console's inline review block for the open point
   * (`ReviewInlineBlock`), drawn in its well under the stroke it is about.
   */
  reviewInline?: {
    pointId: string;
    afterShotId: string | null;
    node: React.ReactNode;
  } | null;
  /**
   * `target` opens the court on that end: a position cell was clicked.
   * `seek: false` selects without moving the film: the keyboard focused a
   * cell of the row. A click leaves it out and the film goes to the stroke.
   */
  onSelectShot?: (
    shotId: string,
    target?: "contact" | "landing",
    options?: { seek?: boolean },
  ) => void;
  /** A click into the row a flag jump selected: leave review mode. */
  onExitReview?: () => void;
  onPatchPoint?: (pointId: string, patch: LabelPointPatch) => void;
  onPatchShot?: (shotId: string, patch: LabelShotPatch) => void;
  /** Absent: no ⋯ menu, no tick, no Add shot — the rows are read-only. */
  operations?: LabelRowOperations;
  /** The hint line's Remove and Restore (`EditContext`); absent read-only. */
  onRemoveShotsAfter?: EditContext["onRemoveShotsAfter"];
  onRestoreShots?: EditContext["onRestoreShots"];
  onSetGameServer?: (game: LabelGame, server: LabelSide) => void;
  /** "Same server two games in a row", answered (game-serve-order.ts). */
  onAnswerServeRepeat?: (run: GameServeRepeat["run"]) => void;
  /** "Fix serve order" on a tiebreak off its order (tiebreak-serve.ts). */
  onFixTiebreakServe?: (game: LabelGame) => void;
  /** "Switch N points": players at each other's end (court-end.ts). */
  onSwitchPlayersByEnd?: (pointIds: readonly string[]) => void;
  /**
   * A game band dropped above a point (game-boundary.ts): the points it
   * passed move into the neighbouring game. Absent, the bands do not drag.
   */
  onMoveGameBoundary?: (game: LabelGame, beforePointId: string) => void;
  /**
   * Every amber slot between the rows as a stop (flag-nav.ts `slotStops`),
   * computed once by the console for its `]` / `[` keys and handed here for
   * the header's count and jumps. Absent: none.
   */
  slotStops?: readonly ScoreStop[];
  /**
   * A point is still amber (`greyFlagsWait`): the list wears amber chips only,
   * but for the open point, and the grey count waits. Inside a point both are
   * asked down the rally, so one visit finishes it.
   */
  amberLeft?: boolean;
  /**
   * A labeller with points still to check: the header names ⌘↵, the key for
   * every point, and `]` waits in the flag count's tooltip until only flags
   * are left (the user, 2026-12-26).
   */
  nextPointHint?: boolean;
  /** The console is about to answer some of them itself: draw no new ones. */
  holdNewFlags?: boolean;
  /** The games whose server the labeller picked, by `gameKey`. */
  pickedServers?: ReadonlySet<string>;
  onSetGameType?: (game: LabelGame, type: LabelGameType) => void;
  /** Ghosts shown as their faint row (the console's state). */
  openGhostIds?: ReadonlySet<string>;
  onToggleGhost?: (id: string) => void;
  playingPointId?: string | null;
  playingShotId?: string | null;
  playingWindow?: PlayingWindow | null;
  /**
   * The score chip's reading: the score the labeller entered, whether they said
   * the video ends early, and the match record's score as the fallback.
   */
  finalScore?: number[][] | null;
  videoEndsEarly?: boolean | null;
  matchScore?: MatchScore | null;
  /**
   * Where the video starts in the match (`label_sessions.start_score`), as
   * the console holds it; null: at the beginning. `scores` already count
   * from it; the rail's own readings are handed it too.
   */
  startScore?: LabelStartScore | null;
  /**
   * Save a start (label-start-score.tsx). Given on an editable rail, it
   * draws the prompt above point 1, the editor and the header menu's "Video
   * starts mid-match…"; absent, the saved line alone.
   */
  onSaveStartScore?: (start: LabelStartScore) => void;
  /**
   * The chip's answers. Given both, the chip opens a menu of them; absent, it
   * is words alone. Neither rewrites the entered score: the match record's is
   * the source of truth the labelled points are held against.
   */
  onVideoEndsEarly?: () => void;
  /** Make a point current, hold the rail and bring the row up: the flag jumps. */
  onGoToPoint?: (pointId: string, list?: FlagList) => void;
  /**
   * Forget the entered score (`final_score: null`), so the match record's is
   * held against the rows again. Offered only while one is stored.
   */
  onClearEnteredScore?: () => void;
  /**
   * On an editable rail, the "isn't finished" slot after each game that ends
   * short (label-game-underflow.tsx). `onPullGame` gets the short game's key;
   * `onAddPoint` the row to insert after.
   */
  onPullGame?: (gameKey: string) => void;
  onAddPoint?: (afterPointId: string) => void;
  /**
   * On an editable rail, "Combine with game above / below" in each band's
   * game menu (game-shift.ts `planGameCombine`): the game's key and which
   * neighbour.
   */
  onCombineGames?: (gameKey: string, direction: GameCombineDirection) => void;
}) {
  // The shots well unfolds for every point the labeller or the film opens,
  // never for the one already open when this rail mounted (the page loading, or
  // the layout switching).
  const [openAtMount] = useState(expandedPointId);
  const [openMoved, setOpenMoved] = useState(false);
  if (!openMoved && expandedPointId !== openAtMount) setOpenMoved(true);
  // The "Now playing" pill is the way back to a row out of sight; with the
  // playing point's row on screen it has nothing to point at.
  const playingRowPlace = useRowPlace(
    scrollerRef,
    affordance?.inCut ? playingPointId : null,
  );
  // The chip's arithmetic, over the same rows as the scoreboard: only with
  // marks built, not once the labeller has said the video ends early, and only
  // on a disagreement.
  const hasMarks = marks !== null;
  const readMismatch = useMemo(
    () =>
      hasMarks
        ? sessionScoreMismatch({
            points,
            games: scores.games,
            finalScore,
            matchScore,
            videoEndsEarly,
            startScore,
          })
        : null,
    [
      hasMarks,
      points,
      scores,
      finalScore,
      matchScore,
      videoEndsEarly,
      startScore,
    ],
  );
  // The last game, when the entered score counts it as won and its points stop
  // short: asked about like any other short game. Marks or none, as the slots.
  const owedGame = useMemo(
    () =>
      lastGameOwed({
        points,
        games: scores.games,
        finalScore,
        matchScore,
        videoEndsEarly,
        startScore,
      }),
    [points, scores, finalScore, matchScore, videoEndsEarly, startScore],
  );
  const heldMismatch = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        new Map(readMismatch ? [[readMismatch.setNumber, readMismatch]] : []),
      [readMismatch],
    ),
  );
  const mismatch = heldMismatch.values().next().value ?? null;
  // The mismatch as a flag of its own: counted, jumped to, and a slot after
  // the set's last point (`BlackSetScoreSlot`).
  const setScoreStop = useMemo(
    () => scoreStop(mismatch, points),
    [mismatch, points],
  );
  // The header's open flags, over every live row, as the row's chip reads
  // them: one per point, or one in each list for a placement gap beside an
  // amber question (`openFlags`). None on the marks-off session.
  const openMarks = useMemo(
    () => (marks ? openFlags(points, marks) : []),
    [points, marks],
  );
  // Two lists in the header: amber for what to fix first, grey for
  // what is worth a look.
  const scoreMarks = useMemo(
    () => openMarks.filter((flag) => !flag.data),
    [openMarks],
  );
  const dataMarks = useMemo(
    () => openMarks.filter((flag) => flag.data),
    [openMarks],
  );
  // A match whose game score stalled, or whose tracking lost many serves, says
  // so once, beside the grey count. The stalled score first: it asks for more.
  const trackingNotice = useMemo(() => {
    if (!marks) return null;
    const notices: { label: string; detail: string }[] = [];
    const stall = marks.scoreStalled;
    if (stall) {
      notices.push({
        label: SCORE_STALLED_LABEL,
        detail: scoreStalledDetail(stall.gameChanges, stall.points),
      });
    }
    const thin = thinTracking(points, drawsGhosts(marks));
    if (thin) {
      notices.push({
        label: THIN_TRACKING_LABEL,
        detail: thinTrackingDetail(thin.missing, thin.serves),
      });
    }
    if (notices.length === 0) return null;
    return {
      label: notices[0].label,
      detail: notices.map((notice) => notice.detail).join(" "),
    };
  }, [points, marks]);
  // One object for every row, the same one until an input moves: the rows
  // are memoised, and a fresh context per render would re-render them all.
  // Nothing of the playhead is in it (`EditContext`).
  const pointScores = scores.points;
  // Read off the rows once, for every placement's Inside Out / Inside In.
  const hands = useMemo(
    () => labelHands(points, enteredHands),
    [points, enteredHands],
  );
  const edit = useMemo<EditContext>(
    () => ({
      editable,
      names,
      selectedShotId,
      armedSlotAfterShotId,
      onSelectShot,
      onExitReview,
      onPatchPoint,
      errorAskedShotId,
      errorWalking,
      onPatchShot,
      operations: editable ? operations : undefined,
      onRemoveShotsAfter: editable ? onRemoveShotsAfter : undefined,
      onRestoreShots: editable ? onRestoreShots : undefined,
      openGhostIds,
      amberLeft,
      onToggleGhost,
      points,
      hands,
      scores: pointScores,
      adScoring,
      matchTiebreakSet,
      startScore,
      tone,
      fileOffset,
      permissions,
    }),
    [
      editable,
      names,
      selectedShotId,
      armedSlotAfterShotId,
      onSelectShot,
      onExitReview,
      onPatchPoint,
      errorAskedShotId,
      errorWalking,
      onPatchShot,
      operations,
      onRemoveShotsAfter,
      onRestoreShots,
      openGhostIds,
      amberLeft,
      onToggleGhost,
      points,
      hands,
      pointScores,
      adScoring,
      matchTiebreakSet,
      startScore,
      tone,
      fileOffset,
      permissions,
    ],
  );
  // The drawn rows' context (`PointRowBody`): the same object through every
  // edit and selection, so a memoised row is not re-rendered by a change to
  // another point. What moves — the rows, the scores, the selection — is
  // read through it from the last commit, which is when a row's menu opens.
  const latestEdit = useRef(edit);
  useLayoutEffect(() => {
    latestEdit.current = edit;
  });
  const rowEdit = useMemo<EditContext>(
    () => ({
      editable,
      names,
      onSelectShot,
      onExitReview,
      onPatchPoint,
      onPatchShot,
      operations: editable ? operations : undefined,
      onRemoveShotsAfter: editable ? onRemoveShotsAfter : undefined,
      onRestoreShots: editable ? onRestoreShots : undefined,
      onToggleGhost,
      adScoring,
      matchTiebreakSet,
      startScore,
      tone,
      fileOffset,
      permissions,
      get selectedShotId() {
        return latestEdit.current.selectedShotId;
      },
      get armedSlotAfterShotId() {
        return latestEdit.current.armedSlotAfterShotId;
      },
      get errorAskedShotId() {
        return latestEdit.current.errorAskedShotId;
      },
      get errorWalking() {
        return latestEdit.current.errorWalking;
      },
      get openGhostIds() {
        return latestEdit.current.openGhostIds;
      },
      get points() {
        return latestEdit.current.points;
      },
      get hands() {
        return latestEdit.current.hands;
      },
      get scores() {
        return latestEdit.current.scores;
      },
    }),
    [
      editable,
      names,
      onSelectShot,
      onExitReview,
      onPatchPoint,
      onPatchShot,
      operations,
      onRemoveShotsAfter,
      onRestoreShots,
      onToggleGhost,
      adScoring,
      matchTiebreakSet,
      startScore,
      tone,
      fileOffset,
      permissions,
    ],
  );
  const bandBefore = useMemo(
    () => bandsBeforePoints(points, scores.games),
    [points, scores],
  );
  // The neighbours each game can be combined with, for its band's menu.
  const combineOptions = useMemo(
    () =>
      editable && onCombineGames ? gameCombineOptions(scores.games) : null,
    [editable, onCombineGames, scores],
  );
  // The slots still waiting for an answer, by the point whose row follows.
  const slotBefore = useMemo(
    () => openPointSuggestions(points, marks),
    [points, marks],
  );
  // The same slots by the point above them, when it is the row right above.
  const slotAfter = useMemo(
    () =>
      new Map(
        [...slotBefore].flatMap(([pointId, slot]) =>
          combineNeighbour(points, pointId, "above")?.id === slot.beforePointId
            ? [[slot.beforePointId, slot] as const]
            : [],
        ),
      ),
    [slotBefore, points],
  );
  // Each set's tiebreak (6–6, or where the entered score puts it) and the
  // entered match tiebreak, by the first point each folds: on editable
  // sessions.
  const folds = useMemo(
    () =>
      editable
        ? tiebreakFolds(
            points,
            adScoring,
            matchTiebreakSet,
            startScore,
            enteredScore(finalScore, matchScore),
          )
        : [],
    [
      editable,
      points,
      adScoring,
      matchTiebreakSet,
      startScore,
      finalScore,
      matchScore,
    ],
  );
  const foldBefore = useHeld(
    holdNewFlags,
    useMemo(
      () => new Map(folds.map((fold) => [fold.pointIds[0], fold])),
      [folds],
    ),
  );
  // A game band in the air, and the point its drop would land above — set
  // only where `planGameBoundary` has something to move.
  const [bandDrag, setBandDrag] = useState<{
    game: LabelGame;
    before: string | null;
  } | null>(null);
  const draggedGame = bandDrag?.game ?? null;
  const bandDragHandlers = useMemo(
    () =>
      editable && onMoveGameBoundary && allows({ permissions }, "gameBoundary")
        ? {
            onStart: (game: LabelGame, event: React.DragEvent) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", "");
              setBandDrag({ game, before: null });
            },
            onEnd: () => setBandDrag(null),
          }
        : null,
    [editable, onMoveGameBoundary, permissions],
  );
  // Where the band in the air can land, planned once per drag.
  const dropPoints = useMemo(
    () => (draggedGame ? gameDropPoints(points, draggedGame) : null),
    [points, draggedGame],
  );
  // Where the band already sits: nearest it, the drop is the band put back.
  const dragStart = useMemo(
    () => (draggedGame ? gameStartPoint(points, draggedGame) : null),
    [points, draggedGame],
  );
  // The drop position nearest the cursor, read off the gap markers drawn
  // between the rows while a band is dragged (`data-game-gap`), not off the
  // row under the cursor: a tall open point, a band or a slot is no point
  // row, and the line would jump past it or vanish.
  const dropTarget = (event: React.DragEvent): string | null => {
    if (!dropPoints || dropPoints.size === 0) return null;
    const gaps: { pointId: string; y: number }[] = [];
    for (const gap of event.currentTarget.querySelectorAll<HTMLElement>(
      "[data-game-gap]",
    )) {
      const pointId = gap.dataset.gameGap;
      if (pointId && (dropPoints.has(pointId) || pointId === dragStart)) {
        gaps.push({ pointId, y: gap.getBoundingClientRect().top });
      }
    }
    const nearest = nearestGameDrop(gaps, event.clientY);
    // Back where it started: no line, and the drop moves nothing.
    return nearest === dragStart ? null : nearest;
  };
  // The tiebreaks off their serve order, by the first point that is off it.
  const serveOrderBefore = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        tiebreakServeBeforePoints(editable ? tiebreakServeOrders(points) : []),
      [editable, points],
    ),
  );
  // The games served by the same player as the game beside them, by their
  // first point.
  const serveRepeats = useMemo(
    () => (editable ? gameServeRepeats(points, foldedPointIds(folds)) : []),
    [editable, points, folds],
  );
  const serveRepeatBefore = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        gameServeRepeatBeforePoints(
          askedServeRepeats(serveRepeats, pickedServers),
        ),
      [serveRepeats, pickedServers],
    ),
  );
  // The games whose points have the players at each other's end, by the
  // first point to switch: only in a set whose games make the entered score,
  // or a game whose start the labeller locked (court-end.ts).
  const courtEndBefore = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        editable && onSwitchPlayersByEnd
          ? courtEndSwapBeforePoints(
              sessionCourtEndSwaps({
                points,
                games: scores.games,
                finalScore,
                matchScore,
                videoEndsEarly,
                startScore,
                // The same-server slot stands for both on a game with each.
                serveRepeats,
              }),
            )
          : NO_COURT_END,
      [
        serveRepeats,
        editable,
        onSwitchPlayersByEnd,
        points,
        scores,
        finalScore,
        matchScore,
        videoEndsEarly,
        startScore,
      ],
    ),
  );
  // The games that run over, by their first leftover point. Read off the
  // labeller's own rows, so on every editable session — marks on or off.
  const overflowBefore = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        editable
          ? overflowBeforePoints(
              points,
              adScoring,
              matchTiebreakSet,
              startScore,
            )
          : NO_OVERFLOW,
      [editable, points, adScoring, matchTiebreakSet, startScore],
    ),
  );
  // The games that end short, by their last live point. On the same sessions
  // as the slot above.
  const underflowAfter = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        editable
          ? underflowAfterPoints(
              points,
              adScoring,
              matchTiebreakSet,
              startScore,
              owedGame,
            )
          : NO_UNDERFLOW,
      [editable, points, adScoring, matchTiebreakSet, startScore, owedGame],
    ),
  );
  // Variant D: the overflow's question on the bands, its answers bound here.
  const bandQuestions = useMemo(() => {
    if (!overflowOnBands || !allows({ permissions }, "gameBoundary")) {
      return null;
    }
    const asked = overflowBandQuestions(
      [...overflowBefore.values()].map((slot) => slot.overflow),
      scores.games,
      points,
      marks?.serveSides,
    );
    const bound = new Map<
      string,
      {
        text: string;
        title: string;
        actions: { label: string; run: () => void }[];
      }
    >();
    for (const [key, q] of asked) {
      bound.set(key, {
        text: q.text,
        title: q.title,
        actions: q.actions.map((a) => ({
          label: a.label,
          run:
            a.kind === "recheck"
              ? () => onGoToPoint?.(a.pointId)
              : () => operations?.onShiftGameOverflow(a.fromPointId),
        })),
      });
    }
    return bound;
  }, [
    overflowOnBands,
    permissions,
    overflowBefore,
    scores.games,
    points,
    marks?.serveSides,
    onGoToPoint,
    operations,
  ]);
  // The locked games that do not add up, by their first live point: the
  // "doesn't add up" slot under the band, in place of the two above, which
  // skip a locked game (label-game-locked.tsx).
  const lockedAt = useHeld(
    holdNewFlags,
    useMemo(
      () =>
        editable
          ? lockedSlotsAtPoints(
              points,
              scores.games,
              adScoring,
              startScore,
              owedGame,
            )
          : NO_LOCKED,
      [editable, points, scores, adScoring, startScore, owedGame],
    ),
  );
  // The row between points the accept key (Y) answers: the first one drawn
  // at the open point, with its lead answer — a tiebreak to make, a point to
  // combine, leftovers to move, a serve order, a court end, a server, then
  // under it a next point to combine, or the short game after it. None while the point's own well has an answer
  // to take (`acceptedHint`) or a missing shot to add (`missingShotAt`, or an
  // armed slot): those come first. The row wears the key, and the console calls `run`.
  const acceptRow = useMemo((): {
    kind:
      | "fold"
      | "point"
      | "point-below"
      | "overflow"
      | "serve-order"
      | "court-end"
      | "serve-repeat"
      | "short";
    run: () => void;
    /** Its No, where the row has one. */
    refuse?: () => void;
  } | null => {
    if (!editable || expandedPointId === null || armedSlotAfterShotId) {
      return null;
    }
    const id = expandedPointId;
    const point = points.find((p) => p.id === id);
    if (!point || point.status === "deleted") return null;
    const hints = pointHints(point, marks, names, edit);
    if (acceptedHint(hints, point, selectedShotId)) return null;
    // Nor beside the "Missing?" row N would dismiss: one row asks at a time.
    if (marks && missingShotAt(point, marks, selectedShotId)) {
      return null;
    }
    const fold = foldBefore.get(id);
    const makeTiebreak = operations?.onFoldTiebreak;
    if (fold && makeTiebreak) {
      return { kind: "fold", run: () => makeTiebreak(fold.setNumber) };
    }
    const slot = slotBefore.get(id);
    if (slot && operations) {
      const before = points.find((p) => p.id === slot.beforePointId);
      return {
        kind: "point",
        run: () =>
          before && allows(edit, "combinePoints")
            ? operations.onCombinePoints(before.id, "below")
            : operations.onInsertPoint(id),
        refuse: () => operations.onDismissSuggestion(id, slot.key),
      };
    }
    if (overflowBefore.get(id) && operations && !overflowOnBands) {
      return {
        kind: "overflow",
        run: () => operations.onShiftGameOverflow(id),
      };
    }
    const order = serveOrderBefore.get(id);
    if (order && onFixTiebreakServe) {
      return { kind: "serve-order", run: () => onFixTiebreakServe(order.game) };
    }
    const courtEnd = courtEndBefore.get(id);
    if (courtEnd && onSwitchPlayersByEnd) {
      return {
        kind: "court-end",
        run: () => onSwitchPlayersByEnd(courtEnd.pointIds),
      };
    }
    const repeat = serveRepeatBefore.get(id);
    if (repeat && onAnswerServeRepeat) {
      return {
        kind: "serve-repeat",
        run: () => onAnswerServeRepeat(repeat.run),
      };
    }
    // The question under the open point, asked of it and the next one.
    const below = slotAfter.get(id);
    if (below && operations && allows(edit, "combinePoints")) {
      return {
        kind: "point-below",
        run: () => operations.onCombinePoints(id, "below"),
        refuse: () => operations.onDismissSuggestion(below.pointId, below.key),
      };
    }
    const short = underflowAfter.get(id);
    if (short) {
      const pulls = "ok" in short.plan;
      const run = pulls
        ? onPullGame && (() => onPullGame(gameKey(short.underflow)))
        : onAddPoint && (() => onAddPoint(short.underflow.lastPointId));
      if (run) return { kind: "short", run };
    }
    return null;
  }, [
    editable,
    expandedPointId,
    armedSlotAfterShotId,
    points,
    marks,
    names,
    edit,
    selectedShotId,
    operations,
    foldBefore,
    slotBefore,
    slotAfter,
    overflowBefore,
    overflowOnBands,
    serveOrderBefore,
    courtEndBefore,
    serveRepeatBefore,
    underflowAfter,
    onFixTiebreakServe,
    onSwitchPlayersByEnd,
    onAnswerServeRepeat,
    onPullGame,
    onAddPoint,
  ]);
  // The pair ⇧X combines: the combine row above the open point, or the one
  // under it. The row never wears it: a question's key is Y, once it is the
  // one asked (the user, 2026-12-27).
  const combineSlot =
    expandedPointId !== null && operations && allows(edit, "combinePoints")
      ? (slotBefore.get(expandedPointId) ?? slotAfter.get(expandedPointId))
      : undefined;
  useLayoutEffect(() => {
    if (!acceptRowRef) return;
    acceptRowRef.current = {
      accept: acceptRow?.run ?? null,
      refuse: acceptRow?.refuse ?? null,
      combine:
        combineSlot && operations
          ? () => operations.onCombinePoints(combineSlot.beforePointId, "below")
          : null,
    };
    return () => {
      acceptRowRef.current = null;
    };
  }, [acceptRowRef, acceptRow, combineSlot, operations]);
  // "Check N points": one cursor per game for the rail's life, each click the
  // next doubted point through the console's flag jump (`onGoToPoint`).
  const [stepCheck] = useState(checkStepper);
  const checkLocked = useCallback(
    (key: string, pointIds: readonly string[]) => {
      const id = stepCheck(key, pointIds);
      if (id !== null) onGoToPoint?.(id);
    },
    [stepCheck, onGoToPoint],
  );
  // Where the video starts: the prompt above point 1 while set 1 does not
  // add up and nothing is saved, and under the header the saved line, which the
  // editor opens in place of (label-start-score.tsx). A 0–0 start draws no
  // line: ⋯ still opens it.
  const [startEditing, setStartEditing] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const canSetStart = editable && onSaveStartScore !== undefined;
  const firstGame = scores.games[0];
  const firstGameType = firstGame?.gameType ?? "game";
  const firstServer: LabelSide =
    firstGame?.server ?? startScore?.server ?? "p1";
  const firstPointId =
    points.find((point) => point.status !== "deleted")?.id ?? null;
  const startPrompt =
    canSetStart &&
    !startEditing &&
    startScore === null &&
    mismatch?.setNumber === 1 &&
    firstPointId !== null
      ? startScorePrompt({
          mismatch,
          anchor: firstPointId,
          recordSays: matchScore !== null,
          onSet: () => setStartEditing(true),
          onStartsAtZero: () => onSaveStartScore?.(zeroStartScore(firstServer)),
        })
      : null;
  useShotRowMotion(scrollerRef);
  const editStartScore = () => setStartEditing(true);
  // What `]` walks first: the amber count's own stops.
  const amberStops =
    scoreMarks.length + (setScoreStop ? 1 : 0) + (slotStops?.length ?? 0);

  // The ⋯'s two occasional actions, each absent when it has nothing to do.
  const bulkAdd = missingShots > 0 ? onAddMissingShots : undefined;
  // Only where the stored score is the one held: a match record outranks it
  // (`enteredScore`).
  const clearScore =
    editable && mismatch && finalScore !== null && !matchScore
      ? onClearEnteredScore
      : undefined;

  return (
    <TooltipProvider>
      <div
        data-rail-palette={tone}
        className={cn("contents", RAIL_TONE_CLASS[tone])}
      >
        <div
          data-label-rail-header=""
          className="@container flex h-[46px] shrink-0 items-center gap-[10px] pr-[10px] pl-[14px] shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent)]"
        >
          {/* Check match's header: what this is and what is left on the
              left, then Undo, Redo, the shortcuts, the ⋯ and the count. In full screen the
              match's name and format are the count's tooltip. */}
          <span
            data-label-rail-title=""
            className="shrink-0 text-[12px] font-medium text-white"
          >
            {editable ? "Checking" : "Read only"}
          </span>
          {marks !== null || mismatch ? (
            <LabelFlagSummary
              openMarks={scoreMarks}
              points={points}
              fromPointId={expandedPointId ?? playingPointId}
              onGoToPoint={onGoToPoint}
              scoreStop={setScoreStop}
              extraStops={slotStops}
              prompt={editable && !nextPointHint && amberStops > 0}
            />
          ) : null}
          {marks !== null ? (
            <LabelFlagSummary
              kind="data"
              notice={trackingNotice}
              openMarks={dataMarks}
              points={points}
              fromPointId={expandedPointId ?? playingPointId}
              onGoToPoint={onGoToPoint}
              waiting={amberLeft}
              prompt={editable && !nextPointHint && amberStops === 0}
            />
          ) : null}
          {errorCount}
          {nextPointHint ? (
            <span
              data-next-point-hint=""
              className="hidden shrink-0 items-center gap-1.5 text-[11px] whitespace-nowrap text-white/55 @min-[420px]:inline-flex"
            >
              Next point
              <KeyCaps keys="⌘↵" />
            </span>
          ) : null}
          <span className="flex-1" />
          {onUndo ? (
            <ChromeTooltip
              label="Undo"
              detail="Takes back the last change"
              shortcut="⌘Z"
              side="bottom"
              align="end"
            >
              <button
                type="button"
                data-label-rail-undo=""
                aria-label="Undo the last change"
                aria-keyshortcuts="Meta+Z"
                disabled={!canUndo}
                onClick={onUndo}
                className={cn(
                  HEADER_BUTTON,
                  "disabled:cursor-default disabled:hover:bg-transparent disabled:active:scale-100 disabled:[&>svg]:opacity-25",
                )}
              >
                <Undo2
                  className="size-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
          ) : null}
          {onRedo ? (
            <ChromeTooltip
              label="Redo"
              detail="Puts back what Undo took back"
              shortcut="⇧⌘Z"
              side="bottom"
              align="end"
            >
              <button
                type="button"
                data-label-rail-redo=""
                aria-label="Redo the last undone change"
                aria-keyshortcuts="Meta+Shift+Z"
                disabled={!canRedo}
                onClick={onRedo}
                className={cn(
                  HEADER_BUTTON,
                  "disabled:cursor-default disabled:hover:bg-transparent disabled:active:scale-100 disabled:[&>svg]:opacity-25",
                )}
              >
                <Redo2
                  className="size-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
          ) : null}
          {onShowShortcuts ? (
            <ChromeTooltip
              label="Keyboard shortcuts"
              shortcut="⌘/"
              side="bottom"
              align="end"
            >
              <button
                type="button"
                data-label-rail-shortcuts=""
                aria-label="Keyboard shortcuts"
                aria-haspopup="dialog"
                aria-keyshortcuts="Meta+/"
                onClick={onShowShortcuts}
                className={HEADER_BUTTON}
              >
                <Keyboard
                  className="size-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
          ) : null}
          {onShowDetails ||
          onShowNews ||
          onShowTour ||
          links?.length ||
          canSetStart ||
          bulkAdd ||
          clearScore ? (
            <FloatMenu
              open={sessionMenuOpen}
              onOpenChange={setSessionMenuOpen}
              align="end"
              width={250}
              tone={tone}
              label="More"
              trigger={
                <button
                  type="button"
                  data-label-rail-session-menu=""
                  aria-label="More"
                  aria-haspopup="menu"
                  aria-expanded={sessionMenuOpen}
                  className={cn(
                    HEADER_BUTTON,
                    "aria-expanded:bg-white/[0.08] aria-expanded:[&>svg]:opacity-100",
                  )}
                >
                  <MoreHorizontal
                    className="size-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>
              }
            >
              <RailSessionMenuRows
                close={() => setSessionMenuOpen(false)}
                startScore={
                  startScore && { ...startScore, server: firstServer }
                }
                gameType={firstGameType}
                onShowDetails={onShowDetails}
                onShowNews={onShowNews}
                onShowTour={onShowTour}
                links={links}
                missingShots={missingShots}
                onAddMissingShots={bulkAdd}
                onEditStartScore={canSetStart ? editStartScore : undefined}
                onClearEnteredScore={clearScore}
              />
            </FloatMenu>
          ) : null}
          <ChromeTooltip
            label={`${player1Name} vs ${player2Name}`}
            detail={`${adScoring ? "Ad scoring" : "No-ad scoring"} · ${playOnLets ? "lets: play on" : "lets replayed"}`}
            side="bottom"
            align="end"
          >
            <span
              role="img"
              data-label-rail-progress=""
              data-match-format={`${adScoring ? "Ad scoring" : "No-ad scoring"} · ${playOnLets ? "Lets: play on" : "Lets replayed"}`}
              aria-label={`${checked} of ${total} points checked. ${player1Name} vs ${player2Name}`}
              // Room for "999 / 999", so the buttons before it stay put as the
              // count grows and as the match loads (`LabelPointsSkeleton`).
              className="mono tabular min-w-[54px] shrink-0 text-right text-[10px] whitespace-nowrap text-white/70"
            >
              {checked}
              <span className="text-white/35"> / {total}</span>
            </span>
          </ChromeTooltip>
          {onCollapse ? (
            <ChromeTooltip
              label="Hide the list"
              shortcut="P"
              side="bottom"
              align="end"
            >
              <button
                type="button"
                data-label-rail-collapse=""
                aria-label="Collapse point list"
                onClick={onCollapse}
                className={HEADER_BUTTON}
              >
                <PanelRightClose
                  className="size-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
          ) : null}
        </div>

        {errorStrip}

        {canSetStart && startEditing ? (
          <LabelStartScoreEditor
            initial={startScore}
            server={firstServer}
            names={names}
            gameType={firstGameType}
            onCancel={() => setStartEditing(false)}
            onSave={(start) => {
              setStartEditing(false);
              onSaveStartScore?.(start);
            }}
          />
        ) : startScore !== null && !isZeroStart(startScore) ? (
          <LabelStartScoreLine
            start={startScore}
            server={firstServer}
            gameType={firstGameType}
            onEdit={canSetStart ? editStartScore : undefined}
          />
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            className="flex min-h-0 flex-1 flex-col"
            onFocusCapture={onFocusCapture}
          >
            <div
              ref={scrollerRef}
              data-label-rail-scroller=""
              // While the errors are stepped through, everything but the point
              // asked about steps back; pointing at a row brings it up again.
              data-asking={errorWalking ? "" : undefined}
              className={cn(
                "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-2",
                errorWalking &&
                  "[&>*:not([data-open],[data-shots-for])]:opacity-40 [&>*:not([data-open],[data-shots-for])]:focus-within:opacity-100 [&>*:not([data-open],[data-shots-for])]:hover:opacity-100",
              )}
              onDragOver={
                bandDrag
                  ? (event) => {
                      const before = dropTarget(event);
                      if (before !== null) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                      }
                      if (before !== bandDrag.before) {
                        setBandDrag({ game: bandDrag.game, before });
                      }
                    }
                  : undefined
              }
              onDrop={
                bandDrag
                  ? (event) => {
                      const before = dropTarget(event);
                      setBandDrag(null);
                      if (before === null) return;
                      event.preventDefault();
                      onMoveGameBoundary?.(bandDrag.game, before);
                    }
                  : undefined
              }
            >
              {startPrompt}
              {points.map((point) => {
                if (point.status === "deleted") {
                  if (isWithdrawnPointAdd(point)) return null;
                  return (
                    <BlackDeletedPoint
                      key={point.id}
                      point={point}
                      edit={edit}
                    />
                  );
                }
                const band = bandBefore.get(point.id);
                const slot = slotBefore.get(point.id);
                const overflow = overflowBefore.get(point.id);
                const fold = foldBefore.get(point.id);
                const serveOrder = serveOrderBefore.get(point.id);
                const serveRepeat = serveRepeatBefore.get(point.id);
                const courtEnd = courtEndBefore.get(point.id);
                const short = underflowAfter.get(point.id);
                const locked = lockedAt.get(point.id);
                const open = point.id === expandedPointId;
                const accepts = open ? acceptRow?.kind : undefined;
                return (
                  <Fragment key={point.id}>
                    {bandDrag ? (
                      <div
                        data-game-gap={point.id}
                        data-game-drop={
                          bandDrag.before === point.id ? "" : undefined
                        }
                        aria-hidden="true"
                        className="pointer-events-none relative h-0"
                      >
                        {bandDrag.before === point.id ? (
                          <span className="absolute inset-x-2 -top-px h-0.5 rounded-full bg-[var(--blue)]" />
                        ) : null}
                      </div>
                    ) : null}
                    {band ? (
                      <LabelGameBand
                        band={band}
                        points={points}
                        names={names}
                        outcome={
                          bandOutcomeShown(band, scores.games, owedGame)
                            ? band.outcome
                            : undefined
                        }
                        onSetGameType={editable ? onSetGameType : undefined}
                        onSetGameServer={editable ? onSetGameServer : undefined}
                        combine={combineOptions?.get(gameKey(band))}
                        onCombineGames={onCombineGames}
                        onSetUnseen={edit.operations?.onSetUnseen}
                        drag={
                          bandDragHandlers && band !== scores.games[0]
                            ? bandDragHandlers
                            : undefined
                        }
                        gripTrack={bandDragHandlers !== null}
                        dragging={
                          draggedGame?.setNumber === band.setNumber &&
                          draggedGame.gameNumber === band.gameNumber
                        }
                        menu={tone}
                        question={bandQuestions?.get(gameKey(band))}
                      />
                    ) : null}
                    {locked ? (
                      <BlackGameLocked
                        slot={locked}
                        names={names}
                        onCheck={onGoToPoint ? checkLocked : undefined}
                        onAddPoint={onAddPoint}
                        onVideoEndsEarly={
                          editable && gameKey(locked.band) === owedGame
                            ? onVideoEndsEarly
                            : undefined
                        }
                      />
                    ) : null}
                    {fold && allows(edit, "tiebreakFold") ? (
                      <BlackTiebreakFold
                        fold={fold}
                        points={points}
                        edit={edit}
                        acceptKey={accepts === "fold"}
                      />
                    ) : null}
                    {slot ? (
                      <BlackSuggestedPoint
                        suggestion={slot}
                        point={point}
                        edit={edit}
                        acceptKey={
                          accepts === "point" ||
                          (acceptRow?.kind === "point-below" &&
                            slot.beforePointId === expandedPointId)
                        }
                      />
                    ) : null}
                    {overflow &&
                    !overflowOnBands &&
                    allows(edit, "gameBoundary") ? (
                      <BlackGameOverflow
                        overflow={overflow.overflow}
                        summary={overflow.summary}
                        point={point}
                        edit={edit}
                        acceptKey={accepts === "overflow"}
                      />
                    ) : null}
                    {serveOrder ? (
                      <BlackTiebreakServe
                        order={serveOrder}
                        names={names}
                        onFix={onFixTiebreakServe}
                        acceptKey={accepts === "serve-order"}
                      />
                    ) : null}
                    {courtEnd ? (
                      <BlackCourtEndSwap
                        swap={courtEnd}
                        onSwitch={onSwitchPlayersByEnd}
                        acceptKey={accepts === "court-end"}
                      />
                    ) : null}
                    {serveRepeat ? (
                      <BlackGameServeRepeat
                        repeat={serveRepeat}
                        names={names}
                        onAnswer={onAnswerServeRepeat}
                        acceptKey={accepts === "serve-repeat"}
                      />
                    ) : null}
                    <BlackPointRow
                      point={point}
                      open={open}
                      playing={point.id === playingPointId}
                      playingWindow={
                        point.id === playingPointId ? playingWindow : null
                      }
                      score={scores.points.get(point.id)?.scoreBefore ?? null}
                      onToggle={onTogglePoint}
                      edit={edit}
                      rowEdit={rowEdit}
                      marks={marks}
                    >
                      {open ? (
                        <BlackShotsWell
                          point={point}
                          edit={edit}
                          marks={marks}
                          playingShotId={playingShotId}
                          animate={openMoved}
                          inline={
                            reviewInline?.pointId === point.id
                              ? reviewInline
                              : null
                          }
                        />
                      ) : null}
                    </BlackPointRow>
                    {short ? (
                      <BlackGameUnderflow
                        slot={short}
                        onPull={onPullGame}
                        onAddPoint={onAddPoint}
                        onVideoEndsEarly={
                          editable && gameKey(short.underflow) === owedGame
                            ? onVideoEndsEarly
                            : undefined
                        }
                        acceptKey={accepts === "short"}
                      />
                    ) : null}
                    {mismatch && setScoreStop?.pointId === point.id
                      ? setScoreSlot({
                          mismatch,
                          anchor: point.id,
                          onVideoEndsEarly: editable
                            ? onVideoEndsEarly
                            : undefined,
                        })
                      : null}
                  </Fragment>
                );
              })}
            </div>
          </div>

          {affordance && playingRowPlace !== "in" ? (
            <LabelFollowPill
              affordance={affordance}
              onFollow={onFollow}
              side={
                playingRowPlace === null
                  ? null
                  : playingRowPlace === "below"
                    ? "bottom"
                    : "top"
              }
              tone={tone}
            />
          ) : null}
        </div>

        {/* Check match's bar, on its last line too: where the saving is, then
            the way out and Publish (the user, 2026-12-26). */}
        <div
          data-label-rail-footer=""
          className="@container flex h-14 shrink-0 items-center gap-2 pr-3 pl-[14px] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_10%,transparent)]"
        >
          <span className="flex min-w-0 flex-1">
            <LabelSaveStatus status={saveStatus} tone={tone} />
          </span>
          {editable ? <MoveKeys /> : null}
          {exit ? (
            <IntentLink
              href={exit.href}
              data-label-black-exit=""
              className="inline-flex h-7 shrink-0 items-center rounded-[var(--radius-button)] px-2.5 text-[12px] font-medium whitespace-nowrap text-white/70 transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
            >
              {editable ? "Finish later" : exit.label}
            </IntentLink>
          ) : null}
          {statusActions}
        </div>
      </div>
    </TooltipProvider>
  );
}

/**
 * The arrow keys, said where they are always in view: ↑ ↓ a shot, ← → a point.
 * A rail with no room for them beside the ways out leaves them off.
 */
function MoveKeys() {
  return (
    <span
      data-move-keys=""
      className="mr-2 hidden shrink-0 items-center gap-4 text-[11px] whitespace-nowrap text-white/55 @min-[480px]:inline-flex"
    >
      <span className="inline-flex items-center gap-1.5">
        Shot
        <KeyCaps keys="↑↓" />
      </span>
      <span className="inline-flex items-center gap-1.5">
        Point
        <KeyCaps keys="←→" />
      </span>
    </span>
  );
}

/**
 * The rail header's ⋯, hook-free so a spec can read it: what a match needs
 * once, out of the way of the count and Undo. "Video starts mid-match…" opens
 * the start-score editor under the header, whether or not the prompt is showing.
 */
export function RailSessionMenuRows({
  close,
  startScore,
  gameType = "game",
  missingShots = 0,
  onShowDetails,
  onShowNews,
  onShowTour,
  links,
  onAddMissingShots,
  onEditStartScore,
  onClearEnteredScore,
}: {
  close: () => void;
  startScore: LabelStartScore | null;
  gameType?: LabelGameType;
  missingShots?: number;
  /** What's new and the tour, again (`LabelFirstRun`). */
  onShowNews?: () => void;
  /** The upload's details, to read and change (`LabelDetailsDialog`). */
  onShowDetails?: () => void;
  onShowTour?: () => void;
  links?: readonly { href: string; label: string }[];
  onAddMissingShots?: () => void;
  onEditStartScore?: () => void;
  onClearEnteredScore?: () => void;
}) {
  const row = (
    label: string,
    run: (() => void) | undefined,
    description?: string,
  ) =>
    run ? (
      <FloatMenuItem
        key={label}
        label={label}
        description={description}
        onSelect={() => {
          close();
          run();
        }}
      />
    ) : null;
  return (
    <>
      {row("Match details", onShowDetails)}
      {row("What’s new", onShowNews)}
      {row("Take the tour", onShowTour)}
      {row(
        missingShots === 1
          ? "Add the missing shot"
          : `Add all ${missingShots} missing shots`,
        onAddMissingShots,
        "One Undo takes it back",
      )}
      {row(
        "Video starts mid-match…",
        onEditStartScore,
        startScore
          ? `Starts at ${formatStartScore(startScore, gameType)}`
          : "Sets the score at the first point",
      )}
      {row(
        "Use the match score again",
        onClearEnteredScore,
        "Forgets the score stored here",
      )}
      {links?.map(({ href, label }) => (
        <IntentLink
          key={href}
          href={href}
          role="menuitem"
          className="rounded-[var(--radius-element)] px-[9px] py-[7px] text-[12px] text-white transition-colors duration-100 hover:bg-white/[0.08] focus-visible:bg-white/[0.08] focus-visible:outline-none"
        >
          {label}
        </IntentLink>
      ))}
    </>
  );
}

/**
 * After the last point of a set whose games don't make the match record's
 * score: "Set 1 ends 5–5" over "The match record says 6–4", in the game
 * slots' yellow row. It names no game: without the video, a guess at which
 * game was credited to the wrong player sends the labeller to the wrong one.
 * Its one answer is "Video ends early" — the other two causes are fixed in
 * the rows, or on the match record itself. When the rows never reach the
 * set, it sits after the last point and says so.
 */
export function setScoreSlot({
  mismatch,
  anchor,
  onVideoEndsEarly,
}: {
  mismatch: LabelScoreMismatch;
  /** The point it follows: the set's last, or the session's last. */
  anchor: string;
  onVideoEndsEarly?: () => void;
}) {
  const reached = mismatch.lastPointId !== null;
  const set = mismatch.setShown ?? mismatch.setNumber;
  const label = SCORE_MISMATCH_ANSWERS.endsEarly.label;
  return gameSlot({
    icon: Scale,
    row: "set-score",
    anchor,
    title: reached
      ? `Set ${set} ends ${mismatch.labelled}`
      : `These points stop before set ${set}`,
    reason: reached
      ? `The match record says ${mismatch.entered}. A game is missing or credited to the wrong player`
      : `The match record says set ${set} was ${mismatch.entered}`,
    action: onVideoEndsEarly
      ? endsEarlyAnswer(onVideoEndsEarly, "amber")
      : null,
    actionLabel: label,
    details: [SCORE_MISMATCH_ANSWERS.endsEarly.description],
  });
}

/** What the console's keys do on the rows between points at the open one. */
export interface RailKeys {
  /** Y: the lead answer. */
  accept: (() => void) | null;
  /** N: its No, where it has one. */
  refuse: (() => void) | null;
  /** ⇧X: the pair a combine row there asks about. */
  combine: (() => void) | null;
}

interface OverflowSlot {
  overflow: GameOverflow;
  /** The cascade's summary from the first leftover; null when it cannot be planned. */
  summary: GameShiftSummary | null;
}

/**
 * Whether a band ends with its game's outcome. A settled game always does; an
 * unfinished one only when it is behind the labeller — the last game of the
 * session is still being played unless it is `owed` (`lastGameOwed`: the
 * entered score counts it as won), and a game with no counted point has
 * nothing to say yet. `gameUnderflow` (game-shift.ts) skips the session's
 * last game for the same reason, so no slot asks about a game the band
 * does not call unfinished.
 */
export function bandOutcomeShown(
  band: LabelScores["games"][number],
  games: LabelScores["games"],
  owed: string | null = null,
): boolean {
  if (band.outcome.kind !== "unfinished" || gameKey(band) === owed) return true;
  return band !== games.at(-1) && band.points.p1 + band.points.p2 > 0;
}

/**
 * `slots` as they stand, but for those that were not there before `hold`: a
 * question the console is about to answer itself never shows. One that is
 * gone goes at once.
 */
function useHeld<K, V>(
  hold: boolean,
  slots: ReadonlyMap<K, V>,
): ReadonlyMap<K, V> {
  const [settled, setSettled] = useState<ReadonlyMap<K, V> | null>(null);
  if (!hold && settled !== slots) setSettled(slots);
  return useMemo(
    () =>
      hold ? new Map([...slots].filter(([key]) => settled?.has(key))) : slots,
    [hold, slots, settled],
  );
}

/**
 * Each overflowing game's rows past its end, keyed by the first of them —
 * the row the "already won" slot goes before — with the shift's summary,
 * planned once here rather than on every render of the slot.
 */
function overflowBeforePoints(
  points: readonly LabelPoint[],
  adScoring: boolean,
  matchTiebreakSet: number | null,
  start: LabelStartScore | null,
): ReadonlyMap<string, OverflowSlot> {
  const before = new Map<string, OverflowSlot>();
  for (const overflow of gameOverflow(
    points,
    adScoring,
    matchTiebreakSet,
    start,
  )) {
    const from = overflow.leftovers[0].id;
    const plan = planGameShift(
      points,
      adScoring,
      from,
      matchTiebreakSet,
      start,
    );
    before.set(from, {
      overflow,
      summary: "error" in plan ? null : plan.summary,
    });
  }
  return before;
}

const NO_IDS: ReadonlySet<string> = new Set();
const NO_OVERFLOW: ReadonlyMap<string, OverflowSlot> = new Map();
const NO_UNDERFLOW: ReadonlyMap<string, UnderflowSlot> = new Map();
const NO_LOCKED: ReadonlyMap<string, LockedGameSlot> = new Map();
const NO_COURT_END: ReadonlyMap<string, CourtEndSwap> = new Map();
