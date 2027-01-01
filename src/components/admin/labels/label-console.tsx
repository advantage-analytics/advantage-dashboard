"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type FocusEvent,
  type SetStateAction,
} from "react";
import {
  labelProgress,
  isLetServe,
  isMissedResult,
  isReplayedServe,
  liveShotsInOrder,
  orderLabelShots,
  type LabelErrorKind,
  type LabelGameType,
  type LabelPoint,
  type LabelSession,
  type LabelShot,
  type LabelSide,
  type LabelStartScore,
  type LabelVideo,
} from "@/lib/services/labels/session";
import { planShotWrite } from "./shot-write-plan";
import {
  applyLabelPointPatch,
  applyLabelShotPatch,
  labelShotValues,
  type LabelPointPatch,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import { controlName } from "@/lib/ui/control-name";
import { planSeen, planUnseen } from "@/lib/services/labels/unseen";
import type { LabelUnseenResult } from "@/lib/services/labels/unseen-session";
import type {
  LabelPointEditResult,
  LabelShotEditResult,
} from "@/lib/services/labels/edit-session";
import {
  applyGameWrites,
  planGameServer,
  planGameType,
  type GamePointWrite,
  type PlannedGameWrites,
} from "@/lib/services/labels/game-operations";
import type {
  LabelGameServersResult,
  LabelGameWriteResult,
} from "@/lib/services/labels/game-operations-session";
import {
  applyGameShift,
  GAME_PULL_ADD_POINT,
  planGameCombine,
  planGamePull,
  planGameShift,
  planGameSplit,
  type GameCombineDirection,
  type GameShiftWrite,
} from "@/lib/services/labels/game-shift";
import type { LabelGameShiftResult } from "@/lib/services/labels/game-shift-session";
import {
  homeShotSuggestions,
  type LabelMarks,
} from "@/lib/services/labels/marks";
import type { LabelPointEndingSynced } from "@/lib/services/labels/ending-session";
import {
  playedOnResult,
  positionPatch,
} from "@/lib/services/labels/shot-derived";
import {
  followerAnswer,
  landingLinkToggle,
  landingTakesContact,
  nextLiveStroke,
  playedOnPatch,
  saveInOrder,
  volleyLinkWrites,
  filledLanding,
  withFilledLanding,
} from "@/lib/services/labels/volley-link";
import { gameKey, labelScores } from "@/lib/services/labels/score";
import {
  contactMissingOn,
  hasEveryCoordinate,
  acceptAsIs,
  drawsGhosts,
  firstServeAfterLet,
  type ReviewItemId,
} from "@/lib/services/labels/marks-state";
import {
  advanceAfterAnswer,
  replayWindow,
  shotToEdit,
  type ReplayWindow,
  stepKeyOf,
} from "@/lib/services/labels/review-flow";
import {
  flaggedPlace,
  missingShotAt,
  openMissingShot,
  questionsAbout,
  type ShotQuestion,
} from "@/lib/services/labels/review-target";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import {
  openReviewItems,
  reviewStep,
  type ReviewStep,
} from "@/lib/services/labels/review-step";
import {
  applyPointDelete,
  applyPointMove,
  applyPointRestore,
  applyShotDelete,
  deadBallRun,
  deadBallsAfterMiss,
  suggestedDeleteReason,
  applyShotRestore,
  applyShotsRemoved,
  deadBallReason,
  applyShotsRestored,
  destinationServerIn,
  gameInSetOf,
  shotsRemovedAfter,
  moveNeedsServerSwitch,
  ADD_SHOT_AT_START,
  planAddedShot,
  planPointMove,
  switchedHitter,
  type PlannedPointMove,
  type LabelDeleteReason,
  type LabelGame,
} from "@/lib/services/labels/operations";
import type {
  LabelAddShotResult,
  LabelCheckedResult,
  LabelMovePointResult,
  LabelMovePointsResult,
  LabelPointStatusResult,
  LabelShotStatusResult,
  LabelShotsRemoveResult,
  LabelShotsRestoreResult,
} from "@/lib/services/labels/operations-session";
import { playbackSpans, playingRowIn } from "@/lib/services/labels/playback";
import {
  applyPlayerSwitch,
  applyShotSwaps,
  moveSwapsPlayers,
  planPlayerSwitch,
  shotSwapsOf,
  type PlayerSwitchWrite,
  type ShotSwapWrite,
} from "@/lib/services/labels/player-swap";
import type {
  LabelPlayerSwitchResult,
  LabelPlayersSwitchResult,
} from "@/lib/services/labels/player-swap-session";
import {
  applyInsertedPoint,
  draftInsertedPoint,
  planInsertedPoint,
  withdrawInsertedPoint,
  type InsertPosition,
} from "@/lib/services/labels/point-insert";
import type { LabelInsertPointResult } from "@/lib/services/labels/point-insert-session";
import {
  applyPointSplit,
  draftSplitPoint,
  planPointSplit,
  settlePointSplit,
  withdrawPointSplit,
  type PointSplitSaved,
} from "@/lib/services/labels/point-split";
import type { LabelSplitPointResult } from "@/lib/services/labels/point-split-session";
import {
  applyPointCombine,
  combineNeighbour,
  isCombinedTombstone,
  planPointCombine,
  settlePointCombine,
  withdrawPointCombine,
  type CombineDirection,
  type OpeningServeCall,
  type PointCombineSaved,
} from "@/lib/services/labels/point-combine";
import { letReplayPoint } from "@/lib/services/labels/let-replay";
import {
  nextShotToFill,
  shotProgress,
} from "@/lib/services/labels/shot-details";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import type { LabelCombinePointsResult } from "@/lib/services/labels/point-combine-session";
import {
  applyShotReset,
  canResetPoint,
  canResetShot,
  pointResetScope,
  applyWholeReset,
} from "@/lib/services/labels/reset";
import { sharesVendorRally } from "@/lib/services/labels/point-split";
import type { LabelPointWholeResetResult } from "@/lib/services/labels/reset-session";
import {
  applyLabelSessionPatch,
  settleKeptFields,
  type LabelSessionFields,
  type LabelSessionFieldsPatch,
} from "@/lib/services/labels/session-fields";
import type { LabelSessionFieldsResult } from "@/lib/services/labels/session-fields-session";
import {
  allErrorsJudged,
  endingPatchForShotChange,
  isMarkableError,
  SHOT_FIELDS_MOVING_ENDING,
} from "@/lib/services/labels/ending-derived";
import {
  planGameBoundary,
  type GameBoundaryLock,
} from "@/lib/services/labels/game-boundary";
import {
  servedRightHitWrong,
  serversOffOrder,
  tiebreakServeOrders,
} from "@/lib/services/labels/tiebreak-serve";
import {
  planServeHitterFollow,
  type ServeHitterFollow,
} from "@/lib/services/labels/serve-hitter";
import {
  completeWarnings,
  errorMarkingReady,
} from "@/lib/services/labels/session-status";
import type { LabelSessionStatusResult } from "@/lib/services/labels/session-status-session";
import {
  CONNECTION_DROPPED,
  labelSessionSubmittedProperties,
} from "@/lib/services/labels/session-submitted";
import { track } from "@/lib/analytics";
import {
  applySiteRemovalRestore,
  ghostFreedByServeIn,
} from "@/lib/services/labels/site-removal";
import type { LabelSiteRemovalRestoreResult } from "@/lib/services/labels/site-removal-session";
import {
  applyDismiss,
  hintDismissKey,
  suggestionState,
} from "@/lib/services/labels/suggestions";
import type { LabelDismissSuggestionResult } from "@/lib/services/labels/suggestions-session";
import {
  followAffordance,
  type PointFocus,
} from "@/components/dashboard/matches/match-detail/film/film-timeline";
import { reducedMotionNow } from "@/components/dashboard/matches/match-detail/film/film-motion";
import {
  REFOLLOW_JUMP_INSET_PX,
  followKeepSpan,
  followScrollTarget,
  useFollowScroll,
} from "@/components/dashboard/matches/match-detail/film/use-follow-scroll";
import type { CourtPoint } from "./court-geometry";
import {
  tiebreakHitterHalf,
  NO_PLACEMENT,
  estimateEnd,
  estimatePatch,
  type PlacedEnd,
  hitterHalf,
  nextPlacement,
  placementNotice,
  setPlacementTarget,
  startPlacement,
  type PlacementState,
  type PlacementTarget,
} from "./court-placement";
import { keepAutoFixKey, readTriedKeys } from "./auto-fix-keys";
import {
  EndingFollows,
  pointEndingPatch,
  shotEndingPatch,
  withReconciledEndings,
  type EndingFollow,
} from "./ending-follow";
import {
  decidedGames,
  foldedPointIds,
  gameServeRepeats,
  pickedServerRun,
  serveRepeatKey,
  serveRepeatToSettle,
} from "@/lib/services/labels/game-serve-order";
import { type RailKeys, LabelBlackRail } from "./label-black-rail";
import { strokeChangePatch } from "./label-black-shot-row";
import { LabelBlackView } from "./label-black-view";
import type { LabelConfirm } from "./label-confirm";
import { LabelConfirmDialog } from "./label-confirm-dialog";
import {
  ERRORS_WAIT_AMBER,
  ERRORS_WAIT_GREY,
  ERRORS_WAIT_POINTS,
  LabelErrorCount,
  LabelErrorPrompt,
  LabelErrorQuestion,
  LabelErrorsDone,
  LabelReadyToPublish,
  publishButtonLabel,
} from "./label-error-marking";
import {
  rememberSeen,
  seenThisSession,
} from "@/components/dashboard/onboarding/seen-this-session";
import type { LabelFirstRunKind } from "@/lib/labels/first-run";
import type { LabelSeenId } from "@/lib/onboarding/tours";
import { LabelFirstRun } from "./label-first-run";
import { KeyNamesProvider } from "@/components/ui/key-names";
import { LabelShortcutsDialog } from "./label-shortcuts-dialog";
import { isShortcutSheetKey } from "./label-shortcuts";
import { LabelCourtPanel, isPlacing } from "./label-court-panel";
import { LabelPlaceCourt } from "./label-place-court";
import {
  NO_OPENED_COUNT,
  ReviewNote,
  inlineReviewAnchor,
  openedCount,
  stepCount,
  type OpenedCount,
} from "./label-review-inline";
import { runReplay, type ReplayHandle } from "./review-replay";
import { labelFilmStops } from "./label-film-stops";
import { KEY_OWNER_SELECTOR } from "./label-layout";
import { sideNames, spinRows } from "./label-format";
import {
  landingAcross,
  turnedAfterPlacing,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import { nextCall } from "@/components/dashboard/matches/match-detail/film/clean/next-call";
import { canSplitAtShot } from "@/lib/services/labels/point-split";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";
import { LABELLER_SIDE_NAMES } from "@/lib/services/labels/labeller-view";
import {
  currentPointOf,
  nowPlayingOf,
  nowPlayingReadout,
  pinLive,
  selectionFor,
} from "./label-now-playing";
import {
  flagStepOrigin,
  errorAfterAnswer,
  errorStops,
  openFlags,
  scoreStop,
  consoleSlotStops,
  stepFlag,
  type FlagList,
  type FlagStop,
  greyFlagsWait,
  walkStops,
} from "@/lib/services/labels/flag-nav";
import {
  matchTiebreakSet,
  enteredScore,
  sessionScoreMismatch,
} from "@/lib/services/labels/set-scores";
import {
  planSetCut,
  planSetRenumber,
  setCutKey,
} from "@/lib/services/labels/set-cut";
import {
  firstHintAction,
  letHintAction,
  otherHintAction,
  volleyKeyAction,
  pointHints,
  shownHint,
} from "./label-black-mark";
import { ACCEPT_KEY, REFUSE_KEY } from "./label-black-parts";
import {
  autoGameFix,
  autoGameFixKey,
} from "@/lib/services/labels/game-auto-shift";
import {
  gameEndFixes,
  gameEndFixKey,
  type GameEndFix,
} from "@/lib/services/labels/game-end-fix";
import {
  gameServeFix,
  gameServeFixKey,
} from "@/lib/services/labels/game-serve-fix";
import {
  planTiebreakFold,
  tiebreakFolds,
} from "@/lib/services/labels/tiebreak-fold";
import type { LabelRowOperations } from "./label-row-parts";
import type {
  LabelRedoResult,
  LabelUndoResult,
} from "@/lib/services/labels/undo-session";
import {
  applyUndoDiff,
  changedRows,
  heldAnswer,
  rowsAhead,
  rowsAnswered,
  editedShotId,
  shotToLandOn,
  undoLanding,
  PENDING_POINT_PREFIX,
  type EditPlace,
} from "@/lib/services/labels/undo-diff";
import {
  nextHistoryStep,
  type HistoryStep,
} from "@/lib/services/labels/undo-queue";
import type {
  LabelAddMissingShotsResult,
  MissingShotAdd,
} from "@/lib/services/labels/add-missing-shots";
import type {
  LabelOpenCounts,
  LabelOpenCountsResult,
} from "@/lib/services/labels/open-counts-session";
import type { LabelWorkBeatResult } from "@/lib/services/labels/work-beats-session";
import { useWorkBeat } from "./use-work-beat";
import { LabelVideoPlayer, type LabelVideoHandle } from "./label-video";
import {
  INITIAL_SAVE_STATUS,
  saveStatusReducer,
  type SaveStatus,
} from "./save-status";
import {
  isKept,
  KEPT,
  type HeldListener,
  type HeldSent,
  type UnsentEdits,
} from "./use-held-saves";
import {
  HELD_LEFT_OUT,
  type HeldWrite,
} from "@/lib/services/labels/held-writes";
import {
  createVideoClock,
  parsePlayingRowKey,
  playingRowKey,
} from "./video-clock";
import {
  errorKindKeyPatch,
  errorKindShotId,
  flagKeyShot,
  isLetKey,
  isUnforcedKey,
  letKeyPatch,
  frameTimePatch,
  hasEarlierServe,
  isErrorKindKey,
  isStrokeKey,
  finishesVolleyAnswer,
  strokeKeyChange,
  withServeHitter,
} from "./stroke-keys";

/** A point's well has unfolded by then (`film-shot-well-open`, 250ms). */
const WELL_UNFOLD_MS = 270;
/** What is kept clear under an error's question: about one point's row. */
const ERROR_QUESTION_ROOM_PX = 48;

/**
 * What a step's landing lets go of when it holds focus (`landOnStep`: a flag
 * jump, the auto-advance after an answer): a text field, a select, an
 * editable region or a select editor, any of which would keep the stroke and
 * spin keys for itself after the jump.
 */
const JUMP_BLURS_SELECTOR =
  "input, textarea, select, [contenteditable='true'], [data-select-editor]";
/** A text field, select or editable region: it keeps its own keys. */
const FIELD_SELECTOR = "input, select, textarea, [contenteditable='true']";
/** An open menu or dialog: while one is up, it keeps the keys. */
const OPEN_LAYER_SELECTOR =
  "[role='menu'], [role='dialog'], [role='alertdialog']";
/**
 * Whether a key event belongs to something else: it came from a text field,
 * select or editable region, from inside a menu or dialog, or a menu or
 * dialog is open anywhere. The console's own keys wait for none of these.
 */
function keysAreSpoken(target: Element | null): boolean {
  return (
    !!target?.closest?.(`${FIELD_SELECTOR}, ${OPEN_LAYER_SELECTOR}`) ||
    !!document.querySelector(OPEN_LAYER_SELECTOR)
  );
}
/**
 * Whether an Esc came from a text field (a cell's editor, a note): that Esc
 * cancels the edit and leaves the field, and lets go of nothing else.
 */
export function escapeLeavesField(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.(FIELD_SELECTOR));
}

/**
 * Run `run` once for each `key`, when `ready`: the console's own fixes, which
 * must never be tried twice in a visit — a fix the labeller undid, or one the
 * server refused, stays undone. `run` answers whether its own write settled
 * (true also where it had nothing to send); what the browser then keeps under
 * `storageKey` is auto-fix-keys.ts's rule. Answers whether `key` is still to
 * run.
 */
function useOncePerKey(
  storageKey: string,
  key: string | null,
  ready: boolean,
  run: () => Promise<boolean> | boolean,
): boolean {
  const name = `label-auto-fix:${storageKey}`;
  const stored = useStoredKeys(name);
  const [triedHere, setTriedHere] = useState<ReadonlySet<string>>(NO_KEYS);
  const tried = useMemo(() => withKeys(stored, triedHere), [stored, triedHere]);
  const pending = key !== null && !tried.has(key);
  // React's development mode runs a first effect twice, before `tried` is
  // read again: the second pass would send the same write, and Undo would
  // take back that one alone.
  const sent = useRef<string | null>(null);
  // Nothing runs off the hydrating render: it has not read what this browser
  // already tried, nor which servers the labeller picked.
  const read = stored !== null;
  useEffect(() => {
    if (!read || !pending || !ready || key === null || sent.current === key)
      return;
    sent.current = key;
    // The key is marked in the same pass that runs it: that is the "once".
    setTriedHere((here) => new Set(here).add(key));
    const keepKey = (settled: boolean) => {
      try {
        keepAutoFixKey(window.localStorage, name, key, settled);
      } catch {
        // No storage: kept for the visit only.
      }
    };
    void Promise.resolve(run()).then(keepKey, () => keepKey(false));
    // `run` reads the rows `key` was found on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, pending, ready, key, name]);
  return pending;
}

const NO_KEYS: ReadonlySet<string> = new Set();
/** The last read of each name, so one stored string is one set. */
const KEPT_READS = new Map<
  string,
  { raw: string | null; keys: ReadonlySet<string> }
>();
const storageNeverSays = () => () => {};

/** The keys kept in this browser under `name`. */
function readKeptSet(name: string): ReadonlySet<string> {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(name);
  } catch {
    // No storage (private window): the visit's own set.
    return NO_KEYS;
  }
  const last = KEPT_READS.get(name);
  if (last && last.raw === raw) return last.keys;
  let keys: ReadonlySet<string>;
  try {
    keys = new Set(readTriedKeys(window.localStorage, name));
  } catch {
    keys = NO_KEYS;
  }
  KEPT_READS.set(name, { raw, keys });
  return keys;
}

/**
 * The keys kept in this browser under `name`; null on the server and while
 * the page hydrates. The server has no storage, so the page's HTML is drawn
 * with none kept, and the browser's first render must draw the same: read in
 * a `useState` initialiser, a kept key changed the rail's flag count between
 * the two (React #418 on /label/[sessionId], PostHog issue 01a2c856). React
 * draws again with the stored keys straight after hydrating.
 */
function useStoredKeys(name: string): ReadonlySet<string> | null {
  return useSyncExternalStore(
    storageNeverSays,
    () => readKeptSet(name),
    () => null,
  );
}

/** `stored` and `added` as one set; `added` alone before storage is read. */
function withKeys(
  stored: ReadonlySet<string> | null,
  added: ReadonlySet<string>,
): ReadonlySet<string> {
  if (!stored || stored.size === 0) return added;
  if (added.size === 0) return stored;
  return new Set([...stored, ...added]);
}

/** Keys kept in this browser under `name`, and the way to add to them. */
function useKeptKeys(
  name: string,
): [ReadonlySet<string>, (keys: readonly string[]) => void] {
  const stored = useStoredKeys(name);
  const [added, setAdded] = useState<ReadonlySet<string>>(NO_KEYS);
  const kept = useMemo(() => withKeys(stored, added), [stored, added]);
  return [
    kept,
    (keys) => {
      setAdded((current) => new Set([...current, ...keys]));
      try {
        for (const key of keys) {
          keepAutoFixKey(window.localStorage, name, key, true);
        }
      } catch {
        // No storage: kept for the visit only.
      }
    },
  ];
}

/** The console that last wrote to each session, since the page was loaded. */
const WRITERS = Symbol.for("advantage.label-console.writers");

/**
 * Load the page again when this console starts from rows an earlier one in
 * the same page has since written to: after an error's "Try again", or a code
 * change in development, it is handed the rows the page was loaded with, and
 * a labeller would answer questions already answered and add shots twice.
 */
function useReloadIfStale(sessionId: string, worked: boolean) {
  const [self] = useState(() => Symbol());
  useEffect(() => {
    const store = window as unknown as Record<
      symbol,
      Map<string, symbol> | undefined
    >;
    const writers = (store[WRITERS] ??= new Map());
    const writer = writers.get(sessionId);
    if (writer !== undefined && writer !== self) {
      window.location.reload();
    } else if (worked) {
      writers.set(sessionId, self);
    }
  }, [sessionId, worked, self]);
}

/**
 * The add-shot slot a flag jump landed on (`ReviewStep.target.slot`): the
 * point and the stroke the missing one follows. Nothing is written for it
 * until the labeller takes the step's "Add the shot" — the rail draws the
 * slot's row armed, and the court panel asks for it.
 */
interface ArmedSlot {
  pointId: string;
  afterShotId: string;
}

const uncheckedPoint = (point: LabelPoint) =>
  point.status !== "deleted" && point.checkedAt === null;

/** Publish, Submit and Reopen, in the rail's footer. */
const STATUS_BUTTON = cn(
  advButton("outline", "sm"),
  "border-transparent bg-white/10 text-white hover:bg-white/[0.16]",
);

/** One frozen `follow`, so re-following while following changes no identity. */
const FOLLOW: PointFocus = { mode: "follow" };

/**
 * What a game operation writes back: a point whose players switch with the
 * server carries its flipped winner and ended by. A game shift adds the game.
 */
const GAME_WRITE_FIELDS = [
  "server",
  "gameType",
  "status",
  "winner",
  "endedBy",
] as const;
const GAME_SHIFT_FIELDS = [
  "setNumber",
  "gameNumber",
  // A combine lets go of the merged game's lock: put back with the rest.
  "gameStartLocked",
  ...GAME_WRITE_FIELDS,
] as const;

/** `rows` with each row `from` names taking `keys` from there. */
function takeFields<K extends keyof LabelPoint>(
  rows: LabelPoint[],
  from: ReadonlyMap<string, Pick<LabelPoint, K>>,
  keys: readonly K[],
): LabelPoint[] {
  return rows.map((row) => {
    const source = from.get(row.id);
    if (!source) return row;
    const next = { ...row };
    for (const key of keys) next[key] = source[key];
    return next;
  });
}

/** `(id) => toggle id in the set` / `(id) => drop id from the set`, on a Set state. */
function toggleIn(set: Dispatch<SetStateAction<ReadonlySet<string>>>) {
  return (id: string) =>
    set((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
}
function removeFrom(set: Dispatch<SetStateAction<ReadonlySet<string>>>) {
  return (id: string) =>
    set((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
}

/** How soon after a skip the film may still be on the shot it left. */
const SKIP_LANDS_MS = 600;

/**
 * `/admin/labels/[sessionId]` — the labelling console: film, court and points
 * rail.
 *
 * Owns the session's rows and every edit to them. An edit is applied at once,
 * handed to `onSaveShot` / `onSavePoint`, put back if the write fails and
 * reported on the save line; the status it implies comes from the same pure
 * rule the server writes (`edit.ts`).
 *
 * - Current point (`currentPointOf`): the held point; else the one the
 *   playhead is in; between points, the last one it was in or the one clicked
 *   (`restPointId`). Exactly one point is unfolded. A row click seeks to its
 *   first stroke. A stroke selected outside the current point is let go
 *   (`selectionFor`) the moment the current point changes.
 * - Follow or hold: `PointFocus` (film-timeline.ts) decides whether the rail
 *   scrolls with the video, and a hold on a point pins it as the current one
 *   while the film plays on. A click, an editor or a hand scroll holds; the
 *   "Now playing" pill, re-clicking the playing row or ← / → (and the
 *   transport's Previous / Next) follow again. Holding never unfolds a second
 *   point.
 * - The page does not scroll; the rail's scroller (`data-label-rail-scroller`)
 *   does.
 * - Row operations share one optimistic contract (`runOperation`). Delete and
 *   reset always ask first, a move only into another player's game; the write
 *   happens on the dialog's action.
 * - Nothing is written to the database without the labeller's click — never on
 *   load, never from a hint by itself. Three sanctioned exceptions, each done
 *   by the shot write's own server call: the ghost marking the site makes at
 *   seeding, and its inverse, a serve relabelled in putting back the ghost the
 *   site removed after it (`ghostFreedByServeIn`, answered as
 *   `restoredGhostId`); and a rally ball the labeller marks out or into the
 *   net taking the one or two live strokes after it as tombstones
 *   (`deadBallsAfterMiss`, answered as `removedAfter`) — the players playing
 *   a dead ball out, which used to cost a dialog each. Three or more are
 *   never removed by themselves: the hint line offers Remove or Split, and
 *   Restore for a removal, each a click (`removeShotsAfter` /
 *   `restoreShots`). A shot write also settles its point's ending in that
 *   same call (ending-session.ts); the server's `point` is the last word over
 *   the optimistic rows here.
 * - Outside a control: Enter unfolds the open point, or edits the shot on the
 *   film of one already open, ← / → step points, ] / [ step the amber flags,
 *   then the grey ones, then the errors to mark.
 *   ↑ / ↓ skip the film a shot while watching and walk the open point's
 *   strokes with one selected, and ⌘ Enter checks the point — or unchecks it,
 *   when it is checked — both from inside a stroke's row too.
 *   Escape lets go of the selected stroke and goes back to watching, then
 *   folds the open point.
 *   ⌘Z is the header's Undo: the newest action rewound on the server. Space
 *   plays or pauses from anywhere but a text field, an open menu or a dialog.
 * - One view (`label-black-view.tsx`), over the whole window. What was entered
 *   at upload is read and corrected in the board's match dialog, which is also
 *   where `exit` leads. Publish, Submit and Reopen sit in the rail's footer.
 */
export function LabelConsole({
  session,
  video,
  marks: initialMarks = null,
  initialExpandedPointId,
  initialSelectedShotId = null,
  onSaveShot,
  onSaveShots,
  onSavePoint,
  operations,
  initialConfirm = null,
  initialOpenGhostIds,
  initialVideoTime = null,
  initialPointFocus,
  initialRailWidth,
  initialReviewMode = false,
  exit,
  links,
  onShowDetails,
  viewerKind = "admin",
  firstRun = null,
  onFirstRunSeen,
  saveNow,
  savesHeld = "none",
  onHeldListener,
  unsent,
}: {
  session: LabelSession;
  video: LabelVideo | null;
  /** The session's marks, plain data. Null when off or not built. */
  marks?: LabelMarks | null;
  /** The point open on first render; by default the first still to check. */
  initialExpandedPointId?: string | null;
  initialSelectedShotId?: string | null;
  /** Absent (or a complete session): the console is read-only. */
  onSaveShot?: (
    shotId: string,
    patch: LabelShotPatch,
    /** The console's own fix: the session whose newest undo step it joins. */
    joins?: string,
  ) => Promise<LabelShotEditResult>;
  /**
   * A click's linked writes, saved in order as one undo step. Absent: each goes
   * through `onSaveShot`.
   */
  onSaveShots?: (
    writes: { shotId: string; patch: LabelShotPatch }[],
  ) => Promise<LabelShotEditResult[]>;
  onSavePoint?: (
    pointId: string,
    patch: LabelPointPatch,
  ) => Promise<LabelPointEditResult>;
  /** The row operations' server actions. Absent: the rows offer none. */
  operations?: LabelConsoleOperations;
  /** A confirm open on first render — for specs. */
  initialConfirm?: LabelConfirm | null;
  /** Site-removed strokes shown as their faint row on first render. */
  initialOpenGhostIds?: readonly string[];
  /** The video's position on first render, on the analysis clock — for specs. */
  initialVideoTime?: number | null;
  /** Follow or hold on first render — for specs. Follows by default. */
  initialPointFocus?: PointFocus;
  /** The rail's width on first render, in px — for specs. */
  initialRailWidth?: number;
  /** Start in review mode (`reviewMode`), as a flag jump would leave it. Specs only. */
  initialReviewMode?: boolean;
  /** The way out: the board this match is on. */
  exit?: { href: string; label: string };
  /** More of this match's pages, in the rail header's ⋯. */
  links?: readonly { href: string; label: string }[];
  /** ⋯'s "Match details"; absent, the item is not there. */
  onShowDetails?: () => void;
  /**
   * Who is looking. `"labeller"` (`/label/[sessionId]`) shows no player,
   * program or derivation, names the sides "Player 1" / "Player 2", and
   * drops Reopen. Its Publish goes through `submitSession`.
   */
  viewerKind?: "admin" | "labeller";
  /**
   * The tour or What's new, still to be shown to this person. Opens with the
   * full screen view of a match they can edit; `onFirstRunSeen` stores it.
   */
  firstRun?: { viewerId: string; show: LabelFirstRunKind } | null;
  onFirstRunSeen?: (seen: LabelSeenId) => Promise<unknown>;
  /**
   * The saves are held (use-held-saves.ts): every edit is answered `KEPT` and
   * sent with the others, up to minutes later. This sends what is kept now,
   * ahead of a Publish. Absent: every save goes as it is made.
   */
  saveNow?: () => Promise<boolean>;
  /** Edits are kept in this browser, or on their way. */
  savesHeld?: "none" | "waiting" | "sending";
  /** Called with what the console wants to be told of the edits kept. */
  onHeldListener?: (listener: HeldListener | null) => void;
  /** Edits not sent yet: Undo takes those back here, with no request. */
  unsent?: UnsentEdits;
}) {
  const labeller = viewerKind === "labeller";
  // A practice copy is graded, never published: its button submits.
  const practice = session.kind === "practice";
  const names = useMemo(
    () =>
      labeller
        ? LABELLER_SIDE_NAMES
        : sideNames(session.player1Name, session.player2Name),
    [labeller, session.player1Name, session.player2Name],
  );
  // Client state, so "Publish" and "Reopen" flip the console read-only
  // or editable without a reload.
  const [status, setStatus] = useState(session.status);
  // The status write in flight, if any: both buttons wait for it, and the one
  // pressed says so. A publish rebuilds the match, so it can take a minute.
  const [statusSaving, setStatusSaving] = useState<"publish" | "reopen" | null>(
    null,
  );
  const editable =
    status === "labelling" &&
    onSaveShot !== undefined &&
    onSavePoint !== undefined;

  const [points, drawPoints] = useState<LabelPoint[]>(session.points);
  // The rows as they stand now, the changes of this same press included, which
  // a render has not drawn yet.
  const rowsNow = useRef(points);
  // As they stood before the change being made, until that change is kept
  // (`onHeldListener`): what Undo goes back to.
  const rowsBefore = useRef<LabelPoint[] | null>(null);
  /** Rows the labeller did not just change: an Undo's, or the server's. */
  const setRows = useCallback(
    (next: LabelPoint[] | ((rows: LabelPoint[]) => LabelPoint[])) => {
      rowsNow.current =
        typeof next === "function" ? next(rowsNow.current) : next;
      drawPoints(rowsNow.current);
    },
    [],
  );
  const setPoints = useCallback(
    (next: LabelPoint[] | ((rows: LabelPoint[]) => LabelPoint[])) => {
      rowsBefore.current ??= rowsNow.current;
      setRows(next);
    },
    [setRows],
  );
  /** Every edit is kept here and goes with the others (use-held-saves.ts). */
  const keeps = unsent !== undefined;
  // The marks beside those points, as the page built them from the vendor's
  // file. State, not a prop read: the page builds them once per render.
  const [marks] = useState<LabelMarks | null>(initialMarks);
  // The session fields the score chip and the start-score prompt write, held
  // beside the rows so an answer re-evaluates the chip and the scoreboard at
  // once.
  const [sessionFields, setSessionFields] = useState<LabelSessionFields>({
    finalScore: session.finalScore,
    videoEndsEarly: session.videoEndsEarly,
    startScore: session.startScore,
    adScoring: session.adScoring,
  });
  // Where the video starts in the match: every scorer below counts from it.
  const startScore = sessionFields.startScore;
  // Ad or no-ad, as this session counts it.
  const adScoring = sessionFields.adScoring;
  // The scoreboard over the rows as they stand, once: the rail's scores and
  // bands and the player's readout and the score marks all read this.
  const scores = useMemo(
    () => labelScores(points, adScoring, startScore),
    [points, adScoring, startScore],
  );
  // The page's marks plus the two score marks read off the live rows
  // (score-marks.ts), which follow the labelled score. Only with marks built.
  const liveMarks = useMemo(
    () =>
      marks === null
        ? null
        : withLiveScoreMarks(
            // Split points move strokes after the page built its marks.
            {
              ...marks,
              suggestions: homeShotSuggestions(marks.suggestions, points),
            },
            points,
            adScoring,
            scores,
            startScore,
          ),
    [marks, points, adScoring, scores, startScore],
  );
  // Every "Missing shot?" slot still open whose "Add shot" would write: what
  // "Add all missing shots" fills, in rail order.
  const missingShotAdds = useMemo<MissingShotAdd[]>(() => {
    if (!liveMarks) return [];
    const byId = new Map(points.map((point) => [point.id, point]));
    return liveMarks.suggestions.flatMap((s) => {
      if (s.kind !== "missing_shot") return [];
      const point = byId.get(s.pointId);
      if (!point || point.status === "deleted") return [];
      if (suggestionState(s, point) !== "open") return [];
      if ("error" in planAddedShot(point, s.afterShotId)) return [];
      return [{ pointId: s.pointId, afterShotId: s.afterShotId }];
    });
  }, [liveMarks, points]);
  // The deciding set the match record spells as a 10-point match tiebreak
  // (set-scores.ts) — never the labeller's own `final_score`, which is games
  // only. "Make it a match tiebreak" offers to fold it, and the shift and
  // pull slots leave its vendor-cut games alone.
  const matchTiebreakSetNumber = useMemo(
    () => matchTiebreakSet(session.matchScore, session.bestOf),
    [session.matchScore, session.bestOf],
  );
  // The current point while nothing is playing: see the file comment.
  const [restPointId, setRestPointId] = useState<string | null>(() =>
    initialExpandedPointId !== undefined
      ? initialExpandedPointId
      : (defaultPoint(session.points)?.id ?? null),
  );
  // An added stroke's add while it is in flight, by the id the console gave
  // it: true once its row is saved. Its edits and its delete wait on it.
  const addsInFlight = useRef(new Map<string, Promise<boolean>>());
  // How each point ended while edits to it are saving (ending-follow.ts).
  const [endings] = useState(() => new EndingFollows());
  // What a point is still waiting on, by point: strokes a call puts back after
  // it (`callThenRestore`), or the add or split that is making it
  // (`openNewPoint`). A later edit to the point is sent after it, so the server
  // takes the edits in the order they were made.
  const restoring = useRef(new Map<string, Promise<unknown>>());
  const [pointFocus, setPointFocus] = useState<PointFocus>(
    initialPointFocus ?? FOLLOW,
  );
  const holdPoint = useCallback(
    (pointId: string | null) => setPointFocus({ mode: "held", pointId }),
    [],
  );
  const followPlayback = useCallback(() => setPointFocus(FOLLOW), []);
  const held = pointFocus.mode === "held";
  const [placement, setPlacement] = useState<PlacementState>(() =>
    placementOf(
      session.points,
      initialSelectedShotId,
      drawsGhosts(initialMarks),
    ),
  );
  const [armedSlot, setArmedSlot] = useState<ArmedSlot | null>(null);
  // The stroke whose next landing click leaves the next stroke's contact where
  // it is; let go as soon as the court moves to another stroke.
  const [landingOnlyShotId, setLandingOnlyShotId] = useState<string | null>(
    null,
  );
  const landingOnly =
    landingOnlyShotId !== null && landingOnlyShotId === placement.shotId;
  if (landingOnlyShotId !== null && !landingOnly) setLandingOnlyShotId(null);
  // "Landing placed · next: shot 4 contact" (`placementNotice`): shown while
  // the stroke the landing moved on to is still waiting for its contact.
  const [placementNoticeState, setPlacementNoticeState] = useState<{
    shotId: string;
    text: string;
  } | null>(null);
  // Review mode: a flag jump (] [ ' ; or a header flag row, `findGap` with
  // `arm`) enters it, and while it is on the open point's review step is
  // asked inline in the rail (`ReviewInlineBlock`), an answer lands on the
  // next open item — the next flagged point's too — and the inline court is
  // the one placement surface. The labeller's own selection ends it: a row
  // or cell click, a point row, ↑ / ↓ (`selectShot`, `togglePoint`), and
  // nothing then advances away from what they chose. The next jump re-enters.
  const [reviewMode, setReviewMode] = useState(initialReviewMode);
  // A step's end-of-point replay while it runs (review-replay.ts). A ref:
  // nothing renders from it, and it is let go from event handlers.
  const replay = useRef<ReplayHandle | null>(null);
  const selfPause = useRef(false);
  function cancelReplay() {
    replay.current?.cancel();
    replay.current = null;
  }
  // The labeller answered, placed or jumped while the replay was still
  // running: stop the film where it is too, rather than let it play on into
  // the next point. A seek, a pause or a key of their own only lets the
  // replay go (`cancelReplay`).
  function stopReplay() {
    // A replay that already let itself go (a jump it read as a seek) still
    // started this film: while it plays on, stop it too.
    if (replay.current && player.current?.isPlaying()) {
      // Its `pause` event lands after this returns — often after a new
      // replay has started — so it must not be read as the labeller's.
      selfPause.current = true;
      player.current.pause();
    }
    cancelReplay();
  }
  /** A pause the labeller made lets the replay go; the console's own does not. */
  function onFilmPause() {
    if (selfPause.current) {
      selfPause.current = false;
      return;
    }
    cancelReplay();
  }
  // The step an answer, a placement, an add or a dismiss made here was
  // about: once the rows have changed and the point asks something else,
  // the console lands on that (`advanceAfterAnswer`). Null until the next
  // such write — a refresh the labeller did not cause moves nothing.
  // `force`: land whatever the rows say next, even on the same step — a
  // stroke placed with no step about it (the one an answer added) is done
  // with, and the console moves on from it.
  const pendingAdvance = useRef<{
    pointId: string;
    key: string;
    force?: boolean;
    /** The answer was to a data flag: the film stays put after the last. */
    data?: boolean;
    /** Placed on this stroke: it waits until the stroke has everything. */
    shotId?: string;
  } | null>(null);
  // A stroke the labeller chose themself and is putting right: what was asked
  // about it when they started. Once none of that is, the point's next
  // question lands (`goOnFromFix`).
  const pendingFix = useRef<{
    pointId: string;
    shotId: string;
    asked: ShotQuestion[];
    /** The spin that finished the stroke: where nothing is left, it goes on. */
    spin?: LabelShot["spin"];
  } | null>(null);
  const [saveStatus, dispatchSave] = useReducer(
    saveStatusReducer,
    INITIAL_SAVE_STATUS,
  );
  // The steps kept in this visit, newest last, and those undone before they
  // were sent, for Redo (`KeptStep`).
  const keptSteps = useRef<KeptStep[]>([]);
  const undoneSteps = useRef<KeptStep[]>([]);
  const [undoneHere, setUndoneHere] = useState(0);
  const [confirm, setConfirm] = useState<LabelConfirm | null>(initialConfirm);
  // The end the last court click placed: what "Off screen, so this is an
  // estimate" speaks for until the labeller picks another stroke or end.
  const [placedEnd, setPlacedEnd] = useState<PlacedEnd | null>(null);
  // The site-removed strokes the rail shows as their faint row.
  const [openGhosts, setOpenGhosts] = useState<ReadonlySet<string>>(
    () => new Set(initialOpenGhostIds ?? []),
  );
  const player = useRef<LabelVideoHandle>(null);
  // One scroller ref per layout: each mode mounts its own rail, and the follow
  // scroll hangs its hold listeners on the element behind the ref it is given.
  const blackScrollerRef = useRef<HTMLDivElement | null>(null);
  // The root: the video writes the film's clock onto it (`--film-t`), so the
  // playing row's progress rule and the transport read one clock.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingIds = useRef(0);
  const [clock] = useState(() => createVideoClock(initialVideoTime));

  // The shortcut sheet: ⌘ / or ?, or the rail header's keyboard button.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // The first-login tour or What's new: opened once by the page's word, on the
  // first view, and again from the rail header's ⋯.
  const [firstRunOpen, setFirstRunOpen] = useState<LabelFirstRunKind | null>(
    null,
  );
  const dueFirstRun = editable ? firstRun : null;
  useEffect(() => {
    if (!dueFirstRun) return;
    const { show, viewerId } = dueFirstRun;
    // The page may draw again before the stamp is read back.
    if (seenThisSession(`label-${show}`, viewerId)) return;
    const frame = requestAnimationFrame(() => setFirstRunOpen(show));
    return () => cancelAnimationFrame(frame);
  }, [dueFirstRun]);
  const closeFirstRun = (kind: LabelFirstRunKind) => {
    setFirstRunOpen(null);
    if (firstRun) rememberSeen(`label-${kind}`, firstRun.viewerId);
    // Closed either way; an unsaved stamp only means it is offered again.
    void onFirstRunSeen?.(`label-${kind}`).catch(() => undefined);
  };
  const returnToRefusedError = useRef<(pointId: string) => void>(() => {});
  const scrollerRef = blackScrollerRef;

  // Re-renders only when the video crosses into another row; a tick of the
  // clock only scans the spans.
  const spans = useMemo(() => playbackSpans(points), [points]);
  const playingSnapshot = () => playingRowKey(playingRowIn(spans, clock.get()));
  const playingKey = useSyncExternalStore(
    clock.subscribe,
    playingSnapshot,
    playingSnapshot,
  );
  const playing = parsePlayingRowKey(playingKey);
  const playingPointId = playing?.pointId ?? null;
  const nowPlaying = useMemo(
    () => nowPlayingOf(points, parsePlayingRowKey(playingKey)),
    [points, playingKey],
  );
  const readout = useMemo(
    () => nowPlayingReadout(points, nowPlaying, names, scores),
    [points, scores, nowPlaying, names],
  );
  // The playing point's span on the FILE clock — `--film-t` is the element's
  // own seconds, so the window is the player's stop, not `playingRowIn`'s
  // analysis-clock one.
  const fileOffset = video?.startTimeSeconds ?? 0;
  const stops = useMemo(
    () => labelFilmStops(points, fileOffset),
    [points, fileOffset],
  );
  const playingWindow = useMemo(() => {
    if (playingPointId === null) return null;
    const stop = stops.find((s) => s.point.id === playingPointId);
    return stop ? { start: stop.start, end: stop.end } : null;
  }, [stops, playingPointId]);

  // The current point (`currentPointOf`): the held point, else the playing
  // one, else `restPointId`. The one point that is unfolded, on the court and
  // under Enter and the stroke keys. The hold is the pin: it stays while the
  // film plays on into other points, and lets go only when the labeller
  // follows again or its point is gone (deleted, combined away) — a gone
  // point is never the current one. The rail stays held then, on nothing.
  const pinned = pointFocus.mode === "held" ? pointFocus.pointId : null;
  const pinHolds = pinLive(pinned, points);
  if (pinned !== null && !pinHolds) holdPoint(null);
  const pinnedPointId = pinHolds ? pinned : null;
  const currentPointId = currentPointOf({
    pinned: pinnedPointId,
    playing: playingPointId,
    rest: restPointId,
    points,
  });
  // Whatever the video plays into is where the current point rests next.
  // Adjusted during render, not in an effect: the fallback must never be a
  // render behind the point it stands in for.
  if (playingPointId !== null && playingPointId !== restPointId) {
    setRestPointId(playingPointId);
  }

  // Ticking the current point folds its shot rows until the labeller clicks its
  // row, presses Enter or unticks it, or another point becomes current.
  const [foldedPointId, setFoldedPointId] = useState<string | null>(null);
  if (foldedPointId !== null && foldedPointId !== currentPointId) {
    setFoldedPointId(null);
  }
  const unfoldedPointId =
    currentPointId === foldedPointId ? null : currentPointId;

  // A deleted point is a marker, not a current point: nothing of it on the court.
  const expanded =
    points.find(
      (point) => point.id === currentPointId && point.status !== "deleted",
    ) ?? null;
  // A new current point lets go of a stroke selected in any other, in this
  // same render: the stroke keys, ↑ / ↓ and the court never act on a stroke
  // the open well does not show.
  // `undefined` until the first render has checked it: a stroke handed in
  // outside the point the console opens on is let go too.
  const [selectionPointId, setSelectionPointId] = useState<
    string | null | undefined
  >(undefined);
  if (selectionPointId !== currentPointId) {
    setSelectionPointId(currentPointId);
    const kept = selectionFor(placement, expanded);
    if (kept !== placement) setPlacement(kept);
  }
  const { checked, total } = labelProgress(points);

  // The point the last flag jump landed on (`stepToFlag`, the header's flag
  // rows): the flag keys step on from it while the film plays on past it.
  // Let go when the labeller clicks or selects in another point, or drives
  // the film a point on (`stepFilm`).
  const lastFlagPointId = useRef<string | null>(null);
  // The list that jump was walking, amber or grey: an Undo on that walk lands
  // on its question again, and ⌘ Enter goes on to the next flag. The flag keys
  // and the header's counts start it; going anywhere else by hand ends it, and
  // ⌘ Enter goes to the next unticked point again (the user, 2026-12-26). An
  // answer never leaves its point.
  const flagWalk = useRef<FlagList | null>(null);
  function leaveFlagWalk() {
    lastFlagPointId.current = null;
    flagWalk.current = null;
  }
  // The stroke the last step landed on (`landOnStep`): an advance to the same
  // one leaves the film still, and an Undo on the walk lands back on it.
  const landedShotId = useRef<string | null>(null);
  const spinSet = useRef<(shotId: string, spin: LabelShot["spin"]) => void>(
    () => {},
  );

  // A row click makes its point current, seeks to its first stroke and holds
  // the rail, or re-follows when the point is the one already playing.
  function togglePoint(pointId: string) {
    leaveFlagWalk();
    pendingFix.current = null;
    cancelReplay();
    setReviewMode(false);
    setArmedSlot(null);
    setPlacement(NO_PLACEMENT);
    setRestPointId(pointId);
    setFoldedPointId(null);
    if (pointId === playingPointId) followPlayback();
    else holdPoint(pointId);
    seekToPointStart(points.find((p) => p.id === pointId));
  }

  // ← / → and the transport's Previous / Next: the labeller driving the film
  // a point on lets a replay go and lets go of the hold — the console follows
  // the film again, the current point with it.
  function stepFilm(direction: -1 | 1) {
    leaveFlagWalk();
    cancelReplay();
    followPlayback();
    player.current?.step(direction);
  }

  // Selecting a stroke starts an edit: it holds the rail and seeks the video to
  // the stroke; playback carries on as it was.
  // `seek: false` is a step's landing with a replay to run: the replay's own
  // seek is the one that wins, so there is never a second. `review` is that
  // landing's too: every other selection is the labeller's own and ends
  // review mode.
  function selectShot(
    shotId: string,
    target?: PlacementTarget,
    { seek = true, review = false }: { seek?: boolean; review?: boolean } = {},
  ) {
    if (!review) setReviewMode(false);
    if (pendingFix.current?.shotId !== shotId) pendingFix.current = null;
    // A stroke the labeller chose themself: the estimate box is that one's.
    // A review step's own landing keeps it on the end just placed.
    if (!review) setPlacedEnd(null);
    if (seek) cancelReplay();
    setArmedSlot(null);
    // Already selected: a position cell switches the court's end and nothing
    // else — the film stays where the labeller scrubbed it.
    if (target && shotId === placement.shotId) {
      const shot = findShot(points, shotId);
      setPlacement(
        setPlacementTarget(placement, target, shot?.contactY ?? null),
      );
      return;
    }
    const owner = pointOfShot(points, shotId);
    if (owner) holdPoint(owner.id);
    // A stroke of another point than the flag last landed on is the labeller
    // moving off it: the flag keys step from the current point again.
    if (owner?.id !== lastFlagPointId.current) leaveFlagWalk();
    const shot = findShot(points, shotId);
    // A position cell names its end, and an open flag on the stroke the one it
    // asks about: the court opens on that end's half.
    const start = placementOf(points, shotId, drawsGhosts(marks));
    const end =
      target ??
      (owner && liveMarks
        ? flaggedPlace(
            openReviewItems(owner, liveMarks, points),
            shotId,
            owner,
            liveMarks,
            drawsGhosts(liveMarks),
          )
        : null);
    setPlacement(
      end ? setPlacementTarget(start, end, shot?.contactY ?? null) : start,
    );
    if (seek && shot?.videoTime != null) {
      player.current?.seekTo(shot.videoTime);
    }
  }

  // An editor opening on a point row's own cells is focus landing in a form
  // control inside that row; the row's click handler ignores cell clicks, so
  // this is where that edit holds the rail.
  // Stable, so the rail's memoised rows keep their props between renders.
  const exitReview = useCallback(() => setReviewMode(false), []);

  function holdOnEditorFocus(event: FocusEvent<HTMLDivElement>) {
    const target = event.target as Element;
    // A dropdown's trigger is a button (`SelectEditor`), not a form control.
    if (
      !target.closest(
        "input, select, textarea, [data-select-editor] button, [contenteditable='true']",
      )
    )
      return;
    if (!target.closest("[data-point-id]")) return;
    // An edit of the labeller's own in a row ends review mode — but not the
    // review block's own controls (its estimate box).
    if (!target.closest("[data-review-inline]")) setReviewMode(false);
    if (held) return;
    holdPoint(currentPointId);
  }

  const patchPoint = useCallback(
    async (pointId: string, patch: LabelPointPatch) => {
      const before = points.find((point) => point.id === pointId);
      if (!before || !onSavePoint) return false;
      // A draft point has no id the server knows yet; its insert is still in
      // flight, and the saved row replaces it when that lands.
      if (pointId.startsWith(PENDING_POINT_PREFIX)) return false;
      const follow = endings.begin(
        before,
        pointEndingPatch(before, patch, drawsGhosts(marks)),
      );
      setPoints((current) =>
        follow.apply(
          current.map((point) =>
            point.id === pointId
              ? {
                  ...applyLabelPointPatch(point, patch),
                  // The note annotates the point: it is not one of the values
                  // `applyLabelPointPatch` moves, and it never moves the status.
                  note: "note" in patch ? (patch.note ?? null) : point.note,
                }
              : point,
          ),
        ),
      );

      noteEdit(pointId);
      dispatchSave({ type: "start" });
      const turn = restoring.current.get(pointId);
      if (turn) await turn;
      const result = await settle(onSavePoint(pointId, patch));
      if (isKept(result)) {
        follow.back();
        dispatchSave({ type: "kept" });
        return true;
      }
      const refused = "error" in result;
      const { draw } = follow.land(
        refused
          ? // The three fields the server still holds, whatever moved them.
            {}
          : {
              ...("winner" in patch ? { winner: patch.winner } : {}),
              ...("ending" in patch ? { ending: patch.ending } : {}),
              ...("ended_by" in patch ? { endedBy: patch.ended_by } : {}),
              status: result.status,
              // A winner pick lets the ending follow the rows on the server.
              ...result.point,
            },
      );
      setPoints((current) =>
        draw(
          refused
            ? current.map((point) =>
                point.id === pointId
                  ? {
                      ...point,
                      serveSide:
                        "serve_side" in patch
                          ? before.serveSide
                          : point.serveSide,
                      errorKind:
                        "error_kind" in patch
                          ? before.errorKind
                          : point.errorKind,
                      note: "note" in patch ? before.note : point.note,
                    }
                  : point,
              )
            : current,
        ),
      );
      dispatchSave(
        "error" in result
          ? { type: "failure", message: result.error }
          : { type: "success", at: Date.now() },
      );
      return !("error" in result);
    },
    [points, setPoints, onSavePoint, endings, marks],
  );

  /**
   * One shot write, optimistic: the labeller's own (`patchShot`) or a follower
   * of one. `rows` is what the write reads the stroke and its point from.
   * Answers the stroke's point with the patch applied once the write has saved,
   * and null when it did not. "How it ended" follows the shot rows on the
   * server, in the same call: its `point` lands on the owning row here, as
   * do the ghost a serve relabelled in put back (`restoredGhostId`) and the
   * strokes a rally ball marked out took with it (`removedAfter`).
   */
  const writeShot = useCallback(
    async (
      rows: readonly LabelPoint[],
      shotId: string,
      patch: LabelShotPatch,
      /** This write's answer, when a batch is saving it (`patchShot`). */
      saving?: Promise<LabelShotEditResult>,
      /** It follows another edit, whose point Undo goes back to. */
      follows = false,
    ): Promise<LabelPoint | null> => {
      const before = findShot(rows, shotId);
      if (!before || !onSaveShot) return null;
      // A let on a stroke that is not a serve: refused before any optimistic
      // change or request, on the same save line a server `{ error }` uses.
      const plan = planShotWrite(before, patch);
      if ("error" in plan) {
        dispatchSave({ type: "start" });
        dispatchSave({ type: "failure", message: plan.error });
        return null;
      }
      const retime = "video_time" in patch;
      const patched = (current: readonly LabelPoint[]) =>
        updateShot(current, shotId, retime, (shot) =>
          applyLabelShotPatch(shot, patch),
        );
      // A rally ball marked out takes the stroke or two after it in the same
      // write (`deadBallsAfterMiss`, as the server reads it): they go at once
      // here too, so "Did the point end here?" never shows for a question
      // the write is already answering.
      const reason = deadBallReason(plan.row.stroke);
      const ownerBefore = pointOfShot(patched(rows), shotId);
      const dead = ownerBefore
        ? deadBallsAfterMiss(
            ownerBefore.shots,
            shotId,
            before,
            patch,
            drawsGhosts(marks),
          )
        : [];
      const deadIds = new Set(dead.map((shot) => shot.id));
      // A kept edit's answer is minutes away: the return a serve marked in
      // puts back is drawn with it, by the rule the server settles it by.
      const freedId =
        keeps && ownerBefore && drawsGhosts(marks)
          ? ghostFreedByServeIn(ownerBefore.shots, shotId, before, patch)
          : null;
      const change = (current: readonly LabelPoint[]) =>
        (dead.length === 0 && freedId === null) || !ownerBefore
          ? patched(current)
          : replacePoint(patched(current), ownerBefore.id, (p) => ({
              ...p,
              shots: p.shots.map((s) =>
                deadIds.has(s.id)
                  ? applyShotDelete(s, reason)
                  : s.id === freedId
                    ? applySiteRemovalRestore(s, new Date().toISOString())
                    : s,
              ),
            }));
      // The strokes this write took optimistically that the server did not:
      // back as they were read.
      const putBackDead = (
        current: LabelPoint[],
        kept: ReadonlySet<string> = new Set(),
      ) => {
        const back = new Map(
          dead.filter((s) => !kept.has(s.id)).map((s) => [s.id, s]),
        );
        // On the owning row as it stands now: a split may have replaced
        // the draft point the stroke sat in since the write went out.
        const owner = pointOfShot(current, shotId);
        return back.size === 0 || !owner
          ? current
          : replacePoint(current, owner.id, (p) => ({
              ...p,
              shots: p.shots.map((s) => back.get(s.id) ?? s),
            }));
      };
      // The ending the server will settle in this same call, now.
      const ownerRead = pointOfShot(rows, shotId);
      const follow = endings.begin(
        ownerRead,
        SHOT_FIELDS_MOVING_ENDING.some((field) => field in patch)
          ? shotEndingPatch(
              ownerRead,
              ownerRead ? change([ownerRead])[0] : null,
              drawsGhosts(marks),
            )
          : null,
        shotId,
      );
      setPoints((current) => follow.apply(change(current)));
      const turn = ownerRead && restoring.current.get(ownerRead.id);

      if (!follows) noteEdit(pointOfShot(rows, shotId)?.id, shotId);
      dispatchSave({ type: "start" });
      // An added stroke is drawn and edited at once (`addShot`); its row is
      // written when its add lands, and this edit only after that.
      const adding = addsInFlight.current.get(shotId);
      if (adding && !(await adding)) {
        const { draw } = follow.land();
        setPoints(draw);
        dispatchSave({
          type: "failure",
          message: "That shot was not added, so the change was not saved.",
        });
        return null;
      }
      if (!saving && turn) await turn;
      const result = await settle(saving ?? onSaveShot(shotId, patch));
      if (isKept(result)) {
        follow.back();
        if (deadIds.size > 0) {
          setPlacement((current) =>
            current.shotId !== null && deadIds.has(current.shotId)
              ? NO_PLACEMENT
              : current,
          );
        }
        dispatchSave({ type: "kept" });
        return ownerRead
          ? (follow.apply(change([ownerRead]))[0] ?? null)
          : null;
      }
      if ("error" in result) {
        // Put back exactly the fields this edit changed, and its status.
        const prior = labelShotValues(before);
        const undo = Object.fromEntries(
          Object.keys(patch).map((key) => [
            key,
            prior[key as keyof typeof prior],
          ]),
        ) as LabelShotPatch;
        const { draw } = follow.land();
        setPoints((current) =>
          draw(
            putBackDead(
              updateShot(current, shotId, retime, (shot) => ({
                ...applyLabelShotPatch(shot, undo),
                status: before.status,
              })),
            ),
          ),
        );
        dispatchSave({ type: "failure", message: result.error });
        return null;
      }
      const removed = result.removedAfter;
      const removedIds = new Set(removed?.map((r) => r.id));
      // While a later edit to the point is saving, this answer describes rows
      // that have since moved on: the strokes it took, and the ending, are the
      // last answer's to draw.
      const { last, draw } = follow.land(result.point);
      setPoints((current) => {
        const saved = updateShot(
          last ? putBackDead(current, removedIds) : current,
          shotId,
          false,
          (shot) => (last ? withSavedStatus(shot, result.status) : shot),
        );
        // The owning row as it stands now, not as it was when the write
        // went out: a split's draft point may have been replaced by the
        // saved one in the meantime, and the answer lands on that.
        const owner = pointOfShot(current, shotId);
        const synced = draw(
          owner && removed && last
            ? replacePoint(saved, owner.id, (p) => ({
                ...p,
                shots: applyShotsRemoved(p.shots, removed, reason),
              }))
            : saved,
        );
        const freed = result.restoredGhostId;
        return freed
          ? replaceShot(synced, freed, (s) =>
              applySiteRemovalRestore(s, new Date().toISOString()),
            )
          : synced;
      });
      // A stroke that went with the ball is no longer one to place.
      if (removed) {
        setPlacement((current) =>
          removed.some((r) => r.id === current.shotId) ? NO_PLACEMENT : current,
        );
      }
      dispatchSave({ type: "success", at: Date.now() });
      // The point the followers are planned from: the rows the write read,
      // with the patch and the answer applied.
      const owner = pointOfShot(rows, shotId);
      if (!owner) return null;
      const saved = change([owner])[0] ?? null;
      return saved && removed
        ? { ...saved, shots: applyShotsRemoved(saved.shots, removed, reason) }
        : saved;
    },
    [setPoints, onSaveShot, marks, endings, keeps],
  );

  /**
   * The labeller's edit of one stroke and what the volley link (volley-link.ts)
   * moves with it. They are planned before anything is sent and saved as one
   * request, so a click made while it is out comes after both, and one undo
   * takes both back.
   */
  const patchShot = useCallback(
    async (
      shotId: string,
      patch: LabelShotPatch,
      options?: {
        landingOnly?: boolean;
        joins?: string;
        /** The later shots of the game a hit placed across the net turns. */
        turns?: (
          rows: readonly LabelPoint[],
        ) => { shotId: string; patch: LabelShotPatch }[];
      },
    ) => {
      const before = findShot(points, shotId);
      const owner = pointOfShot(points, shotId);
      const applied = owner && {
        ...owner,
        shots: owner.shots.map((shot) =>
          shot.id === shotId ? applyLabelShotPatch(shot, patch) : shot,
        ),
      };
      const followers =
        before && applied && !("error" in planShotWrite(before, patch))
          ? volleyLinkWrites({
              point: applied,
              shotId,
              before,
              patch,
              ghosts: drawsGhosts(marks),
              landingOnly: options?.landingOnly,
            })
          : [];
      const written = new Set([shotId, ...followers.map((f) => f.shotId)]);
      const turned =
        applied && options?.turns
          ? options
              .turns(points.map((p) => (p.id === applied.id ? applied : p)))
              .filter((turn) => !written.has(turn.shotId))
          : [];
      if (
        (followers.length === 0 && turned.length === 0) ||
        !applied ||
        !onSaveShot
      ) {
        const { joins } = options ?? {};
        // A kept fix joins its step by itself, and is kept once it is drawn.
        const saving =
          joins && !keeps ? onSaveShot?.(shotId, patch, joins) : undefined;
        return (await writeShot(points, shotId, patch, saving)) !== null;
      }
      const writes = [{ shotId, patch }, ...followers, ...turned];
      const save = () =>
        onSaveShots
          ? onSaveShots(writes)
          : saveInOrder(writes, (write) =>
              onSaveShot(write.shotId, write.patch),
            );
      // Kept, they are drawn first and kept in the same press.
      let keep: (answers: Promise<LabelShotEditResult[]>) => void = () => {};
      const answers = keeps
        ? new Promise<LabelShotEditResult[]>((done) => {
            keep = done;
          })
        : Promise.all([
            restoring.current.get(applied.id),
            ...writes.map((write) => addsInFlight.current.get(write.shotId)),
          ]).then(save);
      const saves = Promise.all([
        writeShot(
          points,
          shotId,
          patch,
          answers.then(([own]) => own),
        ),
        ...followers.map((follower, i) =>
          writeShot(
            [applied],
            follower.shotId,
            follower.patch,
            answers.then((all) => followerAnswer(all[0], all[i + 1])),
            true,
          ),
        ),
        ...turned.map((turn, i) =>
          writeShot(
            points,
            turn.shotId,
            turn.patch,
            // A batch refused whole answers once.
            answers.then((all) => all[followers.length + 1 + i] ?? all[0]),
            true,
          ),
        ),
      ]);
      if (keeps) keep(save());
      const [own] = await saves;
      return own !== null;
    },
    [points, writeShot, marks, onSaveShot, onSaveShots, keeps],
  );

  /**
   * One row operation: apply `optimistic` to the rows at once, call the
   * server, then `settleRows` with its answer — or put back what the
   * operation changed (`revert`) and report the error on the save line.
   * `follow` is the point's ending, when the operation can move it.
   */
  async function runOperation<R extends object>(
    optimistic: (rows: LabelPoint[]) => LabelPoint[],
    call: () => Promise<R | { error: string }>,
    settleRows: (rows: LabelPoint[], result: R) => LabelPoint[],
    revert: (rows: LabelPoint[]) => LabelPoint[],
    follow?: EndingFollow,
  ): Promise<R | null> {
    setPoints((rows) => {
      const next = optimistic(rows);
      return follow ? follow.apply(next) : next;
    });
    noteEdit(expanded?.id);
    dispatchSave({ type: "start" });
    const result = await settle(call());
    if (isKept(result)) {
      follow?.back();
      dispatchSave({ type: "kept" });
      return result as R;
    }
    if ("error" in result) {
      const landed = follow?.land();
      setPoints((rows) => {
        const back = revert(rows);
        return landed ? landed.draw(back) : back;
      });
      dispatchSave({ type: "failure", message: result.error });
      return null;
    }
    const landed = follow?.land(
      (result as { point?: LabelPointEndingSynced }).point,
    );
    setPoints((rows) => {
      const settled = settleRows(rows, result);
      return landed ? landed.draw(settled) : settled;
    });
    dispatchSave({ type: "success", at: Date.now() });
    return result;
  }

  // Undo: the server rewinds the newest action on its journal and answers the
  // rows it touched, applied here as a diff (`applyUndoDiff`) — changed points
  // replace their rows, removed ones leave, and the rail's order is restored.
  // An undone split or combine moves strokes between two points; both come
  // back whole. Scores, marks and locks recompute from the merged rows as
  // after any edit. The rows it goes back to are drawn at once where they are
  // known (`drawAhead`), and the answer takes their place. Pressed while a write is in flight, whose answer would
  // land on rows that are gone, it waits for that write (`waitingSteps`).
  // False once the server has said nothing is left, until the next write.
  const [undoing, setUndoing] = useState(false);
  // How many of the console's own fixes (`runFix`) are saving.
  const [fixesRunning, setFixesRunning] = useState(0);
  const [undoEmpty, setUndoEmpty] = useState(false);
  if (undoEmpty && saveStatus.pending > 0) setUndoEmpty(false);
  const [redoing, setRedoing] = useState(false);
  const [waitingSteps, setWaitingSteps] = useState<HistoryStep[]>([]);
  const historyOpen = editable && !statusSaving && !confirm;
  // A write is out: Publish waits for it. What is kept goes with Publish.
  const savingNow = saveStatus.pending > 0;
  const historyBusy =
    undoing || redoing || fixesRunning > 0 || saveStatus.pending > 0;
  const canUndo = historyOpen && Boolean(operations?.undo) && !undoEmpty;
  // One gesture the server journaled as several steps (a serve's hitter and
  // then its game's server): Undo takes back all of them, and Redo brings all
  // of them back, so a press never stops half-way through. Any other write to
  // the rows ends it, and its steps are undone one by one again.
  const [gestureSteps, setGestureSteps] = useState(1);
  const [redoSteps, setRedoSteps] = useState(1);
  // The console's own fixes are filed under the edit they follow from
  // (joined-op.ts), so they add no step of their own; one with no edit to
  // follow does, and `runFix` ends the gesture there.
  if (
    gestureSteps > 1 &&
    saveStatus.pending > 0 &&
    !undoing &&
    fixesRunning === 0
  ) {
    setGestureSteps(1);
  }
  // The places edited in this visit, newest last, and those undone since: an
  // Undo or a Redo goes back to the point it changes (`undoLanding`), which a
  // check or an answer has usually moved on from, and to the shot edited.
  const editTrail = useRef<EditPlace[]>([]);
  const redoTrail = useRef<EditPlace[]>([]);
  const fixing = useRef(0);
  const landing = useRef<{
    pointId: string;
    shotId: string | null;
    wasMarked: boolean;
  } | null>(null);
  // The rows on screen, which an edit about to be made will change.
  const rowsDrawn = useRef(points);
  rowsDrawn.current = points;
  /** An edit of the labeller's begins; the console's own fixes are not one. */
  function noteEdit(pointId: string | undefined, shotId?: string) {
    // A new change made by hand while an Undo waits: that Undo was for the
    // one before, and would now take back this one. A gesture's own second
    // write comes after its first is answered, outside any event.
    // (React's own scheduling is a "message".)
    const event = globalThis.event;
    if (fixing.current === 0 && event && event.type !== "message") {
      setWaitingSteps([]);
    }
    if (!pointId || fixing.current > 0) return;
    editTrail.current = [
      ...editTrail.current.slice(-199),
      { pointId, shotId, before: rowsDrawn.current },
    ];
    redoTrail.current = [];
  }
  /** Go to the shot these answers changed, once its point's rows are drawn. */
  function landOn(
    from: React.RefObject<EditPlace[]>,
    to: React.RefObject<EditPlace[]>,
    changed: LabelPoint[],
  ) {
    const { pointId, shotId, trail } = undoLanding(
      from.current,
      points,
      changed,
      expanded?.id ?? null,
    );
    from.current = trail;
    if (pointId === null) return;
    to.current = [...to.current, { pointId, shotId, before: points }];
    const was = points.find((point) => point.id === pointId);
    const now = changed.findLast((point) => point.id === pointId);
    landing.current = {
      pointId,
      shotId: shotToLandOn(was, now, shotId ?? editedShotId(was, now)),
      wasMarked: Boolean(was?.errorKind),
    };
  }
  // An Undo or a Redo is drawn, and the server has not answered it yet.
  const drawnAhead = useRef(false);
  /**
   * Draw what an Undo or a Redo goes back to at once, and go to its shot: the
   * rows drawn, or null where they are not known (`rowsAhead`).
   */
  function drawAhead(
    from: React.RefObject<EditPlace[]>,
    to: React.RefObject<EditPlace[]>,
  ): LabelPoint[] | null {
    const ahead = rowsAhead(from.current, points);
    if (!ahead) return null;
    drawnAhead.current = true;
    landOn(from, to, changedRows(points, ahead));
    setRows(ahead);
    setPlacement(NO_PLACEMENT);
    setPlacedEnd(null);
    return ahead;
  }
  /**
   * The server's rows in place of the ones drawn ahead of them (`rowsAnswered`).
   */
  function settleAhead(ahead: LabelPoint[] | null, answered: LabelPoint[]) {
    drawnAhead.current = false;
    if (ahead) setRows((rows) => rowsAnswered(rows, ahead, answered));
  }
  async function undoLast() {
    if (!canUndo || historyBusy || !operations?.undo) return;
    const touched: LabelPoint[] = [];
    setUndoing(true);
    // Everything kept is sent ahead of this: from here on, the server's steps.
    keptSteps.current = [];
    lastWasEdit.current = false;
    const trails = [editTrail.current, redoTrail.current];
    const ahead = drawAhead(editTrail, redoTrail);
    let answered = points;
    dispatchSave({ type: "start" });
    let result = await settle(operations.undo(session.id));
    let taken = 0;
    while (!("error" in result)) {
      const { changed, removedPointIds } = result;
      touched.push(...changed);
      if (ahead) answered = applyUndoDiff(answered, changed, removedPointIds);
      else setRows((rows) => applyUndoDiff(rows, changed, removedPointIds));
      taken += 1;
      if (taken >= gestureSteps || result.remaining === 0) break;
      result = await settle(operations.undo(session.id));
    }
    settleAhead(ahead, answered);
    // Refused, or it was another edit's: the places are as they were.
    const place = trails[0].at(-1);
    if (ahead && !touched.some((point) => point.id === place?.pointId)) {
      [editTrail.current, redoTrail.current] = trails;
    }
    if (!ahead) landOn(editTrail, redoTrail, touched);
    setUndoing(false);
    // What is left of a gesture an undo stopped part-way is undone next.
    setGestureSteps(Math.max(1, "error" in result ? gestureSteps - taken : 1));
    setRedoSteps(Math.max(1, taken));
    if ("error" in result) {
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    if (!ahead) {
      setPlacement(NO_PLACEMENT);
      setPlacedEnd(null);
    }
    dispatchSave({ type: "success", at: Date.now() });
    // After the success above, which counts as a write settling.
    setUndoEmpty(result.undone === null || result.remaining === 0);
    setRedoable(result.redoable);
    setAutoHeld(true);
  }

  // Redo: what the last undos took back, newest first, while no other change
  // has landed since — the server clears its redo stack on any journaled
  // write to the label rows, and so does this count (below). The score
  // banner's writes go to `label_sessions`, which the journal never sees, so
  // they leave it alone (`fieldSaves`). A redo is a journaled action of its
  // own, so Undo is live again after one.
  const [redoable, setRedoable] = useState(0);
  const [fieldSaves, setFieldSaves] = useState(0);
  if (redoable > 0 && saveStatus.pending > fieldSaves && !undoing && !redoing) {
    setRedoable(0);
  }
  // The console's own fixes (below) wait after an Undo or Redo for the
  // labeller's next write to the rows, read off the same count.
  const [autoHeld, setAutoHeld] = useState(false);
  const wroteSince = saveStatus.pending > fieldSaves && !undoing && !redoing;
  if (autoHeld && wroteSince) setAutoHeld(false);
  // Whether the last thing the labeller did was a write to the rows, which a
  // fix then belongs to. A score, an Undo or the page's opening is not on the
  // journal, so a fix after one of those is a step of its own.
  const [editIsLast, setEditIsLast] = useState(false);
  const editNow =
    !(fieldSaves > 0 || undoing || redoing) &&
    ((saveStatus.pending > 0 && fixesRunning === 0) || editIsLast);
  if (editNow !== editIsLast) setEditIsLast(editNow);
  // (A kept edit says so itself: `onHeldListener`.)
  // Whether the viewer has written to the rows in this visit: someone else's
  // session is theirs to work on from then, not one they are looking in on.
  const [worked, setWorked] = useState(false);
  if (!worked && saveStatus.pending > fieldSaves) setWorked(true);
  useReloadIfStale(session.id, worked);
  const canRedo =
    historyOpen &&
    Boolean(operations?.redo) &&
    (redoable > 0 ||
      undoneHere > 0 ||
      undoing ||
      waitingSteps.includes("undo"));
  async function redoNext() {
    if (!canRedo || historyBusy || !operations?.redo) return;
    const touched: LabelPoint[] = [];
    setRedoing(true);
    lastWasEdit.current = false;
    const trails = [redoTrail.current, editTrail.current];
    const ahead = drawAhead(redoTrail, editTrail);
    let answered = points;
    dispatchSave({ type: "start" });
    let result = await settle(operations.redo(session.id));
    let taken = 0;
    while (!("error" in result)) {
      const { changed, removedPointIds } = result;
      touched.push(...changed);
      if (ahead) answered = applyUndoDiff(answered, changed, removedPointIds);
      else setRows((rows) => applyUndoDiff(rows, changed, removedPointIds));
      taken += 1;
      if (taken >= redoSteps || result.remaining === 0) break;
      result = await settle(operations.redo(session.id));
    }
    settleAhead(ahead, answered);
    // Refused, or it was another edit's: the places are as they were.
    const place = trails[0].at(-1);
    if (ahead && !touched.some((point) => point.id === place?.pointId)) {
      [redoTrail.current, editTrail.current] = trails;
    }
    if (!ahead) landOn(redoTrail, editTrail, touched);
    setRedoing(false);
    setRedoSteps(Math.max(1, "error" in result ? redoSteps - taken : 1));
    setGestureSteps(Math.max(1, taken));
    if ("error" in result) {
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    if (!ahead) {
      setPlacement(NO_PLACEMENT);
      setPlacedEnd(null);
    }
    dispatchSave({ type: "success", at: Date.now() });
    setRedoable(result.remaining);
    if (result.redone !== null) setUndoEmpty(false);
    setAutoHeld(true);
  }

  /**
   * Undo or Redo of a step that was never sent, with no request: true when it
   * was one. A step any part of which has been in a request is the server's to
   * take back, after what is kept.
   */
  function stepHere(step: HistoryStep): boolean {
    if (!historyOpen || undoing || redoing || !unsent) return false;
    const undo = step === "undo";
    const from = undo ? keptSteps : undoneSteps;
    const made = from.current.at(-1);
    if (!made || (!undo && redoable > 0)) return false;
    let moved: KeptStep;
    if (undo) {
      const writes = unsent.take(made.places);
      if (!writes) return false;
      moved = { ...made, writes, after: rowsNow.current };
    } else {
      moved = { ...made, places: unsent.putBack(made.writes) };
    }
    const to = undo ? undoneSteps : keptSteps;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, moved];
    setUndoneHere(undoneSteps.current.length);
    const rows = undo ? moved.before : moved.after;
    const trails = undo ? [editTrail, redoTrail] : [redoTrail, editTrail];
    landOn(trails[0], trails[1], changedRows(rowsNow.current, rows));
    setRows(rows);
    rowsBefore.current = null;
    setPlacement(NO_PLACEMENT);
    setPlacedEnd(null);
    setAutoHeld(true);
    setGestureSteps(1);
    if (!undo) setUndoEmpty(false);
    markLastEdit(false);
    return true;
  }
  // Whether a fix now belongs to the newest step (`joins`): not after an Undo.
  const lastWasEdit = useRef(false);
  /** Said by a kept edit, or unsaid, for this press and for the next render. */
  function markLastEdit(was: boolean) {
    lastWasEdit.current = was;
    setEditIsLast(was);
  }
  // The steps of a gesture still being made: what is kept joins its first.
  const gesture = useRef<{ op: string | null } | null>(null);
  /**
   * Everything `run` keeps is one Undo step, here and on the server. Where each
   * save goes at once, the caller counts them instead (`setGestureSteps`).
   */
  async function asOneStep<T>(run: () => Promise<T>): Promise<T> {
    if (!keeps || gesture.current) return run();
    gesture.current = { op: null };
    try {
      return await run();
    } finally {
      gesture.current = null;
    }
  }
  // The rows and the steps as the request that is out was made. Those steps are
  // the server's now (`take` answers null), so their rows are never read again.
  const requestOut = useRef<{
    rows: LabelPoint[];
    steps: ReadonlySet<KeptStep>;
  } | null>(null);
  const listen = useLatestHandlers<HeldListener>({
    kept: (place, op) => {
      const before = rowsBefore.current ?? rowsNow.current;
      rowsBefore.current = null;
      const newest = keptSteps.current.at(-1);
      const joins =
        gesture.current !== null
          ? gesture.current.op !== null
          : fixing.current > 0 && lastWasEdit.current;
      if (gesture.current && gesture.current.op === null) {
        gesture.current.op = op;
      }
      undoneSteps.current = [];
      setUndoneHere(0);
      setRedoable(0);
      setAutoHeld(false);
      setUndoEmpty(false);
      setGestureSteps(1);
      setWorked(true);
      if (fixing.current === 0) markLastEdit(true);
      if (joins && newest) {
        newest.places.push(place);
        return newest.op;
      }
      keptSteps.current = [
        ...keptSteps.current.slice(-499),
        { op, places: [place], before, after: before, writes: [] },
      ];
      return null;
    },
    sending: () => {
      requestOut.current = {
        rows: rowsNow.current,
        steps: new Set(keptSteps.current),
      };
    },
    sent: ({ refused, rows, fields }: HeldSent) => {
      const asked = requestOut.current;
      requestOut.current = null;
      if (refused !== null) refusedSinceAsked.current = true;
      settleFields(fields);
      // Changed since: one of those points may hold a refused edit as well.
      const settled = !asked || asked.rows === rowsNow.current;
      if (rows && asked) {
        // The points not changed since the request went out give way to the
        // server's; one changed since is the next request's to answer.
        const settle = heldAnswer(asked.rows, rows.points, rows.whole);
        setRows(settle);
        for (const made of [...keptSteps.current, ...undoneSteps.current]) {
          if (asked.steps.has(made)) continue;
          made.before = settle(made.before);
          made.after = settle(made.after);
        }
      }
      dispatchSave({ type: "start" });
      dispatchSave(
        refused === null
          ? { type: "success", at: Date.now() }
          : { type: "failure", message: refused },
      );
      return settled;
    },
  });
  // The session's own fields as last saved, and the changes to them kept since.
  const savedFields = useRef(sessionFields);
  const keptFields = useRef<LabelSessionFieldsPatch[]>([]);
  /** A request answered for the oldest of them; a refused one is put back. */
  function settleFields(answers: readonly boolean[]) {
    const { saved, kept, show } = settleKeptFields(
      savedFields.current,
      keptFields.current,
      answers,
    );
    savedFields.current = saved;
    keptFields.current = kept;
    if (show) setSessionFields(show);
  }
  // Something kept was refused after Publish was pressed.
  const refusedSinceAsked = useRef(false);
  useEffect(() => {
    if (!onHeldListener) return;
    onHeldListener(listen);
    return () => onHeldListener(null);
  }, [onHeldListener, listen]);

  /**
   * Undo or Redo, pressed: at once, or after what is saving. A held key only
   * ever acts at once, so letting go of it leaves nothing still to undo.
   */
  function pressHistory(step: HistoryStep, held = false) {
    if (!(step === "undo" ? canUndo : canRedo)) return;
    if (waitingSteps.length === 0 && stepHere(step)) return;
    if (historyBusy || waitingSteps.length > 0) {
      if (!held) setWaitingSteps((steps) => [...steps, step]);
      return;
    }
    void (step === "undo" ? undoLast() : redoNext());
  }
  // The steps that waited, one at a time as each save lands. A tick later, so
  // a gesture's next write, sent as its last one is answered, goes first.
  function runWaitingStep() {
    if (historyBusy) {
      if (saveStatus.last.kind !== "error" && stepHere(waitingSteps[0])) {
        setWaitingSteps((steps) => steps.slice(1));
      }
      return;
    }
    const step = nextHistoryStep(waitingSteps, {
      allowed: historyOpen,
      failed: saveStatus.last?.kind === "error",
      undoEmpty,
      redoable: redoable + undoneHere,
    });
    setWaitingSteps((steps) => (step ? steps.slice(1) : []));
    if (step && !stepHere(step))
      void (step === "undo" ? undoLast() : redoNext());
  }
  const runWaitingRef = useRef(runWaitingStep);
  runWaitingRef.current = runWaitingStep;
  const stepIsDue = waitingSteps.length > 0 && !undoing && !redoing;
  useEffect(() => {
    if (!stepIsDue) return;
    const timer = setTimeout(() => runWaitingRef.current(), 0);
    return () => clearTimeout(timer);
  }, [stepIsDue, historyBusy, waitingSteps.length]);

  async function addAllMissingShots() {
    if (!operations?.addMissingShots || missingShotAdds.length === 0) return;
    dispatchSave({ type: "start" });
    const result = await settle(
      operations.addMissingShots(session.id, missingShotAdds),
    );
    if ("error" in result) {
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    setPlacement(NO_PLACEMENT);
    setRows(result.points);
    if (result.added > 0) setUndoEmpty(false);
    if (result.failed > 0) {
      dispatchSave({
        type: "failure",
        message: `Added ${result.added}; ${result.failed} could not be added.`,
      });
      return;
    }
    dispatchSave({ type: "success", at: Date.now() });
  }

  /** A plan the console refused before any write: the status bar says why. */
  function refuse(message: string) {
    dispatchSave({ type: "start" });
    dispatchSave({ type: "failure", message });
  }

  /** The revert of a one-shot operation: the row as it was read. */
  const putBackShot =
    (shotId: string, before: LabelShot) => (rows: LabelPoint[]) =>
      replaceShot(rows, shotId, () => before);

  /** The revert of a point delete or restore: its two status columns. */
  const putBackPointStatus = (before: LabelPoint) => (rows: LabelPoint[]) =>
    replacePoint(rows, before.id, (p) => ({
      ...p,
      status: before.status,
      statusBeforeDelete: before.statusBeforeDelete,
    }));

  /** A draft row's id until its insert lands. */
  function nextTempId(prefix: string) {
    pendingIds.current += 1;
    return `${prefix}${pendingIds.current}`;
  }

  /** Seek the film to the point's first live timed stroke, when it has one. */
  function seekToPointStart(point: LabelPoint | undefined) {
    const first = point?.shots.find(
      (shot) => shot.status !== "deleted" && shot.videoTime !== null,
    );
    // Nowhere on the film to go, the point stays open where the video stands:
    // every caller has held it first.
    if (first?.videoTime != null) player.current?.seekTo(first.videoTime);
  }

  /** The ending a stroke operation brings its point: see ending-follow.ts. */
  const followShot = (
    shotId: string,
    change: (rows: LabelPoint[]) => LabelPoint[],
  ) => {
    const owner = pointOfShot(points, shotId);
    return endings.begin(
      owner,
      shotEndingPatch(
        owner,
        owner ? change([owner])[0] : null,
        drawsGhosts(marks),
      ),
      shotId,
    );
  };

  function deleteShot(shotId: string, reason: LabelDeleteReason) {
    const before = findShot(points, shotId);
    if (!before || !operations) return;
    if (placement.shotId === shotId) setPlacement(NO_PLACEMENT);
    const gone = (rows: LabelPoint[]) =>
      replaceShot(rows, shotId, (s) => applyShotDelete(s, reason));
    void runOperation(
      gone,
      () => afterAdd(shotId, () => operations.deleteShot(shotId, reason)),
      (rows) => rows,
      putBackShot(shotId, before),
      followShot(shotId, gone),
    );
  }

  /**
   * `call` once `shotId`'s add has landed (`addsInFlight`), and any strokes on
   * their way back to its point (`restoring`), else at once.
   */
  function afterAdd<R extends object>(
    shotId: string,
    call: () => Promise<R>,
  ): Promise<R | { error: string }> {
    const adding = addsInFlight.current.get(shotId);
    const turn = restoring.current.get(pointOfShot(points, shotId)?.id ?? "");
    // Nothing to wait for: in this same press, so it is kept in its order.
    if (!adding && !turn) return call();
    return (async () => {
      if (adding && !(await adding)) {
        return { error: "That shot was not added." };
      }
      await turn;
      return call();
    })();
  }

  function restoreShot(shotId: string) {
    const before = findShot(points, shotId);
    if (!before || !operations) return;
    const back = (rows: LabelPoint[]) =>
      replaceShot(rows, shotId, applyShotRestore);
    void runOperation(
      back,
      () => afterAdd(shotId, () => operations.restoreShot(shotId)),
      (rows, result) =>
        replaceShot(rows, shotId, (s) => withSavedStatus(s, result.status)),
      putBackShot(shotId, before),
      followShot(shotId, back),
    );
  }

  /** The revert of a many-stroke operation: each row as it was read. */
  const putBackShots =
    (pointId: string, before: readonly LabelShot[]) => (rows: LabelPoint[]) => {
      const byId = new Map(before.map((shot) => [shot.id, shot]));
      return replacePoint(rows, pointId, (p) => ({
        ...p,
        shots: p.shots.map((shot) => byId.get(shot.id) ?? shot),
      }));
    };

  /**
   * The hint line's answers under a rally ball (or second serve) marked out:
   * every live stroke after it removed as hit after the point ended
   * (`deadBallReason` — after a double fault, or after the point),
   * and a removal's tombstones put back — one call each, the point's ending
   * settled in it. The server's rows are the last word over the optimistic
   * ones (`applyShotsRemoved` / `applyShotsRestored`).
   */
  function removeShotsAfter(pointId: string, shotId: string) {
    const point = points.find((p) => p.id === pointId);
    if (!point || !operations) return;
    // A draft point's insert is still in flight: its rows settle by the id
    // the server gives it, which this call could not name.
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return;
    const after = shotsRemovedAfter(point.shots, shotId, drawsGhosts(marks));
    if (after.length === 0) return;
    const ids = new Set(after.map((shot) => shot.id));
    const reason = deadBallReason(
      point.shots.find((shot) => shot.id === shotId)?.stroke,
    );
    if (placement.shotId !== null && ids.has(placement.shotId)) {
      setPlacement(NO_PLACEMENT);
    }
    const removeFrom = (p: LabelPoint): LabelPoint => ({
      ...p,
      shots: p.shots.map((s) =>
        ids.has(s.id) ? applyShotDelete(s, reason) : s,
      ),
    });
    void runOperation(
      (rows) => replacePoint(rows, pointId, removeFrom),
      () => afterAdd(shotId, () => operations.removeShotsAfter(shotId)),
      (rows, result) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          shots: applyShotsRemoved(p.shots, result.removed, reason),
        })),
      putBackShots(pointId, after),
      endings.begin(
        point,
        shotEndingPatch(point, removeFrom(point), drawsGhosts(marks)),
      ),
    );
  }

  /**
   * `after`: the call that brings the strokes back, still saving. They are
   * drawn back with it, and sent once it has landed; `from` is the point as
   * that call leaves it.
   */
  function restoreShots(
    pointId: string,
    shotIds: string[],
    after?: { saved: Promise<boolean>; from: LabelPoint },
  ) {
    const point = after?.from ?? points.find((p) => p.id === pointId);
    if (!point || !operations) return Promise.resolve(null);
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return Promise.resolve(null);
    const before = point.shots.filter(
      (shot) => shot.status === "deleted" && shotIds.includes(shot.id),
    );
    if (before.length === 0) return Promise.resolve(null);
    const ids = new Set(before.map((shot) => shot.id));
    const back = (p: LabelPoint): LabelPoint => ({
      ...p,
      shots: p.shots.map((s) => (ids.has(s.id) ? applyShotRestore(s) : s)),
    });
    return runOperation(
      (rows) => replacePoint(rows, pointId, back),
      async () =>
        after && !(await after.saved)
          ? { error: "The call was not saved, so its shots were left out." }
          : operations.restoreShots([...ids]),
      (rows, result) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          // One a later call has taken again since stays gone.
          shots: applyShotsRestored(
            p.shots,
            result.restored.filter((r) =>
              p.shots.some((s) => s.id === r.id && s.status !== "deleted"),
            ),
          ),
        })),
      putBackShots(pointId, before),
      endings.begin(
        point,
        shotEndingPatch(point, back(point), drawsGhosts(marks)),
      ),
    );
  }

  /**
   * Put a site-removed stroke back: sets `siteRemovalRestoredAt`, and takes
   * the point's ending as the server re-read it off the rally.
   */
  function restoreSiteRemoval(shotId: string) {
    const before = findShot(points, shotId);
    if (!before || !operations) return;
    const at = new Date().toISOString();
    const back = (rows: LabelPoint[]) =>
      replaceShot(rows, shotId, (s) => applySiteRemovalRestore(s, at));
    void runOperation(
      back,
      () => operations.restoreSiteRemoval(shotId),
      (rows, result) =>
        replaceShot(rows, shotId, (s) => ({
          ...s,
          siteRemovalRestoredAt: result.siteRemovalRestoredAt,
        })),
      putBackShot(shotId, before),
      followShot(shotId, back),
    );
    closeGhost(shotId);
  }

  /** Dismiss a suggestion: its key joins the point's `dismissed`. */
  async function dismissSuggestion(
    pointId: string,
    key: string,
  ): Promise<boolean> {
    const before = points.find((point) => point.id === pointId);
    if (!before || !operations) return false;
    if (applyDismiss(before, key) === before) return false;
    // A dismiss on the open point may close its step: the next one lands.
    if (pointId === currentPointId) noteAnswered();
    const saved = await runOperation(
      (rows) => replacePoint(rows, pointId, (p) => applyDismiss(p, key)),
      () => operations.dismissSuggestion(pointId, key),
      // Merged, never replaced: an answer dismisses several keys at once, and
      // a reply that predates the others' writes would wipe their keys from
      // the rows until the next refresh (the question flickering back).
      (rows, result) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          dismissed: [...new Set([...p.dismissed, ...result.dismissed])],
        })),
      // Refused: this key alone comes off; the others' writes stand.
      (rows) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          dismissed: before.dismissed.includes(key)
            ? p.dismissed
            : p.dismissed.filter((k) => k !== key),
        })),
    );
    return saved !== null;
  }

  /**
   * Add a point before or after `anchorPointId`: a draft is drawn at once with
   * every later point renumbered (`applyInsertedPoint`), then replaced by the
   * saved row or withdrawn. The new point is held open and brought into view.
   */
  function insertPoint(
    anchorPointId: string,
    position: InsertPosition = "before",
  ) {
    if (!operations) return;
    const plan = planInsertedPoint(points, anchorPointId, position);
    if ("error" in plan) return refuse(plan.error);
    const newId = keeps ? crypto.randomUUID() : undefined;
    const tempId = newId ?? nextTempId(PENDING_POINT_PREFIX);
    const draft = draftInsertedPoint(plan.write.insert, tempId);
    const inserted = runOperation<{ point: LabelPoint }>(
      (rows) => applyInsertedPoint(rows, draft),
      () => operations.insertPoint(session.id, anchorPointId, position, newId),
      (rows, result) =>
        applyInsertedPoint(withdrawInsertedPoint(rows, tempId), result.point),
      (rows) => withdrawInsertedPoint(rows, tempId),
    );
    openNewPoint(newId, inserted);
  }

  /**
   * Hold a point just made open and bring it into view. `newId` is its id where
   * the console made it: edits to it wait for the row until it is saved, or
   * for no time at all once it is kept (`restoring`).
   */
  function openNewPoint(
    newId: string | undefined,
    made: Promise<{ point: LabelPoint } | null>,
  ) {
    if (newId) {
      restoring.current.set(newId, made);
      void made.finally(() => restoring.current.delete(newId));
    }
    void made.then((result) => {
      if (!result) return;
      const id = newId ?? result.point.id;
      setRestPointId(id);
      holdPoint(id);
      jumpToPointId.current = id;
    });
  }

  /**
   * A planned game shift or pull, optimistic: the moved rows take their new
   * game and server, and a moved point whose players switch takes its flipped
   * winner, ended by and hitters too (`applyShotSwaps`). The action's rows
   * are the last word.
   */
  function runGameShift(
    plan: { writes: GameShiftWrite[]; shots: ShotSwapWrite[] },
    call: () => Promise<LabelGameShiftResult>,
  ) {
    const written = new Set(plan.writes.map((write) => write.id));
    const before = new Map(
      points.filter((p) => written.has(p.id)).map((p) => [p.id, p]),
    );
    const shotsBefore = shotSwapsOf(
      [...before.values()].flatMap((point) => point.shots),
    );
    const revert = (rows: LabelPoint[]) =>
      applyShotSwaps(takeFields(rows, before, GAME_SHIFT_FIELDS), shotsBefore);
    return runOperation(
      (rows) => applyShotSwaps(applyGameShift(rows, plan.writes), plan.shots),
      call,
      (rows, result) =>
        applyShotSwaps(
          applyGameShift(revert(rows), result.writes),
          result.shots,
        ),
      revert,
    ).then((result) => result !== null);
  }

  /**
   * Move the rows left over past a game's end into the next game, and on down
   * the match (`game-shift.ts`).
   */
  function shiftGameOverflow(fromPointId: string, joins?: string) {
    if (!operations) return;
    const plan = planGameShift(
      points,
      adScoring,
      fromPointId,
      matchTiebreakSetNumber,
      startScore,
    );
    if ("error" in plan) return refuse(plan.error);
    return runGameShift(plan, () =>
      operations.shiftGameOverflow(session.id, fromPointId, joins),
    );
  }

  /**
   * "Start a new game here" (`planGameSplit`): the point and the rest of its
   * game become a new game, planned here on the rows as they stand.
   */
  function startGameAt(atPointId: string) {
    if (!operations?.splitGame) return;
    const plan = planGameSplit(points, atPointId);
    if ("error" in plan) return refuse(plan.error);
    const split = operations.splitGame;
    runGameShift(plan, () => split(session.id, atPointId));
  }

  /**
   * A set's tiebreak (`tiebreak-fold.ts`) — at 6–6, or where the entered score
   * puts it: the game after it becomes a tiebreak, the vendor's split games
   * fold into it, and its serve order is set — planned here on the rows as
   * they stand, written by the server.
   */
  function foldTiebreak(setNumber: number) {
    if (!operations?.foldTiebreak) return;
    const fold = tiebreakFolds(
      points,
      adScoring,
      matchTiebreakSetNumber,
      startScore,
      enteredScore(sessionFields.finalScore, session.matchScore),
    ).find((f) => f.setNumber === setNumber);
    if (!fold) {
      return refuse(
        "That set is not level at its tiebreak before an ordinary game, and the entered score does not make it a match tiebreak.",
      );
    }
    const plan = planTiebreakFold(points, fold);
    if ("error" in plan) return refuse(plan.error);
    const fold_ = operations.foldTiebreak;
    runGameShift(plan, () => fold_(session.id, setNumber));
  }

  // The games whose server the labeller picked in the band, by `gameKey`: kept
  // in the browser, so a reload does not overrule them either.
  const [pickedServers, keepPicked] = useKeptKeys(
    `label-picked-servers:${session.id}`,
  );
  function pickGameServer(
    game: LabelGame,
    server: LabelSide,
    rows?: readonly LabelPoint[],
  ) {
    keepPicked([gameKey(game)]);
    if (rows) return setGameServer(game, server, rows);
    // The games after it take their turns from it, in the same write: drawn
    // one step behind, the console's own fixes read a match half switched.
    const folds = tiebreakFolds(
      points,
      adScoring,
      matchTiebreakSetNumber,
      startScore,
      enteredScore(sessionFields.finalScore, session.matchScore),
    );
    return answerServeRepeat(
      pickedServerRun(points, game, server, {
        picked: pickedServers,
        skipPointIds: foldedPointIds(folds),
      }),
    );
  }
  // And the points whose players they switched, so no fix switches them back.
  const [switchedPoints, keepSwitched] = useKeptKeys(
    `label-switched-points:${session.id}`,
  );

  // The console's writes of its own, each on settled rows and each tried once
  // (`useOncePerKey`). Never on a practice copy, which is graded on what its
  // labeller did (but for `endFixes` below, `settlesEnds`), nor on a session labelled without marks; and not after
  // an Undo or Redo until the labeller's next own write, so ⌘Z is never
  // answered by the console putting the same thing back.
  // Nor by someone looking in on a session assigned to another labeller;
  // `endFixes` does run there once they have made a change of their own.
  const settlesEnds =
    editable && liveMarks !== null && (!session.assignedToOther || worked);
  const autoFixes =
    settlesEnds && !session.assignedToOther && session.kind !== "practice";
  const rowsSettled =
    saveStatus.pending === 0 &&
    fieldSaves === 0 &&
    !undoing &&
    !redoing &&
    !statusSaving &&
    !confirm &&
    waitingSteps.length === 0 &&
    !autoHeld;
  // The session whose newest undo step a fix joins: the labeller's edit it
  // follows from, so one ⌘Z takes both back.
  const joins = editIsLast ? session.id : undefined;
  /** Run one of the fixes below, known as the console's own while it saves. */
  async function runFix(run: () => Promise<boolean> | boolean) {
    fixing.current += 1;
    setFixesRunning((n) => n + 1);
    if (!joins) setGestureSteps(1);
    try {
      // One fix is one step, unless it joins the edit it follows from.
      return await (lastWasEdit.current ? run() : asOneStep(async () => run()));
    } finally {
      fixing.current -= 1;
      setFixesRunning((n) => n - 1);
    }
  }

  // A game whose checked points run past its end, or stop short of it
  // (game-auto-shift.ts): the rows move to the game the score says, with the
  // slot's own two operations. First, since a set is counted off its games.
  const gameFix = useMemo(
    () =>
      autoFixes && operations
        ? autoGameFix(points, adScoring, matchTiebreakSetNumber, startScore)
        : null,
    [
      autoFixes,
      operations,
      points,
      adScoring,
      matchTiebreakSetNumber,
      startScore,
    ],
  );
  const gameFixPending = useOncePerKey(
    `${session.id}:game-fix`,
    gameFix ? autoGameFixKey(gameFix) : null,
    rowsSettled,
    // A plan refused here has nothing to send: settled, as far as a retry goes.
    () =>
      runFix(() => {
        if (!gameFix) return true;
        return (
          (gameFix.kind === "shift"
            ? shiftGameOverflow(gameFix.fromPointId, joins)
            : pullGamePoints(gameFix.gameKey, joins)) ?? true
        );
      }),
  );

  // A set that reached its entered score with games still filed under it
  // (set-cut.ts): those games move to the next set, one set a pass, so a cut
  // cascades down the match.
  const cutSetAction = operations?.cutSet;
  const setCutPlan = useMemo(() => {
    if (!autoFixes || !cutSetAction || gameFixPending) return null;
    const entered = enteredScore(sessionFields.finalScore, session.matchScore);
    const renumber = planSetRenumber(points, entered, startScore);
    if ("ok" in renumber) return renumber;
    const plan = planSetCut(
      points,
      adScoring,
      entered,
      matchTiebreakSetNumber,
      startScore,
      scores.games,
    );
    return "error" in plan ? null : plan;
  }, [
    gameFixPending,
    autoFixes,
    cutSetAction,
    points,
    scores,
    adScoring,
    sessionFields.finalScore,
    session.matchScore,
    matchTiebreakSetNumber,
    startScore,
  ]);
  const cutPending = useOncePerKey(
    `${session.id}:set-cut`,
    setCutPlan ? setCutKey(setCutPlan.cut) : null,
    rowsSettled,
    () =>
      runFix(() => {
        if (!setCutPlan || !cutSetAction) return true;
        const { setNumber } = setCutPlan.cut;
        return runGameShift(setCutPlan, () =>
          cutSetAction(session.id, setNumber, joins),
        );
      }),
  );

  // Whole games left the wrong way round (game-end-fix.ts): given back their
  // server and players once the set before them is right, all at once. On a
  // practice copy too: what it undoes is the console's own ripple, never an
  // answer of the labeller's. After the two above, which move games.
  const setGameServersAction = operations?.setGameServers;
  const endFixes = useMemo(() => {
    if (!settlesEnds || !setGameServersAction) return null;
    if (gameFixPending || cutPending) return null;
    if (points.some((p) => p.id.startsWith(PENDING_POINT_PREFIX))) return null;
    const fixes = gameEndFixes({
      points,
      games: scores.games,
      finalScore: sessionFields.finalScore,
      matchScore: session.matchScore,
      videoEndsEarly: sessionFields.videoEndsEarly,
      startScore,
      picked: pickedServers,
      switched: switchedPoints,
    });
    return fixes.length > 0 ? fixes : null;
  }, [
    settlesEnds,
    setGameServersAction,
    gameFixPending,
    cutPending,
    points,
    scores,
    sessionFields.finalScore,
    sessionFields.videoEndsEarly,
    session.matchScore,
    startScore,
    pickedServers,
    switchedPoints,
  ]);
  const endFixPending = useOncePerKey(
    `${session.id}:end-fix`,
    endFixes ? gameEndFixKey(endFixes) : null,
    rowsSettled,
    () =>
      runFix(() =>
        endFixes ? (setGameServers(endFixes, joins) ?? true) : true,
      ),
  );

  // One player serves every point of an ordinary game (game-serve-fix.ts): a
  // game whose rows say otherwise is put right — the game's server given to
  // every point, a point hit the other way round switched as a whole, a serve
  // alone given to the wrong player handed back. After any cut still to run.
  const serveFix = useMemo(() => {
    if (!autoFixes || !operations || cutPending || gameFixPending) return null;
    if (endFixPending) return null;
    if (points.some((p) => p.id.startsWith(PENDING_POINT_PREFIX))) return null;
    return gameServeFix(points);
  }, [
    autoFixes,
    operations,
    cutPending,
    gameFixPending,
    endFixPending,
    points,
  ]);
  const serveFixPending = useOncePerKey(
    `${session.id}:serve-fix`,
    serveFix ? gameServeFixKey(serveFix) : null,
    rowsSettled,
    () => {
      if (!serveFix) return true;
      if (serveFix.kind === "server") {
        const { game, server } = serveFix;
        return runFix(() => setGameServer(game, server, points, joins) ?? true);
      }
      if (serveFix.kind === "switch") {
        // Only where the rows as stored still contradict the server: a
        // second tab that already switched them is not switched back.
        const { pointIds } = serveFix;
        return runFix(
          () =>
            switchPlayersByEnd(pointIds, true, joins)?.then(
              (result) => result !== null,
            ) ?? true,
        );
      }
      const { shotIds, server } = serveFix;
      return runFix(async () => {
        // Every serve, or the fix is not done: one that failed is tried again.
        for (const shotId of shotIds) {
          if (!(await patchShot(shotId, { hitter: server }, { joins }))) {
            return false;
          }
        }
        return true;
      });
    },
  );

  // Servers take turns: a game the labeller has worked on says who serves the
  // one after it, and the console gives the games after it their server
  // (game-serve-order.ts `serveRepeatToSettle`). A server the labeller picked
  // in the band stands, and the games after it follow. After the fixes above,
  // which say where games start and who served each point.
  const orderFix = useMemo(() => {
    if (!autoFixes || !operations || gameFixPending || cutPending) return null;
    if (endFixPending || serveFixPending) return null;
    if (points.some((p) => p.id.startsWith(PENDING_POINT_PREFIX))) return null;
    const folds = tiebreakFolds(
      points,
      adScoring,
      matchTiebreakSetNumber,
      startScore,
      enteredScore(sessionFields.finalScore, session.matchScore),
    );
    return serveRepeatToSettle(
      gameServeRepeats(points, foldedPointIds(folds)),
      points,
      decidedGames(scores.games),
      pickedServers,
    );
  }, [
    autoFixes,
    operations,
    gameFixPending,
    cutPending,
    endFixPending,
    serveFixPending,
    points,
    scores,
    adScoring,
    matchTiebreakSetNumber,
    startScore,
    sessionFields.finalScore,
    session.matchScore,
    pickedServers,
  ]);
  const orderFixPending = useOncePerKey(
    `${session.id}:serve-order`,
    orderFix ? serveRepeatKey(orderFix, points) : null,
    rowsSettled,
    () =>
      runFix(() =>
        orderFix ? (answerServeRepeat(orderFix.run, joins) ?? true) : true,
      ),
  );

  // The serve after a let is the let's own serve again, so a first one after a
  // first serve's let: nothing to ask. (Joining the replay's point says it in
  // that write, point-combine.ts; this is the two already in one point.)
  const letReplayFix = useMemo(() => {
    if (!autoFixes) return null;
    for (const point of points) {
      if (point.status === "deleted" || point.checkedAt !== null) continue;
      const mark = firstServeAfterLet(point, drawsGhosts(marks));
      const shot = point.shots.find((s) => s.id === mark?.params.shotId);
      if (
        mark &&
        // Only as the analysis filed it: a second serve the labeller chose
        // stays theirs.
        shot?.seed?.stroke === "second_serve" &&
        !point.dismissed.includes(hintDismissKey(mark.code))
      ) {
        return mark.params.shotId;
      }
    }
    return null;
  }, [autoFixes, points, marks]);
  const letReplayPending = useOncePerKey(
    `${session.id}:let-replay`,
    letReplayFix,
    rowsSettled,
    () =>
      runFix(
        async () =>
          letReplayFix === null ||
          (await patchShot(letReplayFix, { stroke: "first_serve" }, { joins })),
      ),
  );

  // One of them is about to run: a question it answers would show for as long
  // as the save before it takes, then go. New ones wait for it (`useHeld`).
  // Not after an Undo, when none of them runs.
  const fixComing =
    !autoHeld &&
    (gameFixPending ||
      cutPending ||
      endFixPending ||
      serveFixPending ||
      orderFixPending ||
      letReplayPending);
  // The serve that fix renames is not asked about while it waits its turn.
  const railPoints = useMemo(
    () =>
      letReplayPending && !autoHeld && letReplayFix !== null
        ? points.map((point) =>
            point.shots.some((shot) => shot.id === letReplayFix)
              ? applyDismiss(point, hintDismissKey("first_serve_after_let"))
              : point,
          )
        : points,
    [letReplayPending, autoHeld, letReplayFix, points],
  );

  /**
   * The mirror of `shiftGameOverflow`: a game left unfinished pulls the next
   * game's first rows in until it is decided (`planGamePull`). A plan that says
   * the game is more likely missing a point writes nothing and says so
   * (`GAME_PULL_ADD_POINT`); the slot offers "Add point" for that.
   */
  function pullGamePoints(gameKey: string, joins?: string) {
    if (!operations) return;
    const plan = planGamePull(
      points,
      gameKey,
      adScoring,
      matchTiebreakSetNumber,
      startScore,
    );
    if ("error" in plan) return refuse(plan.error);
    if ("kind" in plan) return refuse(GAME_PULL_ADD_POINT);
    return runGameShift(plan, () =>
      operations.pullGamePoints(session.id, gameKey, joins),
    );
  }

  /**
   * Combine a game with the one above or below it (`planGameCombine`): the
   * lower game's points all join the upper, switching players where a serve
   * contradicts its server. The set's games and the servers below are put
   * right by what already watches the rows — the set join, and the
   * same-server slot.
   */
  function combineGames(gameKey: string, direction: GameCombineDirection) {
    const combine = operations?.combineGames;
    if (!combine) return;
    const plan = planGameCombine(
      points,
      gameKey,
      direction,
      adScoring,
      startScore,
    );
    if ("error" in plan) return refuse(plan.error);
    return runGameShift(plan, () => combine(session.id, gameKey, direction));
  }

  /**
   * Split a point at one of its shots (`point-split.ts`): that shot and every
   * later one move to a draft point right below (`applyPointSplit`). The
   * server answers with both halves' endings as their rows derive them
   * (`settlePointSplit`); then the new point is made current and held.
   */
  function splitPoint(pointId: string, shotId: string) {
    const anchor = points.find((point) => point.id === pointId);
    if (!anchor || !operations) return;
    // A draft point cannot be split until its own insert lands.
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return;
    const plan = planPointSplit(points, pointId, shotId);
    if ("error" in plan) return refuse(plan.error);
    const newId = keeps ? crypto.randomUUID() : undefined;
    const tempId = newId ?? nextTempId(PENDING_POINT_PREFIX);
    const draft = draftSplitPoint(plan.write.insert, tempId);
    // The stroke the split was asked from is not a selection in the new
    // point: left selected, the next key (N for its last ball, say) would
    // go to the new point's first stroke instead of the one it is meant for.
    if (anchor.shots.some((shot) => shot.id === placement.shotId)) {
      setPlacement(NO_PLACEMENT);
    }
    landedShotId.current = null;
    const split = runOperation<PointSplitSaved>(
      (rows) =>
        withReconciledEndings(
          applyPointSplit(rows, pointId, draft, plan.write),
          [pointId, tempId],
          drawsGhosts(marks),
        ),
      // A stroke just added is split at once its row is saved.
      () =>
        afterAdd(shotId, () => operations.splitPoint(pointId, shotId, newId)),
      (rows, result) => settlePointSplit(rows, tempId, result),
      (rows) => withdrawPointSplit(rows, anchor, tempId),
    );
    openNewPoint(newId, split);
  }

  /**
   * Combine a point with its neighbour above or below in the same game
   * (`point-combine.ts`): the later point's shots join the earlier and the
   * later row becomes an empty tombstone. The server answers with the kept
   * point's ending as its joined rows derive it (`settlePointCombine`).
   */
  function combinePoints(
    pointId: string,
    direction: CombineDirection,
    openingServe?: OpeningServeCall,
  ) {
    if (!operations) return;
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return;
    const plan = planPointCombine(points, pointId, direction, openingServe);
    if ("error" in plan) return refuse(plan.error);
    const kept = points.find((point) => point.id === plan.write.keptId);
    const removed = points.find((point) => point.id === plan.write.removedId);
    if (!kept || !removed) return;
    void runOperation<PointCombineSaved>(
      (rows) =>
        withReconciledEndings(
          applyPointCombine(rows, plan.write),
          [plan.write.keptId],
          drawsGhosts(marks),
        ),
      () => operations.combinePoints(pointId, direction, openingServe),
      (rows, result) => settlePointCombine(rows, result),
      (rows) => withdrawPointCombine(rows, kept, removed),
    ).then((saved) => {
      if (!saved) return;
      if (currentPointId === removed.id) setRestPointId(kept.id);
      // A hold on the point combined away moves to the one it joined.
      if (pinnedPointId === removed.id) holdPoint(kept.id);
    });
  }

  /** Switch one point's players by hand (`planPlayerSwitch`). */
  function switchPlayers(pointId: string) {
    const before = points.find((p) => p.id === pointId);
    if (!before || !operations) return;
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return;
    const plan = planPlayerSwitch(before);
    if ("error" in plan) return refuse(plan.error);
    keepSwitched([pointId]);
    const shotsBefore = shotSwapsOf(before.shots);
    return runOperation(
      (rows) =>
        applyShotSwaps(
          replacePoint(rows, pointId, (p) => applyPlayerSwitch(p, plan.write)),
          plan.shots,
        ),
      () => operations.switchPlayers(pointId),
      (rows, result) =>
        applyShotSwaps(
          replacePoint(rows, pointId, (p) => ({
            ...p,
            status: result.status,
            winner: result.winner,
            endedBy: result.endedBy,
          })),
          result.shots,
        ),
      (rows) =>
        applyShotSwaps(
          replacePoint(rows, pointId, (p) => ({
            ...p,
            status: before.status,
            winner: before.winner,
            endedBy: before.endedBy,
          })),
          shotsBefore,
        ),
    );
  }

  /**
   * "Can't see this point" and "Can't see this game" (unseen.ts): the strokes
   * leave, the winners stay and the points are checked. `unseen` false brings
   * the strokes back.
   */
  function setPointsUnseen(pointIds: readonly string[], unseen: boolean) {
    const run = operations?.setPointsUnseen;
    if (!run) return;
    const named = new Set(pointIds);
    const before = points.filter(
      (p) =>
        named.has(p.id) &&
        p.status !== "deleted" &&
        !p.id.startsWith(PENDING_POINT_PREFIX),
    );
    if (before.length === 0) return;
    const after = unseen
      ? planUnseen(before, new Date().toISOString())
      : planSeen(before, drawsGhosts(marks));
    if (before.some((p) => p.shots.some((s) => s.id === placement.shotId))) {
      setPlacement(NO_PLACEMENT);
    }
    const open = before.some((p) => p.id === currentPointId);
    if (open) setFoldedPointId(unseen ? currentPointId : null);
    void runOperation(
      (rows) => applyUndoDiff(rows, after, []),
      () =>
        run(
          session.id,
          before.map((p) => p.id),
          unseen,
        ),
      (rows, result) => applyUndoDiff(rows, result.points, []),
      (rows) => applyUndoDiff(rows, before, []),
    );
  }

  /**
   * "Switch N points" (court-end.ts): "Switch players" on each of a game's
   * points whose strokes sit at the other player's end, as one write and one
   * ⌘Z.
   */
  function switchPlayersByEnd(
    pointIds: readonly string[],
    onlyIfContradicts = false,
    joins?: string,
  ) {
    const run = operations?.switchPlayersByEnd;
    if (!run) return;
    const befores = new Map<string, LabelPoint>();
    const plans = new Map<string, PlayerSwitchWrite>();
    const shots: ShotSwapWrite[] = [];
    for (const id of pointIds) {
      if (id.startsWith(PENDING_POINT_PREFIX)) continue;
      const before = points.find((p) => p.id === id);
      const plan = before ? planPlayerSwitch(before) : null;
      if (!before || !plan || "error" in plan) continue;
      befores.set(id, before);
      plans.set(id, plan.write);
      shots.push(...plan.shots);
    }
    if (plans.size === 0) return;
    // The listed points, back as they were read: the revert, and the settle
    // for any point the server stopped short of.
    const revert = (rows: LabelPoint[], ids: Iterable<string>) => {
      const back = new Map<string, LabelPoint>();
      for (const id of ids) back.set(id, befores.get(id)!);
      return applyShotSwaps(
        takeFields(rows, back, ["status", "winner", "endedBy"]),
        shotSwapsOf([...back.values()].flatMap((p) => p.shots)),
      );
    };
    return runOperation(
      (rows) =>
        applyShotSwaps(
          rows.map((p) => {
            const write = plans.get(p.id);
            return write ? applyPlayerSwitch(p, write) : p;
          }),
          shots,
        ),
      () => run([...plans.keys()], onlyIfContradicts, joins),
      (rows, result) => {
        const saved = new Map(result.points.map((p) => [p.pointId, p]));
        const unsaved = [...plans.keys()].filter((id) => !saved.has(id));
        const settled = applyShotSwaps(
          rows.map((p) => {
            const one = saved.get(p.id);
            if (!one) return p;
            const { status, winner, endedBy } = one;
            return { ...p, status, winner, endedBy };
          }),
          result.shots,
        );
        return unsaved.length > 0 ? revert(settled, unsaved) : settled;
      },
      (rows) => revert(rows, plans.keys()),
    ).then((result) => {
      // Some points were written and the rest refused: say why, after the
      // success runOperation reported for the ones that landed.
      if (result?.stopped) refuse(result.stopped);
      return result;
    });
  }

  /** A write of the session's own fields, on `label_sessions` only. */
  async function updateSessionFields(patch: LabelSessionFieldsPatch) {
    if (!operations) return;
    const before = sessionFields;
    setSessionFields((fields) => applyLabelSessionPatch(fields, patch));
    setFieldSaves((n) => n + 1);
    dispatchSave({ type: "start" });
    const result = await settle(
      operations.updateSessionFields(session.id, patch),
    );
    setFieldSaves((n) => n - 1);
    if (isKept(result)) {
      keptFields.current.push(patch);
      // Off the journal: a fix after it is a step of its own.
      markLastEdit(false);
      dispatchSave({ type: "kept" });
      return;
    }
    if ("error" in result) {
      setSessionFields(before);
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    savedFields.current = applyLabelSessionPatch(
      savedFields.current,
      result.fields,
    );
    setSessionFields((fields) => applyLabelSessionPatch(fields, result.fields));
    dispatchSave({ type: "success", at: Date.now() });
  }

  // Who publishes: a practice copy is submitted whoever presses.
  const publishWrite =
    labeller || practice
      ? operations?.submitSession
      : operations?.completeSession;

  /**
   * "Publish" (after its confirm) and "Reopen": `label_sessions.status`
   * alone. The admin's Publish is `completeSession`, the labeller's
   * `submitSession` (a practice copy's answers `submitted`). A practice copy
   * is submitted whoever presses: a publish always refuses it. Not optimistic —
   * the console flips read-only or editable once the server has said so.
   */
  async function setSessionStatus(action: "publish" | "reopen") {
    const write =
      action === "reopen" ? operations?.reopenSession : publishWrite;
    if (!write || statusSaving) return;
    setStatusSaving(action);
    dispatchSave({ type: "start" });
    const result = await settle(write(session.id));
    setStatusSaving(null);
    // The labeller's submit only: an admin's Publish and Reopen send nothing.
    if (labeller && action === "publish") {
      track(
        "label_session_submitted",
        labelSessionSubmittedProperties(session.id, result),
      );
    }
    if ("error" in result) {
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    if (result.status !== "labelling") setPlacement(NO_PLACEMENT);
    setStatus(result.status);
    dispatchSave({ type: "success", at: Date.now() });
    // A labeller reads only labelling and submitted sessions
    // (`requireLabelReader`): once theirs is published, this page would
    // 404 on a reload, so they go back to their matches.
    if (labeller && result.status === "complete") {
      window.location.replace("/label");
    }
  }

  /**
   * "Publish" (a practice copy's "Submit"): the confirm, listing what is
   * still open, and saying what publishing past any error not yet marked
   * forced or unforced means. One confirm for both audiences.
   */
  function askComplete() {
    // Edits kept here go now, so they are in by the time it is confirmed.
    refusedSinceAsked.current = false;
    void saveNow?.();
    setConfirm({
      kind: "complete-session",
      unmarked: errorsToMark.length,
      warnings: sessionWarnings,
      ...(practice
        ? { audience: "practice" as const }
        : labeller
          ? { audience: "labeller" as const }
          : {}),
    });
  }

  /**
   * Where a step lands (`ReviewStep.target`, review-step.ts), as a flag jump
   * and the auto-advance after an answer both arrive: a focused text field,
   * select or editable region is let go first, so the stroke and spin keys
   * work at once; a coordinate item selects its stroke with the court open
   * on the end it wants placed; a missing stroke arms its add-shot slot —
   * the rail's "Missing shot?" row, or the lone first serve's second serve
   * — with nothing selected and nothing written until the labeller takes
   * the step's "Add the shot"; a step with no target opens the point at its
   * first stroke. An end-of-point question (`step.replay`) plays the
   * last ball and pauses just after it, the court armed on the landing of
   * the ball it asks about throughout, so one click answers; the replay's
   * seek is the only one made (`selectShot`'s is skipped). `still` leaves the
   * film where it is: the point's last data flag was just answered, and it
   * plays out (the user, 2026-12-26).
   */
  function landOnStep(
    point: LabelPoint,
    step: ReviewStep | null,
    still = false,
  ) {
    if (!still) stopReplay();
    landedShotId.current = step?.target.shotId ?? null;
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest?.(JUMP_BLURS_SELECTOR)) active.blur();
    const target = step?.target ?? null;
    const film =
      step?.replay && liveMarks && !still
        ? replayWindow(point, step.replay, points, drawsGhosts(liveMarks))
        : null;
    if (target?.slot) {
      setArmedSlot({ pointId: point.id, afterShotId: target.slot.afterShotId });
      setPlacement(NO_PLACEMENT);
      const after = findShot(points, target.slot.afterShotId);
      if (!still && after?.videoTime != null) {
        player.current?.seekTo(after.videoTime);
      }
    } else if (target?.shotId && target.place) {
      selectShot(target.shotId, target.place, {
        seek: film === null && !still,
        review: true,
      });
    } else if (target?.shotId) {
      // Nothing to place (a winner pick, the game order): the film goes to
      // the stroke and the court stays as it is — selecting it would arm
      // the court for a click the question does not want.
      setArmedSlot(null);
      setPlacement(NO_PLACEMENT);
      const shot = findShot(points, target.shotId);
      if (!still && film === null && shot?.videoTime != null) {
        player.current?.seekTo(shot.videoTime);
      }
    } else {
      // A step about no stroke (a winner pick with nothing to play back, the
      // game order): the stroke the last answer placed must not stay selected,
      // or the block would keep asking where it was hit.
      setArmedSlot(null);
      setPlacement(NO_PLACEMENT);
      if (!still && film === null) seekToPointStart(point);
    }
    if (film) playFilmWindow(film);
  }

  /**
   * A stretch of film played once, as a landing's replay. `here`: the film is
   * at its start already, and plays on with no seek.
   */
  function playFilmWindow(film: ReplayWindow, here = false) {
    if (!player.current) return;
    const handle = player.current;
    replay.current = runReplay(film, {
      seekTo: (at) => {
        if (!here) handle.seekTo(at);
      },
      play: () => handle.play(),
      pause: () => handle.pause(),
      clock,
    });
  }

  /**
   * "Find the gap": navigation only. The mismatching set's first point (or,
   * with none, the last labelled point) is made current, the rail held and the
   * video seeks to it; the row is then brought to the rail's top
   * (`jumpToPointId`).
   *
   * `arm` is a flag jump's (`stepToFlag`, the header's flag rows): the point
   * also opens unfolded, and on a console that may write it lands on the
   * point's review step (`reviewStep`, through `landOnStep`) — the labeller
   * clicks the court or an answer once and the console moves on. With no
   * step the point opens as it would otherwise. Nothing else sets `arm` — a
   * row opened by a click or "Find the gap" leaves the court and focus as
   * they were. A point's flags are asked down the rally, amber and grey alike
   * (the user, 2026-12-26).
   */
  const jumpToPointId = useRef<string | null>(null);
  /** What the next commit brings into view: a question, or a shot's row. */
  const jumpToRow = useRef<string | null>(null);
  const jumpToRowTimer = useRef<number | undefined>(undefined);
  function findGap(
    pointId: string | null,
    { arm = false }: { arm?: boolean } = {},
  ) {
    const live = points.filter((point) => point.status !== "deleted");
    const target = pointId ?? live[live.length - 1]?.id ?? null;
    if (target === null) return;
    const point = live.find((p) => p.id === target);
    stopReplay();
    setArmedSlot(null);
    setPlacement(NO_PLACEMENT);
    setRestPointId(target);
    holdPoint(target);
    if (arm) setFoldedPointId(null);
    pendingAdvance.current = null;
    pendingFix.current = null;
    // A flag jump enters review mode; any other way here leaves it.
    setReviewMode(Boolean(arm && editable && point && liveMarks));
    // Read as the panel will read it: an open point's queue still applies.
    const queued =
      reviewQueue?.pointId === target ? reviewQueue.keep : undefined;
    if (arm && editable && point && liveMarks) {
      landOnStep(
        point,
        reviewStep(
          point,
          liveMarks,
          points,
          names,
          drawsGhosts(liveMarks),
          queued,
        ),
      );
    } else {
      seekToPointStart(point);
    }
    jumpToPointId.current = target;
  }
  // The follow scroll moves nothing while held, so this jump is made here once
  // the hold has rendered the row: its top `REFOLLOW_JUMP_INSET_PX` under the
  // rail's. A ref, not state: the request is consumed by the commit after the
  // hold and must not render anything itself.
  useEffect(() => {
    const pointId = jumpToPointId.current;
    if (pointId === null) return;
    jumpToPointId.current = null;
    const scroller = scrollerRef.current;
    const row = scroller?.querySelector<HTMLElement>(
      `[data-point-id="${pointId}"]`,
    );
    if (!scroller || !row) return;
    const box = scroller.getBoundingClientRect();
    const top = followScrollTarget(
      "jump",
      row.getBoundingClientRect(),
      {
        top: box.top,
        bottom: box.bottom,
        scrollTop: scroller.scrollTop,
        maxScrollTop: scroller.scrollHeight - scroller.clientHeight,
      },
      REFOLLOW_JUMP_INSET_PX,
    );
    if (top !== null) {
      scroller.scrollTo({
        top,
        behavior: reducedMotionNow() ? "auto" : "smooth",
      });
    }
  });
  // An error's question sits under its rally's last stroke, so a long rally
  // puts it off the bottom of the rail, as it does the shot an Undo goes to. Once the well has unfolded (until then
  // the list is too short to scroll there), the rail moves just enough to show
  // the question, with its point's row too where both fit. A ref, as above.
  useEffect(() => {
    const target = jumpToRow.current;
    if (target === null) return;
    jumpToRow.current = null;
    window.clearTimeout(jumpToRowTimer.current);
    jumpToRowTimer.current = window.setTimeout(() => {
      const scroller = scrollerRef.current;
      const question = scroller?.querySelector(target);
      if (!scroller || !question) return;
      const box = scroller.getBoundingClientRect();
      const asked = question.getBoundingClientRect();
      const row = scroller.querySelector("[data-row=point][data-open]");
      const span = followKeepSpan(
        { top: asked.top, bottom: asked.bottom + ERROR_QUESTION_ROOM_PX },
        row?.getBoundingClientRect() ?? null,
        box.height,
      );
      const top = span
        ? followScrollTarget("keep", span, {
            top: box.top,
            bottom: box.bottom,
            scrollTop: scroller.scrollTop,
            maxScrollTop: scroller.scrollHeight - scroller.clientHeight,
          })
        : null;
      if (top !== null) {
        scroller.scrollTo({
          top,
          behavior: reducedMotionNow() ? "auto" : "smooth",
        });
      }
    }, WELL_UNFOLD_MS);
  });
  useEffect(() => () => window.clearTimeout(jumpToRowTimer.current), []);

  function deletePoint(pointId: string) {
    const before = points.find((point) => point.id === pointId);
    if (!before || !operations) return;
    if (before.shots.some((shot) => shot.id === placement.shotId)) {
      setPlacement(NO_PLACEMENT);
    }
    void runOperation(
      (rows) => replacePoint(rows, pointId, applyPointDelete),
      () => operations.deletePoint(pointId),
      (rows) => rows,
      putBackPointStatus(before),
    );
  }

  function restorePoint(pointId: string) {
    const before = points.find((point) => point.id === pointId);
    if (!before || !operations) return;
    // A combined point's tombstone offers no Undo; the plan refuses it too.
    if (isCombinedTombstone(before)) return;
    void runOperation(
      (rows) => replacePoint(rows, pointId, applyPointRestore),
      () => operations.restorePoint(pointId),
      (rows, result) =>
        replacePoint(rows, pointId, (p) => ({ ...p, status: result.status })),
      putBackPointStatus(before),
    );
  }

  /**
   * A stroke added after `afterShotId` (or at the end), drawn and selected for
   * placement at once: the console makes its id and the add writes the row
   * under it, so it is edited straight away and each edit waits for the row
   * (`addsInFlight`). `follow` is what a review answer knows of it beyond the
   * add's plan (a second serve, by the server): written once it has saved,
   * those fields the add did not already give it.
   */
  function addShot(
    pointId: string,
    afterShotId: string | null,
    follow?: LabelShotPatch,
  ) {
    const point = points.find((p) => p.id === pointId);
    if (!point || !operations) return;
    // A draft point cannot take a stroke until its own insert lands.
    if (pointId.startsWith(PENDING_POINT_PREFIX)) return;
    // Read only for a stroke added first in a rally with no times of its own.
    const filmTime =
      afterShotId === ADD_SHOT_AT_START ? (clock.get() ?? null) : null;
    const plan = planAddedShot(point, afterShotId, filmTime);
    if ("error" in plan) return refuse(plan.error);
    const id = crypto.randomUUID();
    const draft: LabelShot = {
      id,
      labelPointId: pointId,
      eventId: null,
      afterEventId: plan.write.after_event_id,
      status: "added",
      statusBeforeDelete: null,
      deleteReason: null,
      hitter: plan.write.hitter,
      stroke: null,
      result: null,
      resultCalled: false,
      spin: null,
      contactX: null,
      contactY: null,
      landingX: null,
      landingY: null,
      videoTime: plan.write.video_time,
      unclear: [],
      tags: [],
      siteRemoval: null,
      siteRemovalRestoredAt: null,
      seed: null,
    };
    // The new stroke is the one a court click places next, from now: its id
    // is the row's own.
    setPlacement(
      placementOf(insertShot(points, pointId, draft), id, drawsGhosts(marks)),
    );
    const added = runOperation<{
      shot: LabelShot;
      point?: LabelPointEndingSynced;
    }>(
      (rows) => insertShot(rows, pointId, draft),
      // Once every add already in flight has saved: the server places this
      // one among the saved rows — after a stroke just added, or after the
      // rally's last.
      () => {
        const send = () =>
          operations.addShot(pointId, afterShotId, filmTime, id);
        const waits = [
          restoring.current.get(pointId),
          ...addsInFlight.current.values(),
        ].filter((wait) => wait !== undefined);
        return waits.length > 0 ? Promise.all(waits).then(send) : send();
      },
      // The row as the labeller has edited it since stands; the saved one
      // only fills in a row that is not there.
      (rows, result) =>
        rows.some((p) => p.shots.some((shot) => shot.id === id))
          ? rows
          : insertShot(rows, pointId, result.shot),
      (rows) => removeShot(rows, id),
      endings.begin(
        point,
        shotEndingPatch(
          point,
          insertShot([point], pointId, draft)[0],
          drawsGhosts(marks),
        ),
      ),
    );
    addsInFlight.current.set(
      id,
      added.then((result) => result !== null),
    );
    void added.then((result) => {
      addsInFlight.current.delete(id);
      if (!result) {
        setPlacement((current) =>
          current.shotId === id ? NO_PLACEMENT : current,
        );
        return;
      }
      const shot = isKept(result) ? draft : result.shot;
      const rows = insertShot(points, pointId, shot);
      const values = labelShotValues(shot);
      const rest = Object.fromEntries(
        Object.entries(follow ?? {}).filter(
          ([key, value]) => values[key as keyof typeof values] !== value,
        ),
      ) as LabelShotPatch;
      if (Object.keys(rest).length > 0) {
        void writeShot(rows, id, rest);
      }
    });
  }

  /**
   * A move is written at once, the players switching where someone else
   * serves the destination: Undo is one key away (the user, 2026-12-24).
   */
  function requestMove(pointId: string, to: LabelGame) {
    const point = points.find((p) => p.id === pointId);
    if (!point || !operations) return;
    const server = destinationServerIn(points, pointId, to);
    void movePoint(
      pointId,
      to,
      server !== null && moveNeedsServerSwitch(point, server),
    );
  }

  /**
   * Move one point (`planPointMove`): game, server and, if needed, players.
   */
  async function movePoint(
    pointId: string,
    to: LabelGame,
    switchServer: boolean,
  ): Promise<void> {
    const before = points.find((p) => p.id === pointId);
    if (!before || !operations) return;
    const plan = planPointMove(
      before,
      to,
      destinationServerIn(points, pointId, to),
      switchServer,
    );
    if ("error" in plan) {
      refuse(plan.error);
      return;
    }
    await runOperation(
      (rows) => pointMoved(rows, pointId, plan),
      () => operations.movePoint(pointId, to, switchServer),
      (rows, result) => pointMoveSettled(rows, pointId, result),
      (rows) => pointMovePutBack(rows, before),
    );
  }

  /**
   * A game's header dragged to a new start (`game-boundary.ts`): the points
   * it passed move into the neighbouring game at once, their players switching
   * with their server.
   */
  function requestMoveBoundary(game: LabelGame, beforePointId: string) {
    if (!operations) return;
    const plan = planGameBoundary(points, game, beforePointId);
    if ("error" in plan) return refuse(plan.error);
    const { to, pointIds, lockPointId, unlockPointIds } = plan.write;
    if (pointIds.length === 0) return;
    void asOneStep(() =>
      moveBoundary(to, pointIds, { lockPointId, unlockPointIds }),
    );
  }

  /**
   * The run's moves. Every point takes its new game at once — one at a time
   * would leave a game a point short between two writes, and the slots that
   * read the score would ask about a state the run is only passing through.
   * The server takes the whole run in one write (`movePoints`), with the
   * dragged game's lock (`lock`, game-boundary.ts) in the same transaction,
   * and a refusal puts every point back.
   * A tiebreak on either side of the boundary then has its serve order put
   * right.
   */
  async function moveBoundary(
    to: LabelGame,
    pointIds: readonly string[],
    lock: GameBoundaryLock | null = null,
  ) {
    if (!operations) return;
    if (pointIds.some((id) => id.startsWith(PENDING_POINT_PREFIX))) {
      return refuse("Wait for the new point to save, then move it.");
    }
    // The lock as the write lands it: the new first point takes it, the
    // game's other points let go. Rows the moves do not touch are set here
    // and, on a refusal, put back as they were.
    const lockWas = new Map<string, boolean>();
    const lockIds = lock ? [lock.lockPointId, ...lock.unlockPointIds] : [];
    for (const id of lockIds) {
      const row = points.find((p) => p.id === id);
      if (row) lockWas.set(id, row.gameStartLocked);
    }
    const setLocks = (
      current: LabelPoint[],
      lockedOf: (id: string) => boolean,
    ) =>
      lockWas.size === 0
        ? current
        : current.map((p) =>
            lockWas.has(p.id) ? { ...p, gameStartLocked: lockedOf(p.id) } : p,
          );
    const lockApplied = (current: LabelPoint[]) =>
      setLocks(current, (id) => id === lock?.lockPointId);
    const lockPutBack = (current: LabelPoint[]) =>
      setLocks(current, (id) => lockWas.get(id) ?? false);
    let rows: LabelPoint[] = points;
    const steps: {
      before: LabelPoint;
      plan: Extract<PlannedPointMove, { ok: true }>;
    }[] = [];
    for (const id of pointIds) {
      const before = rows.find((p) => p.id === id);
      if (!before) return;
      const plan = planPointMove(
        before,
        to,
        destinationServerIn(rows, id, to),
        true,
      );
      if ("error" in plan) return refuse(plan.error);
      steps.push({ before, plan });
      rows = pointMoved(rows, id, plan);
    }
    type Step = (typeof steps)[number];
    const moved = (current: LabelPoint[], { before, plan }: Step) =>
      pointMoved(current, before.id, plan);
    const putBack = (current: LabelPoint[], { before }: Step) =>
      pointMovePutBack(current, before);
    rows = lockApplied(rows);
    setPoints((current) => lockApplied(steps.reduce(moved, current)));
    noteEdit(expanded?.id);
    dispatchSave({ type: "start" });
    if (operations.movePoints) {
      // One write for the whole run: it lands whole or not at all.
      const result = await settle(
        operations.movePoints(
          steps.map(({ before }) => before.id),
          to,
          true,
          lock ?? undefined,
        ),
      );
      if ("error" in result) {
        setPoints((current) => lockPutBack(steps.reduce(putBack, current)));
        dispatchSave({ type: "failure", message: result.error });
        return;
      }
      if (!isKept(result)) {
        setPoints((current) =>
          result.moves.reduce(
            (rows, { id, ...move }) => pointMoveSettled(rows, id, move),
            current,
          ),
        );
      }
    } else {
      // One move at a time writes no lock: the fallback has no transaction
      // to carry it in, so the rows read as they were.
      setPoints(lockPutBack);
      for (const [i, { before }] of steps.entries()) {
        const result = await settle(operations.movePoint(before.id, to, true));
        if ("error" in result) {
          setPoints((current) => steps.slice(i).reduce(putBack, current));
          dispatchSave({ type: "failure", message: result.error });
          return;
        }
        setPoints((current) => pointMoveSettled(current, before.id, result));
      }
    }
    dispatchSave(
      keeps ? { type: "kept" } : { type: "success", at: Date.now() },
    );
    // A tiebreak that gained or lost points has every turn behind them
    // shifted, and a move gives each point the game's one server: its order
    // is put right in the same gesture (`fixTiebreakServe`, which does
    // nothing for an ordinary game or a tiebreak still in order).
    const source = steps[0]?.before;
    const games: LabelGame[] = [to];
    if (source && source.setNumber !== null && source.gameNumber !== null) {
      games.push({
        setNumber: source.setNumber,
        gameNumber: source.gameNumber,
      });
    }
    let fixed = 0;
    for (const game of games) fixed += await fixTiebreakServe(game, rows);
    if (!keeps) {
      setGestureSteps(fixed + (operations.movePoints ? 1 : steps.length));
    }
  }

  /**
   * A whole game's server or type; the action's rows are the last word. A
   * point whose players switch with the new server takes its flipped winner,
   * ended by and hitters too (`applyShotSwaps`), as a move does.
   */
  function runGameOperation(
    plan: PlannedGameWrites,
    call: () => Promise<LabelGameWriteResult>,
    rows: readonly LabelPoint[] = points,
  ) {
    if ("error" in plan) return refuse(plan.error);
    const written = new Set(plan.writes.map((write) => write.id));
    const before = new Map(
      rows.filter((p) => written.has(p.id)).map((p) => [p.id, p]),
    );
    const shotsBefore = shotSwapsOf(
      [...before.values()].flatMap((point) => point.shots),
    );
    return runOperation(
      (rows) => applyShotSwaps(applyGameWrites(rows, plan.writes), plan.shots),
      call,
      (rows, result) => {
        const saved = new Map(result.points.map((p) => [p.id, p]));
        // Points the write stopped short of go back as they were read.
        const unsaved = new Map(
          [...before].filter(([pointId]) => !saved.has(pointId)),
        );
        const kept =
          unsaved.size === 0
            ? rows
            : applyShotSwaps(
                takeFields(rows, unsaved, GAME_WRITE_FIELDS),
                shotSwapsOf([...unsaved.values()].flatMap((p) => p.shots)),
              );
        return applyShotSwaps(
          takeFields(kept, saved, GAME_WRITE_FIELDS),
          result.shots,
        );
      },
      (rows) =>
        applyShotSwaps(
          takeFields(rows, before, GAME_WRITE_FIELDS),
          shotsBefore,
        ),
    ).then((result) => result !== null);
  }

  /** `rows`: the rows to plan from, when an edit has only just landed on them. */
  function setGameServer(
    game: LabelGame,
    server: LabelSide,
    rows: readonly LabelPoint[] = points,
    joins?: string,
  ) {
    if (!operations) return;
    return runGameOperation(
      planGameServer(rows, game, server),
      () => operations.setGameServer(session.id, game, server, joins),
      rows,
    );
  }

  /** Several games given their servers as one write, one ⌘Z (game-end-fix.ts). */
  function setGameServers(fixes: GameEndFix[], joins?: string) {
    const run = operations?.setGameServers;
    if (!run) return;
    const writes: GamePointWrite[] = [];
    const shots: ShotSwapWrite[] = [];
    for (const { game, server } of fixes) {
      const plan = planGameServer(points, game, server, { restore: true });
      if ("error" in plan) continue;
      writes.push(...plan.writes);
      shots.push(...plan.shots);
    }
    let stopped: string | null = null;
    return runGameOperation({ ok: true, writes, shots }, async () => {
      const result = await run(session.id, fixes, joins);
      if (!("error" in result)) stopped = result.stopped ?? null;
      return result;
    })?.then((saved) => {
      // Some games were written and the rest refused: say why, after the
      // success reported for the ones that landed.
      if (stopped !== null) refuse(stopped);
      return saved && stopped === null;
    });
  }

  /** One answer to "Same server two games in a row", its whole run at once. */
  function answerServeRepeat(run: GameEndFix[], joins?: string) {
    if (run.length > 1 && operations?.setGameServers)
      return setGameServers(run, joins);
    return setGameServer(run[0].game, run[0].server, points, joins);
  }

  /**
   * The labeller's shot edit, written at once. A serve given to the other
   * player takes what follows from it (`planServeHitterFollow`): the point's
   * other rows, and the game's server.
   */
  function requestPatchShot(shotId: string, edit: LabelShotPatch) {
    // A stroke made a serve after the point's first takes that server.
    const owner = pointOfShot(points, shotId);
    const patch = owner
      ? withServeHitter(owner, shotId, edit, drawsGhosts(marks))
      : edit;
    // A stroke whose add is still in flight: the server would switch the
    // saved rows and not it, so its edit goes alone.
    if (
      operations &&
      !addsInFlight.current.has(shotId) &&
      "hitter" in patch &&
      Object.keys(patch).length === 1
    ) {
      const follow = planServeHitterFollow(
        points,
        shotId,
        patch.hitter ?? null,
      );
      const point = follow && points.find((p) => p.id === follow.pointId);
      if (follow && point && !point.id.startsWith(PENDING_POINT_PREFIX)) {
        void asOneStep(() => followServeHitter(shotId, follow));
        return;
      }
    }
    // A serve marked a let and played again in the next point: the let and the
    // combine are one write, and one undo (let-replay.ts).
    if (
      patch.result === "let" &&
      owner &&
      operations &&
      !addsInFlight.current.has(shotId)
    ) {
      const replay = letReplayPoint(points, shotId, marks?.serveSides ?? {});
      if (
        replay &&
        ![owner, replay].some((p) => p.id.startsWith(PENDING_POINT_PREFIX))
      ) {
        combinePoints(owner.id, "below", "let");
        return;
      }
    }
    void patchShot(shotId, patch);
  }

  /**
   * "Fix serve order" on a tiebreak (`tiebreak-serve.ts`): a point the order
   * already serves right but whose strokes are the other player's switches
   * players, one write each; then the game's server from the order's first
   * server, planned over the rows with those switches on them.
   * Answers how many of those writes landed, for one Undo (`gestureSteps`).
   */
  async function fixTiebreakServe(
    game: LabelGame,
    from: readonly LabelPoint[] = points,
  ): Promise<number> {
    const order = tiebreakServeOrders(from).find(
      (o) =>
        o.game.setNumber === game.setNumber &&
        o.game.gameNumber === game.gameNumber,
    );
    if (!order || !operations) return 0;
    let written = 0;
    let rows: LabelPoint[] = [...from];
    for (const off of order.off.filter(servedRightHitWrong)) {
      const point = rows.find((p) => p.id === off.pointId);
      const plan = point ? planPlayerSwitch(point) : null;
      if (!plan || "error" in plan) continue;
      if (!(await switchPlayers(off.pointId))) return written;
      written += 1;
      rows = applyShotSwaps(
        replacePoint(rows, off.pointId, (p) =>
          applyPlayerSwitch(p, plan.write),
        ),
        plan.shots,
      );
    }
    if (
      serversOffOrder(order) &&
      (await setGameServer(game, order.first, rows))
    ) {
      written += 1;
    }
    return written;
  }

  /** What a serve changing hands takes with it, by the operation its plan names. */
  async function followServeHitter(shotId: string, follow: ServeHitterFollow) {
    if (follow.run === "switch-point") return switchPlayers(follow.pointId);
    if (!follow.game) return;
    const { game, first } = follow.game;
    if (follow.run === "game-server") return pickGameServer(game, first);
    // Only the serve was wrong on this point: its own edit first, then the
    // game's server planned over the rows with that edit on them.
    const saved = await writeShot(points, shotId, { hitter: follow.hitter });
    if (!saved) return;
    const served = await pickGameServer(
      game,
      first,
      points.map((p) => (p.id === saved.id ? saved : p)),
    );
    if (served && !keeps) setGestureSteps(2);
  }

  function setGameType(game: LabelGame, type: LabelGameType) {
    if (!operations) return;
    runGameOperation(planGameType(points, game, type), () =>
      operations.setGameType(session.id, game, type),
    );
  }

  /**
   * Check or uncheck a point — ⌘ Enter, the row's tick and "Looks right" all
   * come here. A check takes the rows as true: the open questions a check
   * alone leaves standing are answered first (`acceptAsIs`), the strokes'
   * ending saved before the tick, and no tick if that save fails. Its grey
   * questions stay open (`TICK_KEEPS_DATA_FROM`, marks-state.ts).
   */
  function setChecked(pointId: string, value: boolean) {
    // One press, so one Undo: what it answers goes with the tick.
    return asOneStep(() => check(pointId, value));
  }

  /**
   * A point's own tick, clicked. On the open point it goes on as ⌘ Enter does:
   * most labellers check by mouse, and had to find the next point themselves.
   * Any other row's tick, and taking one back, leaves them where they are.
   */
  function tickPoint(pointId: string, value: boolean) {
    if (value && !confirm && pointId === expanded?.id) {
      toggleOpenPointCheck.current();
    } else void setChecked(pointId, value);
  }

  async function check(pointId: string, value: boolean) {
    const point = points.find((p) => p.id === pointId);
    if (value && point && marks) {
      const { patch, dismiss } = acceptAsIs(point, marks);
      for (const key of dismiss) void dismissSuggestion(pointId, key);
      if (patch && !(await patchPoint(pointId, patch))) return;
    }
    writeChecked(pointId, value);
  }

  function writeChecked(pointId: string, value: boolean) {
    const before = points.find((p) => p.id === pointId);
    if (!before || !operations || before.status === "deleted") return;
    // Only the open point's tick folds or unfolds it: ticking another row
    // leaves a point folded by its own tick as it is.
    if (pointId === currentPointId) setFoldedPointId(value ? pointId : null);
    void runOperation(
      (rows) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          checkedAt: value ? new Date().toISOString() : null,
        })),
      () => operations.setChecked(pointId, value),
      (rows, result) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          checkedAt: result.checkedAt,
        })),
      (rows) =>
        replacePoint(rows, pointId, (p) => ({
          ...p,
          checkedAt: before.checkedAt,
        })),
    );
  }

  /** Back to the seed. */
  function resetShot(shotId: string): Promise<unknown> {
    const before = findShot(points, shotId);
    if (!before || !operations) return Promise.resolve(null);
    // A reset can move the stroke's time, so it re-sorts like a time edit.
    // A reset point is asked again: its check goes, as the server clears it
    // (reset-session.ts), and comes back if the reset fails.
    const checkedBefore = pointOfShot(points, shotId)?.checkedAt ?? null;
    return runOperation(
      (rows) =>
        setCheckedOfShot(
          updateShot(rows, shotId, true, applyShotReset),
          shotId,
          null,
        ),
      () => afterAdd(shotId, () => operations.resetShot(shotId)),
      (rows, result) =>
        replaceShot(rows, shotId, (s) => withSavedStatus(s, result.status)),
      (rows) =>
        setCheckedOfShot(
          updateShot(rows, shotId, true, () => before),
          shotId,
          checkedBefore,
        ),
      followShot(shotId, (rows) =>
        updateShot(rows, shotId, true, applyShotReset),
      ),
    );
  }

  /**
   * The whole point back to what the vendor gave (`pointResetScope`): one
   * server call, one Undo step. The server answers the point whole, and it
   * replaces the console's row.
   */
  async function resetPoint(pointId: string) {
    const before = points.find((p) => p.id === pointId);
    if (!before || !operations) return;
    if (!pointResetScope(before, sharesVendorRally(before, points))) return;
    if (before.shots.some((shot) => shot.id === placement.shotId)) {
      setPlacement(NO_PLACEMENT);
    }
    if (keeps) {
      const shares = sharesVendorRally(before, points);
      const reset = applyWholeReset(before, shares);
      void runOperation<{ point: LabelPoint }>(
        (rows) => replacePoint(rows, pointId, () => reset),
        () => operations.resetPoint(pointId, session.id),
        (rows, result) => replacePoint(rows, pointId, () => result.point),
        (rows) => replacePoint(rows, pointId, () => before),
        // A split half keeps its own fields, and its ending follows its rows.
        endings.begin(
          before,
          canResetPoint(before) && !shares
            ? null
            : shotEndingPatch(before, reset, drawsGhosts(marks)),
        ),
      );
      return;
    }
    noteEdit(pointId);
    dispatchSave({ type: "start" });
    const result = await settle(operations.resetPoint(pointId, session.id));
    // Refused part-way, the server still answers the point as the writes
    // that landed left it: draw that, not the rows from before.
    // Whatever landed is one Undo step.
    if ("point" in result && result.point) {
      const after = result.point;
      setPoints((rows) => replacePoint(rows, pointId, () => after));
      setUndoEmpty(false);
    }
    if ("error" in result) {
      dispatchSave({ type: "failure", message: result.error });
      return;
    }
    dispatchSave({ type: "success", at: Date.now() });
  }

  const toggleGhost = useMemo(() => toggleIn(setOpenGhosts), []);
  const closeGhost = removeFrom(setOpenGhosts);

  function confirmed(question: LabelConfirm) {
    setConfirm(null);
    switch (question.kind) {
      case "complete-session":
        // An edit made while the confirm was open would be refused.
        // One kept here goes first, with the status write (`saveNow`).
        if (savingNow) {
          return refuse(
            practice
              ? "Wait for your changes to save, then submit it."
              : "Wait for your changes to save, then publish it.",
          );
        }
        if (refusedSinceAsked.current) return refuse(HELD_LEFT_OUT);
        void setSessionStatus("publish");
        return;
      case "reopen-session":
        void setSessionStatus("reopen");
        return;
    }
  }

  const operable = editable && operations !== undefined;

  /** A confirm's second way out: "Mark errors". */
  function confirmAlternative(question: LabelConfirm) {
    setConfirm(null);
    if (question.kind === "complete-session") startMarkingErrors();
  }

  // The rail's rows are memoised, so every callback they receive keeps one
  // identity for the console's life (`useLatestHandlers`) and runs whatever
  // this render defined.
  const rowOperations = useLatestHandlers<LabelRowOperations>({
    // At once, with no question: Undo is one key away. The reason
    // `label_shots` wants is what the strokes before it say, else "other".
    onAskDeleteShot: (shotId) => {
      const shots = pointOfShot(points, shotId)?.shots ?? [];
      deleteShot(
        shotId,
        suggestedDeleteReason(shots, shotId, drawsGhosts(marks)) ?? "other",
      );
    },
    onAskDeletePoint: deletePoint,
    onRestoreShot: restoreShot,
    onRestorePoint: restorePoint,
    onRestoreSiteRemoval: restoreSiteRemoval,
    onDismissSuggestion: dismissSuggestion,
    onInsertPoint: insertPoint,
    onShiftGameOverflow: (pointId: string) => shiftGameOverflow(pointId),
    onStartGame: operations?.splitGame ? startGameAt : undefined,
    onFoldTiebreak: foldTiebreak,
    onSplitPoint: splitPoint,
    onCombinePoints: combinePoints,
    onSwitchPlayers: switchPlayers,
    onSetUnseen: operations?.setPointsUnseen ? setPointsUnseen : undefined,
    onMovePoint: requestMove,
    onSetChecked: tickPoint,
    onAddShot: addShot,
    onAskResetShot: resetShot,
    onAskResetPoint: (pointId) => {
      const point = points.find((p) => p.id === pointId);
      const scope = point
        ? pointResetScope(point, sharesVendorRally(point, points))
        : null;
      if (scope) void resetPoint(pointId);
    },
  });
  const railHandlers = useLatestHandlers({
    togglePoint,
    selectShot,
    holdOnEditorFocus,
    patchPoint,
    patchShot: (shotId: string, patch: LabelShotPatch) => {
      const spin = Object.keys(patch).length === 1 ? patch.spin : null;
      // A pick from the row's menus. Not the keys: C, H, S and V pressed again
      // change the same shot again, so they stay on it.
      if (!spin) noteFix(shotId);
      requestPatchShot(shotId, patch);
      // Once the menu has closed and given its cell the focus back.
      if (spin) setTimeout(() => spinSet.current(shotId, spin));
    },
    // A review answer's own shot write: awaited, so the ending it leads to
    // is written after it.
    saveShot: patchShot,
    addShot,
    removeShotsAfter,
    restoreShots,
    setGameServer: pickGameServer,
    answerServeRepeat: (run: GameEndFix[]) => answerServeRepeat(run),
    moveGameBoundary: requestMoveBoundary,
    fixTiebreakServe: async (game: LabelGame) => {
      const steps = await asOneStep(() => fixTiebreakServe(game));
      if (!keeps) setGestureSteps(Math.max(1, steps));
    },
    switchPlayersByEnd: (pointIds: readonly string[]) => {
      keepSwitched(pointIds);
      return switchPlayersByEnd(pointIds);
    },
    setGameType,
    goToFlag: (pointId: string, list: FlagList = "score") => {
      lastFlagPointId.current = pointId;
      flagWalk.current = list;
      findGap(pointId, { arm: true });
    },
    pullGamePoints: (key: string) => pullGamePoints(key),
    combineGames,
    addPointAfter: (pointId: string) => insertPoint(pointId, "after"),
    clearEnteredScore: () => void updateSessionFields({ final_score: null }),
    videoEndsEarly: () => void updateSessionFields({ video_ends_early: true }),
    saveStartScore: (start: LabelStartScore | null) =>
      void updateSessionFields({ start_score: start }),
  });

  // Enter unfolds the open point; ⌘ Enter checks it and goes on, or unchecks it; Space and
  // ← / → drive the video; ] and [ go to the next and previous open flag.
  // Never from inside a control, where those keys already mean something.
  const unfoldOpenPoint = useRef<() => void>(() => {});
  const toggleOpenPointCheck = useRef<() => void>(() => {});
  const unforcedKey = useRef<() => boolean>(() => false);
  // `]` and `[`: the next and previous flag (`walkStops`): amber, then grey,
  // then the errors to mark.
  const stepToFlag = useRef<(direction: 1 | -1) => void>(() => {});
  // ↑ and ↓: the previous and next stroke of the open point.
  const stepShot = useRef<(direction: 1 | -1) => void>(() => {});
  // F B V O S and 1–4: the selected stroke's Stroke or Spin (stroke-keys.ts).
  // A adds a stroke.
  // True when the key was the selected stroke's to take.
  const strokeKey = useRef<(key: string) => boolean>(() => false);
  /** When F or B last answered "Volley?" (`finishesVolleyAnswer`). */
  const volleyAnsweredAt = useRef<number | null>(null);
  // A: add a stroke after the selected one, else after the open point's last.
  // ⇧A: add one before the selected one, else before the open point's first
  // (a serve the vendor missed).
  // C: the selected stroke's call — in, out, net.
  // X: split the point at the selected stroke.
  // H: the selected stroke's hitter to the other player, as its row's menu.
  // T: the selected stroke's time = the frame the film stands on.
  // E: forced ↔ unforced on the stroke that ended the point in an error.
  // Delete / Backspace: delete the selected stroke, exactly as
  // its tray's Delete shot does: at once.
  const addShotKey = useRef<() => boolean>(() => false);
  const addShotBeforeKey = useRef<() => boolean>(() => false);
  const deleteShotKey = useRef<() => boolean>(() => false);
  const callKey = useRef<() => boolean>(() => false);
  const splitKey = useRef<() => boolean>(() => false);
  // ⇧X: the open point joined with its neighbour, as X splits it.
  const combineKey = useRef<() => boolean>(() => false);
  const hitterKey = useRef<() => boolean>(() => false);
  // Z / ⇧Z: the placing court's Zoom, which fills this in while it is up.
  const zoomKeyRef = useRef<(off: boolean) => boolean>(() => false);
  const timeKey = useRef<() => boolean>(() => false);
  const errorKindKey = useRef<() => boolean>(() => false);
  const letKey = useRef<() => boolean>(() => false);
  const refuseKey = useRef<() => boolean>(() => false);
  // ⇧Y: the open question's other answer ("Fault" where Y is "Let").
  const otherKey = useRef<() => boolean>(() => false);
  // Y: the open point's suggestion, answered (label-black-mark.tsx
  // `acceptedHint`) — or, at an armed "Missing shot?" slot, the shot added.
  const acceptKey = useRef<() => boolean>(() => false);
  // The rail's answers for the row between points at the open one.
  const acceptRow = useRef<RailKeys | null>(null);
  const resetShotKey = useRef<() => boolean>(() => false);
  const resetPointKey = useRef<() => boolean>(() => false);
  // Escape with no stroke selected: fold the open point's rows away.
  const foldOpenPoint = useRef<() => boolean>(() => false);
  // ⌘Z: the header's Undo.
  const undoLastRef = useRef<(held: boolean) => void>(() => {});
  // ⌘⇧Z: the header's Redo.
  const redoNextRef = useRef<(held: boolean) => void>(() => {});
  // Space and ← / →: the labeller driving the film lets a replay go.
  const cancelReplayRef = useRef<() => void>(() => {});
  const letGoOfShot = useRef<(shotId: string) => void>(() => {});
  // ← / →: stepping the film a point (`stepFilm`).
  const stepFilmRef = useRef<(direction: -1 | 1) => void>(() => {});
  // The rail's amber slots as stops, read off the rows once for the keys
  // here and the rail's header — marks or none.
  const slotJumpStops = useMemo(
    () =>
      operable
        ? // The rail's amber slots and, where the console can switch players,
          // "Players at the wrong end" (court-end.ts), which leans on the
          // entered score — off one reading of the folds and the servers.
          consoleSlotStops(
            {
              points,
              games: scores.games,
              finalScore: sessionFields.finalScore,
              matchScore: session.matchScore,
              videoEndsEarly: sessionFields.videoEndsEarly,
              startScore,
              adScoring,
              matchTiebreakSet: matchTiebreakSetNumber,
            },
            Boolean(operations?.switchPlayersByEnd),
            pickedServers,
          )
        : NO_SLOT_STOPS,
    [
      operable,
      operations,
      points,
      scores,
      adScoring,
      session.matchScore,
      sessionFields.finalScore,
      sessionFields.videoEndsEarly,
      matchTiebreakSetNumber,
      startScore,
      pickedServers,
    ],
  );
  // The two lists the rail's header steps: what to fix first — the
  // amber flagged points, the set that doesn't add up and every amber slot
  // between the rows — and the grey flagged points, which are worth a look.
  const flagStops = useMemo(() => {
    const slots: readonly FlagStop[] = slotJumpStops;
    if (!liveMarks) return { score: slots, data: [] as FlagStop[] };
    const marked = openFlags(points, liveMarks);
    const stop = scoreStop(
      sessionScoreMismatch({
        points,
        games: scores.games,
        finalScore: sessionFields.finalScore,
        matchScore: session.matchScore,
        videoEndsEarly: sessionFields.videoEndsEarly,
        startScore: sessionFields.startScore,
      }),
      points,
    );
    return {
      score: [
        ...marked.filter((flag) => !flag.data),
        ...(stop ? [stop] : []),
        ...slots,
      ] as readonly FlagStop[],
      data: marked.filter((flag) => flag.data) as readonly FlagStop[],
    };
  }, [
    points,
    liveMarks,
    scores,
    sessionFields,
    session.matchScore,
    slotJumpStops,
  ]);
  // Points with an amber flag are walked before those with only grey ones;
  // inside a point both are asked down the rally. "Mark errors" on the publish
  // question goes past both.
  const [errorsOpened, setErrorsOpened] = useState(false);
  const greyHeld = operable && !errorsOpened;
  // The header's two totals (label-flag-summary.tsx `count`), saved on the
  // session whenever they change, so the Labels list reads the work left
  // without building marks: amber is the amber flagged points, the score that
  // doesn't add up and the slots between rows; grey the grey flagged points. A point in both
  // lists (`openFlags`) is one in each.
  const openCounts = useMemo(
    () =>
      liveMarks
        ? {
            amber: flagStops.score.length,
            grey: flagStops.data.length,
          }
        : null,
    [liveMarks, flagStops],
  );
  // Saved for the Labels list, but not with a request of their own while the
  // heartbeat runs: the next beat carries them (`takeOpenCounts`), and what
  // is still unsent goes when the tab is hidden or the console closes. A
  // cache: a failed save leaves the list a step behind, nothing more.
  const recordOpenCounts = operations?.recordOpenCounts;
  const beatCarriesCounts = Boolean(operations?.recordWorkBeat);
  const recordedCounts = useRef<string | null>(null);
  const latestCounts = useRef(openCounts);
  useEffect(() => {
    latestCounts.current = openCounts;
  }, [openCounts]);
  const takeOpenCounts = useCallback((): LabelOpenCounts | undefined => {
    const counts = latestCounts.current;
    if (!counts) return undefined;
    const key = `${counts.amber}/${counts.grey}`;
    if (recordedCounts.current === key) return undefined;
    recordedCounts.current = key;
    return counts;
  }, []);
  const sendOpenCounts = useCallback(() => {
    const counts = takeOpenCounts();
    if (counts && recordOpenCounts) {
      void recordOpenCounts(session.id, counts).catch(() => {});
    }
  }, [recordOpenCounts, session.id, takeOpenCounts]);
  useEffect(() => {
    if (!beatCarriesCounts && openCounts) sendOpenCounts();
  }, [openCounts, beatCarriesCounts, sendOpenCounts]);
  useEffect(() => {
    if (!recordOpenCounts || !beatCarriesCounts) return;
    const onHidden = () => {
      if (document.visibilityState === "hidden") sendOpenCounts();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      sendOpenCounts();
    };
  }, [recordOpenCounts, beatCarriesCounts, sendOpenCounts]);
  // Minutes worked for the Labels list: a beat a minute while someone works.
  useWorkBeat(session.id, operations?.recordWorkBeat, takeOpenCounts);
  // What Publish would list. Memoised: the console re-renders on every
  // film tick while it plays.
  const sessionWarnings = useMemo(
    () =>
      completeWarnings({
        points,
        adScoring,
        marks: liveMarks,
        finalScore: sessionFields.finalScore,
        videoEndsEarly: sessionFields.videoEndsEarly,
        matchScore: session.matchScore,
        games: scores.games,
        names,
        matchTiebreakSet: matchTiebreakSetNumber,
        startScore,
      }),
    [
      points,
      adScoring,
      liveMarks,
      sessionFields.finalScore,
      sessionFields.videoEndsEarly,
      session.matchScore,
      scores.games,
      names,
      matchTiebreakSetNumber,
      startScore,
    ],
  );
  // Forced or unforced, asked once nothing is left to fix first
  // (`errorMarkingReady`): until then the header's count waits, greyed out, and
  // E marks one in passing. Only "Mark errors" on the publish question goes
  // past the flags, since a final score that never matches keeps one open for
  // good. The last of three lists: `]` and `[` carry on into it.
  const errorsToMark = useMemo(() => errorStops(points), [points]);
  const errorTotal = useMemo(
    () => points.filter(isMarkableError).length,
    [points],
  );
  // The pointer over the court while watching, and the stroke a press took.
  const [courtHover, setCourtHover] = useState(false);
  const [courtPress, setCourtPress] = useState<string | null>(null);
  const [errorPromptClosed, setErrorPromptClosed] = useState(false);
  const [errorsFinished, setErrorsFinished] = useState(false);
  const [readyClosed, setReadyClosed] = useState(false);
  const [askedErrorPointId, setAskedErrorPointId] = useState<string | null>(
    null,
  );
  const [errorWalking, setErrorWalking] = useState(false);
  const errorsReady = errorMarkingReady(
    flagStops.score.length + flagStops.data.length,
    sessionWarnings,
  );
  const errorsShown =
    operable && errorsToMark.length > 0 && (errorsReady || errorsOpened);
  // The console re-renders on every film tick; the next error moves only with
  // the point or the list.
  const nextError = useMemo(
    () =>
      errorsShown ? stepFlag(errorsToMark, points, currentPointId, 1) : null,
    [errorsShown, errorsToMark, points, currentPointId],
  );
  // The question stands while its point is open, still unmarked, and its
  // missed stroke is the selected one: selecting anything else leaves it. An
  // edit that raises an amber flag puts it off until that one is fixed.
  const askedErrorShotId =
    errorsShown &&
    expanded &&
    expanded.id === askedErrorPointId &&
    expanded.errorKind == null &&
    placement.shotId !== null &&
    errorKindShotId(expanded) === placement.shotId
      ? placement.shotId
      : null;
  // The list dims only while the errors are stepped through. Leaving the
  // question ends that, so coming back to its stroke by hand dims nothing.
  if (errorWalking && askedErrorShotId === null) setErrorWalking(false);

  /**
   * Land on an error to ask about: the point open, its missed stroke selected,
   * and the film playing its last two strokes once, since the shot before the
   * miss is what decides it.
   */
  function goToError(pointId: string) {
    const point = points.find((p) => p.id === pointId);
    const shotId = point ? errorKindShotId(point) : null;
    if (!point || shotId === null) return;
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest?.(JUMP_BLURS_SELECTOR)) active.blur();
    lastFlagPointId.current = pointId;
    flagWalk.current = null;
    setErrorPromptClosed(true);
    setErrorsFinished(false);
    setAskedErrorPointId(pointId);
    setErrorWalking(true);
    findGap(pointId);
    // The question is what has to be in view, not the top of its point.
    jumpToPointId.current = null;
    jumpToRow.current = "[data-error-question]";
    setFoldedPointId(null);
    selectShot(shotId, undefined, { seek: false });
    const ghosts = drawsGhosts(liveMarks);
    const strokes = liveShotsInOrder(point, ghosts);
    const at = strokes.findIndex((shot) => shot.id === shotId);
    const film = replayWindow(
      point,
      {
        fromShotId: strokes[Math.max(0, at - 1)]?.id ?? shotId,
        toShotId: shotId,
      },
      points,
      ghosts,
    );
    if (film) playFilmWindow(film);
  }

  /** The asked error answered: marked, and on to the next one still to mark. */
  function answerError(kind: LabelErrorKind) {
    if (!expanded) return;
    const answered = expanded.id;
    // Moves on without waiting, so the keys stay quick; a refused save puts
    // the mark back and, if the walk is still going, asks about it again.
    void patchPoint(answered, { error_kind: kind }).then((saved) => {
      if (!saved) returnToRefusedError.current(answered);
    });
    const next = errorAfterAnswer(errorsToMark, points, answered);
    if (next) {
      goToError(next.pointId);
    } else {
      stopReplay();
      setAskedErrorPointId(null);
      setErrorsFinished(true);
    }
  }

  /**
   * Watching: a point open and no stroke in hand, so the list and the court
   * follow the film. ↑ ↓ skip the film a shot and Enter starts an edit; with a
   * stroke selected, or a gap armed, ↑ ↓ select (the user, 2026-12-26).
   */
  const watching = placement.shotId === null && armedSlot === null;
  // The missed stroke of the open point, which E and U take whichever of its
  // strokes is selected, or none.
  const openErrorShotId =
    armedSlot === null && expanded && expanded.id === unfoldedPointId
      ? errorKindShotId(expanded)
      : null;
  // Forced or unforced, asked on every open point that ends in an unmarked
  // error, watched or being edited, checked or not (the user, 2026-12-26). Its
  // own flags first: they can change how it ended. Never held against the
  // check.
  const passedErrorShotId =
    operable &&
    expanded &&
    expanded.errorKind == null &&
    ![...flagStops.score, ...flagStops.data].some(
      (stop) => stop.pointId === expanded.id,
    )
      ? openErrorShotId
      : null;

  /** The open point's error marked: the film plays on, nothing moves. */
  function markPassedError(kind: LabelErrorKind) {
    if (expanded) void patchPoint(expanded.id, { error_kind: kind });
  }

  /**
   * A spin just set, by key or menu: with that stroke's details all in, the
   * next one lacking any is selected (`nextShotToFill`; the user,
   * 2026-12-26). Not while a question is asked about the stroke, or a flag
   * walk is asking the point's: the answer is what moves on then.
   */
  function goOnFromSpin(shotId: string, spin: LabelShot["spin"]) {
    if (!expanded || confirm) return;
    if (pendingFix.current?.shotId === shotId) {
      pendingFix.current.spin = spin;
      return;
    }
    if (step && (reviewMode || step.target.shotId === shotId)) return;
    const next = nextShotToFill(
      {
        ...expanded,
        shots: expanded.shots.map((s) =>
          s.id === shotId ? { ...s, spin } : s,
        ),
      },
      shotId,
      drawsGhosts(marks),
    );
    if (next === null) return;
    // A cell left focused in the old row would keep the keys for itself.
    (document.activeElement as HTMLElement | null)?.blur?.();
    selectShot(next);
  }
  spinSet.current = goOnFromSpin;

  /** "Start", "Mark 50 errors", "Mark errors": the first one still to mark. */
  function startMarkingErrors() {
    const first = errorsToMark[0];
    if (!first) return;
    // Only the publish question gets here with something still to fix.
    if (!errorsReady) setErrorsOpened(true);
    goToError(first.pointId);
  }

  /** A flag jump: lands on the point's question, and walks that list on. */
  function landOnFlag(flag: { pointId: string; list: FlagList }) {
    lastFlagPointId.current = flag.pointId;
    flagWalk.current = flag.list;
    findGap(flag.pointId, { arm: true });
  }

  /**
   * Opens a point, brings the list to it and plays it with no stroke in hand,
   * so the court and its rows follow the rally (the user, 2026-12-26).
   */
  function playPoint(point: LabelPoint): boolean {
    if (!watchFrom(point, null)) return false;
    leaveFlagWalk();
    // The errors' walk is over: its last question is not this point's.
    setAskedErrorPointId(null);
    setErrorsFinished(false);
    jumpToPointId.current = point.id;
    return true;
  }

  /** The shot the film was last sent to, until it has had time to land. */
  const skippedTo = useRef<{ shotId: string; at: number } | null>(null);

  /** Where the film is on the labels' clock: a trimmed file starts later. */
  function filmTime(): number | null {
    const at = player.current?.currentTime() ?? null;
    return at === null ? null : at + fileOffset;
  }

  /** The shot a skip is still on its way to; null once the film has landed. */
  function landingShotId(): string | null {
    const sent = skippedTo.current;
    return sent && performance.now() - sent.at < SKIP_LANDS_MS
      ? sent.shotId
      : null;
  }

  /** The open point's shot the film is on (`shotToEdit`). */
  function watchedShot(shots: readonly LabelShot[]): LabelShot | null {
    return shotToEdit(
      shots,
      landingShotId() ??
        (playing && playing.pointId === expanded?.id ? playing.shotId : null),
      filmTime(),
    );
  }

  /**
   * The stroke Delete, Split, Reset, Add and Time act on: the selected one;
   * else the one a flag asks about, or, watching, the one lit in the list.
   * Null with none lit: a film standing outside the open point names no
   * stroke of it (the user, 2026-12-27).
   */
  function shotInHand(): string | null {
    if (placement.shotId !== null) return placement.shotId;
    if (!watching || !expanded || unfoldedPointId !== expanded.id) return null;
    const strokes = liveShotsInOrder(expanded, drawsGhosts(marks));
    const asked = flagKeyShot(
      strokes,
      reviewMode ? (step?.target.shotId ?? null) : null,
    );
    if (asked) return asked.id;
    const landing = landingShotId() !== null;
    return landing || playing?.pointId === expanded.id
      ? (watchedShot(strokes)?.id ?? null)
      : null;
  }

  /**
   * Watching again, from where the film is to the point's end. A film past
   * the point, or not at it yet, is left as it is.
   */
  function watchOn(point: LabelPoint) {
    setReviewMode(false);
    setPlacedEnd(null);
    holdPoint(point.id);
    const strokes = liveShotsInOrder(point, drawsGhosts(marks));
    const film =
      strokes.length > 0
        ? replayWindow(
            point,
            {
              fromShotId: strokes[0].id,
              toShotId: strokes[strokes.length - 1].id,
            },
            points,
            drawsGhosts(marks),
          )
        : null;
    const at = filmTime();
    if (!film || at === null || at < film.start || at >= film.stop) return;
    playFilmWindow({ ...film, start: at }, true);
  }

  /**
   * Plays a point to its end: from one of its shots as it is hit, or from just
   * before its first.
   */
  function watchFrom(point: LabelPoint, shotId: string | null): boolean {
    const strokes = liveShotsInOrder(point, drawsGhosts(marks));
    const first = strokes.find((shot) => shot.id === shotId) ?? strokes[0];
    if (!first) return false;
    stopReplay();
    setReviewMode(false);
    setPlacedEnd(null);
    setArmedSlot(null);
    setPlacement(NO_PLACEMENT);
    setRestPointId(point.id);
    setFoldedPointId(null);
    // Held, so the point stays open when its film stops at the next one's
    // start; the hold keeps the list still, so a new point asks for the jump.
    holdPoint(point.id);
    const film = replayWindow(
      point,
      { fromShotId: first.id, toShotId: strokes[strokes.length - 1].id },
      points,
      drawsGhosts(marks),
    );
    const from = first.id === shotId ? first.videoTime : null;
    skippedTo.current =
      from === null ? null : { shotId: first.id, at: performance.now() };
    if (film) playFilmWindow(from === null ? film : { ...film, start: from });
    else seekToPointStart(point);
    return true;
  }

  useEffect(() => {
    unfoldOpenPoint.current = () => {
      if (confirm || !expanded) return;
      // Folded, it opens; open and watched, the shot on the film is edited.
      if (unfoldedPointId !== expanded.id) {
        setFoldedPointId(null);
        return;
      }
      if (!watching) return;
      const shot = watchedShot(liveShotsInOrder(expanded, drawsGhosts(marks)));
      if (shot) selectShot(shot.id);
    };
    toggleOpenPointCheck.current = () => {
      if (!operable || confirm || !expanded) return;
      const checks = expanded.checkedAt === null;
      // On a flag walk: the next flag past this point. A grey one left on it
      // is still counted, and comes round again.
      const walking =
        flagWalk.current !== null && lastFlagPointId.current === expanded.id;
      const past = (stop: { pointId: string }) => stop.pointId !== expanded.id;
      const flag = walking
        ? stepFlag(
            walkStops(
              {
                score: flagStops.score.filter(past),
                data: flagStops.data.filter(past),
              },
              greyHeld,
            ),
            points,
            expanded.id,
            1,
          )
        : null;
      // A ticked point keeps its tick: the press only goes on. Its own tick
      // is what takes it back.
      if (checks) void setChecked(expanded.id, true);
      if (flag) {
        landOnFlag(flag);
        return;
      }
      // On to the next point, its film playing: it is about to be watched
      // either way.
      const at = points.findIndex((p) => p.id === expanded.id);
      // Past the ones already ticked: a press there would untick them.
      // Past the end, the first one left behind.
      const next =
        points.slice(at + 1).find(uncheckedPoint) ??
        points.slice(0, at).find(uncheckedPoint);
      if (!next) {
        // Every point is ticked: on to whatever flag is still open. This
        // point's amber one is answered by its tick; a grey one is not.
        const left = stepFlag(
          walkStops(
            {
              score: flagStops.score.filter(past),
              data: flagStops.data,
            },
            greyHeld,
          ),
          points,
          expanded.id,
          1,
        );
        if (left) landOnFlag(left);
        return;
      }
      if (!playPoint(next)) return;
      // `]` steps on from the point just ticked, so a flag on this next one is
      // not passed over.
      lastFlagPointId.current = expanded.id;
    };
    stepToFlag.current = (direction) => {
      if (confirm) return;
      const from = flagStepOrigin(
        lastFlagPointId.current,
        currentPointId,
        points,
      );
      const stops = walkStops(flagStops, greyHeld);
      if (stops.length === 0) {
        const error = errorsShown
          ? stepFlag(errorsToMark, points, from, direction)
          : null;
        if (error) goToError(error.pointId);
        return;
      }
      const flag = stepFlag(stops, points, from, direction);
      if (!flag) return;
      landOnFlag(flag);
    };
    stepShot.current = (direction) => {
      if (confirm || !expanded) return;
      if (watching) {
        // The film skips to the shot and plays on from it; none is selected,
        // so the list and the court keep following.
        const timed = liveShotsInOrder(expanded, drawsGhosts(marks)).filter(
          (shot) => shot.videoTime !== null,
        );
        const folded = unfoldedPointId !== expanded.id;
        const on = folded ? null : watchedShot(timed);
        const to = on ? timed[timed.indexOf(on) + direction] : timed[0];
        if (!to) return;
        (document.activeElement as HTMLElement | null)?.blur?.();
        watchFrom(expanded, to.id);
        return;
      }
      const shots = liveShotsInOrder(expanded, drawsGhosts(marks));
      if (shots.length === 0) return;
      // A folded point opens on the key: ↓ lands on its first stroke and ↑
      // on its last, whatever was selected before it folded.
      const folded = unfoldedPointId !== expanded.id;
      if (folded) setFoldedPointId(null);
      const at = folded
        ? -1
        : shots.findIndex((shot) => shot.id === placement.shotId);
      // From no stroke, ↓ takes the first and ↑ the last; the ends do not wrap.
      const next =
        at === -1
          ? direction === 1
            ? 0
            : shots.length - 1
          : Math.min(shots.length - 1, Math.max(0, at + direction));
      if (next === at) return;
      // A cell left focused in the old row would keep the keys for itself.
      (document.activeElement as HTMLElement | null)?.blur?.();
      selectShot(shots[next].id);
    };
    addShotKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      const inHand = shotInHand();
      const live = expanded.shots.some(
        (shot) => shot.id === inHand && shot.status !== "deleted",
      )
        ? inHand
        : null;
      const selected = placement.shotId === null ? null : live;
      // With nothing selected, A fills the point's open "Missing shot?" slot
      // (most missing strokes are a return, not the last ball); with none
      // open, after the stroke being watched. The well's "Add shot" button
      // still adds at the end of the rally.
      const slot =
        selected === null
          ? (armedHere() ??
            (liveMarks && missingShotAt(expanded, liveMarks, null)))
          : null;
      const afterShotId = selected ?? slot?.afterShotId ?? live;
      addShot(expanded.id, afterShotId);
      return true;
    };
    addShotBeforeKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      const live = expanded.shots.filter((shot) => shot.status !== "deleted");
      const inHand = shotInHand();
      const at = live.findIndex((shot) => shot.id === inHand);
      // After an untimed stroke the new one is untimed too, and untimed rows
      // fall back to a random row id: it would not land before this one.
      if (at > 0 && live[at - 1].videoTime === null) {
        refuse(
          `Shot ${at} has no time, so nothing can go between it and shot ${at + 1}. Give it a time first.`,
        );
        return true;
      }
      addShot(expanded.id, at > 0 ? live[at - 1].id : ADD_SHOT_AT_START);
      return true;
    };
    // A key pressed while watching goes on with an edit: its stroke is
    // selected, the film left where it is.
    const keepInHand = (shotId: string) => {
      if (placement.shotId === null) {
        selectShot(shotId, undefined, { seek: false });
      }
    };
    deleteShotKey.current = () => {
      const shotId = shotInHand();
      if (!operable || confirm || shotId === null) return false;
      const owner = pointOfShot(points, shotId);
      const shot = owner?.shots.find((s) => s.id === shotId);
      if (!owner || !shot || shot.status === "deleted") return false;
      // Never a stroke left selected in another point than the open one.
      if (expanded && owner.id !== expanded.id) return false;
      const live = liveShotsInOrder(owner, drawsGhosts(marks));
      const at = live.findIndex((s) => s.id === shot.id);
      const number = at + 1;
      (document.activeElement as HTMLElement | null)?.blur?.();
      rowOperations.onAskDeleteShot(
        shot.id,
        Math.max(1, number),
        owner.pointIndex + 1,
      );
      // Delete again takes the next one: the shot that moves up into its
      // place, or at the rally's end the one before (the user, 2026-12-26).
      const next = at === -1 ? undefined : (live[at + 1] ?? live[at - 1]);
      if (next) selectShot(next.id, undefined, { review: reviewMode });
      return true;
    };
    // R / ⇧R: the tray's Reset shot and the pencil / point menu's Reset
    // point, at once like them.
    resetShotKey.current = () => {
      const shotId = shotInHand();
      if (!operable || confirm || shotId === null) return false;
      const owner = pointOfShot(points, shotId);
      const shot = owner?.shots.find((s) => s.id === shotId);
      if (!owner || !shot || shot.status === "deleted") return false;
      if (expanded && owner.id !== expanded.id) return false;
      if (!canResetShot(shot)) return false;
      keepInHand(shot.id);
      const number =
        liveShotsInOrder(owner, drawsGhosts(marks)).findIndex(
          (s) => s.id === shot.id,
        ) + 1;
      (document.activeElement as HTMLElement | null)?.blur?.();
      rowOperations.onAskResetShot(
        shot.id,
        Math.max(1, number),
        owner.pointIndex + 1,
      );
      return true;
    };
    resetPointKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      // Whatever changed on it — fields or strokes — as the ⋯ menu offers it.
      if (!pointResetScope(expanded, sharesVendorRally(expanded, points))) {
        return false;
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      rowOperations.onAskResetPoint(expanded.id);
      return true;
    };
    // The stroke a shot key acts on: the selected one while it is the open
    // point's; else the stroke the flag's question is about (`flagKeyShot`: a
    // step with nothing to place lands with no stroke selected, `landOnStep`);
    // else, watching, the one the film is on, lit in the list and drawn on the
    // court (the user, 2026-12-26). At a gap a jump armed, the open point's
    // first, or its last for the call that ends a point (`unselected`). Either
    // is selected first, so the next key lands on it too. A selection left behind in another
    // point never takes a key meant for the point on screen. `accept`, when
    // given, turns down a stroke before it is selected, so a key with nothing
    // to write moves nothing.
    const keyShot = (
      accept: (shot: LabelShot) => boolean = () => true,
      unselected: "first" | "last" = "first",
    ): LabelShot | null => {
      const selected =
        placement.shotId === null ? null : findShot(points, placement.shotId);
      const kept = selected && selected.status !== "deleted" ? selected : null;
      const live = kept && accept(kept) ? kept : null;
      if (!expanded || unfoldedPointId !== expanded.id) return live;
      if (kept && expanded.shots.some((shot) => shot.id === kept.id)) {
        return live;
      }
      const strokes = liveShotsInOrder(expanded, drawsGhosts(marks));
      const asked = flagKeyShot(
        strokes,
        reviewMode ? (step?.target.shotId ?? null) : null,
      );
      // Watched: the shot the film is on, the one lit in the list.
      const first =
        asked ??
        (watching
          ? watchedShot(strokes)
          : unselected === "last"
            ? strokes.at(-1)
            : strokes[0]);
      if (!first || !accept(first)) return null;
      (document.activeElement as HTMLElement | null)?.blur?.();
      selectShot(first.id, undefined, { seek: false });
      return first;
    };
    // One key's call on a stroke, and the strokes an earlier call took, back
    // with it at once: drawn in two steps, the point reads as ended on the
    // called ball in between, and asks about it. Sent one after the other, and
    // anything done to the point since waits for both (`restoring`).
    const callThenRestore = (
      shotId: string,
      patch: LabelShotPatch,
      owner: LabelPoint | null | undefined,
      run: string[],
    ) => {
      if (!owner || run.length === 0) return requestPatchShot(shotId, patch);
      const called = {
        ...owner,
        shots: owner.shots.map((shot) =>
          shot.id === shotId ? applyLabelShotPatch(shot, patch) : shot,
        ),
      };
      const ending = shotEndingPatch(owner, called, drawsGhosts(marks));
      const saved = patchShot(shotId, patch);
      const back = restoreShots(owner.id, run, {
        saved,
        from: ending ? applyLabelPointPatch(called, ending) : called,
      });
      const turns = restoring.current;
      const turn = Promise.all([saved, back]);
      turns.set(owner.id, turn);
      void turn.finally(() => {
        if (turns.get(owner.id) === turn) turns.delete(owner.id);
      });
    };
    // C: the selected stroke's call, the next of in, out and net
    // (`nextCall`). With no stroke selected it is the point's last one: that
    // call ends the point. Always the labeller's own call.
    callKey.current = () => {
      if (!operable || confirm) return false;
      const shot = keyShot((s) => s.stroke !== null, "last");
      if (!shot) return false;
      const owner = pointOfShot(points, shot.id);
      // From the call its row shows (`playedOnResult`), not the one its ends
      // read: an Out whose landing reads net would go In, and Out again.
      const live = owner ? liveShotsInOrder(owner, drawsGhosts(marks)) : [];
      const next = live[live.findIndex((s) => s.id === shot.id) + 1];
      const was = playedOnResult(shot, next, owner?.ending);
      const result = nextCall(was);
      // Back in play, the strokes a miss or a let took out come back with it,
      // when they are all that follows (`deadBallRun`).
      const run =
        owner && result === "in" && (isMissedResult(was) || isLetServe(shot))
          ? deadBallRun(owner.shots, shot.id, drawsGhosts(marks))
          : [];
      callThenRestore(shot.id, { result, result_called: true }, owner, run);
      return true;
    };
    // X: split the point at the selected stroke, as its tray's Split does.
    // Watching, at the stroke that is lit.
    splitKey.current = () => {
      const shotId = shotInHand();
      if (!operable || confirm || shotId === null) return false;
      const owner = pointOfShot(points, shotId);
      if (!owner || (expanded && owner.id !== expanded.id)) return false;
      if (!canSplitAtShot(owner, shotId)) return false;
      rowOperations.onSplitPoint(owner.id, shotId);
      return true;
    };
    // The pair a combine row at the open point asks about, whatever Y is on;
    // with none, the open point and the one after it, as its menu does.
    combineKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      const asked = acceptRow.current?.combine;
      if (asked) {
        asked();
        return true;
      }
      if (!combineNeighbour(points, expanded.id, "below")) return false;
      rowOperations.onCombinePoints(expanded.id, "below");
      return true;
    };
    // A stroke with no hitter takes the one an added stroke would
    // (`switchedHitter`). Through `requestPatchShot`, so the rest of
    // the point follows a serve, as it does from the menu.
    hitterKey.current = () => {
      if (!operable || confirm) return false;
      const shot = keyShot();
      const owner = shot && pointOfShot(points, shot.id);
      if (!shot || !owner) return false;
      const live = liveShotsInOrder(owner, drawsGhosts(marks));
      // A removed stroke is not live: H leaves it alone.
      const at = live.findIndex((s) => s.id === shot.id);
      if (at === -1) return false;
      const hitter = switchedHitter(
        shot,
        at > 0 ? live[at - 1] : null,
        owner.server,
      );
      if (!hitter) return false;
      requestPatchShot(shot.id, { hitter });
      return true;
    };
    // T writes the stroke in hand (`shotInHand`), selected or being watched,
    // and only in the open point: the frame on screen is that
    // stroke's frame, read off the player on the file's clock and put back
    // on the analysis clock with `fileOffset` (`frameTimePatch`).
    timeKey.current = () => {
      const shotId = shotInHand();
      if (!editable || confirm || shotId === null) return false;
      const owner = pointOfShot(points, shotId);
      const shot = owner?.shots.find((s) => s.id === shotId);
      if (!owner || !shot || shot.status === "deleted") return false;
      if (expanded && owner.id !== expanded.id) return false;
      const patch = frameTimePatch(
        shot,
        player.current?.currentTime() ?? null,
        fileOffset,
      );
      keepInHand(shot.id);
      if (patch) requestPatchShot(shot.id, patch);
      return true;
    };
    // E marks the open point's error, whichever stroke is selected: forced
    // when unmarked, then unforced, then forced (`errorKindKeyPatch`). A
    // stroke left selected in another point changes nothing. While the rail
    // walks the errors, E says forced outright and moves on.
    errorKindKey.current = () => {
      if (!operable || confirm) return false;
      if (askedErrorShotId !== null) {
        answerError("forced");
        return true;
      }
      if (!expanded || openErrorShotId === null) return false;
      const patch = errorKindKeyPatch(expanded, openErrorShotId);
      if (patch) void patchPoint(expanded.id, patch);
      return patch !== null;
    };
    // U, where E answers: unforced outright, and on while asked.
    unforcedKey.current = () => {
      if (!operable || confirm) return false;
      if (askedErrorShotId !== null) {
        answerError("unforced");
        return true;
      }
      if (!expanded || openErrorShotId === null) return false;
      if (expanded.errorKind !== "unforced") markPassedError("unforced");
      return true;
    };
    // L on a serve marks it a let, and again gives it back the result its
    // landing reads (`letKeyPatch`), as the Serve result menu does. A rally
    // stroke does not take the key, and is never selected by it.
    letKey.current = () => {
      if (!operable || confirm) return false;
      // Asked "Let or fault?", L is its Let, which joins the replay as well.
      const asked = armedHere() ? null : letHintAction(askedHint() || null);
      if (asked) {
        asked.run();
        return true;
      }
      const shot = keyShot((s) => letKeyPatch(s) !== null);
      const patch = shot && letKeyPatch(shot);
      if (!shot || !patch) return false;
      // L again takes a let back. Unless the serve is still one hit again (a
      // first serve its landing reads out), the swings the let removed
      // before the replay come back with it (`deadBallRun`), after the let's
      // own write has landed — as N does for a miss.
      const owner = pointOfShot(points, shot.id);
      const run =
        owner &&
        isLetServe(shot) &&
        "result" in patch &&
        !isReplayedServe({ stroke: shot.stroke, result: patch.result ?? null })
          ? deadBallRun(owner.shots, shot.id, drawsGhosts(marks))
          : [];
      callThenRestore(shot.id, patch, owner, run);
      return true;
    };
    /** The question Y, ⇧Y and N answer on the open point: the one drawn. */
    const askedHint = () =>
      expanded &&
      shownHint(
        pointHints(expanded, liveMarks, names, {
          onPatchPoint: railHandlers.patchPoint,
          onPatchShot: railHandlers.patchShot,
          onRemoveShotsAfter: railHandlers.removeShotsAfter,
          operations: rowOperations,
        }),
        expanded,
        placement.shotId,
        liveMarks !== null && openMissingShot(expanded, liveMarks) !== null,
      );
    /** The slot a flag jump armed, while it is the one thing asked. */
    const armedHere = () =>
      armedSlot &&
      armedSlot.pointId === expanded?.id &&
      placement.shotId === null
        ? armedSlot
        : null;
    // ⇧Y: the question's other answer.
    otherKey.current = () => {
      if (!operable || confirm || !expanded || armedHere()) return false;
      const hint = askedHint();
      const action = hint ? otherHintAction(hint) : null;
      if (!action) return false;
      action.run();
      return true;
    };
    // N: that question's No, or its Dismiss; at an armed slot, the slot's.
    refuseKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      const slot = armedHere();
      const hint = slot ? null : askedHint();
      const key = slot
        ? liveMarks?.suggestions.find(
            (s) =>
              s.kind === "missing_shot" &&
              s.pointId === slot.pointId &&
              s.afterShotId === slot.afterShotId,
          )?.key
        : hint
          ? hint.dismissKey
          : // Else the missing-shot row, whose No wears the key.
            liveMarks
            ? missingShotAt(expanded, liveMarks, placement.shotId)?.key
            : undefined;
      if (!key) {
        // Nothing asked on the point itself: the row between points Y takes.
        const row = slot || hint ? null : acceptRow.current?.refuse;
        if (!row) return false;
        row();
        return true;
      }
      rowOperations.onDismissSuggestion(expanded.id, key);
      return true;
    };
    acceptKey.current = () => {
      if (!operable || confirm || !expanded) return false;
      // The slot a flag jump armed: its "Add shot".
      if (armedHere()) return addShotKey.current();
      const hint = askedHint();
      const action = hint ? firstHintAction(hint) : null;
      if (action) {
        action.run();
        return true;
      }
      // No question on a shot: the missing-shot row. It wears A alone, and Y
      // still fills it.
      const missing =
        liveMarks && !hint
          ? missingShotAt(expanded, liveMarks, placement.shotId)
          : null;
      if (missing) {
        addShot(expanded.id, missing.afterShotId);
        return true;
      }
      // Nothing on the point itself: the row between points the rail marked.
      const row = acceptRow.current?.accept;
      if (!row) return false;
      row();
      return true;
    };
    strokeKey.current = (key) => {
      if (!operable || confirm) return false;
      const answeredAt = volleyAnsweredAt.current;
      volleyAnsweredAt.current = null;
      if (finishesVolleyAnswer(key, answeredAt, performance.now())) return true;
      // At a "Missing shot?" slot nothing is selected, and the stroke before
      // the gap is often the one with no spin: the vendor lost the ball off
      // it, which is also why the next stroke is missing. A spin key there
      // is that stroke's, and the slot stays armed for "Add shot".
      const before =
        armedSlot &&
        placement.shotId === null &&
        expanded?.id === armedSlot.pointId &&
        /^[1-4]$/.test(key)
          ? findShot(points, armedSlot.afterShotId)
          : null;
      if (before && before.status !== "deleted") {
        const spin = strokeKeyChange(key, before);
        if (spin) requestPatchShot(before.id, spin);
        return true;
      }
      // F and B answer "Volley?" with its shot, or none, picked.
      const volley = volleyKeyAction(
        (!armedHere() && askedHint()) || null,
        key,
        placement.shotId,
      );
      if (volley) {
        volley.run();
        volleyAnsweredAt.current = performance.now();
        return true;
      }
      const shot = keyShot();
      if (!shot) return false;
      const owner = points.find((p) => p.shots.some((s) => s.id === shot.id));
      const change = strokeKeyChange(
        key,
        shot,
        owner ? hasEarlierServe(owner, shot.id, drawsGhosts(marks)) : false,
      );
      if (change) {
        requestPatchShot(
          shot.id,
          "stroke" in change ? strokeChangePatch(shot, change.stroke) : change,
        );
      }
      // The spin it already has is an answer too.
      const spin =
        change && "spin" in change
          ? change.spin
          : spinRows(shot.stroke)["1234".indexOf(key)];
      // A key pressed while watching picked its shot: the edit stays on it.
      if (!watching && spin && (change === null || "spin" in change)) {
        goOnFromSpin(shot.id, spin);
      }
      return true;
    };
    undoLastRef.current = (held) => {
      pendingFix.current = null;
      pressHistory("undo", held);
    };
    redoNextRef.current = (held) => {
      pendingFix.current = null;
      pressHistory("redo", held);
    };
    cancelReplayRef.current = cancelReplay;
    // Esc on a selected stroke: back to watching. The stroke goes, and the
    // film plays on from where it is, never back to that stroke (the user,
    // 2026-12-26). The point stays open; a second Esc folds it.
    letGoOfShot.current = (shotId) => {
      const owner = pointOfShot(points, shotId);
      cancelReplay();
      setArmedSlot(null);
      setPlacement(NO_PLACEMENT);
      if (owner) watchOn(owner);
    };
    stepFilmRef.current = stepFilm;
    // Only while the walk is on: a labeller who has moved on keeps their place,
    // and the save status says the mark did not land. After
    // the last answer the walk is on while its stroke is still the one selected.
    returnToRefusedError.current = (pointId) => {
      const onLastAnswer =
        errorsFinished &&
        expanded?.id === pointId &&
        placement.shotId !== null &&
        errorKindShotId(expanded) === placement.shotId;
      if (askedErrorShotId === null && !onLastAnswer) return;
      if (confirm || document.querySelector(OPEN_LAYER_SELECTOR)) return;
      goToError(pointId);
    };
    foldOpenPoint.current = () => {
      if (confirm || !expanded || unfoldedPointId !== expanded.id) return false;
      setFoldedPointId(expanded.id);
      return true;
    };
  });
  // Escape lets go of the selected stroke, from anywhere in its row, and plays
  // its point from the top (`letGoOfShot`) — except an Esc typed in a cell's
  // field, which only cancels that edit. An open menu or dialog keeps the key
  // for itself.
  // With no stroke selected the same key folds the open point, unless it was
  // spent closing an editor (`defaultPrevented`) or typed into a field.
  const selectedShotId = placement.shotId;
  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector(OPEN_LAYER_SELECTOR)
      ) {
        return;
      }
      if (selectedShotId === null) {
        const target = event.target as Element | null;
        if (
          event.defaultPrevented ||
          target?.closest?.("input, select, textarea, [contenteditable='true']")
        ) {
          return;
        }
        if (foldOpenPoint.current()) {
          (document.activeElement as HTMLElement | null)?.blur?.();
        }
        return;
      }
      // An Esc typed in a cell's field is that edit's: the field has put its
      // draft back, and the Esc only leaves it (the blur writes nothing, the
      // draft being gone). It must not also let go of the stroke and restart
      // the film — the next Esc, from outside the field, does.
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (escapeLeavesField(event.target)) return;
      letGoOfShot.current(selectedShotId);
    }
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [selectedShotId]);
  useEffect(() => {
    // Anything between a "Volley?" answer and a V makes that V its own.
    const dropVolleyAnswer = () => {
      volleyAnsweredAt.current = null;
    };
    function onKeyDown(event: KeyboardEvent) {
      const key = event.key;
      if (!isStrokeKey(key)) dropVolleyAnswer();
      // ⌘ / (or ?) opens the shortcut sheet, from anywhere but a text field;
      // an open menu or dialog keeps the key.
      if (isShortcutSheetKey(event) && !event.defaultPrevented) {
        const target = event.target as Element | null;
        if (keysAreSpoken(target)) {
          return;
        }
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // ⌘ Enter and ↑ / ↓ work from inside a stroke's row as well: a focused
      // cell is a button, which the keys below leave alone. A text field, an
      // open menu and a dialog still keep them.
      // ⌘Z is the header's Undo and ⌘⇧Z its Redo, except in a text field,
      // which undoes and redoes its own typing.
      if (
        (key === "z" || key === "Z") &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.defaultPrevented
      ) {
        const target = event.target as Element | null;
        if (
          target?.closest?.(
            "input, select, textarea, [contenteditable='true'], [role='dialog'], [role='alertdialog']",
          )
        ) {
          return;
        }
        event.preventDefault();
        if (event.shiftKey) redoNextRef.current(event.repeat);
        else undoLastRef.current(event.repeat);
        return;
      }
      // A stroke key reaches the selected stroke from a focused cell too (a
      // cell is a button), and so do A / ⇧A (add a stroke after / before),
      // C (call), D (direction), X (split here), ⇧X (combine points), H (hitter), T (time = frame), Z / ⇧Z (the court's Zoom),
      // E (forced ↔ unforced), L (let), Y / N (the question),
      // Delete / Backspace (delete the stroke)
      // and R / ⇧R (reset the stroke / point); a text field, a menu and
      // a dialog keep all of them.
      const lower = key.length === 1 ? key.toLowerCase() : key;
      const consoleKey = isStrokeKey(key)
        ? () => strokeKey.current(key)
        : lower === "a"
          ? event.shiftKey
            ? () => addShotBeforeKey.current()
            : () => addShotKey.current()
          : lower === "c" && !event.shiftKey
            ? () => callKey.current()
            : lower === "x"
              ? event.shiftKey
                ? () => combineKey.current()
                : () => splitKey.current()
              : lower === "z"
                ? () => zoomKeyRef.current(event.shiftKey)
                : lower === "h" && !event.shiftKey
                  ? () => hitterKey.current()
                  : lower === "t" && !event.shiftKey
                    ? () => timeKey.current()
                    : isErrorKindKey(key) && !event.shiftKey
                      ? () => errorKindKey.current()
                      : isUnforcedKey(key) && !event.shiftKey
                        ? () => unforcedKey.current()
                        : isLetKey(key) && !event.shiftKey
                          ? () => letKey.current()
                          : lower === REFUSE_KEY.toLowerCase() &&
                              !event.shiftKey
                            ? () => refuseKey.current()
                            : lower === ACCEPT_KEY.toLowerCase()
                              ? event.shiftKey
                                ? () => otherKey.current()
                                : () => acceptKey.current()
                              : lower === "r"
                                ? event.shiftKey
                                  ? () => resetPointKey.current()
                                  : () => resetShotKey.current()
                                : key === "Delete" || key === "Backspace"
                                  ? () => deleteShotKey.current()
                                  : null;
      if (
        consoleKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.defaultPrevented &&
        !event.repeat
      ) {
        const target = event.target as Element | null;
        if (!keysAreSpoken(target) && consoleKey()) {
          event.preventDefault();
          return;
        }
      }
      const chord = key === "Enter" && (event.metaKey || event.ctrlKey);
      const vertical =
        (key === "ArrowUp" || key === "ArrowDown") &&
        !event.metaKey &&
        !event.ctrlKey;
      if (chord || vertical) {
        if (event.defaultPrevented || event.altKey || event.shiftKey) return;
        const target = event.target as Element | null;
        if (keysAreSpoken(target)) {
          return;
        }
        event.preventDefault();
        if (chord) {
          // A held ⌘ Enter toggles once: its repeats would flip it back.
          if (event.repeat) return;
          (document.activeElement as HTMLElement | null)?.blur?.();
          toggleOpenPointCheck.current();
        } else stepShot.current(key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (
        (key !== "Enter" &&
          key !== " " &&
          key !== "ArrowLeft" &&
          key !== "ArrowRight" &&
          key !== "[" &&
          key !== "]") ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        // [ and ] take Option or Shift on some layouts (German, Nordic).
        ((event.altKey || event.shiftKey) && key !== "[" && key !== "]")
      ) {
        return;
      }
      // Enter and Space press a focused button. The flag and frame keys mean
      // nothing to one, so they still work right after a click on a row.
      const target = event.target as Element | null;
      if (
        key === "Enter" || key === " "
          ? target?.closest?.(KEY_OWNER_SELECTOR)
          : keysAreSpoken(target)
      ) {
        return;
      }
      event.preventDefault();
      if (key === "Enter") unfoldOpenPoint.current();
      else if (key === "]" || key === "[") {
        stepToFlag.current(key === "]" ? 1 : -1);
      } else if (key === " ") {
        cancelReplayRef.current();
        player.current?.togglePlay();
      } else {
        stepFilmRef.current(key === "ArrowLeft" ? -1 : 1);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", dropVolleyAnswer, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", dropVolleyAnswer, true);
    };
  }, []);
  // Space always plays or pauses, and ← / → step the film a point, with a
  // cell, a row or a button focused too — the point's tick, clicked to mark it
  // done, keeps the focus. Taken in the capture phase, before the control it
  // was aimed at can read it as a click or open its editor, and that control
  // is let go so the key's release does not press it either. Typing keeps its
  // keys, an open menu or dialog keeps them (there they choose), and the
  // rail's resize handle keeps its arrows.
  useEffect(() => {
    function onSpace(event: KeyboardEvent) {
      const arrow = event.key === "ArrowLeft" || event.key === "ArrowRight";
      if (
        (event.key !== " " && !arrow) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (keysAreSpoken(target)) {
        return;
      }
      if (arrow && target?.closest?.("[role='separator'], [role='slider']")) {
        return;
      }
      // Outside a control the handler above has it.
      if (!target?.closest?.(KEY_OWNER_SELECTOR)) return;
      event.preventDefault();
      event.stopPropagation();
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (arrow) {
        stepFilmRef.current(event.key === "ArrowLeft" ? -1 : 1);
      } else if (!event.repeat) {
        cancelReplayRef.current();
        player.current?.togglePlay();
      }
    }
    window.addEventListener("keydown", onSpace, true);
    return () => window.removeEventListener("keydown", onSpace, true);
  }, []);

  // The follow scroll, on the rail's scroller: the page itself does not scroll.
  useFollowScroll({
    scroller: scrollerRef,
    held,
    activePointId: playingPointId,
    activeShotId: playing?.shotId ?? null,
    // The playing point is the current one, so its playing stroke has a row.
    wellOpen: playingPointId !== null,
    displayedPointId: currentPointId,
    onHoldPoint: holdPoint,
    // The point row with its lit stroke: after a seek back to an earlier
    // point the stroke alone would park at the box's top, its row cut above.
    keepPointRow: true,
  });

  // The way back while held and a point is playing; nothing in follow mode or
  // in dead time.
  const affordance = followAffordance(
    pointFocus,
    playingPointId !== null && nowPlaying
      ? { id: playingPointId, index: nowPlaying.point }
      : null,
  );

  /**
   * `end` of the selected stroke put at `point` on the court. A click goes on
   * to what is placed next, on top of a mark already there too; the landing of
   * the point's last stroke stays on it.
   */
  function place(
    end: PlacementTarget,
    point: CourtPoint,
    on: PlacementState = placement,
  ) {
    if (on.shotId === null) return;
    const shot = findShot(points, on.shotId);
    if (!shot) return;
    // Placed while watching: the edit starts here and stays on this stroke,
    // with the point playing on to its end (the user, 2026-12-26).
    const watched = placement.shotId === null;
    if (watched) holdPoint(expanded?.id ?? null);
    const from = setPlacementTarget(on, end, shot.contactY);
    const owner = pointOfShot(points, shot.id);
    // The stroke after this one, and whether its contact moves with this
    // landing (volley-link.ts).
    const following = owner
      ? nextLiveStroke(owner, shot.id, drawsGhosts(marks))
      : null;
    // A hit moved across the net keeps its ball going over it. Not a landing
    // read off the volley after it: turning the vendor's bounce behind that
    // one would store it as placed by hand.
    const across =
      end === "contact" && !filledLanding(shot, following)
        ? landingAcross(shot, point.y)
        : null;
    const strokes = owner ? liveShotsInOrder(owner, drawsGhosts(marks)) : [];
    const next = nextPlacement(
      from,
      point,
      { ...labelShotValues(shot), ...across },
      strokes,
    );
    if (!next) return;
    // A data flag placed while the point plays leaves it playing, to its end.
    if (step?.item.tone !== "data" && !watched) stopReplay();
    const patch = playedOnPatch({ ...across, ...next.patch }, shot, following);
    const state =
      watched || next.state.shotId === null
        ? from
        : end === "landing" && owner
          ? afterLanding(owner, shot, patch, from, next.state)
          : next.state;
    const contactMoves =
      end === "landing" &&
      landingTakesContact(
        { ...shot, result: patch.result ?? shot.result },
        following,
        landingOnly,
      );
    if (!watched) noteFix(shot.id);
    // A placement answers the step only once its stroke has both ends: a
    // missing contact is placed first and its landing still to come must not
    // be skipped. On the step's own stroke the item is answered — in review
    // mode the step is noted and the console moves on, outside it the queue
    // only stops asking (the labeller chose this stroke; nothing lands for
    // them). In review mode a stroke with no step about it (the one an
    // answer added) forces the move on regardless — its landing on the
    // next stroke's contact (`nextPlacement`) stands until the advance lands.
    if (placesBothEnds(withFilledLanding(shot, following), next.patch)) {
      if (step?.target.shotId === shot.id) {
        if (reviewMode) noteAnswered(shot.id);
        else closeQueuedItem();
      } else if (reviewMode && inlineAnchor?.strokeId === shot.id) {
        notePlaced(shot.id);
      }
      if (!reviewMode && !watched) resumeQuestions(shot.id);
    }
    // A landing that moved the court on to the next stroke says so.
    const nextNumber =
      state.shotId === null
        ? -1
        : strokes.findIndex((s) => s.id === state.shotId);
    const notice = placementNotice(
      from,
      state,
      nextNumber === -1 ? null : nextNumber + 1,
      contactMoves,
    );
    setPlacementNoticeState(
      notice && state.shotId ? { shotId: state.shotId, text: notice } : null,
    );
    setPlacement(state);
    // Gone on to another stroke, the film goes too, as it does by a spin. In
    // review mode the next question's landing takes it there.
    if (!reviewMode && state.shotId !== shot.id) filmToStroke(state.shotId);
    setPlacedEnd({ shotId: shot.id, target: end });
    void patchShot(shot.id, patch, {
      landingOnly: landingOnly || across !== null,
      // A practice copy is graded on what its labeller did.
      turns:
        end === "contact" && autoFixes
          ? (rows) =>
              turnedAfterPlacing(rows, shot.id, shot.contactY, startScore)
          : undefined,
    });
  }

  /** The film to a stroke's contact, playing or paused as it was. */
  function filmToStroke(shotId: string | null) {
    const at = shotId === null ? null : findShot(points, shotId)?.videoTime;
    if (at == null) return;
    cancelReplay();
    player.current?.seekTo(at);
  }

  /**
   * Where a landing click goes, by the spin's own rule (`goOnFromSpin`; the
   * user, 2026-12-26): it stays while its stroke lacks a detail, then goes to
   * the next one lacking any, else to the very next (`onward`), so a rally
   * with nothing missing is still clicked through.
   */
  function afterLanding(
    owner: LabelPoint,
    shot: LabelShot,
    patch: LabelShotPatch,
    from: PlacementState,
    onward: PlacementState,
  ): PlacementState {
    const ghosts = drawsGhosts(marks);
    const { filled, next } = shotProgress(
      {
        ...owner,
        shots: owner.shots.map((s) =>
          s.id === shot.id ? applyLabelShotPatch(s, patch) : s,
        ),
      },
      shot.id,
      ghosts,
    );
    if (!filled) {
      return contactMissingOn(shot)
        ? setPlacementTarget(from, "contact", shot.contactY)
        : from;
    }
    // Inside a point's questions, the next one is what lands.
    return reviewMode || next === null || next === onward.shotId
      ? onward
      : placementOf(points, next, ghosts);
  }

  /** A click on the net: the ball came down there, and it is called Net. */
  function placeInNet(x: number, on: PlacementState = placement) {
    if (on.shotId === null) return;
    const shot = findShot(points, on.shotId);
    if (!shot) return;
    const watched = placement.shotId === null;
    if (watched) holdPoint(expanded?.id ?? null);
    if (step?.item.tone !== "data" && !watched) stopReplay();
    if (!watched) noteFix(shot.id);
    if (reviewMode && step?.target.shotId === shot.id) noteAnswered(shot.id);
    else if (step?.target.shotId === shot.id) closeQueuedItem();
    if (!reviewMode) resumeQuestions(shot.id);
    setPlacementNoticeState(null);
    setPlacement(setPlacementTarget(on, "landing", shot.contactY));
    setPlacedEnd({ shotId: shot.id, target: "landing" });
    requestPatchShot(shot.id, {
      landing_x: Math.round(x * 100) / 100,
      landing_y: BASELINE_M,
      result: "net",
      result_called: true,
    });
  }

  // The court's "Linked to shot N": on ends apart it puts the landing back to
  // reading the contact; otherwise it arms the next click to move the landing
  // alone, or disarms it.
  function toggleLandingLink() {
    const shot =
      placement.shotId === null ? null : findShot(points, placement.shotId);
    const owner = shot ? pointOfShot(points, shot.id) : null;
    if (!shot || !owner) return;
    const toggled = landingLinkToggle(
      shot,
      nextLiveStroke(owner, shot.id, drawsGhosts(marks)),
      landingOnly,
    );
    if ("clearLanding" in toggled) {
      void patchShot(
        shot.id,
        positionPatch(labelShotValues(shot), "landing", null),
      );
      return;
    }
    setLandingOnlyShotId(toggled.landingOnly ? shot.id : null);
  }

  // The court panel's Contact / Landing switch: the stored contact, when there is
  // one, says which half the hitter was on.
  function setTarget(target: PlacementTarget) {
    const shot =
      placement.shotId === null ? null : findShot(points, placement.shotId);
    setPlacement(setPlacementTarget(placement, target, shot?.contactY ?? null));
    setPlacedEnd(null);
  }

  // The same player, court panel and rail in both layouts, every callback
  // unchanged.
  const videoPlayer = (
    <LabelVideoPlayer
      ref={player}
      video={video}
      points={points}
      readout={readout}
      onTime={clock.set}
      onPause={onFilmPause}
      onStep={stepFilm}
      clockTargetRef={rootRef}
      square
    />
  );
  // The open point's review step (`reviewStep`), asked in the court panel.
  // Memoised: the console re-renders on every film tick while it plays.
  // The open point's queue: the items it had open when it became the open
  // point, less the ones the labeller has answered here. Any edit settles
  // every counted mark on a point (marks-state.ts `markState`), so without
  // it the first answer would take the point's other questions with it; the
  // queue keeps asking them (`reviewStep`'s `keep`) until each is answered,
  // dismissed or no longer raised. Set again whenever another point opens.
  const [reviewQueue, setReviewQueue] = useState<{
    pointId: string;
    keep: readonly ReviewItemId[];
  } | null>(null);
  if (expanded && liveMarks && reviewQueue?.pointId !== expanded.id) {
    setReviewQueue({
      pointId: expanded.id,
      keep: openReviewItems(expanded, liveMarks, points).map((item) => item.id),
    });
  }
  const keep =
    expanded && reviewQueue?.pointId === expanded.id
      ? reviewQueue.keep
      : undefined;
  const step = useMemo(
    () =>
      expanded && liveMarks
        ? reviewStep(
            expanded,
            liveMarks,
            points,
            names,
            drawsGhosts(liveMarks),
            keep,
          )
        : null,
    [expanded, liveMarks, points, names, keep],
  );
  const stepKey = expanded ? stepKeyOf(expanded.id, step) : "";
  // "n of m": the count the point's review opened with, latched in render.
  const [opened, setOpened] = useState<OpenedCount>(NO_OPENED_COUNT);
  const keptOpened = openedCount(opened, expanded?.id ?? null, step);
  if (keptOpened !== opened) setOpened(keptOpened);
  // Where the inline block sits in review mode, and the stroke it is about;
  // null draws none, and the left court panel is then the labeller's.
  const inlineAnchor =
    reviewMode && expanded
      ? inlineReviewAnchor(expanded, step, placement, drawsGhosts(liveMarks))
      : null;
  /** The step's item is answered: the queue stops asking it. */
  function closeQueuedItem() {
    if (!expanded || !step) return;
    const id = step.item.id;
    setReviewQueue((queue) =>
      queue && queue.pointId === expanded.id
        ? { ...queue, keep: queue.keep.filter((kept) => kept !== id) }
        : queue,
    );
  }
  /**
   * A data flag resolved on a stroke the labeller chose themself: the point's
   * next question lands. Off to another point only where `]` brought them to
   * this one. A stroke nothing is asked about moves nothing.
   */
  function resumeQuestions(shotId: string) {
    if (!greyHeld || !expanded || !liveMarks) return;
    // The point's flag names its first gap only: filling a later one is an
    // answer too, and goes back to that first.
    const shot = findShot(points, shotId);
    const gap = shot !== null && !hasEveryCoordinate(shot);
    const asked = openReviewItems(expanded, liveMarks, points, keep).some(
      (item) =>
        item.tone === "data" &&
        (gap ||
          item.members.some(
            ({ mark, state }) =>
              state === "open" &&
              "shotId" in mark.params &&
              mark.params.shotId === shotId,
          )),
    );
    if (!asked) return;
    setReviewMode(true);
    notePlaced(shotId, true);
  }
  /**
   * The labeller is changing a stroke they chose themself: what is asked about
   * it now. Nothing asked moves nothing, but a stroke already being put right
   * stays so.
   */
  function noteFix(shotId: string) {
    if (reviewMode || !greyHeld || !expanded || !liveMarks) return;
    if (placement.shotId !== shotId) return;
    const asked = questionsAbout(
      openReviewItems(expanded, liveMarks, points),
      shotId,
      expanded,
      liveMarks,
      drawsGhosts(liveMarks),
    );
    if (asked.length === 0) return;
    pendingFix.current = { pointId: expanded.id, shotId, asked };
  }
  /**
   * That stroke put right: the point's next question lands, the earliest shot
   * first (the user, 2026-12-31). It waits for the stroke's other details, the
   * spin above all, and never leaves the point.
   */
  function goOnFromFix() {
    const fix = pendingFix.current;
    if (!fix) return;
    if (reviewMode || confirm || !liveMarks || fix.pointId !== expanded?.id) {
      pendingFix.current = null;
      return;
    }
    const ghosts = drawsGhosts(liveMarks);
    if (!shotProgress(expanded, fix.shotId, ghosts).filled) return;
    const still = questionsAbout(
      openReviewItems(expanded, liveMarks, points),
      fix.shotId,
      expanded,
      liveMarks,
      ghosts,
    );
    const asks = ({ item, code }: ShotQuestion) =>
      fix.asked.some((q) => q.item === item && q.code === code);
    if (still.some(asks)) return;
    pendingFix.current = null;
    const left = keep?.filter((id) => !fix.asked.some((q) => q.item === id));
    if (left) setReviewQueue({ pointId: expanded.id, keep: left });
    if (openReviewItems(expanded, liveMarks, points, left).length === 0) {
      if (fix.spin) goOnFromSpin(fix.shotId, fix.spin);
      return;
    }
    setReviewMode(true);
    notePlaced(fix.shotId, false);
  }
  const goOnFromFixRef = useRef(goOnFromFix);
  goOnFromFixRef.current = goOnFromFix;
  // After the commit that drew the change, once a menu it was picked from has
  // closed and given its cell the focus back: a landing under an open menu is
  // dropped.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let covered = false;
    const goOn = () => {
      if (!pendingFix.current) return;
      const open = document.querySelector(OPEN_LAYER_SELECTOR) !== null;
      // Once more after it has gone: its focus comes back a moment later, and
      // that ends review mode (`holdOnEditorFocus`).
      if (open || covered) {
        covered = open;
        timer = setTimeout(goOn, 50);
      } else goOnFromFixRef.current();
    };
    timer = setTimeout(goOn);
    return () => clearTimeout(timer);
  }, [points]);
  /** A write made here that may close the step: remember what it was about. */
  function noteAnswered(shotId?: string) {
    if (!expanded || !step) return;
    pendingAdvance.current = {
      pointId: expanded.id,
      key: stepKey,
      data: step.item.tone === "data",
      shotId,
    };
    closeQueuedItem();
  }
  /** A stroke with no step about it placed: move on, whatever is next. */
  function notePlaced(shotId: string, data = step?.item.tone === "data") {
    if (!expanded) return;
    pendingAdvance.current = {
      pointId: expanded.id,
      key: stepKey,
      force: true,
      data,
      shotId,
    };
  }
  // Back on the shot an Undo or a Redo changed, its point's row opened and the
  // film on it: in the flag walk on its question again, in the errors on the
  // mark taken back. A change to no shot (a check, a server) goes to its
  // point; on that one already, the film stays where it is.
  const landRef = useRef(landAfterUndo);
  landRef.current = landAfterUndo;
  useEffect(() => {
    if ((!undoing && !redoing) || drawnAhead.current) landRef.current();
  }, [undoing, redoing, points]);
  function landAfterUndo() {
    const to = landing.current;
    landing.current = null;
    const point = points.find((p) => p.id === to?.pointId);
    if (!to || !point || point.status === "deleted") return;
    // The mark taken back is asked for again, whether or not it was the last
    // one: by now the walk has ended, with its stroke let go (`undoLast`).
    if (
      to.wasMarked &&
      !point.errorKind &&
      errorsShown &&
      (askedErrorPointId !== null || errorsFinished)
    ) {
      goToError(point.id);
      return;
    }
    if (!point.checkedAt) setFoldedPointId(null);
    const list = reviewMode ? flagWalk.current : null;
    if (point.id !== expanded?.id) {
      lastFlagPointId.current = point.id;
      findGap(point.id, { arm: list !== null });
      // Its question is about that shot, and is playing it already.
      if (list && landedShotId.current === to.shotId) return;
    }
    if (to.shotId === null) return;
    setFoldedPointId(null);
    selectShot(to.shotId, undefined, { review: list !== null });
    jumpToRow.current = `[data-shot-id="${to.shotId}"]`;
  }

  // Auto-advance, in review mode: once a write made here has changed the
  // rows (the optimistic apply, in the same commit as the click), the open
  // point's step is read again. Another question still open on the point
  // lands straight away (`landOnStep`: its stroke or slot, the court armed,
  // its replay). With nothing open it stays: leaving the point is the
  // labeller's, by ⌘ Enter or `]`. A point `]` landed on then shows the whole
  // point on the court, no stroke selected. Never from a
  // refresh the labeller did not cause (`pendingAdvance` is null then),
  // never once they have selected something of their own (review mode off),
  // and never under a confirm or an open menu.
  const landOnStepRef = useRef(landOnStep);
  landOnStepRef.current = landOnStep;
  useEffect(() => {
    const pending = pendingAdvance.current;
    if (!pending || !expanded || pending.pointId !== expanded.id) return;
    const verdict = pending.force
      ? stepKey === ""
        ? "done"
        : "advance"
      : advanceAfterAnswer(pending.key, stepKey);
    if (verdict === "stay") return;
    // A landing placed waits for the rest of its stroke, a serve's spin above
    // all, as it does with no question asked (`afterLanding`).
    if (
      reviewMode &&
      pending.shotId !== undefined &&
      expanded.shots.some(
        (s) => s.id === pending.shotId && s.status !== "deleted",
      ) &&
      !shotProgress(expanded, pending.shotId, drawsGhosts(liveMarks)).filled
    ) {
      return;
    }
    pendingAdvance.current = null;
    if (!reviewMode || confirm) return;
    if (
      document.querySelector(
        "[role='menu'], [role='dialog'], [role='alertdialog']",
      )
    ) {
      return;
    }
    if (verdict === "advance") {
      // A data flag answered, a question about no stroke, or an amber one on a
      // stroke already passed, shows without taking the film back.
      const order = liveShotsInOrder(expanded, drawsGhosts(liveMarks));
      const placeOf = (shotId: string | null | undefined) =>
        order.findIndex((shot) => shot.id === shotId);
      const from = placeOf(landedShotId.current);
      const to = placeOf(step?.target.shotId ?? step?.target.slot?.afterShotId);
      const still =
        pending.data === true &&
        (to === -1 ||
          (step?.item.tone !== "data" && (from === -1 || to < from)));
      landOnStepRef.current(expanded, step, still);
    }
    // Nothing left to ask on a point `]` landed on: the court lets go of the
    // stroke the last answer placed (or moved on to) and shows the whole point.
    // Going point by point, the stroke stays in hand: they carry on from it.
    else if (lastFlagPointId.current === expanded.id) {
      setArmedSlot(null);
      setPlacement(NO_PLACEMENT);
    } else if (pending.shotId && placement.shotId !== pending.shotId) {
      filmToStroke(placement.shotId);
    }
    // `step` and `expanded` move with `stepKey`; the key is the comparison.
    // `points` is here for a forced advance, whose key does not move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey, points, confirm, reviewMode]);
  // The armed slot belongs to the open point; it goes with the point.
  if (armedSlot && armedSlot.pointId !== currentPointId) setArmedSlot(null);
  // "Off screen, so this is an estimate": the placed end's two names in the
  // stroke's `unclear`, through the rail's shot edit.
  // It speaks for the end the last click placed (`placedEnd`), since the
  // court has moved on by the time the labeller can say so; else for the end
  // being placed.
  function setEstimate(estimate: boolean) {
    const end = expanded
      ? estimateEnd(
          placement,
          placedEnd,
          liveShotsInOrder(expanded, drawsGhosts(liveMarks)).map((s) => s.id),
        )
      : null;
    const shot = end ? findShot(points, end.shotId) : null;
    if (!end || !shot) return;
    railHandlers.patchShot(
      shot.id,
      estimatePatch(shot.unclear, end.target, estimate),
    );
  }
  // The left court is the one placement surface, in review too: the rail
  // only notes what to fix (`ReviewNote`).
  const panelPlacement = placement;
  // Forced or unforced leaves the court open: the missed stroke is the point's
  // last, so placing its ends never moves the question off it.
  const placing = isPlacing(expanded, panelPlacement, editable);
  const courtNotice =
    placementNoticeState &&
    placement.shotId === placementNoticeState.shotId &&
    placement.target === "contact"
      ? placementNoticeState.text
      : null;
  // Watching, the pointer over the court places the lit stroke: held from the
  // press to its release, so a film moving on never takes the click with it.
  const reachedShotId =
    courtPress ??
    (courtHover && watching && playing?.pointId === expanded?.id
      ? (playing?.shotId ?? null)
      : null);
  // Let go of anywhere, the press is over: kept, the next click would place the
  // stroke this one took, not the one being watched. Heard on the way down, as
  // the court keeps its own release to itself, and acted on a moment later,
  // once the court has read it with that stroke still its own.
  useEffect(() => {
    if (courtPress === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const letGo = () => {
      timer = setTimeout(() => setCourtPress(null), 0);
    };
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", letGo, true);
    };
  }, [courtPress]);
  const reached =
    reachedShotId === null || placing
      ? null
      : placementOf(points, reachedShotId, drawsGhosts(marks));
  const reach =
    reached && isPlacing(expanded, reached, editable) ? reached : null;
  const courtPlacement = placing ? panelPlacement : reach;
  const courtReach = {
    onPointerEnter: () => setCourtHover(true),
    onPointerLeave: () => setCourtHover(false),
    onPointerDownCapture: () => setCourtPress(reach?.shotId ?? null),
  };
  const courtPanel =
    courtPlacement && expanded ? (
      <LabelPlaceCourt
        points={points}
        point={expanded}
        names={names}
        placement={courtPlacement}
        startScore={startScore}
        adScoring={adScoring}
        ghosts={drawsGhosts(liveMarks)}
        placedEnd={placedEnd}
        notice={courtNotice}
        landingOnly={landingOnly}
        hovered={!placing}
        zoomKeyRef={zoomKeyRef}
        onLandingLink={placing ? toggleLandingLink : undefined}
        onEstimate={placing ? setEstimate : undefined}
        onPlace={(end, at) => place(end, at, courtPlacement)}
        onNet={(x) => placeInNet(x, courtPlacement)}
      />
    ) : (
      <LabelCourtPanel
        point={expanded}
        names={names}
        placement={panelPlacement}
        editable={false}
        playingShotId={playing?.shotId ?? null}
        ghosts={drawsGhosts(liveMarks)}
        clock={clock}
      />
    );
  // The review step, noted in the rail under the stroke it is about.
  const reviewInline =
    expanded && askedErrorShotId !== null
      ? {
          pointId: expanded.id,
          afterShotId: askedErrorShotId,
          node: (
            <LabelErrorQuestion
              count={{
                index: errorTotal - errorsToMark.length + 1,
                total: errorTotal,
              }}
              onAnswer={answerError}
            />
          ),
        }
      : expanded && passedErrorShotId !== null
        ? {
            pointId: expanded.id,
            afterShotId: passedErrorShotId,
            node: <LabelErrorQuestion onAnswer={markPassedError} />,
          }
        : expanded && inlineAnchor
          ? {
              pointId: expanded.id,
              afterShotId: inlineAnchor.shotId,
              note: true,
              node: (
                <ReviewNote
                  step={step}
                  anchor={inlineAnchor}
                  placement={placement}
                  count={step ? stepCount(keptOpened, step) : null}
                />
              ),
            }
          : null;
  // Every edit must have landed first: one still in flight would be refused
  // once the session is complete, and its value put back.
  const publishes =
    labeller || practice
      ? // An admin on a practice copy submits it, as its labeller would.
        operable && operations?.submitSession !== undefined
      : (operable || status === "submitted") &&
        operations?.completeSession !== undefined;
  const reopens =
    !labeller &&
    (status === "complete" || status === "submitted") &&
    operations?.reopenSession !== undefined;
  // Blue once nothing is left, as Check match's Finish is; quiet till then.
  const nothingLeft =
    liveMarks !== null &&
    total > 0 &&
    checked === total &&
    flagStops.score.length === 0 &&
    flagStops.data.length === 0 &&
    errorsToMark.length === 0 &&
    !fixComing;
  const statusActions =
    publishes || reopens ? (
      <>
        {reopens ? (
          <button
            type="button"
            data-reopen-session=""
            {...controlName("label_reopen_session")}
            className={STATUS_BUTTON}
            disabled={statusSaving !== null}
            onClick={() =>
              setConfirm(
                status === "submitted"
                  ? { kind: "reopen-session", from: "submitted" }
                  : { kind: "reopen-session" },
              )
            }
          >
            {statusSaving === "reopen" ? "Reopening…" : "Reopen"}
          </button>
        ) : null}
        {publishes ? (
          <button
            type="button"
            {...(labeller || practice
              ? { "data-submit-review": "" }
              : { "data-mark-complete": "" })}
            {...controlName("label_submit_session")}
            data-publish-ready={nothingLeft || undefined}
            className={nothingLeft ? advButton("primary", "sm") : STATUS_BUTTON}
            disabled={savingNow || statusSaving !== null}
            onClick={askComplete}
          >
            {publishButtonLabel(practice, statusSaving === "publish")}
          </button>
        ) : null}
      </>
    ) : null;
  // No flag left in either list, and the errors marked or put off: the point
  // list offers Publish itself. Not while an error is being asked about, nor
  // while a fix of the console's own may still raise one.
  const readyToPublish =
    operable &&
    liveMarks !== null &&
    Boolean(publishWrite) &&
    flagStops.score.length === 0 &&
    flagStops.data.length === 0 &&
    askedErrorShotId === null &&
    !fixComing &&
    // With nothing left the footer's own Publish is the blue one.
    !nothingLeft &&
    !readyClosed;
  // Labellers check every point in order; an admin may only do the flags.
  // The points left to check come before the errors left over: each asks its
  // own as it is watched (the user, 2026-12-26).
  const nextPointHint = labeller && operable && checked < total;
  const rail = (
    <LabelBlackRail
      scores={scores}
      player1Name={labeller ? LABELLER_SIDE_NAMES.p1 : session.player1Name}
      player2Name={labeller ? LABELLER_SIDE_NAMES.p2 : session.player2Name}
      checked={checked}
      total={total}
      saveStatus={
        savesHeld === "none" ? saveStatus : { ...saveStatus, held: savesHeld }
      }
      onUndo={
        editable && operations?.undo ? () => pressHistory("undo") : undefined
      }
      onRedo={
        editable && operations?.redo ? () => pressHistory("redo") : undefined
      }
      canRedo={canRedo}
      onShowShortcuts={() => setShortcutsOpen(true)}
      onShowDetails={onShowDetails}
      onShowNews={() => setFirstRunOpen("news")}
      onShowTour={() => setFirstRunOpen("tour")}
      acceptRowRef={acceptRow}
      missingShots={missingShotAdds.length}
      onAddMissingShots={
        editable && operations?.addMissingShots
          ? () => void addAllMissingShots()
          : undefined
      }
      canUndo={canUndo}
      exit={exit}
      links={links}
      statusActions={statusActions}
      scrollerRef={scrollerRef}
      onFocusCapture={railHandlers.holdOnEditorFocus}
      affordance={affordance}
      onFollow={followPlayback}
      points={railPoints}
      enteredHands={session.enteredHands}
      adScoring={adScoring}
      matchTiebreakSet={matchTiebreakSetNumber}
      playOnLets={session.playOnLets}
      fileOffset={fileOffset}
      names={names}
      marks={liveMarks}
      expandedPointId={unfoldedPointId}
      onTogglePoint={railHandlers.togglePoint}
      editable={editable}
      selectedShotId={placement.shotId}
      armedSlotAfterShotId={armedSlot?.afterShotId ?? null}
      reviewInline={reviewInline}
      onSelectShot={railHandlers.selectShot}
      onExitReview={exitReview}
      onPatchPoint={railHandlers.patchPoint}
      onPatchShot={railHandlers.patchShot}
      operations={operable ? rowOperations : undefined}
      onRemoveShotsAfter={operable ? railHandlers.removeShotsAfter : undefined}
      onRestoreShots={operable ? railHandlers.restoreShots : undefined}
      onSetGameServer={operable ? railHandlers.setGameServer : undefined}
      onAnswerServeRepeat={
        operable ? railHandlers.answerServeRepeat : undefined
      }
      onFixTiebreakServe={operable ? railHandlers.fixTiebreakServe : undefined}
      onSwitchPlayersByEnd={
        operable && operations?.switchPlayersByEnd
          ? railHandlers.switchPlayersByEnd
          : undefined
      }
      slotStops={slotJumpStops}
      amberLeft={greyHeld && greyFlagsWait(flagStops.score)}
      nextPointHint={nextPointHint}
      holdNewFlags={fixComing}
      pickedServers={pickedServers}
      onMoveGameBoundary={operable ? railHandlers.moveGameBoundary : undefined}
      onSetGameType={operable ? railHandlers.setGameType : undefined}
      onPullGame={operable ? railHandlers.pullGamePoints : undefined}
      onCombineGames={
        operable && operations?.combineGames
          ? railHandlers.combineGames
          : undefined
      }
      onAddPoint={operable ? railHandlers.addPointAfter : undefined}
      onClearEnteredScore={
        operable ? railHandlers.clearEnteredScore : undefined
      }
      openGhostIds={openGhosts}
      onToggleGhost={toggleGhost}
      playingPointId={playingPointId}
      playingShotId={playing?.shotId ?? null}
      playingWindow={playingWindow}
      finalScore={sessionFields.finalScore}
      videoEndsEarly={sessionFields.videoEndsEarly}
      matchScore={session.matchScore}
      startScore={startScore}
      onSaveStartScore={operable ? railHandlers.saveStartScore : undefined}
      onVideoEndsEarly={operable ? railHandlers.videoEndsEarly : undefined}
      onGoToPoint={railHandlers.goToFlag}
      errorCount={
        operable && errorsToMark.length > 0 ? (
          <LabelErrorCount
            count={errorsToMark.length}
            nextPointNumber={(nextError ?? errorsToMark[0]).pointNumber}
            onNext={() => {
              if (nextError) goToError(nextError.pointId);
            }}
            prompt={
              !nextPointHint &&
              flagStops.score.length === 0 &&
              flagStops.data.length === 0
            }
            waiting={
              errorsShown
                ? null
                : flagStops.score.length > 0
                  ? ERRORS_WAIT_AMBER
                  : flagStops.data.length > 0
                    ? ERRORS_WAIT_GREY
                    : ERRORS_WAIT_POINTS
            }
          />
        ) : null
      }
      errorStrip={
        errorsShown &&
        errorsReady &&
        checked === total &&
        !errorPromptClosed ? (
          <LabelErrorPrompt
            count={errorsToMark.length}
            onStart={startMarkingErrors}
            onDismiss={() => setErrorPromptClosed(true)}
          />
        ) : readyToPublish ? (
          <LabelReadyToPublish
            unchecked={total - checked}
            total={total}
            unmarked={errorsToMark.length}
            onNextUnchecked={() => {
              const next = points.find(uncheckedPoint);
              if (next) playPoint(next);
            }}
            onMarkErrors={startMarkingErrors}
            onDismiss={() => setReadyClosed(true)}
          />
        ) : errorsFinished && errorsToMark.length === 0 && errorTotal > 0 ? (
          <LabelErrorsDone
            total={errorTotal}
            split={allErrorsJudged(points)}
            onDismiss={() => setErrorsFinished(false)}
          />
        ) : null
      }
      errorAskedShotId={askedErrorShotId}
      errorWalking={errorWalking && askedErrorShotId !== null}
    />
  );

  return (
    <KeyNamesProvider>
      <div
        ref={rootRef}
        data-label-console=""
        className="flex min-h-0 flex-1 flex-col gap-6"
      >
        {/* A child of this root so `--film-t` reaches the rail's rows. */}
        <LabelBlackView
          initialRailWidth={initialRailWidth}
          video={videoPlayer}
          court={
            <div className="contents" {...courtReach}>
              {courtPanel}
            </div>
          }
          placing={placing}
        >
          {rail}
        </LabelBlackView>

        <LabelShortcutsDialog
          dark
          audience={viewerKind}
          open={shortcutsOpen}
          onOpenChange={setShortcutsOpen}
        />
        <LabelFirstRun kind={firstRunOpen} onClose={closeFirstRun} />
        {/* A complete or submitted session is not operable, but its Reopen
          still asks — and a submitted one's Publish. */}
        {operable ||
        confirm?.kind === "reopen-session" ||
        (status === "submitted" && confirm?.kind === "complete-session") ? (
          <LabelConfirmDialog
            confirm={confirm}
            onCancel={() => setConfirm(null)}
            onConfirm={confirmed}
            // A submitted session takes no edits, so Publish's "Mark
            // errors" has nowhere to go: Reopen is the way back to them.
            onAlternative={
              status === "submitted" ? undefined : confirmAlternative
            }
          />
        ) : null}
      </div>
    </KeyNamesProvider>
  );
}

/**
 * `handlers` as functions that keep one identity for the component's life and
 * each run the handler of that name from the latest committed render, so a
 * memoised child never re-renders for a new closure and never calls a stale
 * one.
 */
export function useLatestHandlers<
  T extends { [K in keyof T]: (...args: never[]) => unknown },
>(handlers: T): T {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const [stable] = useState(() => {
    const proxies = {} as T;
    for (const name of Object.keys(handlers) as (keyof T)[]) {
      proxies[name] = ((...args: never[]) =>
        latest.current[name](...args)) as T[keyof T];
    }
    return proxies;
  });
  return stable;
}

/**
 * `joins`, where taken: the write is a fix of the console's own, filed under
 * the newest undo step of that session (joined-op.ts).
 */
export interface LabelConsoleOperations {
  deleteShot: (
    shotId: string,
    reason: LabelDeleteReason,
  ) => Promise<LabelShotStatusResult>;
  restoreShot: (shotId: string) => Promise<LabelShotStatusResult>;
  /**
   * Every live stroke after `shotId` in its point, tombstoned as hit after
   * the point ended; and a removal's tombstones put back. `label_shots` and
   * the point's ending only.
   */
  removeShotsAfter: (shotId: string) => Promise<LabelShotsRemoveResult>;
  restoreShots: (shotIds: string[]) => Promise<LabelShotsRestoreResult>;
  deletePoint: (pointId: string) => Promise<LabelPointStatusResult>;
  restorePoint: (pointId: string) => Promise<LabelPointStatusResult>;
  addShot: (
    pointId: string,
    afterShotId: string | null,
    filmTime?: number | null,
    /** The new row's id, made by the console (`addShot`). */
    shotId?: string,
  ) => Promise<LabelAddShotResult>;
  movePoint: (
    pointId: string,
    to: LabelGame,
    switchServer: boolean,
  ) => Promise<LabelMovePointResult>;
  /**
   * A dragged header's points in one write, with the game's lock
   * (game-boundary.ts); absent, one `movePoint` each and no lock.
   */
  movePoints?: (
    pointIds: string[],
    to: LabelGame,
    switchServer: boolean,
    lock?: GameBoundaryLock,
  ) => Promise<LabelMovePointsResult>;
  setChecked: (
    pointId: string,
    checked: boolean,
  ) => Promise<LabelCheckedResult>;
  /** Back to the seeded values: status `kept`. */
  resetShot: (shotId: string) => Promise<LabelShotStatusResult>;
  /**
   * The whole point back to what the vendor gave (`pointResetScope`), as one
   * Undo step; answers the point whole.
   */
  resetPoint: (
    pointId: string,
    sessionId: string,
  ) => Promise<LabelPointWholeResetResult>;
  /** Who serves a whole game (in a tiebreak, who serves first). */
  setGameServer: (
    sessionId: string,
    game: LabelGame,
    server: LabelSide,
    joins?: string,
  ) => Promise<LabelGameWriteResult>;
  /**
   * `setGameServer` on several games as one Undo step (game-end-fix.ts).
   * Absent, the console never puts whole games right by itself.
   */
  setGameServers?: (
    sessionId: string,
    games: GameEndFix[],
    joins?: string,
  ) => Promise<LabelGameServersResult>;
  /** Game, tiebreak or match tiebreak, for a whole game. */
  setGameType: (
    sessionId: string,
    game: LabelGame,
    type: LabelGameType,
  ) => Promise<LabelGameWriteResult>;
  /** Writes only `site_removal_restored_at`. */
  restoreSiteRemoval: (
    shotId: string,
  ) => Promise<LabelSiteRemovalRestoreResult>;
  /** Appends the key to `label_points.dismissed`, the one column it writes. */
  dismissSuggestion: (
    pointId: string,
    key: string,
  ) => Promise<LabelDismissSuggestionResult>;
  /** Adds a point before or after `anchorPointId`; `label_points` only. */
  insertPoint: (
    sessionId: string,
    anchorPointId: string,
    position: InsertPosition,
    /** The new row's id, made by the console (`insertPoint`). */
    newId?: string,
  ) => Promise<LabelInsertPointResult>;
  /** Moves a game's leftover rows on. Returns the rows and flipped strokes. */
  shiftGameOverflow: (
    sessionId: string,
    fromPointId: string,
    joins?: string,
  ) => Promise<LabelGameShiftResult>;
  /** Pulls the next game's first rows into an unfinished game. Same answer. */
  pullGamePoints: (
    sessionId: string,
    gameKey: string,
    joins?: string,
  ) => Promise<LabelGameShiftResult>;
  /** Combines a game with the one above or below it. Same answer. */
  combineGames?: (
    sessionId: string,
    gameKey: string,
    direction: GameCombineDirection,
  ) => Promise<LabelGameShiftResult>;
  /** Starts a new game at a point (`planGameSplit`). Same answer. */
  splitGame?: (
    sessionId: string,
    atPointId: string,
  ) => Promise<LabelGameShiftResult>;
  /** Makes set `setNumber`'s game after 6–6 a tiebreak. Same answer. */
  foldTiebreak?: (
    sessionId: string,
    setNumber: number,
  ) => Promise<LabelGameShiftResult>;
  /** Moves the games after set `setNumber`'s end into the next set. Same answer. */
  cutSet?: (
    sessionId: string,
    setNumber: number,
    joins?: string,
  ) => Promise<LabelGameShiftResult>;
  /** Splits `pointId` at `shotId`. Returns the new row and the anchor. */
  splitPoint: (
    pointId: string,
    shotId: string,
    /** The new row's id, made by the console (`splitPoint`). */
    newId?: string,
  ) => Promise<LabelSplitPointResult>;
  /** Combines `pointId` with its neighbour `direction`. Returns both rows. */
  combinePoints: (
    pointId: string,
    direction: CombineDirection,
    openingServe?: OpeningServeCall,
  ) => Promise<LabelCombinePointsResult>;
  /**
   * Switches `pointId`'s players; never `server`. Returns what was written.
   */
  switchPlayers: (pointId: string) => Promise<LabelPlayerSwitchResult>;
  /**
   * Takes the named points' strokes out and keeps their winners, or brings
   * the strokes back, as one Undo step (unseen-session.ts). Absent: no
   * "Can't see this point" or game.
   */
  setPointsUnseen?: (
    sessionId: string,
    pointIds: string[],
    unseen: boolean,
  ) => Promise<LabelUnseenResult>;
  /**
   * Switches the players on every named point in one action (court-end.ts),
   * one ⌘Z. Absent: no "Switch N points" slot.
   */
  switchPlayersByEnd?: (
    pointIds: string[],
    /** The console's own fix: leave a point that no longer contradicts. */
    onlyIfContradicts?: boolean,
    joins?: string,
  ) => Promise<LabelPlayersSwitchResult>;
  /** Writes `final_score` and `video_ends_early` on `label_sessions` only. */
  updateSessionFields: (
    sessionId: string,
    patch: LabelSessionFieldsPatch,
  ) => Promise<LabelSessionFieldsResult>;
  /** `label_sessions.status` to `complete`. Absent: no admin "Publish". */
  completeSession?: (sessionId: string) => Promise<LabelSessionStatusResult>;
  /**
   * A complete or submitted session back to `labelling`. Absent: no
   * "Reopen".
   */
  reopenSession?: (sessionId: string) => Promise<LabelSessionStatusResult>;
  /**
   * The labeller's submit (submit-session.ts): the session is published and
   * answers `complete`; a practice copy answers `submitted`. The console
   * takes its status from the answer. Shown to `viewerKind="labeller"`, and
   * to an admin on a practice copy, in place of "Publish".
   */
  submitSession?: (sessionId: string) => Promise<LabelSessionStatusResult>;
  /**
   * Rewind the session's newest action, whatever it was, and answer the rows
   * it touched as a diff (undo-session.ts). Absent: no "Undo".
   */
  undo?: (sessionId: string) => Promise<LabelUndoResult>;
  /**
   * Put back the newest action an undo took back (undo-session.ts
   * `redoLabelOp`), answered as undo is. Absent: no Redo.
   */
  redo?: (sessionId: string) => Promise<LabelRedoResult>;
  /**
   * Answer every open "Missing shot?" slot with "Add shot", as one Undo step
   * (add-missing-shots.ts). Absent: no "Add all".
   */
  addMissingShots?: (
    sessionId: string,
    adds: MissingShotAdd[],
  ) => Promise<LabelAddMissingShotsResult>;
  /**
   * Save the open amber and grey counts on the session, for the Labels list
   * (open-counts-session.ts). Absent: the list keeps what it had.
   */
  recordOpenCounts?: (
    sessionId: string,
    counts: LabelOpenCounts,
  ) => Promise<LabelOpenCountsResult>;
  /**
   * One minute of active work on the session (work-beats-session.ts), posted
   * by the heartbeat (use-work-beat.ts) at most once a minute, with the open
   * counts when they changed since the last beat. Absent: no time is
   * recorded, and the counts are saved as they change.
   */
  recordWorkBeat?: (
    sessionId: string,
    counts?: LabelOpenCounts,
  ) => Promise<LabelWorkBeatResult & { playersSwitched?: boolean | null }>;
}

function defaultPoint(points: readonly LabelPoint[]): LabelPoint | null {
  const live = points.filter((point) => point.status !== "deleted");
  return live.find((point) => point.checkedAt === null) ?? live[0] ?? null;
}

function findShot(
  points: readonly LabelPoint[],
  shotId: string,
): LabelShot | null {
  for (const point of points) {
    const shot = point.shots.find((s) => s.id === shotId);
    if (shot) return shot;
  }
  return null;
}

/** The point a shot (a draft row included) belongs to. */
function pointOfShot(
  points: readonly LabelPoint[],
  shotId: string,
): LabelPoint | null {
  return (
    points.find((point) => point.shots.some((s) => s.id === shotId)) ?? null
  );
}

/**
 * Selecting a stroke for the court: the first click is its contact, on the half
 * its hitter stood in (`hitterHalf`). A stroke that has its contact and only
 * lacks its landing opens on the landing, on the half across the net.
 */
function placementOf(
  points: readonly LabelPoint[],
  shotId: string | null,
  ghosts: boolean,
): PlacementState {
  const owner = shotId === null ? null : pointOfShot(points, shotId);
  if (!owner) return startPlacement(shotId);
  const index = owner.shots.findIndex((shot) => shot.id === shotId);
  const shot = owner.shots[index];
  const start = startPlacement(
    shotId,
    hitterHalf(
      shot,
      owner.shots.slice(0, index),
      // In a tiebreak the earlier points say, ends changing every six.
      tiebreakHitterHalf(points, owner.id, shot.hitter) ?? "near",
    ),
  );
  // A filled landing is a landing: the row opens as a placed one does.
  const landed = withFilledLanding(
    shot,
    nextLiveStroke(owner, shot.id, ghosts),
  );
  const hasContact = shot.contactX !== null && shot.contactY !== null;
  const hasLanding = landed.landingX !== null && landed.landingY !== null;
  return hasContact && !hasLanding
    ? setPlacementTarget(start, "landing", shot.contactY)
    : start;
}

/**
 * Whether `patch`, a court click's, leaves `shot` with both a contact and a
 * landing: what a placement must do before it can answer a review step.
 */
function placesBothEnds(shot: LabelShot, patch: LabelShotPatch): boolean {
  const end = (x: "contact" | "landing") => {
    const px = patch[`${x}_x`];
    const py = patch[`${x}_y`];
    const sx =
      px !== undefined ? px : x === "contact" ? shot.contactX : shot.landingX;
    const sy =
      py !== undefined ? py : x === "contact" ? shot.contactY : shot.landingY;
    return sx !== null && sy !== null;
  };
  return end("contact") && end("landing");
}

/** `points` with one shot replaced; re-sorted into video order on a retime. */
function updateShot(
  points: readonly LabelPoint[],
  shotId: string,
  resort: boolean,
  change: (shot: LabelShot) => LabelShot,
): LabelPoint[] {
  return points.map((point) => {
    if (!point.shots.some((shot) => shot.id === shotId)) return point;
    const shots = point.shots.map((shot) =>
      shot.id === shotId ? change(shot) : shot,
    );
    return { ...point, shots: resort ? orderLabelShots(shots) : shots };
  });
}

/** The checked mark of the point that holds `shotId`. */
function setCheckedOfShot(
  points: readonly LabelPoint[],
  shotId: string,
  checkedAt: string | null,
): LabelPoint[] {
  return points.map((point) =>
    point.shots.some((shot) => shot.id === shotId)
      ? { ...point, checkedAt }
      : point,
  );
}

function replacePoint(
  points: readonly LabelPoint[],
  pointId: string,
  change: (point: LabelPoint) => LabelPoint,
): LabelPoint[] {
  return points.map((point) => (point.id === pointId ? change(point) : point));
}

const NO_SLOT_STOPS: ReturnType<typeof consoleSlotStops> = [];

/** A planned point move (`planPointMove`), as the rows take it at once. */
function pointMoved(
  rows: readonly LabelPoint[],
  pointId: string,
  plan: Extract<PlannedPointMove, { ok: true }>,
): LabelPoint[] {
  return applyShotSwaps(
    replacePoint(rows, pointId, (p) => applyPointMove(p, plan.write)),
    plan.shots,
  );
}

/** The move as the server wrote it: the last word over `pointMoved`. */
function pointMoveSettled(
  rows: readonly LabelPoint[],
  pointId: string,
  result: Extract<LabelMovePointResult, { ok: true }>,
): LabelPoint[] {
  return applyShotSwaps(
    replacePoint(rows, pointId, (p) => ({
      ...p,
      status: result.status,
      server: result.server,
      setNumber: result.setNumber,
      gameNumber: result.gameNumber,
      winner: result.winner,
      endedBy: result.endedBy,
      gameStartLocked: result.gameStartLocked,
    })),
    result.shots,
  );
}

/** A move undone: the point's columns and its strokes' hitters as `before` had them. */
function pointMovePutBack(
  rows: readonly LabelPoint[],
  before: LabelPoint,
): LabelPoint[] {
  return applyShotSwaps(
    replacePoint(rows, before.id, (p) => ({
      ...p,
      setNumber: before.setNumber,
      gameNumber: before.gameNumber,
      server: before.server,
      status: before.status,
      winner: before.winner,
      endedBy: before.endedBy,
      gameStartLocked: before.gameStartLocked,
    })),
    shotSwapsOf(before.shots),
  );
}

/**
 * A shot with the status a write answered. One deleted since stays deleted:
 * the answer is about the row before that.
 */
function withSavedStatus(
  shot: LabelShot,
  status: LabelShot["status"],
): LabelShot {
  return shot.status === "deleted" && status !== "deleted"
    ? { ...shot, statusBeforeDelete: status }
    : { ...shot, status };
}

/** `points` with one shot replaced, in place (a status change never moves it). */
function replaceShot(
  points: readonly LabelPoint[],
  shotId: string,
  change: (shot: LabelShot) => LabelShot,
): LabelPoint[] {
  return updateShot(points, shotId, false, change);
}

/** `points` with `shot` added to its point, in video order. */
function insertShot(
  points: readonly LabelPoint[],
  pointId: string,
  shot: LabelShot,
): LabelPoint[] {
  return points.map((point) =>
    point.id === pointId
      ? { ...point, shots: orderLabelShots([...point.shots, shot]) }
      : point,
  );
}

function removeShot(
  points: readonly LabelPoint[],
  shotId: string,
): LabelPoint[] {
  return points.map((point) =>
    point.shots.some((shot) => shot.id === shotId)
      ? { ...point, shots: point.shots.filter((shot) => shot.id !== shotId) }
      : point,
  );
}

/**
 * One thing to undo, kept in this browser: a gesture's edits and the fixes the
 * console made because of it, which are one step on the server's journal too.
 */
interface KeptStep {
  /** Its id on the journal, once it is sent. */
  op: string;
  /** Its writes' places in what is kept (`HeldWrites.take`). */
  places: number[];
  /** Every row as it stood before it. */
  before: LabelPoint[];
  /** Undone: the rows it had made, and its writes, for Redo. */
  after: LabelPoint[];
  writes: HeldWrite[];
}

/** An action's answer, with a thrown request turned into an error answer. */
async function settle<T extends object>(
  pending: Promise<T>,
): Promise<T | { error: string }> {
  try {
    return await pending;
  } catch {
    return { error: CONNECTION_DROPPED };
  }
}
