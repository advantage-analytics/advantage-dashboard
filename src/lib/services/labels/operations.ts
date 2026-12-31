/**
 * The labelling console's row operations (delete and Undo, add a stroke, move a
 * point to another game, mark a point checked) as pure rules:
 * operations-session.ts writes what they plan and the console runs the same
 * ones for its optimistic update.
 *
 * Nothing here ever removes a row. A deleted point or stroke is a tombstone
 * (`status: 'deleted'`, the status it had before kept in
 * `status_before_delete`), because the offline scorer needs to know the
 * labeller rejected a vendor stroke, not merely that it is missing.
 */

import { MAX_DEAD_TAIL } from "../splitstep/derivation/flags";
import {
  endsPointWhenMissed,
  isLetServe,
  isLiveShot,
  isReplayedServe,
  isMissedResult,
  isServeStroke,
  opponent,
  orderLabelShots,
  strokesBeforeNextServe,
  type LabelPoint,
  type LabelPointStatus,
  type LabelShot,
  type LabelShotStatus,
  type LabelSide,
} from "./session";
import {
  livePointStatusAfter,
  type LabelShotPatch,
  type LivePointStatus,
} from "./edit";
import { labellerCall } from "./shot-derived";
import {
  planPlayerSwap,
  type ShotSwapWrite,
  type SwapShot,
} from "./player-swap";
import { gameKey } from "./score";

// ── Delete and Undo ─────────────────────────────────────────────────────────

/** Why a stroke was deleted — the migration's `delete_reason` CHECK list. */
export const LABEL_DELETE_REASONS = [
  "dead_ball_after_fault",
  "dead_ball_after_point",
  "not_a_stroke",
  "duplicate",
  "other",
] as const;
export type LabelDeleteReason = (typeof LABEL_DELETE_REASONS)[number];

export function isLabelDeleteReason(
  value: unknown,
): value is LabelDeleteReason {
  return (
    typeof value === "string" &&
    (LABEL_DELETE_REASONS as readonly string[]).includes(value)
  );
}

type LiveShotStatus = Exclude<LabelShotStatus, "deleted">;

export interface ShotDeleteWrite {
  status: "deleted";
  status_before_delete: LiveShotStatus;
  delete_reason: LabelDeleteReason;
}

/** The columns a shot Undo writes: the old status back, the reason cleared. */
export interface ShotRestoreWrite {
  status: LiveShotStatus;
  status_before_delete: null;
  delete_reason: null;
}

export type Planned<T> = { ok: true; write: T } | { error: string };

/**
 * Delete a stroke: `deleted`, remembering what it was. A reason is required —
 * the table refuses a tombstone without one, and "why" is the half of a
 * deletion the scorer actually learns from.
 */
export function planShotDelete(
  current: { status: LabelShotStatus },
  reason: unknown,
): Planned<ShotDeleteWrite> {
  if (current.status === "deleted") {
    return { error: "This shot is already deleted." };
  }
  if (!isLabelDeleteReason(reason)) {
    return { error: "Pick a reason to delete this shot." };
  }
  return {
    ok: true,
    write: {
      status: "deleted",
      status_before_delete: current.status,
      delete_reason: reason,
    },
  };
}

/**
 * Undo a stroke's delete: the status it had before, and no reason — a live
 * stroke has no business carrying one.
 *
 * `status_before_delete` is set on every tombstone (the migration's CHECK
 * pairs it with `status = 'deleted'`). The fallback for a row without it is
 * the one thing that CAN be read off the row: a stroke with no vendor id was
 * added by the labeller; anything else comes back `kept`.
 */
export function planShotRestore(current: {
  status: LabelShotStatus;
  status_before_delete: LiveShotStatus | null;
  event_id: number | null;
}): Planned<ShotRestoreWrite> {
  if (current.status !== "deleted") {
    return { error: "This shot is not deleted." };
  }
  return {
    ok: true,
    write: {
      status: shotStatusBeforeDelete(current),
      status_before_delete: null,
      delete_reason: null,
    },
  };
}

