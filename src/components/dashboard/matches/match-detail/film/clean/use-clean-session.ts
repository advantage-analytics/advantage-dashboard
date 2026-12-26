"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import {
  applyLabelPointPatch,
  applyLabelShotPatch,
  labelShotValues,
  type LabelPointPatch,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import {
  deriveEnding,
  endingPatchForShotChange,
  endingPatchTo,
} from "@/lib/services/labels/ending-derived";
import { planGameBoundary } from "@/lib/services/labels/game-boundary";
import {
  autoGameFix,
  autoGameFixKey,
} from "@/lib/services/labels/game-auto-shift";
import {
  applyGameWrites,
  planGameServer,
  planGameType,
} from "@/lib/services/labels/game-operations";
import {
  applyInsertedPoint,
  withdrawInsertedPoint,
  draftInsertedPoint,
  planInsertedPoint,
} from "@/lib/services/labels/point-insert";
import {
  planTiebreakFold,
  tiebreakFolds,
} from "@/lib/services/labels/tiebreak-fold";
import {
  decidedGames,
  foldedPointIds,
  gameServeRepeats,
  serveRepeatToSettle,
} from "@/lib/services/labels/game-serve-order";
import { planServeHitterFollow } from "@/lib/services/labels/serve-hitter";
import {
  servedRightHitWrong,
  tiebreakServeOrders,
} from "@/lib/services/labels/tiebreak-serve";
import {
  gameServeFix,
  gameServeFixKey,
} from "@/lib/services/labels/game-serve-fix";
import {
  applyGameShift,
  type GameCombineDirection,
  planGameCombine,
  planGamePullFrom,
  planGameShift,
  planGameSplit,
} from "@/lib/services/labels/game-shift";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { firstServeAfterLet } from "@/lib/services/labels/marks-state";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";
import {
  nextLiveStroke,
  volleyLinkWrites,
} from "@/lib/services/labels/volley-link";
import {
  applyPointMove,
  applyShotDelete,
  applyShotRestore,
  deadBallReason,
  deadBallsAfterMiss,
  destinationServerIn,
  planAddedShot,
  planPointMove,
  type LabelGame,
} from "@/lib/services/labels/operations";
import {
  applyPlayerSwitch,
  applyShotSwaps,
  planPlayerSwitch,
} from "@/lib/services/labels/player-swap";
import {
  applyPointCombine,
  combineNeighbour,
  crossesGame,
  isCombinedTombstone,
  planPointCombine,
  type CombineDirection,
  type OpeningServeCall,
} from "@/lib/services/labels/point-combine";
import { applyDismiss } from "@/lib/services/labels/suggestions";
import {
  applyPointSplit,
  draftSplitPoint,
  planPointSplit,
} from "@/lib/services/labels/point-split";
import { agreement, type Agreement } from "@/lib/services/labels/compare";
import {
  countsFromFirstPoint,
  gameKey,
  labelScores,
  type LabelScores,
} from "@/lib/services/labels/score";
import {
  labelledServeSide,
  withLiveScoreMarks,
} from "@/lib/services/labels/score-marks";
import {
  isLetServe,
  isNonPointEnding,
  isServeStroke,
  labelProgress,
  liveShotsInOrder,
  orderLabelShots,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
  type LabelStartScore,
  type MatchScore,
  isWithdrawnAdd,
} from "@/lib/services/labels/session";
import { planSetCut, setCutKey } from "@/lib/services/labels/set-cut";
import {
  enteredScore,
  matchTiebreakSet,
} from "@/lib/services/labels/set-scores";
import {
  deriveShotResult,
  positionPatch,
} from "@/lib/services/labels/shot-derived";
import { editedShotId, type EditPlace } from "@/lib/services/labels/undo-diff";

import {
  endingCheck,
  playedOffVideo,
  settledEnding,
  winnerMovedByCheck,
  type VendorCalls,
} from "./clean-checks";
import type { CourtPoint } from "./clean-edits";
import {
  dropCleaning,
  keepCleaning,
  readCleaning,
  sourceKeysOf,
  type SourceKeys,
} from "./clean-store";
import { NO_HANDS } from "@/components/admin/labels/label-format";
import { landingForCall } from "./clean-direction";
import {
  hitterFarAt,
  landingAcross,
  settleEnds,
  withPlaced,
} from "./clean-ends";
import { GAME_RIGHT_KEY, unlocked } from "./clean-games";
import {
  canSeeAgain,
  cantSeeGameRows,
  cantSeePointRows,
  isUnseen,
  isUnseenGame,
  seeRows,
  winGameRows,
  winPointRows,
  liveIn,
  replace,
  settlePointEnding,
} from "./clean-unseen";
import {
  filledEndings,
  readsAsAdScoring,
  toLabelPoints,
  toMatchPoints,
  withAirLanding,
  withCheckedEnding,
  withMovedScores,
  serveSidesOf,
} from "./clean-label-points";
import { roomMarks } from "./clean-flags";
import { pointsMoved, recountRows } from "./clean-scoring";

/**
 * Clean match (prototype): the label console's session, held in the
 * browser for one visit. The rows are the console's `LabelPoint`s, edited
 * with the console's own pure writers — `applyLabelShotPatch`, the ending
 * that follows a shot change (`endingPatchForShotChange`), the player switch,
 * a placement's derived call (`positionPatch`) — so the rail, its checks and
 * its scores behave as they do there. Nothing is sent anywhere: Undo and Redo
 * walk a history this browser keeps (`clean-store.ts`), so a reload picks the
 * cleaning up where it stood.
 */
/** The mark can't come off once a save has dropped the shots under it. */
const SHOTS_GONE = {
  error: "This was saved without its shots. Undo last check brings them back.",
};

export interface CleanSession {
  /** The console's rows, as edited. */
  rows: LabelPoint[];
  /** The rows read back for the film: stops, board and court follow them. */
  points: MatchPoint[];
  /** The vendor's own in / out / net on each ball; empty until read. */
  calls: VendorCalls;
  /** The analysis's own points, untouched. */
  source: readonly MatchPoint[];
  /**
   * The points the rows began from (`sourceKeysOf`), sent with a save. Not
   * always `source`'s: the page's points can be read again under open edits.
   */
  beganFrom: SourceKeys;
  /** The stored points a save is made from, in order: they go with it too. */
  sourceIds: readonly string[];
  /** The backup this check began with; null until its first save. */
  opened: string | null;
  /** This check has saved since it was opened, and goes on from there. */
  savedSoFar: boolean;
  /**
   * A save landed and the check goes on: what is stored is `rows` now, except
   * the points it held back. The list, Undo and what is open stay as they are.
   */
  savedAs(
    rows: readonly LabelPoint[],
    adScoring: boolean,
    next: Stored,
    /** The page was left with nothing more to do: the check is over. */
    ended?: boolean,
  ): void;
  /** The save that has had no answer yet, kept with the edits. */
  unanswered: Unanswered | null;
  /** A save is on its way (or null: it was answered, or cannot have landed). */
  sending(what: Unanswered | null): void;
  /** The points as the last answer left them stored, unfinished ones too. */
  stored: readonly LabelPoint[];
  /**
   * What is unsaved goes by itself, wherever the match is opened next. Not so
   * for a copy kept before checks saved as they went: that was the checker's
   * to save.
   */
  goesAlone: boolean;
  adScoring: boolean;
  /**
   * Ad or no-ad, changed: the rows are counted again and the points that
   * belong to the next game move there (`recountRows`), in one step of Undo.
   */
  setAdScoring(adScoring: boolean, matchScore: MatchScore | null): void;
  /** The last step was that change: how many points it moved. */
  scoringChanged: { moved: number } | null;
  /**
   * Where the video starts in the match (the console's start score): the
   * scores count from it. Null: at 0–0, the first point of the match.
   */
  startScore: LabelStartScore | null;
  setStartScore(start: LabelStartScore | null): void;
  scores: LabelScores;
  /** The console's live marks: the score checks and the row checks. */
  marks: LabelMarks;
  checked: number;
  total: number;
  /** Points changed from Advantage's reading — once counted on the save button. */
  changed: number;
  /** Something a save would write: an edit, or a point newly checked. */
  unsaved: boolean;
  /**
   * The cleaning was saved: when the match's points arrive again, as saved,
   * the session starts over from them.
   */
  saved(undone?: boolean): void;
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
  /** Where the edit Undo takes back was made; null for the scoring alone. */
  undoAt: EditPlace | null;
  /** Where the edit Redo brings back was made. */
  redoAt: EditPlace | null;
  /** The point and shot open in the list, which the next edit is made from. */
  setOpen(pointId: string | null, shotId: string | null): void;
  patchShot(shotId: string, patch: LabelShotPatch): void;
  /**
   * In, out, net or a let, called by the cleaner. A miss takes the one or two
   * shots after it, as players hit on after a point; called in again, it gives
   * them back. Three or more stay, and are asked about.
   */
  callShot(shotId: string, patch: LabelShotPatch): void;
  patchPoint(pointId: string, patch: LabelPointPatch): void;
  /** Who won and how, as the shots say it. */
  settlePoint(pointId: string): void;
  placeShot(shotId: string, end: "contact" | "landing", at: CourtPoint): void;
  /** Whether the shot's hitter is at the far end (`hitterFarAt`). */
  hitterFar(shotId: string): boolean | null;
  /** The shot as the court draws it: before a volley, landed at its hit. */
  courtShot(film: MatchShot): MatchShot;
  /**
   * The court's net clicked: the shot went into it at `x` across the court.
   * It is called Net, lands on the net line, and the point ends there.
   */
  netShot(shotId: string, x: number): void;
  /**
   * Tick a point, or untick it. False when the tick was refused: the point
   * has no ending and its strokes cannot say one, so its question is asked
   * and `answerLastShot` completes the tick.
   */
  setChecked(pointId: string, checked: boolean): boolean;
  /**
   * How the last ball landed, answered: its call, and the ending with it.
   * True when that completed a tick `setChecked` had refused.
   */
  answerLastShot(
    pointId: string,
    shotId: string,
    result: "in" | "out" | "net",
  ): boolean;
  /**
   * The last step ticked this point and gave it to the other player, off its
   * strokes. Null once anything else is done.
   */
  winnerMoved: LabelPoint | null;
  /** The last step called a serve a let and combined its replay into it. */
  letCombined: boolean;
  /** Points checked earlier whose missing ending was filled in; saved by Done. */
  filledIn: readonly string[];
  switchPlayers(pointId: string): void;
  resetShot(shotId: string): void;
  resetPoint(pointId: string): void;
  resetAll(): void;
  /** Split a point at one of its shots: that shot and the rest start a new point. */
  splitPoint(pointId: string, shotId: string): void;
  /** A shot the analysis missed: after `afterShotId`, last when null, first at `ADD_SHOT_AT_START`. */
  addShot(pointId: string, afterShotId: string | null): string | null;
  /** A ball the analysis found that was never hit: out of the rally, the ending read again. */
  deleteShot(shotId: string): void;
  /** A deleted ball put back where it was, the ending read again. */
  restoreShot(shotId: string): void;
  /**
   * The point ended on this shot: it is called out (or `call`; a net stays a
   * net) and what follows goes, or starts a new point where it is a serve.
   */
  endPointAt(pointId: string, shotId: string, call?: "out" | "net"): void;
  /** Two points of one game as one: the later one's shots join the earlier. */
  combinePoints(
    pointId: string,
    direction: CombineDirection,
    openingServe?: OpeningServeCall,
  ): void;
  /** Answer a question on a point with "no": its key is dismissed. */
  dismissSuggestion(pointId: string, key: string): void;
  /** A game's leftover points into the next game, on down the match. */
  shiftGameOverflow(fromPointId: string): void;
  /** Drag a game's band: the points between its old and new start change game. */
  moveGameBoundary(game: LabelGame, beforePointId: string): void;
  /**
   * A game started at a point (`planGameSplit`): it and the points after it
   * in its game become a new one, served by the other player. For two games
   * the analysis filed as one.
   */
  startGame(atPointId: string): void;
  /**
   * A game's start taken away (`planGameCombine`): the lower game's points
   * join the upper, and the games after it move up one. For one game the
   * analysis cut in two.
   */
  combineGames(game: LabelGame, direction: GameCombineDirection): void;
  /**
   * A game's only point moved into the game above or below it. Its own game
   * is left with nothing, so it is gone and the games after it move up one.
   */
  movePointToGame(pointId: string, to: LabelGame): void;
  /**
   * The game of `pointId` made a tiebreak (`planTiebreakFold`): it and every
   * point after it in the set are one game, served one then two each. For a
   * tiebreak the analysis cut into "games" as the serve changed hands, and
   * for a deciding set played as a match tiebreak.
   */
  makeTiebreak(pointId: string, type: "tiebreak" | "match_tiebreak"): void;
  /**
   * The game of `pointId` given to the other player (`planGameServer`):
   * every point of an ordinary game, or a tiebreak's whole order from its
   * first point. A point whose strokes then disagree changes hands.
   */
  switchGameServer(pointId: string): void;
  /** A tiebreak made an ordinary game again (`planGameType`). */
  makeOrdinaryGame(pointId: string): void;
  /**
   * A point the analysis never saw, added beside `anchorPointId` with its
   * serve (`planInsertedPoint`). It is timed halfway to the point next to
   * it, since that gap is where it was played.
   */
  insertPoint(anchorPointId: string, position: "before" | "after"): void;
  /** Compare mode: how the rows agree with the analyst's final labels. */
  compare: { yours: Agreement; analysis: Agreement } | null;
  /**
   * "Can't see this point": its shots left out, its winner kept, and it is
   * checked. Said of one already marked, the mark comes off again.
   * True when it is now marked.
   */
  toggleUnseenPoint(pointId: string): boolean;
  /** The same for the whole game of `pointId`. */
  toggleUnseenGame(pointId: string): boolean;
  /** Who won a point (`winPointRows`): the count follows. */
  winPoint(pointId: string, side: LabelSide): void;
  /** Who won the game of `pointId` (`winGameRows`): the count follows. */
  winGame(pointId: string, side: LabelSide): void;
  /** Start again from the analysis an analyst labelled, scored against their labels. */
  startCompare(
    analysis: LabelPoint[],
    truth: LabelPoint[],
    calls: VendorCalls,
  ): void;
  /** Back to the match's own points. */
  stopCompare(): void;
  /** The last refusal ("This is the point's first shot…"), until the next edit. */
  notice: string | null;
  clearNotice(): void;
  /** Say something on the notice line: a refusal from outside the rows. */
  say(text: string): void;
}

