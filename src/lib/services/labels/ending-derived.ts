/**
 * What a labelled point's strokes already say about how it ended. Pure; the
 * server runs it around every shot write (ending-session.ts) and the console
 * reads it for the "Different ending?" hint (marks-state.ts).
 *
 * The last ball also settles who won: a ball that missed gives the point to the
 * other side, a ball marked in gives it to its hitter. A last ball with no
 * result yet settles nothing; there the labelled `winner` is read and never
 * written.
 *
 * `ghosts` says whether a stroke the site removed (`isGhostShot`) is still a
 * ghost — no stroke at all — or, on a session labelled without marks, an
 * ordinary stroke: the same flag `pointEndedEarly` and the volley link take.
 */

import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";

import type { LabelPointPatch } from "./edit";
import {
  isMissedResult,
  isNonPointEnding,
  isLetServe,
  isServeStroke,
  liveShotsInOrder,
  opponent,
  type LabelEnding,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "./session";

export interface DerivedEnding {
  ending: LabelEnding;
  /** The last live stroke's hitter. */
  endedBy: LabelSide | null;
  /**
   * Who the rows say won: the other side from a last stroke that missed, the
   * hitter of one marked in. Null when the rows do not settle it (the last
   * stroke has no result yet, or names no hitter).
   */
  winner: LabelSide | null;
}

type EndingPoint = Pick<LabelPoint, "winner" | "shots">;

/**
 * The ending the point's live strokes (`isLiveShot`: no tombstone, and no
 * ghost while `ghosts` is on) describe, read in video order off the LAST of
 * them. A let serve (`result: "let"`) is replayed, not played: it is skipped
 * as if absent, so it never ends a point and never makes the serve after it a
 * second one.
 *
 * - no live stroke → `null`
 * - a serve that missed → `double_fault` when it is a second serve or an
 *   earlier live serve exists; a lone faulted first serve says nothing → `null`
 * - a serve otherwise (in, or no result yet) → `ace`: nothing came back
 * - any other stroke that missed → `service_winner` when it is the stroke
 *   right after the serve (the return), else `error`. The server's own miss
 *   right after their serve is an `error`: the return between is missing
 * - any other stroke marked in → `winner`, by its hitter
 * - any other stroke with no result yet → `winner` when its hitter is the
 *   point's labelled `winner` or no winner is labelled, else `error`
 */
export function deriveEnding(
  point: EndingPoint,
  ghosts: boolean,
): DerivedEnding | null {
  const live = liveShotsInOrder(point, ghosts).filter(
    (shot) => !isLetServe(shot),
  );
  const last = live.at(-1);
  if (!last) return null;
  const endedBy = last.hitter;
  const earlier = live.slice(0, -1);

  if (isServeStroke(last.stroke)) {
    if (!isMissedResult(last.result)) {
      return { ending: "ace", endedBy, winner: wonBy(last) };
    }
    return last.stroke === "second_serve" ||
      earlier.some((shot) => isServeStroke(shot.stroke))
      ? { ending: "double_fault", endedBy, winner: lostBy(endedBy) }
      : null;
  }

  if (isMissedResult(last.result)) {
    const previous = earlier.at(-1);
    return {
      ending:
        previous &&
        isServeStroke(previous.stroke) &&
        (endedBy === null || previous.hitter !== endedBy)
          ? "service_winner"
          : "error",
      endedBy,
      winner: lostBy(endedBy),
    };
  }

  if (last.result === "in") {
    return { ending: "winner", endedBy, winner: wonBy(last) };
  }

  return {
    ending:
      point.winner === null || last.hitter === point.winner
        ? "winner"
        : "error",
    endedBy,
    winner: null,
  };
}

/**
 * Whether a person has said who won, by the last ball rather than by a tick:
 * its call or its landing is theirs, and the point's winner is the one it
 * gives. So a winner the analysis only guessed (`winner_guessed`) is a guess
 * no more. A miss says it however it was made: called, placed on the court, or
 * a shot they added. A ball in says it only when the call itself is theirs:
 * one nudged and still in, as the analysis had it, says nothing new.
 */
export function winnerSettledByHand(
  point: Pick<LabelPoint, "shots" | "ending" | "winner">,
): boolean {
  if (isNonPointEnding(point.ending)) return false;
  const last = liveShotsInOrder(point, false)
    .filter((shot) => !isLetServe(shot))
    .at(-1);
  if (!last || last.result === null) return false;
  const winner = deriveEnding(point, false)?.winner ?? null;
  if (winner === null || winner !== point.winner) return false;
  if (last.resultCalled || last.status === "added") return true;
  const was = last.seed;
  if (!was) return false;
  if (last.result !== was.result) {
    return isMissedResult(last.result) || isMissedResult(was.result);
  }
  return (
    isMissedResult(last.result) &&
    landedElsewhere(last, { x: was.landing_x, y: was.landing_y })
  );
}

/**
 * Whether a person has vouched for the point's winner, by a tick or by the
 * last ball (`winnerSettledByHand`): a guess nobody has is still to check.
 */
export function winnerVouched(
  point: Pick<LabelPoint, "shots" | "ending" | "winner" | "checkedAt">,
): boolean {
  return point.checkedAt !== null || winnerSettledByHand(point);
}

/**
 * Whether a landing is a new place, not the old one seen from the other end:
 * placing one hit turns the shots after it across the net (`settleEnds`), and
 * a landing carried along with them is nobody's word about that ball.
 */
export function landedElsewhere(
  shot: Pick<LabelShot, "landingX" | "landingY">,
  was: { x: number | null; y: number | null },
): boolean {
  const { landingX: x, landingY: y } = shot;
  if (x === null || y === null) return false;
  if (was.x === null || was.y === null) return true;
  // The net, a baseline's length up the court.
  const net = BASELINE_M;
  const off = (a: number, b: number) => Math.abs(Math.abs(a) - Math.abs(b));
  return off(x, was.x) > 0.01 || off(y - net, was.y - net) > 0.01;
}

/** The hitter of a last stroke marked in; null with no result or no hitter. */
function wonBy(last: Pick<LabelShot, "result" | "hitter">): LabelSide | null {
  return last.result === "in" ? last.hitter : null;
}

/** The side that won a point its `hitter` just lost; null with no hitter. */
function lostBy(hitter: LabelSide | null): LabelSide | null {
  return hitter === null ? null : opponent(hitter);
}

/**
 * The shot fields whose change can move what the strokes say about how the
 * point ended: the only ones a shot write settles the ending after
 * (edit-session.ts), and the only ones the console settles it ahead of.
 */
export const SHOT_FIELDS_MOVING_ENDING = [
  "hitter",
  "stroke",
  "result",
  "video_time",
] as const;

/**
 * The point patch a shot change calls for, or `null`. `before` and `after` are
 * the same point around one shot change.
 *
 * A patch is due only when the change moved the derived ending (so an ending
 * set by hand survives edits that leave the rows saying the same thing), the
 * new one is not null or what the point already holds, and the point is not a
 * let or a non-point. When the rows now settle who won and the point says
 * otherwise, the patch carries the `winner` too.
 *
 * One patch is due even when the derived ending did not move: the rows settle
 * a winner and the point holds the other player. That is not a hand-set
 * ending surviving, it is a contradiction — "error by Quan", won by Quan —
 * left by a write from before the winner was kept in step, and a labeller who
 * re-saves the stroke is asking for it to be put right. The ending moves with
 * the winner: moving the winner alone turned a seeded "winner by Hooker" whose
 * ball went in the net into a point Hooker lost with a winner. Not for an edit
 * further back in the rally that left the last shot as it was: a winner set by
 * hand stands.
 */
export function endingPatchForShotChange(
  before: EndingPoint,
  after: EndingPoint & Pick<LabelPoint, "ending" | "endedBy">,
  ghosts: boolean,
): Pick<LabelPointPatch, "ending" | "ended_by" | "winner"> | null {
  if (isNonPointEnding(after.ending)) return null;
  const was = deriveEnding(before, ghosts);
  const now = deriveEnding(after, ghosts);
  if (!now) return null;
  if (
    was &&
    was.ending === now.ending &&
    was.endedBy === now.endedBy &&
    was.winner === now.winner
  ) {
    return winnerContradicted(after, now) &&
      !editedEarlierShot(before, after, ghosts)
      ? endingPatchTo(after, now)
      : null;
  }
  return endingPatchTo(after, now);
}

/**
 * Whether the edit moved a shot before the last and left the last as it was.
 * Every field counts: a placement or a time is as much an edit as a stroke.
 * A re-save that changed nothing, or one of the last shot, is the labeller
 * standing behind the rally's end; an edit further back is not.
 */
function editedEarlierShot(
  before: EndingPoint,
  after: EndingPoint,
  ghosts: boolean,
): boolean {
  const keys = (point: EndingPoint) =>
    liveShotsInOrder(point, ghosts)
      .filter((shot) => !isLetServe(shot))
      .map((shot) => JSON.stringify(shot));
  const was = keys(before);
  const now = keys(after);
  return was.join("\n") !== now.join("\n") && was.at(-1) === now.at(-1);
}

/**
 * Whether the rows settle who won and the point holds the other player: a
 * last ball that missed with its own hitter as the winner, or one marked in
 * with the other. Never true while the rows settle nothing, or no winner is
 * labelled yet.
 */
export function winnerContradicted(
  point: Pick<LabelPoint, "winner">,
  derived: DerivedEnding | null,
): derived is DerivedEnding & { winner: LabelSide } {
  return (
    derived !== null &&
    derived.winner !== null &&
    point.winner !== null &&
    point.winner !== derived.winner
  );
}

/**
 * Whether a stored ending cannot be true of the stored winner, whatever the
 * strokes say: a winner struck by the player who lost the point, or an error
 * made by the player who won it. The rail's sentence names one player and its
 * mark the other (or blames the point's winner), and the publish would write
 * both.
 */
export function endingContradictsWinner(
  point: Pick<LabelPoint, "ending" | "endedBy" | "winner">,
): boolean {
  const { ending, endedBy, winner } = point;
  if (endedBy === null || winner === null) return false;
  return ending === "winner"
    ? endedBy !== winner
    : ending === "error" && endedBy === winner;
}

/**
 * Whether a stored ending cannot be true of who served and who won, whatever
 * the strokes say: an ace or a service winner won by the receiver, or a double
 * fault won by the server. The publish warns on these (`buildAppliedRows`) and
 * writes them as they stand. Never true with no server or winner labelled.
 */
export function endingContradictsServer(
  point: Pick<LabelPoint, "ending" | "server" | "winner">,
): boolean {
  const { ending, server, winner } = point;
  if (server === null || winner === null) return false;
  return ending === "ace" || ending === "service_winner"
    ? winner !== server
    : ending === "double_fault" && winner === server;
}

/** Either way a stored ending can be untrue of its point's winner. */
export function storedEndingContradicted(
  point: Pick<LabelPoint, "ending" | "endedBy" | "server" | "winner">,
): boolean {
  return endingContradictsWinner(point) || endingContradictsServer(point);
}

/**
 * The patch that brings a point's ending and ended-by to `now`, the winner
 * with them when `now` settles one the point does not hold (and
 * `settleWinner` is on); null when nothing differs.
 */
export function endingPatchTo(
  point: Pick<LabelPoint, "ending" | "endedBy" | "winner">,
  now: DerivedEnding,
  settleWinner = true,
): Pick<LabelPointPatch, "ending" | "ended_by" | "winner"> | null {
  const patch: Pick<LabelPointPatch, "ending" | "ended_by" | "winner"> = {};
  if (point.ending !== now.ending || point.endedBy !== now.endedBy) {
    patch.ending = now.ending;
    patch.ended_by = now.endedBy;
  }
  if (settleWinner && now.winner !== null && point.winner !== now.winner) {
    patch.winner = now.winner;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * The ending a point publishes with. A stored ending is the labeller's, as
 * is. With none stored, the strokes decide it by the rule the console's
 * "Make it …" hint offers (`deriveEnding`, ghosts on, as `endingStale`); a
 * point with no played stroke at all is one the score says happened off the
 * video — written with its winner and server and nothing else; and strokes
 * that settle nothing leave it `unresolved`, which the publish refuses.
 * The Mark complete confirm reads the same answer (`completeWarnings`).
 */
export type PublishEnding =
  | { kind: "stored"; ending: LabelEnding; endedBy: LabelSide | null }
  | {
      kind: "derived";
      ending: LabelEnding;
      endedBy: LabelSide | null;
      winner: LabelSide | null;
    }
  | { kind: "off_video" }
  | { kind: "unresolved" };

export function publishEnding(
  point: Pick<LabelPoint, "ending" | "endedBy" | "winner" | "shots">,
): PublishEnding {
  if (point.ending !== null) {
    return { kind: "stored", ending: point.ending, endedBy: point.endedBy };
  }
  const played = liveShotsInOrder(point, true).filter(
    (shot) => !isLetServe(shot),
  );
  if (played.length === 0) return { kind: "off_video" };
  const derived = deriveEnding(point, true);
  return derived ? { kind: "derived", ...derived } : { kind: "unresolved" };
}

type ErrorPoint = Pick<LabelPoint, "ending" | "endedBy" | "winner" | "shots"> &
  Partial<Pick<LabelPoint, "status">>;

/**
 * Whether the publish writes this point as an error: `publishEnding` says so,
 * stored or derived, and the point is neither deleted nor a let or non-point.
 * The strokes do not get a second opinion: a stored error whose last ball is
 * in is an error, and a stored winner whose last ball missed is not.
 */
export function publishesAsError(point: ErrorPoint): boolean {
  if (point.status === "deleted" || isNonPointEnding(point.ending)) {
    return false;
  }
  const resolved = publishEnding(point);
  return (
    (resolved.kind === "stored" || resolved.kind === "derived") &&
    resolved.ending === "error"
  );
}

/**
 * The stroke a point's forced-or-unforced mark sits on: the last stroke the
 * publish writes, a let aside, read with ghosts on as the publish reads it.
 * Null when there is none.
 */
export function markableErrorStroke<T extends ErrorPoint>(
  point: T,
): T["shots"][number] | null {
  return (
    liveShotsInOrder(point, true)
      .filter((shot) => !isLetServe(shot))
      .at(-1) ?? null
  );
}

/**
 * Whether a point can be marked forced or unforced
 * (`label_points.error_kind`): it publishes as an error (`publishesAsError`)
 * and has a stroke to put the mark on. The one reading behind the Mark
 * complete warning and the errors the rail asks for (`errorStops`), the tray's Forced | Unforced pair and the
 * E key (`errorKindShotId`), whichever way the console draws ghosts.
 */
export function isMarkableError(point: ErrorPoint): boolean {
  return publishesAsError(point) && markableErrorStroke(point) !== null;
}

/** An error still to mark forced or unforced: the rail's rule. */
export function isUnmarkedError(
  point: ErrorPoint & Pick<LabelPoint, "errorKind">,
): boolean {
  return point.errorKind == null && isMarkableError(point);
}

/**
 * Points that publish as an error with no stroke to mark. Each publishes as
 * unforced and keeps the match at Errors (`allErrorsJudged`), and nothing can
 * ask about it: `completeWarnings` says so instead.
 */
export function unmarkableErrors<T extends ErrorPoint>(
  points: readonly T[],
): T[] {
  return points.filter(
    (point) => publishesAsError(point) && !isMarkableError(point),
  );
}

/**
 * Whether every error in the session has been judged: each one the publish
 * writes is markable and marked. A kind left on a point that no longer
 * publishes as an error counts for nothing. Only then does a publish write
 * "Forced Error" (`buildAppliedRows`) and stamp `matches.errors_judged_at`
 * (apply-session.ts): the column and the strings always move together.
 */
export function allErrorsJudged(
  points: readonly (ErrorPoint & Pick<LabelPoint, "errorKind">)[],
): boolean {
  return points.every(
    (point) =>
      !publishesAsError(point) ||
      (isMarkableError(point) && point.errorKind != null),
  );
}