function shotStatusBeforeDelete(current: {
  status_before_delete: LiveShotStatus | null;
  event_id: number | null;
}): LiveShotStatus {
  if (current.status_before_delete) return current.status_before_delete;
  return current.event_id === null ? "added" : "kept";
}

/** The columns a point delete writes. Points carry no delete reason. */
export interface PointDeleteWrite {
  status: "deleted";
  status_before_delete: LivePointStatus;
}
export interface PointRestoreWrite {
  status: LivePointStatus;
  status_before_delete: null;
}

export function planPointDelete(current: {
  status: LabelPointStatus;
}): Planned<PointDeleteWrite> {
  if (current.status === "deleted") {
    return { error: "This point is already deleted." };
  }
  return {
    ok: true,
    write: { status: "deleted", status_before_delete: current.status },
  };
}

/**
 * The sentence a restore of a combined point's tombstone answers with: its
 * shots went to the point above (`point-combine.ts`), so there is nothing
 * to bring back but an empty row.
 */
export const COMBINED_POINT_RESTORE_REFUSED =
  "This point was combined into the point above, so there is nothing to bring back. Split that point at the first moved shot instead.";

/**
 * Undo a point's delete: the status it had before. Without a remembered
 * status (unreachable while the migration's CHECK pairs the two) it comes
 * back as seeded, `unchanged` — the same fallback as a vendor stroke's `kept`.
 *
 * Refused on a tombstone with NO shot rows of its own (`shot_count` 0): that
 * is what a combine leaves behind, and restoring it would bring back an
 * empty point. The way back is "Split point here" on the first moved shot.
 */
export function planPointRestore(current: {
  status: LabelPointStatus;
  status_before_delete: LivePointStatus | null;
  /** How many shot rows (any status) the point owns, when the caller knows. */
  shot_count?: number;
}): Planned<PointRestoreWrite> {
  if (current.status !== "deleted") {
    return { error: "This point is not deleted." };
  }
  if (current.shot_count === 0) {
    return { error: COMBINED_POINT_RESTORE_REFUSED };
  }
  return {
    ok: true,
    write: {
      status: current.status_before_delete ?? "unchanged",
      status_before_delete: null,
    },
  };
}

// ── The console's camelCase rows ────────────────────────────────────────────

export function applyShotDelete(
  shot: LabelShot,
  reason: LabelDeleteReason,
): LabelShot {
  if (shot.status === "deleted") return shot;
  return {
    ...shot,
    status: "deleted",
    statusBeforeDelete: shot.status,
    deleteReason: reason,
  };
}

export function applyShotRestore(shot: LabelShot): LabelShot {
  if (shot.status !== "deleted") return shot;
  return {
    ...shot,
    status: shotStatusBeforeDelete({
      status_before_delete: shot.statusBeforeDelete,
      event_id: shot.eventId,
    }),
    statusBeforeDelete: null,
    deleteReason: null,
  };
}

export function applyPointDelete(point: LabelPoint): LabelPoint {
  if (point.status === "deleted") return point;
  return { ...point, status: "deleted", statusBeforeDelete: point.status };
}

// ── Dead balls after the point ──────────────────────────────────────────────

/**
 * How many strokes after a rally ball the labeller just marked out (or into
 * the net) go with it, at most. One or two swings after the point ended are
 * the players playing the ball out; three or more are more likely a second
 * point the vendor ran into this rally, which the hint line offers to split
 * instead.
 */
export const DEAD_BALLS_REMOVED_WITH_MISS = MAX_DEAD_TAIL;

/**
 * The live strokes after `shotId` in video order (`isLiveShot`: no tombstone
 * and, while `ghosts` is on, no ghost). Empty when the stroke is not among
 * the rows.
 */
export function liveShotsAfter(
  shots: readonly LabelShot[],
  shotId: string,
  ghosts: boolean,
): LabelShot[] {
  const ordered = orderLabelShots(shots);
  const at = ordered.findIndex((shot) => shot.id === shotId);
  if (at === -1) return [];
  return ordered.slice(at + 1).filter((shot) => isLiveShot(shot, ghosts));
}