/** A save whose answer has not come: it may be what is stored now. */
export interface Unanswered {
  rows: readonly LabelPoint[];
  adScoring: boolean;
  /** The points as stored before it (`CleanSession.stored`). */
  from: readonly LabelPoint[];
  /** Sent again as it was until it is answered; else only named to the next. */
  again: boolean;
}

/** What a save left stored (`CheckSaved`), for the next one to stand on. */
export interface Stored {
  /** Points this save left as they were: unfinished, or tied to one that is. */
  putBack: readonly string[];
  sourceIds: readonly string[];
  keys: SourceKeys;
  opened: string | null;
  /** Points it held back: still only in this browser. */
  held: readonly { pointId: string }[];
}

/**
 * What the match has stored of this check. A visit begins with the points it
 * was opened on; each save moves this on, and nothing else, so the edits are
 * still read against the match as it was when the checker arrived.
 */
interface Base {
  keys: SourceKeys;
  /** The scoring they are counted with. */
  ad: boolean;
  ids: readonly string[];
  /** The rows as last saved; the opening ones until then. */
  rows: readonly LabelPoint[];
  /** The backup the check began with; null until its first save. */
  opened: string | null;
  held: boolean;
  /**
   * The opening points, once a save has moved the match past them; null
   * before, when the page's own are them.
   */
  from: readonly MatchPoint[] | null;
  /** The page's points at that save, by key: older than it until they change. */
  page: string | null;
  /** Each point as it is stored: one a save held back is not as in `rows`. */
  stored: readonly LabelPoint[];
  unanswered: Unanswered | null;
  /** `CleanSession.goesAlone`. */
  goesAlone: boolean;
}

/** The page that keeps each match's copy: the last one opened on it. */
const writers = new Map<string, object>();

/** The points as a save left them: its rows, and as they were where it held one back. */
export function storedAfter(
  was: readonly LabelPoint[],
  sent: readonly LabelPoint[],
  putBack: readonly string[],
): LabelPoint[] {
  const back = new Set(putBack);
  return [
    ...sent.filter((row) => !back.has(row.id)),
    ...was.filter((row) => back.has(row.id)),
  ];
}

const sameRows = (a: readonly LabelPoint[], b: readonly LabelPoint[]) =>
  a === b || (a.length === b.length && a.every((row, i) => row === b[i]));

/** One step of Undo: the rows, and the scoring they are counted with. */
interface Step {
  rows: LabelPoint[];
  adScoring: boolean;
  /** Where the edit that made this step was made. */
  at?: string | null;
  shot?: string | null;
}

interface History {
  past: Step[];
  now: Step;
  future: Step[];
}

/** A history kept before a step held its scoring: every step, the match's own. */
interface RowsHistory {
  past: LabelPoint[][];
  now: LabelPoint[];
  future: LabelPoint[][];
}

/**
 * A kept history, read back under the match's scoring as it is now. Where Edit
 * match changed that since, the steps counted with the old one are counted
 * with the new: the cleaner's own edits stay, and the rows as they stand are
 * recounted, as the saved points were.
 */
export function readHistory(
  kept: History | RowsHistory,
  adScoring: boolean,
  /** The match's scoring when this was kept; absent, nothing says it moved. */
  keptAd: boolean = adScoring,
  start: LabelStartScore | null = null,
  matchScore: MatchScore | null = null,
): History {
  const at = (rows: LabelPoint[]): Step => ({ rows, adScoring: keptAd });
  const old = kept as RowsHistory;
  const steps: History = Array.isArray(kept.now)
    ? { past: old.past.map(at), now: at(old.now), future: old.future.map(at) }
    : (kept as History);
  if (keptAd === adScoring) return steps;
  const recount = ({ rows, at }: Step): Step => ({
    at,
    rows: recountRows(rows, adScoring, matchScore, start),
    adScoring,
  });
  // Every step said the old scoring or the cleaner's change to the new one:
  // both are the new one now.
  return {
    past: steps.past.map(recount),
    now: recount(steps.now),
    future: [],
  };
}

/**
 * Whether counting `before` the new way is all that parts it from the points
 * as they are `now`. The keys (`sourceKeysOf`) cannot say: a change of scoring
 * may itself move a point's game, its server and who hit what, so another
 * save's fix to one of those looks the same to them.
 */
export function onlyRecounted(
  before: readonly LabelPoint[],
  now: readonly LabelPoint[],
  adScoring: boolean,
  /** The entered score, as the change itself was counted with. */
  matchScore: MatchScore | null,
): boolean {
  const facts = (rows: readonly LabelPoint[]) =>
    JSON.stringify(
      rows.map((p) => [
        p.id,
        p.setNumber,
        p.gameNumber,
        p.server,
        p.checkedAt !== null,
        p.shots.map((s) => [s.id, s.hitter]),
      ]),
    );
  return facts(recountRows(before, adScoring, matchScore, null)) === facts(now);
}

/**
 * The point an edit was made on: the open one where the edit touched it, else
 * the first it did. Read before the rows settle, so a fix the edit brings to
 * another game is never taken for it. Null where no point changed.
 */
export function editedAt(
  before: readonly LabelPoint[],
  edited: readonly LabelPoint[],
  open: string | null,
): string | null {
  if (before === edited) return null;
  const was = new Map(before.map((p) => [p.id, p]));
  const touched = edited.filter((p) => was.get(p.id) !== p);
  if (touched.some((p) => p.id === open)) return open;
  return touched[0]?.id ?? null;
}

function placeOf(step: Step | undefined): EditPlace | null {
  return step?.at ? { pointId: step.at, shotId: step.shot ?? undefined } : null;
}

/** A history with nothing to undo. */
function freshHistory(rows: LabelPoint[], adScoring: boolean): History {
  return { past: [], now: { rows, adScoring }, future: [] };
}

function pointOfShot(rows: readonly LabelPoint[], shotId: string) {
  return rows.find((p) => p.shots.some((s) => s.id === shotId)) ?? null;
}

/** A shot change, with the point's ending following it as the console's does. */
function withShotChange(
  rows: readonly LabelPoint[],
  shotId: string,
  change: (shot: LabelPoint["shots"][number]) => LabelPoint["shots"][number],
): LabelPoint[] {
  const before = pointOfShot(rows, shotId);
  if (!before) return [...rows];
  const after: LabelPoint = {
    ...before,
    shots: before.shots.map((s) => (s.id === shotId ? change(s) : s)),
  };
  const ending = endingPatchForShotChange(before, after, false);
  const settled = ending ? applyLabelPointPatch(after, ending) : after;
  return replace(rows, before.id, () => settled);
}

/**
 * A shot's own values patched, and the console's volley link with it
 * (`volleyLinkWrites`): a ball taken out of the air never bounced, so the
 * stroke before a volley or an overhead "lands" where that stroke met it.
 * Making a stroke one, or placing either of the two ends, moves the other.
 */
export function patchShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
  patch: LabelShotPatch,
): LabelPoint[] {
  const before = pointOfShot(rows, shotId)?.shots.find((s) => s.id === shotId);
  if (!before) return [...rows];
  return withVolleyLink(
    withShotChange(rows, shotId, (s) => applyLabelShotPatch(s, patch)),
    shotId,
    before,
    patch,
  );
}

function withVolleyLink(
  rows: LabelPoint[],
  shotId: string,
  before: LabelPoint["shots"][number],
  patch: LabelShotPatch,
  /** Placed on the court: the other end follows from wherever it was. */
  always = false,
): LabelPoint[] {
  const point = pointOfShot(rows, shotId);
  if (!point) return rows;
  let next = rows;
  for (const write of volleyLinkWrites({
    point,
    shotId,
    before,
    patch,
    ghosts: false,
    always,
  })) {
    next = withShotChange(next, write.shotId, (s) =>
      applyLabelShotPatch(s, write.patch),
    );
  }
  return next;
}

/** A point's ending, ended-by and winner as its strokes now read (`deriveEnding`). */
function settleEnding(rows: readonly LabelPoint[], id: string): LabelPoint[] {
  return replace(rows, id, settlePointEnding);
}

/**
 * A point ticked as checked, or unticked. A checked point says how it ended:
 * one the analysis left with no ending (`result_type_unknown`) takes it from
 * its strokes as they stand (`settledEnding`), the way every call does, so a
 * check never saves a point with nothing to show for it. Where the strokes
 * cannot say either, the check is refused: `asks` when the point has the
 * question that answers it (`endingCheck`).
 */
export function checkPointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  checkedAt: string | null,
): LabelPoint[] | { error: string; asks: boolean } {
  const point = rows.find((p) => p.id === pointId);
  if (!point) {
    return { error: "That point is not in this match.", asks: false };
  }
  const tick = (list: readonly LabelPoint[]) =>
    replace(list, pointId, (p) => ({ ...p, checkedAt }));
  if (checkedAt === null || isNonPointEnding(point.ending)) return tick(rows);
  if (point.ending !== null && point.winner !== null) return tick(rows);
  if (playedOffVideo(point)) return tick(rows);
  if (settledEnding(point) === null) {
    // The point just ticked: "this point", never a number the list does
    // not show.
    return endingCheck(point, NO_CALLS)?.kind === "last_shot"
      ? {
          error: "Say how the last shot landed to check this point.",
          asks: true,
        }
      : {
          error:
            "This point has no ending yet. Call its last shot in, out or net, then check it.",
          asks: false,
        };
  }
  return tick(settleEnding(rows, pointId));
}

/** The last ball called by the answer to its question, and the ending read off it. */
export function answerLastShotRows(
  rows: readonly LabelPoint[],
  pointId: string,
  shotId: string,
  result: "in" | "out" | "net",
): LabelPoint[] {
  return settleEnding(
    callShotRows(rows, shotId, { result, result_called: true }),
    pointId,
  );
}

/**
 * Kept rows read again: ones kept before a checked point's missing ending was
 * filled in take it now. Each row is read once, so one the history holds in
 * several steps stays one object, and an untouched one still reads as such.
 */
function keptRowsReader(): (rows: LabelPoint[]) => LabelPoint[] {
  const points = new Map<LabelPoint, LabelPoint>();
  const lists = new Map<LabelPoint[], LabelPoint[]>();
  const read = (row: LabelPoint) => {
    let next = points.get(row);
    if (!next) points.set(row, (next = withCheckedEnding(row)));
    return next;
  };
  return (rows) => {
    let next = lists.get(rows);
    if (!next) lists.set(rows, (next = rows.map(read)));
    return next;
  };
}

/** A point split at a shot, as the console splits it, endings read again. */
export function splitRows(
  rows: readonly LabelPoint[],
  pointId: string,
  shotId: string,
  newId: string,
): LabelPoint[] | { error: string } {
  const plan = planPointSplit(rows, pointId, shotId);
  if ("error" in plan) return plan;
  const draft = draftSplitPoint(plan.write.insert, newId);
  const split = applyPointSplit(rows, pointId, draft, plan.write);
  return settleEnding(settleEnding(split, pointId), newId);
}

/** A stroke added to a point, as the console's "Add shot" seeds it. */
export function addShotRows(
  rows: readonly LabelPoint[],
  pointId: string,
  afterShotId: string | null,
  newId: string,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point) return { error: "That point is not in this match." };
  const plan = planAddedShot(point, afterShotId, null);
  if ("error" in plan) return plan;
  const shot: LabelShot = {
    id: newId,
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
  return replace(rows, pointId, (p) => ({
    ...p,
    status: p.status === "added" ? "added" : "edited",
    shots: orderLabelShots([...p.shots, shot]),
  }));
}

/**
 * A stroke out of its rally, as the console's Delete shot keeps it: marked
 * deleted (so Undo and Reset shot bring it back), the point's ending read
 * again from the strokes left. One the cleaner added is taken out whole. Nothing to confirm: Undo is one key away.
 */
export function deleteShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
): LabelPoint[] {
  const deleted = withShotChange(rows, shotId, (s) =>
    applyShotDelete(s, "other"),
  );
  // A shot the cleaner added themself is simply gone, as in the console
  // (`isWithdrawnAdd`): there is no reading of the analysis's to keep greyed
  // or put back. Undo brings it back.
  return deleted.map((point) =>
    point.shots.some((shot) => shot.id === shotId && isWithdrawnAdd(shot))
      ? { ...point, shots: point.shots.filter((shot) => shot.id !== shotId) }
      : point,
  );
}

/**
 * A point's own patch (its ending, its error kind). One exception: a point
 * the cleaner added themself and then calls not a point is simply gone, as a
 * stroke they added and deleted is (`deleteShotRows`): there is no reading of
 * the analysis's to keep greyed or count again. Only a point made of strokes
 * they added; one split off another holds the analysis's strokes and stays.
 * Undo brings it back.
 */
export function patchPointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  patch: LabelPointPatch,
): LabelPoint[] {
  const point = rows.find((p) => p.id === pointId);
  if (
    point &&
    patch.ending === "not_a_point" &&
    point.status === "added" &&
    point.shots.every((s) => s.status === "added" || isWithdrawnAdd(s))
  ) {
    return withdrawInsertedPoint(rows, pointId);
  }
  return replace(rows, pointId, (p) => applyLabelPointPatch(p, patch));
}

export function restoreShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
): LabelPoint[] {
  return withShotChange(rows, shotId, applyShotRestore);
}

/** Shots a miss took with it, not ones deleted by hand. */
const isDeadBall = (s: LabelShot) =>
  s.status === "deleted" &&
  (s.deleteReason === "dead_ball_after_point" ||
    s.deleteReason === "dead_ball_after_fault");

/** A shot's call, with what a miss takes after it or an "in" gives back. */
export function callShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
  patch: LabelShotPatch,
  /** False when the patch places the ball itself: nothing is worked out. */
  estimate = true,
): LabelPoint[] {
  const point = pointOfShot(rows, shotId);
  const before = point?.shots.find((s) => s.id === shotId);
  if (!point || !before) return [...rows];
  const called = withShotChange(rows, shotId, (s) => {
    const next = applyLabelShotPatch(s, patch);
    if (!estimate) return next;
    // A landing nobody measured goes where the new call puts it: called
    // out, past the line; in the net, short of it (`landingForCall`).
    const landing = landingForCall(next, NO_HANDS);
    return landing ? applyLabelShotPatch(next, landing) : next;
  });
  const shots = called.find((p) => p.id === point.id)!.shots;
  // Without `result_called` the rule keeps its cap of two: a longer tail may
  // be a second point, which "Did the point end here?" asks about.
  const { result_called: _called, ...read } = patch;
  const taken = new Set(
    deadBallsAfterMiss(shots, shotId, before, read, false).map((s) => s.id),
  );
  const ordered = orderLabelShots(shots);
  const back =
    patch.result === "in" || patch.result === null
      ? ordered.slice(ordered.findIndex((s) => s.id === shotId) + 1)
      : [];
  // Only the run right after it: past a live shot they are another miss's.
  const returned = new Set<string>();
  for (const s of back) {
    if (!isDeadBall(s)) break;
    returned.add(s.id);
  }
  if (taken.size === 0 && returned.size === 0) return called;
  return settleEnding(
    replace(called, point.id, (p) => ({
      ...p,
      shots: p.shots.map((s) =>
        taken.has(s.id)
          ? applyShotDelete(s, deadBallReason(before.stroke))
          : returned.has(s.id)
            ? applyShotRestore(s)
            : s,
      ),
    })),
    point.id,
  );
}

/**
 * Where a serve just called a let was played again: the point after it, when
 * that is the same game's, opens with the same player's serve, and is served
 * from the same side. Null when the point holds its own replay, a serve after
 * the let, or when either side is unknown.
 */
export function letReplayedIn(
  rows: readonly LabelPoint[],
  shotId: string,
): string | null {
  const point = pointOfShot(rows, shotId);
  if (!point || isNonPointEnding(point.ending)) return null;
  const live = liveShotsInOrder(point, true);
  const at = live.findIndex((s) => s.id === shotId);
  if (at === -1 || !isLetServe(live[at])) return null;
  if (live.slice(at + 1).some((s) => isServeStroke(s.stroke))) return null;
  const next = combineNeighbour(rows, point.id, "below");
  if (!next || crossesGame(point, next) || isNonPointEnding(next.ending)) {
    return null;
  }
  const again = liveShotsInOrder(next, true)[0];
  if (!again || !isServeStroke(again.stroke)) return null;
  if (again.hitter === null || again.hitter !== live[at].hitter) return null;
  const sides = serveSidesOf([point, next]);
  const side = labelledServeSide(point) ?? sides[point.id];
  const nextSide = labelledServeSide(next) ?? sides[next.id];
  return side && side === nextSide ? next.id : null;
}

/**
 * The serve after a let is the same serve again: a first serve after a first
 * serve's let, a second after a second's. The analysis counts the let as the
 * first, so it files the replay as a second. Left alone where a miss came
 * between, or where the second serve still follows.
 */
export function replayedServeRows(
  rows: readonly LabelPoint[],
  pointId: string,
): LabelPoint[] {
  const point = rows.find((p) => p.id === pointId);
  if (!point) return [...rows];
  const serves = liveShotsInOrder(point, true).filter((s) =>
    isServeStroke(s.stroke),
  );
  const first = firstServeAfterLet(point, true);
  if (first) {
    return patchShotRows(rows, first.params.shotId, { stroke: "first_serve" });
  }
  const at = serves.findIndex(
    (s, i) =>
      isLetServe(s) &&
      s.stroke === "second_serve" &&
      serves[i + 1]?.stroke === "first_serve" &&
      serves[i + 1].hitter === s.hitter &&
      !serves.slice(i + 2).some((later) => later.stroke === "second_serve"),
  );
  return at === -1
    ? [...rows]
    : patchShotRows(rows, serves[at + 1].id, { stroke: "second_serve" });
}

/**
 * A shot's call from the list or the keys. A serve called a let takes in the
 * point it was played again as (`letReplayedIn`), in the same step of Undo.
 * The joined point stays checked only if both halves were.
 */
export function callAndCombineRows(
  rows: readonly LabelPoint[],
  shotId: string,
  patch: LabelShotPatch,
): LabelPoint[] {
  const called = callShotRows(rows, shotId, patch);
  if (patch.result !== "let") return called;
  const nextId = letReplayedIn(called, shotId);
  const point = pointOfShot(called, shotId);
  if (!point) return called;
  const alone = () => replayedServeRows(called, point.id);
  if (!nextId) return alone();
  const plan = planPointCombine(called, point.id, "below");
  if ("error" in plan) return alone();
  const nextChecked = called.find((p) => p.id === nextId)?.checkedAt ?? null;
  return replace(
    replayedServeRows(applyPointCombine(called, plan.write), point.id),
    point.id,
    (p) => (nextChecked === null ? { ...p, checkedAt: null } : p),
  );
}

/**
 * Whether the last step called a serve a let and took in the point after it:
 * the list says so, since a row went. Combining by hand says nothing.
 */
export function combinedByLet(
  before: readonly LabelPoint[],
  after: readonly LabelPoint[],
): boolean {
  const was = new Map(before.map((p) => [p.id, p]));
  const took = after.some(
    (p) => isCombinedTombstone(p) && was.get(p.id)?.status !== "deleted",
  );
  if (!took) return false;
  const calledLet = (s: LabelShot) => isLetServe(s) && s.resultCalled;
  const lets = new Set(
    before.flatMap((p) => p.shots.filter(calledLet).map((s) => s.id)),
  );
  return after.some((p) =>
    p.shots.some((s) => calledLet(s) && !lets.has(s.id)),
  );
}