/**
 * The strokes an edit that marks a rally ball out or into the net takes with
 * it: the live strokes after it, when there are one or two of them. `shots`
 * are the point's rows with the edit applied, `before` the stroke's result as
 * read. A second serve counts: out or in the net it is a double fault, and
 * the return after it was a swing at a dead ball. Nothing when the patch
 * carries no `result` (a court click with one end still missing), when the
 * ball was a miss already, or with three or more strokes after — unless the
 * patch is the labeller's own call (`result_called`) on a rally ball, which
 * takes every stroke after it however many there are, on a ball the analysis
 * had as a miss too. Changing their own call from out to net takes nothing:
 * strokes still there are ones they kept.
 *
 * A second serve keeps the cap even when called: a rally played on after it
 * says the serve was in, or that the rest is another point, so "Did the point
 * end here?" asks. Measured 2026-12-24 over the finished team sessions: of
 * 1,201 second serves with three or more strokes after them, 1 had them
 * cleared as a double fault, against 92 of 560 with one or two.
 *
 * A first serve marked out or in the net, or any serve marked a let, takes
 * the strokes between it and the same server's next serve instead
 * (`strokesBeforeNextServe`): nothing is in play until the serve is hit
 * again. Nothing when no serve follows — the replay may not be labelled yet.
 */
export function deadBallsAfterMiss(
  shots: readonly LabelShot[],
  shotId: string,
  before: Pick<LabelShot, "result"> &
    Partial<Pick<LabelShot, "resultCalled" | "status" | "seed">>,
  patch: LabelShotPatch,
  ghosts: boolean,
): LabelShot[] {
  const shot = shots.find((s) => s.id === shotId);
  if (!shot) return [];
  const replayedNow =
    isReplayedServe({ ...shot, result: patch.result ?? null }) &&
    !isReplayedServe({ ...shot, result: before.result });
  if ("result" in patch && replayedNow) {
    return strokesBeforeNextServe(
      liveShotsAfter(shots, shotId, ghosts),
      shot.hitter,
    );
  }
  if (!isMissedResult(patch.result)) return [];
  // The labeller's first call on a ball the analysis had as a miss already.
  const callsIt =
    patch.result_called === true &&
    !isServeStroke(shot.stroke) &&
    !labellerCall(before);
  if (isMissedResult(before.result) && !callsIt) return [];
  if (!endsPointWhenMissed(shot.stroke)) return [];
  const after = liveShotsAfter(shots, shotId, ghosts);
  // A call the labeller made outright (N, the Result menu's override, a
  // hint's yes) says the point ended on this ball: everything after it goes,
  // but for a long rally after a second serve (above).
  // A miss the coordinates alone read — a court click — keeps the cap.
  if (patch.result_called === true && !isServeStroke(shot.stroke)) {
    return after;
  }
  return after.length > 0 && after.length <= DEAD_BALLS_REMOVED_WITH_MISS
    ? after
    : [];
}

/**
 * The live strokes "Remove N" takes after `shotId`: every one after it,
 * except after a let or a faulted first serve (`isReplayedServe`), where it
 * takes only those before the server's next serve (`strokesBeforeNextServe`)
 * — the serve hit again and the rally after it stay. Empty when the stroke
 * is not among the rows.
 */
export function shotsRemovedAfter(
  shots: readonly LabelShot[],
  shotId: string,
  ghosts: boolean,
): LabelShot[] {
  const after = liveShotsAfter(shots, shotId, ghosts);
  const anchor = shots.find((s) => s.id === shotId);
  return anchor && isReplayedServe(anchor)
    ? strokesBeforeNextServe(after, anchor.hitter)
    : after;
}

/**
 * Why the strokes after a missed ball go: hit after a fault when the miss
 * (or the let) was a serve, else hit after the point ended.
 */