/**
 * A hit or a landing placed on the court (`positionPatch`). Where the ends
 * now read the ball out, in the net or back in, the point follows as it does
 * for a call: a miss takes the one or two strokes after it, and a ball put
 * back in gives them back.
 *
 * A hit also says which end both players are at, so the shots after it in the
 * game follow (`settleEnds`), and a hit moved across the net keeps its ball
 * going over it (`landingAcross`).
 *
 * A ball met in the air has one place, not two: a landing placed before a
 * volley or an overhead is where that shot was hit, and the other way round,
 * however far apart the analysis had them.
 *
 * A landing placed inside the court on a shot with no hit position is called
 * in (`blindCall`): its ends cannot say so without the hit.
 */
export function placeShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
  end: "contact" | "landing",
  at: { x: number; y: number },
  startScore: LabelStartScore | null = null,
): LabelPoint[] {
  const shot = pointOfShot(rows, shotId)?.shots.find((s) => s.id === shotId);
  if (!shot) return [...rows];
  const placed = withPlaced(
    placedRows(rows, shot, end, at, startScore),
    shotId,
    end,
  );
  return end === "contact" ? settleEnds(placed, startScore) : placed;
}

/**
 * The call a landing placed at `at` makes on a shot nobody knows the hit of,
 * read as hit from its player's end where the game says which that is, else
 * from across the net. With no side to serve from, either service box counts.
 * In is a call; a miss is one only where it takes back an in a person gave,
 * by placing it or from the menu (the last thing they did counts), since the
 * end it was hit from may be a guess. Null leaves the call be.
 */
function blindCall(
  rows: readonly LabelPoint[],
  shot: LabelShot,
  at: { x: number; y: number },
  startScore: LabelStartScore | null,
): LabelShotPatch | null {
  if (shot.contactX !== null && shot.contactY !== null) return null;
  if (isLetServe(shot)) return null;
  const far = hitterFarAt(rows, shot.id, startScore) ?? at.y < BASELINE_M;
  const result = deriveShotResult({
    stroke: shot.stroke,
    contact_x: shot.contactX ?? 0,
    contact_y: far ? BASELINE_M * 2 : 0,
    landing_x: at.x,
    landing_y: at.y,
  });
  const takesBack = shot.resultCalled && shot.result === "in";
  return result === "in" || takesBack ? { result, result_called: true } : null;
}

function placedRows(
  rows: readonly LabelPoint[],
  shot: LabelShot,
  end: "contact" | "landing",
  at: { x: number; y: number },
  startScore: LabelStartScore | null,
): LabelPoint[] {
  const shotId = shot.id;
  const across = end === "contact" ? landingAcross(shot, at.y) : null;
  const patch: LabelShotPatch = {
    ...across,
    ...positionPatch({ ...labelShotValues(shot), ...across }, end, at),
    ...(end === "landing" ? blindCall(rows, shot, at, startScore) : null),
  };
  // Only the end placed moves another shot. A landing that crossed with its
  // hit is this shot's own: `settleEnds` turns the shots after it.
  const { landing_x: _x, landing_y: _y, ...hitOnly } = patch;
  const placed =
    "result" in patch && patch.result !== shot.result
      ? callShotRows(rows, shotId, patch, false)
      : withShotChange(rows, shotId, (s) => applyLabelShotPatch(s, patch));
  return withVolleyLink(placed, shotId, shot, across ? hitOnly : patch, true);
}

/**
 * A shot put into the net on the court: it lands on the net line at `x`, is
 * called Net, and the point ends there (`endPointRows`). A first serve is a
 * fault and no more: what follows it is the call's own rule
 * (`callShotRows`), so it keeps its second serve. A second serve into the net
 * is a double fault, and ends the point like any other ball.
 */
export function netShotRows(
  rows: readonly LabelPoint[],
  shotId: string,
  x: number,
  newId: string,
): LabelPoint[] | { error: string } {
  const point = pointOfShot(rows, shotId);
  const shot = point?.shots.find((s) => s.id === shotId);
  if (!point || !shot) return { error: "That shot is not in this point." };
  const landing = { landing_x: x, landing_y: BASELINE_M };
  if (shot.stroke === "first_serve") {
    return callShotRows(
      rows,
      shotId,
      { ...landing, result: "net", result_called: true },
      false,
    );
  }
  const placed = withShotChange(rows, shotId, (s) =>
    applyLabelShotPatch(s, landing),
  );
  return endPointRows(placed, point.id, shotId, newId, "net");
}

/** "Did the point end here?" answered yes, in one step back. */
export function endPointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  shotId: string,
  newId: string,
  call: "out" | "net" = "out",
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  const live = point ? liveShotsInOrder(point, false) : [];
  const at = live.findIndex((s) => s.id === shotId);
  if (at === -1) return { error: "That shot is not in this point." };
  const after = live.slice(at + 1);
  const called =
    live[at].result === "net"
      ? [...rows]
      : withShotChange(rows, shotId, (s) =>
          applyLabelShotPatch(s, { result: call, result_called: true }),
        );
  // A serve after it is a point of its own, with every shot from there on.
  const serve = after.findIndex((s) => isServeStroke(s.stroke));
  let next: LabelPoint[] = called;
  if (serve !== -1) {
    const split = splitRows(called, pointId, after[serve].id, newId);
    if ("error" in split) return split;
    next = split;
  }
  const stray = new Set(
    (serve === -1 ? after : after.slice(0, serve)).map((s) => s.id),
  );
  return settleEnding(
    replace(next, pointId, (p) => ({
      ...p,
      status: p.status === "added" ? "added" : "edited",
      shots: p.shots.map((s) =>
        stray.has(s.id)
          ? applyShotDelete(s, deadBallReason(live[at].stroke))
          : s,
      ),
    })),
    pointId,
  );
}

/** A point's players switched (`planPlayerSwitch`): every hitter, the winner, ended by. */
function switchPointRow(point: LabelPoint): LabelPoint {
  const plan = planPlayerSwitch(point);
  if (!("ok" in plan)) return point;
  const switched = applyPlayerSwitch(point, plan.write);
  return applyShotSwaps([switched], plan.shots)[0];
}

/** A game given its server (`planGameServer`); null when it cannot be. */
function gameServerRows(
  rows: readonly LabelPoint[],
  game: LabelGame,
  server: LabelSide,
): LabelPoint[] | null {
  const plan = planGameServer(rows, game, server);
  if (!("ok" in plan)) return null;
  const writes = new Map(plan.writes.map((w) => [w.id, w]));
  return applyShotSwaps(
    rows.map((point) => {
      const write = writes.get(point.id);
      if (!write) return point;
      return {
        ...point,
        server: write.server,
        status: write.status,
        ...(write.winner !== undefined ? { winner: write.winner } : {}),
        ...(write.ended_by !== undefined ? { endedBy: write.ended_by } : {}),
      };
    }),
    plan.shots,
  );
}

/**
 * A shot given to the other player. On a serve that says more than one row
 * (serve-hitter.ts): the rally behind it was hit the other way round, so the
 * whole point changes hands, and where the point's server was the old
 * hitter, so does its game's server (a tiebreak's whole order). The console
 * asks before it writes this; cleaning writes it, in one step of Undo. Any
 * other shot is only itself.
 */
export function hitterRows(
  rows: readonly LabelPoint[],
  shotId: string,
  hitter: LabelSide,
): LabelPoint[] {
  const alone = () =>
    withShotChange(rows, shotId, (s) => applyLabelShotPatch(s, { hitter }));
  const follow = planServeHitterFollow(rows, shotId, hitter);
  if (!follow) return alone();
  if (follow.run === "switch-point") {
    return replace(rows, follow.pointId, switchPointRow);
  }
  if (!follow.game) return alone();
  const from = follow.run === "patch-then-game-server" ? alone() : [...rows];
  const { game, first } = follow.game;
  const served = gameServerRows(from, game, first);
  return served ? withServerPicked(served, game) : alone();
}

/**
 * One player serves every point of an ordinary game, as the console holds
 * its games to (game-serve-fix.ts). A point whose `server` is not the
 * game's takes it (and its players switch when its strokes then disagree);
 * a point whose rows read as the other player serving changes hands whole;
 * a serve alone given to the wrong player is given to the server. With the
 * console's own limits: never a game where more than a third of the points
 * disagree (two games filed as one), never a serve whose hitter the cleaner
 * set, never a tiebreak. Each pass puts right the first such game.
 */
export function settleServerRows(rows: readonly LabelPoint[]): LabelPoint[] {
  let now = rows as LabelPoint[];
  const done = new Set<string>();
  for (let pass = 0; pass < 24; pass += 1) {
    const fix = gameServeFix(now);
    if (!fix) break;
    const key = gameServeFixKey(fix);
    if (done.has(key)) break;
    done.add(key);
    if (fix.kind === "server") {
      const served = gameServerRows(now, fix.game, fix.server);
      if (!served) break;
      now = served;
    } else if (fix.kind === "switch") {
      const ids = new Set(fix.pointIds);
      now = now.map((point) =>
        ids.has(point.id) ? switchPointRow(point) : point,
      );
    } else {
      const ids = new Set(fix.shotIds);
      now = now.map((point) =>
        point.shots.some((shot) => ids.has(shot.id))
          ? {
              ...point,
              shots: point.shots.map((shot) =>
                ids.has(shot.id)
                  ? applyLabelShotPatch(shot, { hitter: fix.server })
                  : shot,
              ),
            }
          : point,
      );
    }
  }
  return now;
}

/**
 * Who serves, game to game and through a tiebreak, as the console reads it:
 *
 * - Servers alternate. Two ordinary games in a row served by one player has
 *   one of them filed under the wrong server; where the serves themselves
 *   settle which (game-serve-order.ts `autofix`: nobody's strokes change
 *   hands), that game takes the other player.
 * - A tiebreak is served one, then two each (tiebreak-serve.ts). Points off
 *   that order take the server it gives, and a point whose serve is the
 *   other player's changes hands. Only where nobody changes hands, or every
 *   point of the tiebreak is checked: a point missing from a tiebreak
 *   shifts every turn after it, and unchecked that would flip good points.
 */
export function settleServeOrderRows(
  rows: readonly LabelPoint[],
): LabelPoint[] {
  let now = rows as LabelPoint[];
  const done = new Set<string>();
  for (let pass = 0; pass < 24; pass += 1) {
    const repeat = gameServeRepeats(now, undefined, { byStrokes: true }).find(
      (r) => r.autofix,
    );
    const order = repeat
      ? undefined
      : tiebreakServeOrders(now).find(
          (o) =>
            o.switched === 0 ||
            now.every(
              (p) =>
                p.status === "deleted" ||
                p.checkedAt !== null ||
                gameKey(p) !== gameKey(o.game),
            ),
        );
    if (!repeat && !order) break;
    const game = repeat ? repeat.game : order!.game;
    const server = repeat ? repeat.expected : order!.first;
    const key = `${gameKey(game)}:${server}:${repeat ? "repeat" : "tiebreak"}`;
    if (done.has(key)) break;
    done.add(key);
    let next = gameServerRows(now, game, server);
    if (!next) break;
    if (order) {
      // Served by the right player, hit by the wrong one: the game's server
      // operation leaves these alone, so they switch by hand.
      const ids = new Set(
        order.off.filter(servedRightHitWrong).map((off) => off.pointId),
      );
      next = next.map((point) =>
        ids.has(point.id) ? switchPointRow(point) : point,
      );
    }
    now = next;
  }
  return now;
}

/**
 * A point as the room holds it: `serverPicked` once the cleaner said who
 * served its game. `carryServerRows` never overrules that.
 */