export function deadBallReason(
  stroke: LabelShot["stroke"] | undefined,
): Extract<
  LabelDeleteReason,
  "dead_ball_after_fault" | "dead_ball_after_point"
> {
  return isServeStroke(stroke)
    ? "dead_ball_after_fault"
    : "dead_ball_after_point";
}

/**
 * The reason a deleted `shotId` is kept with, read off the live
 * strokes before it: hit after the point ended when the ball straight before
 * it — or an earlier one the labeller called — is out or in the net, hit
 * after a fault when that miss is a second serve (a
 * double fault) or the stroke straight before is a faulted first serve the
 * returner swung at. Null when nothing before it says the ball was dead:
 * the console keeps "other".
 */
export function suggestedDeleteReason(
  shots: readonly LabelShot[],
  shotId: string,
  ghosts: boolean,
): Extract<
  LabelDeleteReason,
  "dead_ball_after_fault" | "dead_ball_after_point"
> | null {
  const ordered = orderLabelShots(shots);
  const at = ordered.findIndex((shot) => shot.id === shotId);
  if (at === -1) return null;
  const before = ordered.slice(0, at).filter((s) => isLiveShot(s, ghosts));
  const previous = before.at(-1);
  const endedPoint = (s: LabelShot) =>
    endsPointWhenMissed(s.stroke) && isMissedResult(s.result);
  // The stroke straight before, or an earlier one the labeller called: a
  // miss the vendor's bounce read further back in a rally that carried on is
  // most often a ball in play, and says nothing about this stroke.
  const ended =
    previous && endedPoint(previous)
      ? previous
      : before.find((s) => endedPoint(s) && labellerCall(s));
  if (ended) return deadBallReason(ended.stroke);
  return previous &&
    ((previous.stroke === "first_serve" && isMissedResult(previous.result)) ||
      isLetServe(previous))
    ? "dead_ball_after_fault"
    : null;
}

/**
 * The strokes a miss call on `shotId` took with it, to put back when the
 * call is taken back: every stroke after it in video order, when each is a
 * dead-ball tombstone (`dead_ball_after_point`, or `dead_ball_after_fault`
 * behind a double fault). Empty when a live stroke or a tombstone with
 * another reason follows: then what came after was not that call's alone.
 * `ghosts` is the console's own flag (`isLiveShot`).
 *
 * After a let or a faulted first serve as stored (`isReplayedServe`) the
 * call took only the strokes before the server's next serve
 * (`deadBallsAfterMiss`), so the run stops at the next live serve: the
 * replay and its rally were never the call's. Every stroke before it must
 * still be a `dead_ball_after_fault` tombstone.
 */
export function deadBallRun(
  shots: readonly LabelShot[],
  shotId: string,
  ghosts: boolean,
): string[] {
  const ordered = orderLabelShots(shots);
  const at = ordered.findIndex((shot) => shot.id === shotId);
  if (at === -1) return [];
  // A ghost the site removed is no stroke while the session draws ghosts:
  // it neither counts as following the ball nor is it put back.
  let after = ordered
    .slice(at + 1)
    .filter((shot) => shot.status === "deleted" || isLiveShot(shot, ghosts));
  const anchor = ordered[at];
  const replayed = isReplayedServe(anchor);
  if (replayed) {
    const replay = after.findIndex(
      (shot) =>
        shot.status !== "deleted" &&
        isServeStroke(shot.stroke) &&
        (anchor.hitter === null ||
          shot.hitter === null ||
          shot.hitter === anchor.hitter),
    );
    if (replay !== -1) after = after.slice(0, replay);
  }
  const dead = after.every(
    (shot) =>
      shot.status === "deleted" &&
      (shot.deleteReason === "dead_ball_after_fault" ||
        (!replayed && shot.deleteReason === "dead_ball_after_point")),
  );
  return dead ? after.map((shot) => shot.id) : [];
}

/** What a batched remove answers about each stroke it tombstoned. */
export interface LabelShotRemoved {
  id: string;
  statusBeforeDelete: LiveShotStatus;
}
/** What a batched restore answers about each stroke it put back. */
export interface LabelShotRestored {
  id: string;
  status: LiveShotStatus;
}