type PickedPoint = LabelPoint & { serverPicked?: true };

/** The rows with `game` marked as served by who the cleaner said. */
function withServerPicked(
  rows: readonly LabelPoint[],
  game: LabelGame,
): LabelPoint[] {
  return rows.map((p): PickedPoint =>
    gameKey(p) === gameKey(game) ? { ...p, serverPicked: true } : p,
  );
}

/** Each fully checked game's server, by `gameKey`. */
function checkedServers(rows: readonly LabelPoint[]): Map<string, LabelSide> {
  const servers = new Map<string, LabelSide>();
  const open = new Set<string>();
  for (const p of rows) {
    if (p.status === "deleted") continue;
    const key = gameKey(p);
    if (p.checkedAt === null) open.add(key);
    if (p.server && !servers.has(key)) servers.set(key, p.server);
  }
  for (const key of open) servers.delete(key);
  return servers;
}

/**
 * The server carried on from a game that `before` did not have fully checked,
 * or had under another server: the next game is the other player's, as the
 * label console carries it (game-serve-order.ts `serveRepeatToSettle`), and
 * so are the games after it. A game's points switch players where their
 * strokes disagree with its new server.
 *
 * Only on that step, so a server given back afterwards stays. Never a game
 * with a checked point, one whose server the cleaner picked, or games that
 * read as one split tiebreak; and never from a game its points do not finish,
 * which is often half of one the analysis cut in two.
 */
export function carryServerRows(
  before: readonly LabelPoint[],
  rows: LabelPoint[],
  adScoring: boolean,
  matchScore: MatchScore | null = null,
  start: LabelStartScore | null = null,
): LabelPoint[] {
  const was = checkedServers(before);
  const settled = new Set(
    [...checkedServers(rows)]
      .filter(([key, server]) => was.get(key) !== server)
      .map(([key]) => key),
  );
  if (settled.size === 0) return rows;
  const folded = foldedPointIds(
    tiebreakFolds(
      rows,
      adScoring,
      matchTiebreakSet(matchScore, 3),
      start,
      enteredScore(null, matchScore),
    ),
  );
  const picked = new Set(
    rows
      .filter((p) => p.status !== "deleted" && (p as PickedPoint).serverPicked)
      .map(gameKey),
  );
  let now = rows;
  for (const key of settled) {
    const repeat = serveRepeatToSettle(
      gameServeRepeats(now, folded).filter(
        (one) => gameKey(one.other.game) === key,
      ),
      now,
      // Its winners as they stand now: a run switches some.
      decidedGames(labelScores(now, adScoring, start).games),
      picked,
    );
    for (const { game, server } of repeat?.run ?? []) {
      now = gameServerRows(now, game, server) ?? now;
    }
  }
  return now;
}

/**
 * Games that put their own boundaries right, as the console's do
 * (game-auto-shift.ts): once every point of the games involved is checked,
 * where a game ends is arithmetic, so a game running past the point that
 * decided it hands the rest on, and one stopping short takes the next
 * game's first points. Never on an unchecked point, where a game that does
 * not add up is more often a wrong winner, and never on a game the cleaner
 * said is right as it stands. Each pass fixes the first such game; the next
 * may then be ready.
 */
export function settleGameRows(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  start: LabelStartScore | null = null,
): LabelPoint[] {
  let now = rows as LabelPoint[];
  const done = new Set<string>();
  for (let pass = 0; pass < 24; pass += 1) {
    const fix = autoGameFix(now, adScoring, null, start);
    if (!fix) break;
    const key = autoGameFixKey(fix);
    if (done.has(key)) break;
    done.add(key);
    const from =
      fix.kind === "shift"
        ? now.find((p) => p.id === fix.fromPointId)
        : now.find((p) => p.status !== "deleted" && gameKey(p) === fix.gameKey);
    if (!from || from.setNumber === null || from.gameNumber === null) break;
    // "It's right" on the game: its count is the cleaner's to keep.
    const first = now.find(
      (p) => p.status !== "deleted" && gameKey(p) === gameKey(from),
    );
    if (first?.dismissed.includes(GAME_RIGHT_KEY)) break;
    if (fix.kind === "shift") {
      const moved = shiftRows(now, adScoring, fix.fromPointId, start);
      if ("error" in moved) break;
      now = moved;
    } else {
      const plan = planGamePullFrom(
        now,
        { setNumber: from.setNumber, gameNumber: from.gameNumber },
        adScoring,
        start,
      );
      if (!("ok" in plan)) break;
      now = applyShotSwaps(applyGameShift(now, plan.writes), plan.shots);
    }
  }
  return now;
}

/**
 * Sets that put their own edge right, as the console's do (set-cut.ts): the
 * games after the one that reaches the entered score belong to the next set,
 * and a set left short by two games made one takes the next set's first game
 * back. The entered score is only read. Games past the last set it holds stay
 * where they are: there is no next set to give them to, and the flag says so.
 */
export function settleSetRows(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  matchScore: MatchScore | null,
  start: LabelStartScore | null = null,
): LabelPoint[] {
  let now = rows as LabelPoint[];
  const entered = enteredScore(null, matchScore);
  if (!entered) return now;
  const tiebreakSet = matchTiebreakSet(matchScore, 3);
  const done = new Set<string>();
  for (let pass = 0; pass < 24; pass += 1) {
    const plan = planSetCut(now, adScoring, entered, tiebreakSet, start);
    if ("error" in plan) break;
    const { cut, writes } = plan;
    const to = cut.join ? cut.setNumber : cut.setNumber + 1;
    const key = setCutKey(cut);
    if (done.has(key)) break;
    if ((entered[to - 1] ?? []).every((games) => games === 0)) break;
    done.add(key);
    // A SwingVision match numbers its games from 1 in every set, so a game
    // moved across could land on a number the other set holds, and the two
    // would read as one. It takes a number nobody has instead; the save
    // numbers games in play order anyway.
    const numbers = (list: readonly LabelPoint[]) =>
      list.flatMap((p) => (p.gameNumber === null ? [] : [p.gameNumber]));
    const held = new Set(numbers(now.filter((p) => p.setNumber === to)));
    let free = Math.max(0, ...numbers(now));
    const renumbered = new Map<number, number>();
    for (const { game_number: n } of writes) {
      if (n === null || !held.has(n) || renumbered.has(n)) continue;
      free += 1;
      renumbered.set(n, free);
    }
    now = applyGameShift(
      now,
      writes.map((w) => ({
        ...w,
        game_number: renumbered.get(w.game_number) ?? w.game_number,
      })),
    );
  }
  return now;
}

/**
 * The game of `pointId` and the rest of its set, folded into one tiebreak
 * (`planTiebreakFold`): the order starts from the first point's server, and
 * a point whose strokes contradict its new server changes hands.
 */
export function tiebreakRows(
  rows: readonly LabelPoint[],
  pointId: string,
  type: "tiebreak" | "match_tiebreak",
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point || point.setNumber === null || point.gameNumber === null) {
    return { error: "That point is not in a game." };
  }
  const game = { setNumber: point.setNumber, gameNumber: point.gameNumber };
  const live = rows.filter((p) => p.status !== "deleted");
  const from = live.findIndex((p) => gameKey(p) === gameKey(game));
  const pointIds = live
    .slice(from)
    .filter((p) => p.setNumber === point.setNumber)
    .map((p) => p.id);
  const plan = planTiebreakFold(rows, { game, pointIds, type });
  if ("error" in plan) return plan;
  return applyShotSwaps(applyGameShift(rows, plan.writes), plan.shots);
}

/**
 * The game of `pointId` served by the other player: who serves its first
 * point now, switched. In a tiebreak the rest of the order follows.
 */
export function switchGameServerRows(
  rows: readonly LabelPoint[],
  pointId: string,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point || point.setNumber === null || point.gameNumber === null) {
    return { error: "That point is not in a game." };
  }
  const game = { setNumber: point.setNumber, gameNumber: point.gameNumber };
  const first = rows.find(
    (p) =>
      p.status !== "deleted" &&
      gameKey(p) === gameKey(game) &&
      p.server !== null,
  );
  if (!first?.server) return { error: "Nobody is serving this game yet." };
  const served = gameServerRows(
    rows,
    game,
    first.server === "p1" ? "p2" : "p1",
  );
  return served
    ? withServerPicked(served, game)
    : { error: "This game's server can't be changed." };
}

/** A tiebreak made an ordinary game: one server, the tiebreak's first. */
export function ordinaryGameRows(
  rows: readonly LabelPoint[],
  pointId: string,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point || point.setNumber === null || point.gameNumber === null) {
    return { error: "That point is not in a game." };
  }
  const plan = planGameType(
    rows,
    { setNumber: point.setNumber, gameNumber: point.gameNumber },
    "game",
  );
  if ("error" in plan) return plan;
  return applyShotSwaps(applyGameWrites(rows, plan.writes), plan.shots);
}

/** Seconds given to a point added where no neighbour says how wide the gap is. */
const INSERT_GAP_S = 3;

/**
 * A point added beside `anchorId`, with its first serve: the game's server,
 * at a time halfway across the gap to the point on that side (where the
 * missed rally was played), or a few seconds off the anchor at the film's
 * edge. The rest is the cleaner's: add its shots, call the last one.
 */
export function insertPointRows(
  rows: readonly LabelPoint[],
  anchorId: string,
  position: "before" | "after",
  pointId: string,
  shotId: string,
): LabelPoint[] | { error: string } {
  const plan = planInsertedPoint(rows, anchorId, position);
  if ("error" in plan) return plan;
  const times = (p: LabelPoint | undefined) =>
    (p?.shots ?? [])
      .filter((s) => s.status !== "deleted" && s.videoTime !== null)
      .map((s) => s.videoTime as number);
  const live = rows.filter((p) => p.status !== "deleted");
  const at = live.findIndex((p) => p.id === anchorId);
  const anchor = times(live[at]);
  const other = times(live[position === "after" ? at + 1 : at - 1]);
  let time: number | null = null;
  if (anchor.length > 0) {
    if (position === "after") {
      const end = Math.max(...anchor);
      time =
        other.length > 0 ? (end + Math.min(...other)) / 2 : end + INSERT_GAP_S;
    } else {
      const start = Math.min(...anchor);
      time =
        other.length > 0
          ? (start + Math.max(...other)) / 2
          : Math.max(0, start - INSERT_GAP_S);
    }
    time = Math.round(time * 100) / 100;
  }
  const draft = draftInsertedPoint(plan.write.insert, pointId);
  const serve: LabelShot = {
    id: shotId,
    labelPointId: pointId,
    eventId: null,
    afterEventId: null,
    status: "added",
    statusBeforeDelete: null,
    deleteReason: null,
    hitter: draft.server,
    stroke: "first_serve",
    result: null,
    resultCalled: false,
    spin: null,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
    videoTime: time,
    unclear: [],
    tags: [],
    siteRemoval: null,
    siteRemovalRestoredAt: null,
    seed: null,
  };
  return applyInsertedPoint(rows, { ...draft, shots: [serve] });
}

/** "Start a game here" (`planGameSplit`), players switched where the strokes say so. */
export function startGameRows(
  rows: readonly LabelPoint[],
  atPointId: string,
): LabelPoint[] | { error: string } {
  const plan = planGameSplit(rows, atPointId);
  if ("error" in plan) return plan;
  return applyShotSwaps(applyGameShift(rows, plan.writes), plan.shots);
}

/**
 * "Combine with game above / below" (`planGameCombine`): the lower game's
 * points join the upper, players switched where the strokes say so. The
 * lower game holds no row afterwards, so the games after it count one less.
 */
export function combineGameRows(
  rows: readonly LabelPoint[],
  game: LabelGame,
  direction: GameCombineDirection,
  adScoring: boolean,
  start: LabelStartScore | null = null,
): LabelPoint[] | { error: string } {
  const plan = planGameCombine(
    rows,
    gameKey(game),
    direction,
    adScoring,
    start,
  );
  if ("error" in plan) return plan;
  return applyShotSwaps(applyGameShift(rows, plan.writes), plan.shots);
}

/**
 * One point into another game, taking that game's server (the players switch
 * where its strokes say the old server served it): the console's point move,
 * with the switch always confirmed. Moved above the game's first point, it
 * is the game's start now, and holds the lock the old first point held.
 */
export function movePointRows(
  rows: readonly LabelPoint[],
  pointId: string,
  to: LabelGame,
): LabelPoint[] | { error: string } {
  const point = rows.find((p) => p.id === pointId);
  if (!point) return { error: "That point is not in this match." };
  const move = planPointMove(
    point,
    to,
    destinationServerIn(rows, pointId, to),
    true,
  );
  if ("error" in move) return move;
  const moved = applyShotSwaps(
    replace([...rows], pointId, (p) => applyPointMove(p, move.write)),
    move.shots,
  );
  const live = moved.filter((p) => p.status !== "deleted");
  const at = live.findIndex((p) => p.id === pointId);
  const next = live[at + 1];
  const startsIt =
    next !== undefined &&
    next.setNumber === to.setNumber &&
    next.gameNumber === to.gameNumber &&
    next.gameStartLocked === true;
  if (!startsIt) return moved;
  return moved.map((p) =>
    p.id === pointId
      ? { ...p, gameStartLocked: true }
      : p.id === next.id
        ? { ...p, gameStartLocked: false }
        : p,
  );
}

/** A game's leftovers moved on (`planGameShift`), players flipped where the server changes. */
export function shiftRows(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  fromPointId: string,
  start: LabelStartScore | null = null,
): LabelPoint[] | { error: string } {
  return shiftPlanned(rows, rows, adScoring, fromPointId, start);
}

/** The shift planned on `planOn`, written to `rows`. */
function shiftPlanned(
  rows: readonly LabelPoint[],
  planOn: readonly LabelPoint[],
  adScoring: boolean,
  fromPointId: string,
  start: LabelStartScore | null,
): LabelPoint[] | { error: string } {
  const plan = planGameShift(planOn, adScoring, fromPointId, null, start);
  if ("error" in plan) return plan;
  return applyShotSwaps(applyGameShift(rows, plan.writes), plan.shots);
}

/**
 * "Starts 4 points earlier? Yes": the leftovers moved on, dragged starts and
 * all. The question is asked past a lock, so its answer goes past one too.
 */
export function moveLeftoverRows(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  fromPointId: string,
  start: LabelStartScore | null = null,
): LabelPoint[] | { error: string } {
  return shiftPlanned(rows, unlocked(rows), adScoring, fromPointId, start);
}

/**
 * A game's band dragged (`planGameBoundary`): each point of the run joins
 * `to`, taking its server (and, where its strokes say the old server served
 * it, the players switch), and the dragged game's new first point holds the
 * lock — the console's `moveBoundary`, with the switch always confirmed.
 */
export function boundaryRows(
  rows: readonly LabelPoint[],
  game: LabelGame,
  beforePointId: string,
): LabelPoint[] | { error: string } {
  const plan = planGameBoundary(rows, game, beforePointId);
  if ("error" in plan) return plan;
  const { to, pointIds, lockPointId, unlockPointIds } = plan.write;
  let next = [...rows];
  for (const id of pointIds) {
    const before = next.find((p) => p.id === id);
    if (!before) continue;
    const move = planPointMove(
      before,
      to,
      destinationServerIn(next, id, to),
      true,
    );
    if ("error" in move) return move;
    next = applyShotSwaps(
      replace(next, id, (p) => applyPointMove(p, move.write)),
      move.shots,
    );
  }
  const unlock = new Set(unlockPointIds);
  return next.map((p) =>
    p.id === lockPointId
      ? { ...p, gameStartLocked: true }
      : unlock.has(p.id)
        ? { ...p, gameStartLocked: false }
        : p,
  );
}

/** Where a visit starts: the rows, and in compare mode the analyst's final rows. */
function startOf(
  seeded: LabelPoint[],
  truth: LabelPoint[] | null = null,
  calls: VendorCalls = NO_CALLS,
): {
  seeded: LabelPoint[];
  truth: LabelPoint[] | null;
  calls: VendorCalls;
} {
  return { calls, seeded, truth };
}

const NO_CALLS: VendorCalls = {};

/** What a reload needs to carry on: Undo included, as far back as this. */
const KEPT_STEPS = 60;
interface KeptCleaning {
  seeded: LabelPoint[];
  truth: LabelPoint[] | null;
  /** Compare mode's own; the match's are read afresh. */
  calls?: VendorCalls;
  history: History | RowsHistory;
  startScore: LabelStartScore | null;
  /** The scoring the match had when this was kept (`readHistory`). */
  matchAd?: boolean;
  /** The scoring `seeded` was counted with; absent, `matchAd`. */
  seededAd?: boolean;
  /** Where its saves had got to; absent, it had made none. */
  base?: Pick<Base, "rows" | "opened" | "held"> & {
    from: readonly MatchPoint[];
  };
  /** A save with no answer yet, and the points it was made from. */
  unanswered?: Unanswered & { keys: SourceKeys };
  /** `CleanSession.goesAlone`. */
  goesAlone?: boolean;
  /** Whose edits these are; absent from a copy kept before that was noted. */
  by?: string;
}