/** The rows with each of `removed` the tombstone the server wrote. */
export function applyShotsRemoved(
  shots: readonly LabelShot[],
  removed: readonly LabelShotRemoved[],
  reason: LabelDeleteReason = "dead_ball_after_point",
): LabelShot[] {
  const by = new Map(removed.map((r) => [r.id, r]));
  return shots.map((shot) => {
    const r = by.get(shot.id);
    return r
      ? {
          ...shot,
          status: "deleted",
          statusBeforeDelete: r.statusBeforeDelete,
          deleteReason: reason,
        }
      : shot;
  });
}

/** The rows with each of `restored` live again at the status the server wrote. */
export function applyShotsRestored(
  shots: readonly LabelShot[],
  restored: readonly LabelShotRestored[],
): LabelShot[] {
  const by = new Map(restored.map((r) => [r.id, r]));
  return shots.map((shot) => {
    const r = by.get(shot.id);
    return r
      ? {
          ...shot,
          status: r.status,
          statusBeforeDelete: null,
          deleteReason: null,
        }
      : shot;
  });
}

export function applyPointRestore(point: LabelPoint): LabelPoint {
  // A combined point's tombstone (no shot rows) is refused, as the plan is.
  if (point.status !== "deleted" || point.shots.length === 0) return point;
  return {
    ...point,
    status: point.statusBeforeDelete ?? "unchanged",
    statusBeforeDelete: null,
  };
}

// ── Add a stroke ────────────────────────────────────────────────────────────

/** How far after the stroke before it an added end-of-rally stroke is timed. */
const ADDED_SHOT_GAP_SECONDS = 0.5;

/** What an added stroke is seeded with; the labeller fills in the rest. */
export interface AddedShotPlan {
  /** Always null: only a labeller-added stroke lacks a vendor id. */
  event_id: null;
  after_event_id: number | null;
  status: "added";
  hitter: LabelSide | null;
  video_time: number | null;
}

type PlanShot = Pick<
  LabelShot,
  | "id"
  | "eventId"
  | "afterEventId"
  | "status"
  | "hitter"
  | "videoTime"
  | "stroke"
  | "result"
>;

/**
 * `afterShotId` for a stroke placed before the rally's first live stroke — a
 * serve the vendor missed. Never a row id: those are uuids.
 */
export const ADD_SHOT_AT_START = "start";

/** What `hitterAfter` reads of the stroke before. */
type StrokeBefore = Pick<LabelShot, "hitter" | "stroke" | "result">;

/**
 * Who hits a stroke from the stroke before it: that stroke's opponent, or the
 * same player again when it is a serve to be hit again (a missed first serve,
 * a let); the point's server when there is none; null when it has no hitter.
 * An added stroke is seeded with it, and H gives it to a stroke that has no
 * hitter. The court reads the hitter's end to tell a hit from a landing, so
 * the wrong player here swaps the two.
 */
export function hitterAfter(
  before: StrokeBefore | null,
  server: LabelSide | null,
): LabelSide | null {
  if (!before) return server;
  if (isReplayedServe(before)) return before.hitter ?? server;
  return before.hitter === null ? null : opponent(before.hitter);
}

/**
 * H: the stroke's hitter switched to the other player, or, when it has none,
 * the one `hitterAfter` reads off the live stroke before it. Null when neither
 * says.
 */
export function switchedHitter(
  shot: Pick<LabelShot, "hitter">,
  before: StrokeBefore | null,
  server: LabelSide | null,
): LabelSide | null {
  return shot.hitter ? opponent(shot.hitter) : hitterAfter(before, server);
}

/**
 * A new stroke for a point, placed after `afterShotId`, after the rally's
 * last live stroke when that is null, or before its first when it is
 * `ADD_SHOT_AT_START`. `shots` must be in video order (`orderLabelShots`).
 *
 * `after_event_id` is the vendor stroke id the new stroke follows. When the
 * stroke it follows was itself added, it inherits that stroke's
 * `after_event_id`, so two strokes the vendor missed in a row both point at the
 * last stroke it did see. Null means no vendor stroke precedes it.
 *
 * `hitter` is `hitterAfter`'s: the opponent of the stroke it follows, or the
 * server again after a missed first serve or a let.
 *
 * `filmTime` is where the film stands, read only for `ADD_SHOT_AT_START` in a
 * rally with no timed stroke (a point the labeller inserted): any time sorts
 * it ahead of the untimed rows, and the film is where the labeller is looking.
 */
export function planAddedShot(
  point: Pick<LabelPoint, "server" | "status"> & {
    shots: readonly PlanShot[];
  },
  afterShotId: string | null,
  filmTime: number | null = null,
): Planned<AddedShotPlan> {
  if (point.status === "deleted") {
    return { error: "Restore this point before adding a shot to it." };
  }
  const live = point.shots.filter((shot) => shot.status !== "deleted");
  let index: number;
  // Before an untimed first stroke: untimed rows sort after every timed one,
  // so the film's time puts the new stroke first.
  let startTime: number | null = null;
  if (afterShotId === null) {
    index = live.length - 1;
  } else if (afterShotId === ADD_SHOT_AT_START) {
    index = -1;
    if (live.length > 0 && live[0].videoTime == null) {
      if (filmTime === null || !Number.isFinite(filmTime) || filmTime < 0) {
        return {
          error:
            "The first shot has no video time, so nothing can go before it.",
        };
      }
      startTime = round2(filmTime);
    }
  } else {
    index = live.findIndex((shot) => shot.id === afterShotId);
    if (index === -1) {
      return {
        error: "The shot to add after is not a live shot of this point.",
      };
    }
  }
  const before = index >= 0 ? live[index] : null;
  const after = live[index + 1] ?? null;

  const hitter = hitterAfter(before, point.server);

  // Between two timed strokes it sits halfway. With a timed stroke before it
  // and nothing timed after, it sits just after that stroke, so strokes added
  // one after another keep the order they were added in; without a time each
  // would sort last and fall through to a random row id.
  // Before the rally's first stroke it sits the same gap ahead of it.
  const videoTime =
    before === null
      ? after?.videoTime != null
        ? round2(Math.max(0, after.videoTime - ADDED_SHOT_GAP_SECONDS))
        : startTime
      : before.videoTime == null
        ? null
        : after?.videoTime != null
          ? round2((before.videoTime + after.videoTime) / 2)
          : round2(before.videoTime + ADDED_SHOT_GAP_SECONDS);

  return {
    ok: true,
    write: {
      event_id: null,
      after_event_id: before ? (before.eventId ?? before.afterEventId) : null,
      status: "added",
      hitter,
      video_time: videoTime,
    },
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ── Move a point to another game ────────────────────────────────────────────

export interface LabelGame {
  setNumber: number;
  gameNumber: number;
}

export function isLabelGame(value: unknown): value is LabelGame {
  if (typeof value !== "object" || value === null) return false;
  const { setNumber, gameNumber } = value as Record<string, unknown>;
  return (
    Number.isInteger(setNumber) &&
    Number.isInteger(gameNumber) &&
    (setNumber as number) >= 1 &&
    (gameNumber as number) >= 1
  );
}

/**
 * Who serves a game, read off its other live points: their `server`. When
 * those disagree (a mis-seeded point already sits there) the majority wins,
 * and a tie goes to the game's earliest point. Null when the game has no
 * other live point with a server — then there is no one to disagree with.
 */
export function gameServer(
  others: readonly {
    server: LabelSide | null;
    pointIndex: number;
  }[],
): LabelSide | null {
  const counts = { p1: 0, p2: 0 };
  let first: { side: LabelSide; index: number } | null = null;
  for (const point of others) {
    if (!point.server) continue;
    counts[point.server] += 1;
    if (!first || point.pointIndex < first.index) {
      first = { side: point.server, index: point.pointIndex };
    }
  }
  if (counts.p1 === counts.p2) return first?.side ?? null;
  return counts.p1 > counts.p2 ? "p1" : "p2";
}

export interface PointMoveWrite {
  set_number: number;
  game_number: number;
  status: LivePointStatus;
  /**
   * Present only when the point held its game's lock (game-boundary.ts): a
   * lock fixes a game's start and does not travel with a point that leaves.
   */
  game_start_locked?: false;
  /** Present only when the move switches the point's server. */
  server?: LabelSide;
  /** Present only when the move switches the point's players (player-swap.ts). */
  winner?: LabelSide | null;
  ended_by?: LabelSide | null;
}

/** A move's two tables: the point's columns, and its flipped strokes (if any). */
export type PlannedPointMove =
  | { ok: true; write: PointMoveWrite; shots: ShotSwapWrite[] }
  | { error: string };

/**
 * Move a point into another game.
 *
 * When the destination's server (`destinationServer`, see {@link gameServer})
 * differs from the point's own, the move is refused unless `switchServer` is
 * true: the console asks first. A same-server move, or a move into a game
 * nobody else is in yet, leaves `server` alone.
 *
 * When the server does switch and the point's own strokes say the old server
 * served it, the players switch as a whole (player-swap.ts `planPlayerSwap`):
 * every stroke's hitter and the point's winner and ended by come out in `shots`
 * and `write`.
 *
 * The status comes from the same rule as an edit (edit.ts
 * `labelPointStatusAfterChange`), so a point moved back into its seeded game is
 * `unchanged` again.
 *
 * A lock the point held (`gameStartLocked`, game-boundary.ts) stays behind:
 * it fixed the start of the game the point is leaving. The destination's own
 * lock is not touched — a point moved into a locked game joins it as it is.
 */
export function planPointMove(
  point: MovablePoint,
  to: LabelGame,
  destinationServer: LabelSide | null,
  switchServer: boolean,
): PlannedPointMove {
  if (point.status === "deleted") {
    return { error: "Restore this point before moving it." };
  }
  if (!isLabelGame(to)) {
    return { error: "A game is a set and a game number, both 1 or more." };
  }
  if (point.setNumber === to.setNumber && point.gameNumber === to.gameNumber) {
    return { error: "The point is already in that game." };
  }
  const switches =
    destinationServer !== null && destinationServer !== point.server;
  if (switches && !switchServer) {
    return {
      error:
        "Someone else serves that game. Confirm switching the server to move this point there.",
    };
  }
  const swap = switches ? planPlayerSwap(point, destinationServer) : null;
  const change = {
    set_number: to.setNumber,
    game_number: to.gameNumber,
    ...(switches ? { server: destinationServer } : {}),
    ...(swap ? swap.point : {}),
  };
  // A tombstone was refused above, so the point is live.
  const write: PointMoveWrite = {
    set_number: to.setNumber,
    game_number: to.gameNumber,
    status: livePointStatusAfter(point, change),
  };
  if (switches) write.server = destinationServer;
  if (swap) {
    write.winner = swap.point.winner;
    write.ended_by = swap.point.ended_by;
  }
  if (point.gameStartLocked) write.game_start_locked = false;
  return { ok: true, write, shots: swap ? swap.shots : [] };
}

/**
 * What a move reads of a point: where it is, its fields, status and seed —
 * and its strokes, which say whether its players switch with its server.
 */
export type MovablePoint = Pick<
  LabelPoint,
  | "status"
  | "server"
  | "setNumber"
  | "gameNumber"
  | "serveSide"
  | "winner"
  | "ending"
  | "endedBy"
  | "gameStartLocked"
  | "seed"
> & { shots: readonly SwapShot[] };

/** Whether moving `point` to `to` would change its server — the dialog's cue. */
export function moveNeedsServerSwitch(
  point: Pick<LabelPoint, "server">,
  destinationServer: LabelSide | null,
): boolean {
  return destinationServer !== null && destinationServer !== point.server;
}

/** Game `to`'s server by the console's rows, the moving point excluded. */
export function destinationServerIn(
  points: readonly Pick<
    LabelPoint,
    "id" | "status" | "server" | "pointIndex" | "setNumber" | "gameNumber"
  >[],
  movingPointId: string,
  to: LabelGame,
): LabelSide | null {
  return gameServer(
    points.filter(
      (p) =>
        p.id !== movingPointId &&
        p.status !== "deleted" &&
        p.setNumber === to.setNumber &&
        p.gameNumber === to.gameNumber,
    ),
  );
}

/**
 * A game's number within its set, as the bands name it (score.ts): its place
 * in row order among the set's games that still hold a live point, by each
 * game's first row. `game_number` counts across the match, so set 2's first
 * game is not "Game 13" — and it is a key, not an order: a game the labeller
 * started takes the session's highest number plus one (game-shift.ts
 * `planGameSplit`) wherever it sits. A game with no live row comes last.
 */
export function gameInSetOf(
  points: readonly Pick<
    LabelPoint,
    "status" | "setNumber" | "gameNumber" | "pointIndex"
  >[],
  game: LabelGame,
): number {
  const firstRow = new Map<number, number>();
  for (const point of points) {
    if (point.status === "deleted" || point.setNumber !== game.setNumber) {
      continue;
    }
    if (point.gameNumber === null) continue;
    const seen = firstRow.get(point.gameNumber);
    if (seen === undefined || point.pointIndex < seen) {
      firstRow.set(point.gameNumber, point.pointIndex);
    }
  }
  const at = firstRow.get(game.gameNumber);
  if (at === undefined) return firstRow.size + 1;
  let place = 1;
  for (const row of firstRow.values()) if (row < at) place += 1;
  return place;
}

/**
 * The games a point can move to from the console: the game of the nearest
 * live point before it and after it in `point_index` order, when that game
 * is not its own. Adjacent only, so a moved point never lands in a game
 * whose other points it does not sit beside.
 */
export function neighbourGames(
  points: readonly Pick<
    LabelPoint,
    "id" | "status" | "setNumber" | "gameNumber"
  >[],
  pointId: string,
): LabelGame[] {
  const live = points.filter((p) => p.status !== "deleted");
  const index = live.findIndex((p) => p.id === pointId);
  if (index === -1) return [];
  const self = live[index];
  const games: LabelGame[] = [];
  const seen = new Set<string>([gameKey(self)]);
  for (const neighbour of [live[index - 1], live[index + 1]]) {
    if (
      !neighbour ||
      neighbour.setNumber === null ||
      neighbour.gameNumber === null
    ) {
      continue;
    }
    const key = gameKey(neighbour);
    if (seen.has(key)) continue;
    seen.add(key);
    games.push({
      setNumber: neighbour.setNumber,
      gameNumber: neighbour.gameNumber,
    });
  }
  return games;
}

/** `point` after a move, as the console shows it: its own columns only. */
export function applyPointMove(
  point: LabelPoint,
  write: PointMoveWrite,
): LabelPoint {
  return {
    ...point,
    setNumber: write.set_number,
    gameNumber: write.game_number,
    status: write.status,
    server: write.server ?? point.server,
    winner: "winner" in write ? (write.winner ?? null) : point.winner,
    endedBy: "ended_by" in write ? (write.ended_by ?? null) : point.endedBy,
    gameStartLocked: write.game_start_locked ?? point.gameStartLocked,
  };
}

// ── Checked ─────────────────────────────────────────────────────────────────

/** Mark a point checked (at `now`) or clear it. A tombstone is never checked. */
export function planPointChecked(
  current: { status: LabelPointStatus },
  checked: boolean,
  now: Date,
): Planned<{ checked_at: string | null }> {
  if (current.status === "deleted") {
    return { error: "Restore this point before checking it." };
  }
  return {
    ok: true,
    write: { checked_at: checked ? now.toISOString() : null },
  };
}