export function useCleanSession(
  pagePoints: readonly MatchPoint[],
  /** `Match.adScoring`, the match record's format; null falls back to the points. */
  matchAdScoring: boolean | null = null,
  /** The match whose cleaning this browser keeps; null keeps none. */
  keepAs: string | null = null,
  /** The vendor's calls on the match's own shots (`loadVendorCalls`). */
  sourceCalls: VendorCalls = NO_CALLS,
  /** Verified by Advantage: nothing here is the reader's to save. */
  verified = false,
  /** The match's entered score, which a recount reads. */
  matchScore: MatchScore | null = null,
  /** Each ball's height over the net, read with those calls. */
  netHeights?: Readonly<Record<string, number>>,
  /**
   * Who is signed in. A copy goes to the match by itself, so one somebody else
   * left in this browser is not picked up: it would be saved as this reader's.
   */
  viewerId?: string,
): CleanSession {
  // Seeded once per visit: the edits are against the points as they were
  // when the cleaner arrived.
  const [start, setStart] = useState(() => startOf(toLabelPoints(pagePoints)));
  const { seeded, truth } = start;
  const calls = truth ? start.calls : sourceCalls;
  // The match's scoring as saved: what a change of it is against.
  const matchAd = useMemo(
    () => matchAdScoring ?? readsAsAdScoring(pagePoints),
    [matchAdScoring, pagePoints],
  );
  const [history, setHistory] = useState<History>(() =>
    freshHistory(seeded, matchAd),
  );
  const { rows, adScoring } = history.now;
  const [notice, setNotice] = useState<string | null>(null);
  const [startScore, setStartScore] = useState<LabelStartScore | null>(null);

  // Kept as it goes, and picked up on the next visit. Nothing is written until
  // the last visit's has been read, so an empty start never overwrites it.
  const sourceKeys = useMemo(
    () => sourceKeysOf(pagePoints, matchAd),
    [pagePoints, matchAd],
  );
  /** Nothing saved yet: the page's points are what is stored. */
  const openingBase = useCallback(
    (from: LabelPoint[]): Base => ({
      keys: sourceKeys,
      ad: matchAd,
      ids: pagePoints.map((point) => point.id),
      rows: from,
      opened: null,
      held: false,
      from: null,
      page: null,
      stored: toLabelPoints(pagePoints),
      unanswered: null,
      goesAlone: true,
    }),
    [sourceKeys, matchAd, pagePoints],
  );
  // The points a save is made from and the scoring they were counted with.
  // They move together, or a later check compares the match with itself.
  const [base, setBase] = useState<Base>(() => openingBase(seeded));
  // The scoring `seeded` was counted with: the check's opening one.
  const [beganAd, setBeganAd] = useState(matchAd);
  const { keys: beganFrom, from: heldPoints } = base;
  // The points the list is read against: the opening ones for the whole
  // check. The page can read the match again meanwhile, and then only who
  // bookmarked a point is news.
  const source = useMemo(() => {
    if (!heldPoints || heldPoints === pagePoints) return pagePoints;
    const now = new Map(pagePoints.map((point) => [point.id, point]));
    return heldPoints.map((point) => {
      const fresh = now.get(point.id);
      return fresh && fresh.savedBy !== point.savedBy
        ? { ...point, saved: fresh.saved, savedBy: fresh.savedBy }
        : point;
    });
  }, [heldPoints, pagePoints]);
  const [looked, setLooked] = useState<string | null>(null);
  const untouchedRef = useRef(true);
  /** What the browser's copy gave this page, while nothing is done to it. */
  const asRead = useRef<{
    history: History;
    startScore: LabelStartScore | null;
  } | null>(null);
  useEffect(() => {
    untouchedRef.current =
      history.past.length === 0 && truth === null && startScore === null;
  }, [history, truth, startScore]);
  useEffect(() => {
    // Once, as the match opens. A check that has ended is read again from the
    // page, and its kept copy, not dropped yet, would bring it back.
    if (keepAs === null || looked === keepAs) return;
    let gone = false;
    // With a save unanswered, the scoring may have moved by that save.
    const scoringMoved = (kept: KeptCleaning) =>
      !kept.unanswered && (kept.matchAd ?? matchAd) !== matchAd;
    void readCleaning<KeptCleaning>(
      keepAs,
      sourceKeys,
      (kept) =>
        scoringMoved(kept) &&
        (kept.truth !== null ||
          onlyRecounted(
            kept.base?.rows ?? kept.seeded,
            toLabelPoints(pagePoints),
            matchAd,
            matchScore,
          )),
      (kept) => kept.unanswered !== undefined,
    ).then((kept) => {
      if (gone) return;
      const theirs = kept?.by !== undefined && kept.by !== viewerId;
      // Cleaning that began before the read came back wins.
      if (kept && !theirs && untouchedRef.current) {
        // Counted another way since: the match's points as they are now are
        // what the edits are against.
        const moved = kept.truth === null && scoringMoved(kept);
        const saves = moved ? undefined : kept.base;
        // Rows this check has saved are read as they were: a filled ending is
        // in the match by now, and one filled again would read as an edit.
        const again =
          kept.truth || saves || kept.unanswered
            ? (list: LabelPoint[]) => list
            : keptRowsReader();
        const step = (s: Step): Step => ({ ...s, rows: again(s.rows) });
        const steps = readHistory(
          kept.history,
          kept.unanswered ? (kept.matchAd ?? matchAd) : matchAd,
          kept.matchAd,
          kept.startScore,
          matchScore,
        );
        const from = moved ? toLabelPoints(pagePoints) : again(kept.seeded);
        setStart(startOf(from, kept.truth, kept.calls));
        const read: History = {
          past: steps.past.map(step),
          now: step(steps.now),
          future: steps.future.map(step),
        };
        asRead.current = { history: read, startScore: kept.startScore };
        setHistory(read);
        setStartScore(kept.startScore);
        setBase({
          ...openingBase(from),
          goesAlone:
            kept.goesAlone === true ||
            kept.base !== undefined ||
            kept.unanswered !== undefined,
          ...(saves && { ...saves, page: null }),
          // From the points it was made from, which the server compares with
          // what is stored now.
          ...(kept.unanswered && {
            keys: kept.unanswered.keys,
            ad: kept.matchAd ?? matchAd,
            stored: kept.unanswered.from,
            unanswered: kept.unanswered,
          }),
        });
        setBeganAd(moved ? matchAd : (kept.seededAd ?? matchAd));
      }
      setLooked(keepAs);
    });
    return () => {
      gone = true;
    };
  }, [
    keepAs,
    looked,
    pagePoints,
    sourceKeys,
    matchAd,
    matchScore,
    openingBase,
    viewerId,
  ]);
  const gone = useRef(false);
  /**
   * The copy is every tab's, so a page writes or drops it only once it has
   * changed something itself: one that only looked would put its older list,
   * or nothing, over what another tab is still working on.
   */
  const mine = useRef(false);
  const keep = useCallback(
    (was: Base) => {
      if (keepAs === null || looked !== keepAs) return;
      // Left, and the match is open again: the copy is that page's now.
      if (writers.get(keepAs) !== gone) return;
      const empty =
        history.past.length === 0 &&
        history.future.length === 0 &&
        truth === null &&
        startScore === null;
      if (
        !empty &&
        (history !== asRead.current?.history ||
          startScore !== asRead.current.startScore)
      ) {
        mine.current = true;
      }
      if (!mine.current) return;
      if (empty) {
        mine.current = false;
        void dropCleaning(keepAs);
        return;
      }
      void keepCleaning<KeptCleaning>(keepAs, was.keys, {
        seeded,
        truth,
        calls: truth ? start.calls : undefined,
        history: {
          past: history.past.slice(-KEPT_STEPS),
          now: history.now,
          future: history.future.slice(0, KEPT_STEPS),
        },
        startScore,
        matchAd: was.ad,
        seededAd: beganAd,
        base: was.from
          ? {
              rows: was.rows,
              opened: was.opened,
              held: was.held,
              from: was.from,
            }
          : undefined,
        unanswered: was.unanswered
          ? { ...was.unanswered, keys: was.keys }
          : undefined,
        goesAlone: was.goesAlone,
        by: viewerId,
      });
    },
    [
      keepAs,
      looked,
      seeded,
      truth,
      start.calls,
      history,
      startScore,
      beganAd,
      viewerId,
    ],
  );
  useEffect(() => {
    const write = window.setTimeout(() => keep(base), 200);
    return () => window.clearTimeout(write);
  }, [keep, base]);
  // The page is left: the last edits are kept at once, and a save that is
  // still going says how it went to the copy, with no list left to say it to.
  const last = useRef({ keep, base, ended: false });
  useEffect(() => {
    if (keepAs !== null) writers.set(keepAs, gone);
  }, [keepAs]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const { keep, base, ended } = last.current;
      if (ended) return;
      keep(base);
    };
  }, []);
  const moveBase = useCallback((to: (was: Base) => Base) => {
    mine.current = true;
    if (!gone.current) return setBase(to);
    last.current.base = to(last.current.base);
    last.current.keep(last.current.base);
  }, []);

  // The point whose tick waits on its question; any other step lets it go.
  const waitingRef = useRef<string | null>(null);
  const openRef = useRef<{ point: string | null; shot: string | null }>({
    point: null,
    shot: null,
  });
  const commit = useCallback(
    (
      next: (rows: LabelPoint[]) => LabelPoint[],
      /** Another scoring from this step on; left out, it stays as it is. */
      scoring?: boolean,
    ) => {
      waitingRef.current = null;
      setNotice(null);
      const open = openRef.current;
      setHistory((h) => {
        const edited = next(h.now.rows);
        const ad = scoring ?? h.now.adScoring;
        if (edited === h.now.rows && ad === h.now.adScoring) return h;
        // With the edit, in one step of Undo: the games it leaves fully
        // checked put their own boundaries right (`settleGameRows`), then
        // a set that is over hands its extra games on (`settleSetRows`).
        // And each game is one player's to serve (`settleServerRows`).
        // Then who serves, game to game and through a tiebreak, and on from
        // a game this edit left fully checked (`carryServerRows`). Last, the
        // ends the placed hits give both players (`settleEnds`): they follow
        // whoever hit each shot and whichever game it is now in.
        const served = settleServeOrderRows(
          settleServerRows(
            settleSetRows(
              settleGameRows(edited, ad, startScore),
              ad,
              matchScore,
              startScore,
            ),
          ),
        );
        const after = settleEnds(
          carryServerRows(h.now.rows, served, ad, matchScore, startScore),
          startScore,
        );
        const at = editedAt(h.now.rows, edited, open.point);
        const on = (rows: readonly LabelPoint[]) =>
          rows.find((p) => p.id === at);
        return {
          past: [...h.past, h.now],
          now: {
            rows: after,
            adScoring: ad,
            at,
            shot: editedShotId(on(h.now.rows), on(edited), open.shot),
          },
          future: [],
        };
      });
    },
    [startScore, matchScore],
  );
  /** A structural edit: planned on the rows as they stand, refused with a notice. */
  const operate = useCallback(
    (run: (rows: LabelPoint[]) => LabelPoint[] | { error: string }) => {
      const planned = run(rows);
      if ("error" in planned) {
        setNotice(planned.error);
        return false;
      }
      commit(() => planned);
      return true;
    },
    [commit, rows],
  );

  const seededPoint = useCallback(
    (id: string) => seeded.find((p) => p.id === id) ?? null,
    [seeded],
  );

  const scores = useMemo(
    () => labelScores(rows, adScoring, startScore),
    [rows, adScoring, startScore],
  );
  // The serve sides off the seeded rows, so the side checks ("Wrong side for
  // the score", "Same side twice") run in the room as in the console.
  const baseMarks = useMemo(
    () => ({ ...roomMarks(seeded), netHeights }),
    [seeded, netHeights],
  );
  const marks = useMemo(
    () => withLiveScoreMarks(baseMarks, rows, adScoring, scores, startScore),
    [baseMarks, rows, adScoring, scores, startScore],
  );
  const points = useMemo(() => {
    const read = toMatchPoints(rows, seeded, source);
    if (truth) return withMovedScores(read, null, scores);
    // An earlier check's edits: its count is stored, not the analysis's.
    const saved =
      source.some((point) => point.cleanEdited) &&
      countsFromFirstPoint(startScore, source[0]);
    return rows === seeded && adScoring === beganAd && !saved
      ? read
      : withMovedScores(
          read,
          labelScores(seeded, beganAd, startScore),
          scores,
          saved,
        );
  }, [rows, seeded, source, truth, adScoring, beganAd, startScore, scores]);
  const { checked, total } = useMemo(() => labelProgress(rows), [rows]);
  const filledIn = useMemo(
    () => (truth || verified ? [] : filledEndings(seeded, source)),
    [truth, verified, seeded, source],
  );
  const lastStep = history.past.at(-1);
  const winnerMoved = useMemo(
    () => (lastStep ? winnerMovedByCheck(lastStep.rows, rows) : null),
    [lastStep, rows],
  );
  const letCombined = useMemo(
    () => (lastStep ? combinedByLet(lastStep.rows, rows) : false),
    [lastStep, rows],
  );
  const baseline = useMemo(
    () => (truth ? agreement(seeded, truth) : null),
    [seeded, truth],
  );
  const yours = useMemo(
    () => (truth ? agreement(rows, truth) : null),
    [rows, truth],
  );
  const restart = useCallback(
    (next: ReturnType<typeof startOf>) => {
      setStart(next);
      setNotice(null);
      setHistory(freshHistory(next.seeded, matchAd));
      setBase(openingBase(next.seeded));
      setBeganAd(matchAd);
    },
    [matchAd, openingBase],
  );
  // Saved: the next points to arrive are the saved ones, and the cleaning
  // starts over from them (set during render, so no frame shows the old
  // edits over the new points).
  const [savedFrom, setSavedFrom] = useState<{
    points: readonly MatchPoint[];
    /** The edits as they were; null where none of them can go on. */
    history: History | null;
  } | null>(null);
  // Back at it before those points came: the check goes on from its last save,
  // with what was done since.
  const goesOn =
    savedFrom !== null &&
    savedFrom.history !== null &&
    savedFrom.history !== history &&
    base.from !== null;
  if (savedFrom !== null && savedFrom.points !== pagePoints) {
    setSavedFrom(null);
    if (!goesOn) restart(startOf(toLabelPoints(pagePoints)));
  } else if (
    // The match was changed somewhere else and the page read it again. With
    // nothing edited here, start from it; with edits, they keep the points
    // they were made on, and the save says the match has moved.
    savedFrom === null &&
    truth === null &&
    base.page !== sourceKeys.exact &&
    beganFrom.exact !== sourceKeys.exact &&
    history.past.length === 0 &&
    history.future.length === 0
  ) {
    restart(startOf(toLabelPoints(pagePoints)));
  }
  // The scoring changed under an open session (Edit match, from the report's
  // own menu), and nothing else did: the edits stay, counted the new way, and
  // stand on the points as they are. Where anything else changed besides, all
  // of it stays as it began, so the save is still refused, however often the
  // scoring changes after. A save's own change is the restart above.
  const recounted = useMemo(() => {
    // The page still holds the points from before this check's own save: a
    // difference in scoring is that save's.
    if (base.ad === matchAd || base.page === sourceKeys.exact) return null;
    if (
      beganFrom.points !== sourceKeys.points ||
      beganFrom.strokes !== sourceKeys.strokes
    ) {
      return null;
    }
    const now = toLabelPoints(pagePoints);
    return onlyRecounted(base.rows, now, matchAd, matchScore) ? now : null;
  }, [base, beganFrom, matchAd, matchScore, pagePoints, sourceKeys]);
  if (
    recounted !== null &&
    savedFrom === null &&
    truth === null &&
    (history.past.length > 0 || history.future.length > 0)
  ) {
    setStart(startOf(recounted));
    setBase({
      ...openingBase(recounted),
      opened: base.opened,
      goesAlone: base.goesAlone,
    });
    setBeganAd(matchAd);
    setHistory(readHistory(history, matchAd, base.ad, startScore, matchScore));
  }
  const atBase = useMemo(
    () => sameRows(rows, base.rows) && adScoring === base.ad,
    [rows, adScoring, base],
  );
  const saved = useCallback(
    (undone = false) => {
      // Over, even where nothing was changed since the copy was read: left
      // there, the next check would go on as this one.
      mine.current = true;
      setSavedFrom({ points: pagePoints, history: undone ? null : history });
    },
    [pagePoints, history],
  );
  const savedAs = useCallback(
    (sent: readonly LabelPoint[], ad: boolean, next: Stored, ended = false) => {
      if (ended) {
        if (keepAs !== null && writers.get(keepAs) === gone) {
          void dropCleaning(keepAs);
        }
        return;
      }
      moveBase((was) => ({
        keys: next.keys,
        ad,
        ids: next.sourceIds,
        rows: sent,
        opened: next.opened,
        held: next.held.length > 0,
        from: was.from ?? pagePoints,
        page: sourceKeys.exact,
        stored: storedAfter(was.stored, sent, next.putBack),
        unanswered: null,
        goesAlone: true,
      }));
    },
    [keepAs, moveBase, pagePoints, sourceKeys],
  );
  const sending = useCallback(
    (what: Unanswered | null) =>
      moveBase((was) => ({ ...was, unanswered: what })),
    [moveBase],
  );
  useLayoutEffect(() => {
    // Ended, and the page not read again yet: nothing of it is kept.
    last.current = { keep, base, ended: savedFrom !== null && !goesOn };
  });
  // Memoized: this hook renders on every playback tick.
  const changed = useMemo(() => {
    if (rows === seeded) return 0;
    const byId = new Map(seeded.map((p) => [p.id, p]));
    return rows.filter((p) => {
      const was = byId.get(p.id);
      if (!was) return true;
      return (
        p.winner !== was.winner ||
        p.ending !== was.ending ||
        p.errorKind !== was.errorKind ||
        p.setNumber !== was.setNumber ||
        p.gameNumber !== was.gameNumber ||
        p.shots.length !== was.shots.length ||
        p.shots.some((s, i) => s.status !== "kept" || s !== was.shots[i])
      );
    }).length;
  }, [rows, seeded]);

  const scoringChanged = useMemo(
    () =>
      lastStep && lastStep.adScoring !== adScoring
        ? { moved: pointsMoved(lastStep.rows, rows) }
        : null,
    [lastStep, adScoring, rows],
  );

  return {
    rows,
    points,
    calls,
    source,
    beganFrom,
    sourceIds: base.ids,
    opened: base.opened,
    savedSoFar: base.from !== null,
    savedAs,
    unanswered: base.unanswered,
    sending,
    stored: base.stored,
    goesAlone: base.goesAlone,
    adScoring,
    scores,
    marks,
    checked,
    total,
    // A change of scoring alone is a change too.
    changed: adScoring === beganAd ? changed : Math.max(1, changed),
    unsaved:
      truth === null &&
      (!atBase || base.held || (base.from === null && filledIn.length > 0)),
    winnerMoved,
    letCombined,
    filledIn,
    saved,
    compare: yours && baseline ? { yours, analysis: baseline } : null,
    startCompare: useCallback(
      (analysis, analystRows, vendorCalls) =>
        restart(startOf(analysis, analystRows, vendorCalls)),
      [restart],
    ),
    stopCompare: useCallback(
      () => restart(startOf(toLabelPoints(pagePoints))),
      [restart, pagePoints],
    ),
    setAdScoring: useCallback(
      (to, matchScore) =>
        commit((r) => recountRows(r, to, matchScore, startScore), to),
      [commit, startScore],
    ),
    scoringChanged,
    startScore,
    setStartScore,
    notice,
    clearNotice: useCallback(() => setNotice(null), []),
    say: setNotice,
    splitPoint: useCallback(
      (pointId, shotId) => {
        operate((r) => splitRows(r, pointId, shotId, crypto.randomUUID()));
      },
      [operate],
    ),
    addShot: useCallback(
      (pointId, afterShotId) => {
        const id = crypto.randomUUID();
        return operate((r) => addShotRows(r, pointId, afterShotId, id))
          ? id
          : null;
      },
      [operate],
    ),
    deleteShot: useCallback(
      (shotId) => commit((r) => deleteShotRows(r, shotId)),
      [commit],
    ),
    restoreShot: useCallback(
      (shotId) => commit((r) => restoreShotRows(r, shotId)),
      [commit],
    ),
    netShot: useCallback(
      (shotId, x) => {
        operate((r) => netShotRows(r, shotId, x, crypto.randomUUID()));
      },
      [operate],
    ),
    endPointAt: useCallback(
      (pointId, shotId, call) => {
        operate((r) =>
          endPointRows(r, pointId, shotId, crypto.randomUUID(), call),
        );
      },
      [operate],
    ),
    combinePoints: useCallback(
      (pointId, direction, openingServe) => {
        operate((r) => {
          const plan = planPointCombine(r, pointId, direction, openingServe);
          return "error" in plan
            ? plan
            : replayedServeRows(
                applyPointCombine(r, plan.write),
                plan.write.keptId,
              );
        });
      },
      [operate],
    ),
    dismissSuggestion: useCallback(
      (pointId, key) =>
        commit((r) => replace(r, pointId, (p) => applyDismiss(p, key))),
      [commit],
    ),
    shiftGameOverflow: useCallback(
      (fromPointId) => {
        operate((r) => moveLeftoverRows(r, adScoring, fromPointId, startScore));
      },
      [operate, adScoring, startScore],
    ),
    makeTiebreak: useCallback(
      (pointId, type) => {
        operate((r) => tiebreakRows(r, pointId, type));
      },
      [operate],
    ),
    switchGameServer: useCallback(
      (pointId) => {
        operate((r) => switchGameServerRows(r, pointId));
      },
      [operate],
    ),
    makeOrdinaryGame: useCallback(
      (pointId) => {
        operate((r) => ordinaryGameRows(r, pointId));
      },
      [operate],
    ),
    insertPoint: useCallback(
      (anchorPointId, position) => {
        operate((r) =>
          insertPointRows(
            r,
            anchorPointId,
            position,
            crypto.randomUUID(),
            crypto.randomUUID(),
          ),
        );
      },
      [operate],
    ),
    startGame: useCallback(
      (atPointId) => {
        operate((r) => startGameRows(r, atPointId));
      },
      [operate],
    ),
    moveGameBoundary: useCallback(
      (game, beforePointId) => {
        operate((r) => boundaryRows(r, game, beforePointId));
      },
      [operate],
    ),
    combineGames: useCallback(
      (game, direction) => {
        operate((r) =>
          combineGameRows(r, game, direction, adScoring, startScore),
        );
      },
      [operate, adScoring, startScore],
    ),
    movePointToGame: useCallback(
      (pointId, to) => {
        operate((r) => movePointRows(r, pointId, to));
      },
      [operate],
    ),
    toggleUnseenPoint: useCallback(
      (pointId) => {
        const point = rows.find((p) => p.id === pointId);
        if (point && isUnseen(point)) {
          if (!canSeeAgain([point])) return operate(() => SHOTS_GONE);
          commit((r) => seeRows(r, [pointId], seeded));
          return false;
        }
        return operate((r) =>
          cantSeePointRows(r, pointId, new Date().toISOString()),
        );
      },
      [commit, operate, rows, seeded],
    ),
    toggleUnseenGame: useCallback(
      (pointId) => {
        const point = rows.find((p) => p.id === pointId);
        if (!point) return false;
        const key = gameKey(point);
        const live = liveIn(rows, key);
        if (isUnseenGame(live)) {
          if (!canSeeAgain(live)) return operate(() => SHOTS_GONE);
          const ids = live.map((p) => p.id);
          commit((r) => seeRows(r, ids, seeded));
          return false;
        }
        return operate((r) =>
          cantSeeGameRows(r, key, new Date().toISOString()),
        );
      },
      [commit, operate, rows, seeded],
    ),
    winPoint: useCallback(
      (pointId, side) => {
        operate((r) => winPointRows(r, pointId, side));
      },
      [operate],
    ),
    winGame: useCallback(
      (pointId, side) => {
        operate((r) => {
          const point = r.find((p) => p.id === pointId);
          if (!point) return { error: "That point is not in this match." };
          return winGameRows(
            r,
            gameKey(point),
            side,
            crypto.randomUUID(),
            new Date().toISOString(),
          );
        });
      },
      [operate],
    ),
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undoAt: lastStep ? placeOf(history.now) : null,
    redoAt: placeOf(history.future[0]),
    setOpen: useCallback((point, shot) => {
      openRef.current = { point, shot };
    }, []),
    undo: useCallback(
      () =>
        setHistory((h) =>
          h.past.length === 0
            ? h
            : {
                past: h.past.slice(0, -1),
                now: h.past[h.past.length - 1],
                future: [h.now, ...h.future],
              },
        ),
      [],
    ),
    redo: useCallback(
      () =>
        setHistory((h) =>
          h.future.length === 0
            ? h
            : {
                past: [...h.past, h.now],
                now: h.future[0],
                future: h.future.slice(1),
              },
        ),
      [],
    ),
    patchShot: useCallback(
      (shotId, patch) =>
        commit((r) => {
          // A hitter alone, changed: a serve carries its rally and its game.
          const keys = Object.keys(patch);
          if (keys.length === 1 && patch.hitter) {
            return hitterRows(r, shotId, patch.hitter);
          }
          return patchShotRows(r, shotId, patch);
        }),
      [commit],
    ),
    callShot: useCallback(
      (shotId, patch) => commit((r) => callAndCombineRows(r, shotId, patch)),
      [commit],
    ),
    settlePoint: useCallback(
      (pointId) => commit((r) => settleEnding(r, pointId)),
      [commit],
    ),
    patchPoint: useCallback(
      (pointId, patch) => commit((r) => patchPointRows(r, pointId, patch)),
      [commit],
    ),
    placeShot: useCallback(
      (shotId, end, at) =>
        commit((r) => placeShotRows(r, shotId, end, at, startScore)),
      [commit, startScore],
    ),
    hitterFar: useCallback(
      (shotId) => hitterFarAt(rows, shotId, startScore),
      [rows, startScore],
    ),
    courtShot: useCallback(
      (film) => {
        const point = pointOfShot(rows, film.id);
        const shot = point?.shots.find((s) => s.id === film.id);
        return point && shot
          ? withAirLanding(film, shot, nextLiveStroke(point, shot.id, false))
          : film;
      },
      [rows],
    ),
    setChecked: useCallback(
      (pointId, isChecked) => {
        let asks = false;
        const done = operate((r) => {
          const next = checkPointRows(
            r,
            pointId,
            isChecked ? new Date().toISOString() : null,
          );
          if ("error" in next) asks = next.asks;
          return next;
        });
        waitingRef.current = asks ? pointId : null;
        return done;
      },
      [operate],
    ),
    answerLastShot: useCallback(
      (pointId, shotId, result) => {
        const waited = waitingRef.current === pointId;
        let ticked = false;
        operate((r) => {
          const answered = answerLastShotRows(r, pointId, shotId, result);
          if (!waited) return answered;
          const next = checkPointRows(
            answered,
            pointId,
            new Date().toISOString(),
          );
          if ("error" in next) return answered;
          ticked = true;
          return next;
        });
        return ticked;
      },
      [operate],
    ),
    switchPlayers: useCallback(
      (pointId) => commit((r) => replace(r, pointId, switchPointRow)),
      [commit],
    ),
    resetShot: useCallback(
      (shotId) =>
        commit((r) => {
          const was = seeded
            .flatMap((p) => p.shots)
            .find((s) => s.id === shotId);
          return was ? withShotChange(r, shotId, () => was) : r;
        }),
      [commit, seeded],
    ),
    resetPoint: useCallback(
      (pointId) =>
        commit((r) =>
          replace(r, pointId, (p) => {
            const was = seededPoint(pointId);
            return was ? { ...was, checkedAt: p.checkedAt } : p;
          }),
        ),
      [commit, seededPoint],
    ),
    resetAll: useCallback(
      () =>
        commit(
          (r) =>
            seeded.map((was) => {
              const now = r.find((p) => p.id === was.id);
              return now?.checkedAt
                ? { ...was, checkedAt: now.checkedAt }
                : was;
            }),
          beganAd,
        ),
      [commit, seeded, beganAd],
    ),
  };
}
