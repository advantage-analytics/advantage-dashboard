/**
 * Clean match (prototype): the checks that do not need the score. A game
 * whose two wrong winners cancel out still adds up, so the score flags never
 * see them (the first full test, 2026-12-17: all four winners it missed were
 * such pairs). These read how the point ended instead.
 *
 * Measured over 56 hand-labelled matches, a point's winner or ending was
 * wrong on: 80% of last balls the vendor called out and the derivation kept
 * in; 81% of last balls missed by the player given the point; 86% of second
 * serves the vendor called out with at most one shot after; 75% of winners
 * hit straight off a second serve. Questions, never changes.
 *
 * Pure, no I/O, safe on the client.
 */

import { labelShotValues } from "@/lib/services/labels/edit";
import {
  MARK_LABEL,
  REVIEW_ITEM_QUESTION,
} from "@/lib/services/labels/marks-copy";
import {
  deriveEnding,
  landedElsewhere,
  type DerivedEnding,
} from "@/lib/services/labels/ending-derived";
import {
  isLetServe,
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
  orderLabelShots,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";
import { groundstrokeAtNet } from "@/lib/services/labels/marks-state";
import {
  deriveShotResult,
  landedOnOwnSide,
  missCall,
} from "@/lib/services/labels/shot-derived";
import { hintDismissKey, volleyKey } from "@/lib/services/labels/suggestions";
import { lastPlayed, playedOffVideo } from "@/lib/services/labels/unseen";
import { SINGLES_HALF_WIDTH_M } from "@/lib/services/splitstep/derivation/court";
import { COURT_LENGTH_M } from "../film-court";
import { isLandingPlaced } from "./clean-ends";

/** The vendor's own call on a ball, before the derivation read the point. */
export type VendorCall = "in" | "out" | "net";
/**
 * A call on a stroke the file has no ball for at all, so the stroke itself
 * may not be real. The call stays: once a person says it is, it is asked about.
 */
type UntrackedCall = `untracked_${VendorCall}`;
/** By shot id; a shot with none was never called, or is not the vendor's. */
export type VendorCalls = Readonly<Record<string, VendorCall | UntrackedCall>>;

const isUntracked = (call: VendorCalls[string] | undefined): boolean =>
  call?.startsWith("untracked_") ?? false;
/** The call alone, whether or not the ball was tracked. */
const calledAs = (call: VendorCalls[string] | undefined) =>
  call?.replace("untracked_", "") as VendorCall | undefined;

/** What the vendor's file says of each ball of a match, by shot id. */
export interface VendorBalls {
  calls: VendorCalls;
  /** Metres over the net, where the file has it. */
  netHeights: Readonly<Record<string, number>>;
}

export type EndingCheck =
  | { kind: "double_fault"; shotId: string; call: "out" | "net" }
  | {
      kind: "last_ball";
      shotId: string;
      call: "out" | "net";
      /** How far out it landed (m), when it landed well out. */
      by: number | null;
      /** It came down before the net: a net, whatever it was called. */
      short: boolean;
    }
  | { kind: "missed_but_won"; shotId: string; missedBy: LabelSide }
  /** The last shot has no ball behind it: probably not a shot. */
  | { kind: "extra_shot"; shotId: string }
  /** No ending, and the last ball does not settle one (`settledEnding`). */
  | { kind: "last_shot"; shotId: string; hitter: LabelSide };

/** The mark code each check is asked and dismissed under. */
export const CHECK_CODE = {
  double_fault: "second_serve_called_out",
  last_ball: "last_call_overruled",
  missed_but_won: "ending_contradicts_winner",
  extra_shot: "last_shot_untracked",
  last_shot: "last_shot_unresolved",
} as const;

/** How far out a landing alone must be to be asked about. */
const WELL_OUT_M = 1;

const missed = (call: string | null | undefined): call is "out" | "net" =>
  call === "out" || call === "net";

function beyond(shot: LabelShot): number | null {
  if (shot.landingX === null || shot.landingY === null) return null;
  return Math.max(
    Math.abs(shot.landingX) - SINGLES_HALF_WIDTH_M,
    shot.landingY - COURT_LENGTH_M,
    -shot.landingY,
  );
}

/**
 * Whether a person has said this ball was in: called it, or placed its
 * landing where its two ends read in. The analysis often had it in already,
 * so a placing changes no call; asking "out?" after it asks what they just
 * said. A landing the room worked out (for a direction picked, or a volley
 * after it) is nobody's word. With no hit position the ends say nothing, and
 * a landing placed in was written as their call (`placeShotRows`).
 */
function saidIn(shot: LabelShot): boolean {
  if (shot.resultCalled) return true;
  if (shot.result !== "in" || !isLandingPlaced(shot)) return false;
  if (deriveShotResult(labelShotValues(shot)) !== "in") return false;
  if (shot.status === "added") return true;
  return (
    shot.seed !== null &&
    landedElsewhere(shot, { x: shot.seed.landing_x, y: shot.seed.landing_y })
  );
}

type EndedPoint = Pick<LabelPoint, "shots" | "ending" | "winner">;

// The rule for a point nobody saw is shared with the label console.
export { lastPlayed, playedOffVideo };

/**
 * How a point with no ending ended, where its strokes are enough to say so;
 * null where a person has to. Over 59 analyst sessions, where the last ball
 * and the stored winner disagree, a ball read out or in the net was right
 * 84% of the time (133 of 158) and one read in 47% (67 of 144). So a miss
 * settles the point whoever had it, and a ball in only where the winner
 * agrees, or where a person called it in.
 */
export function settledEnding(point: EndedPoint): DerivedEnding | null {
  const last = lastPlayed(point);
  const now = deriveEnding(point, false);
  if (!last || last.result === null || !now || now.winner === null) return null;
  const overturns = now.winner !== point.winner;
  return overturns && !missed(last.result) && !last.resultCalled ? null : now;
}

/** What to ask about how `point` ended; null when nothing is in doubt. */
export function endingCheck(
  point: Pick<LabelPoint, "shots" | "dismissed" | "ending" | "winner">,
  calls: VendorCalls,
): EndingCheck | null {
  if (isNonPointEnding(point.ending)) return null;
  const asked = (kind: EndingCheck["kind"]) =>
    !point.dismissed.includes(hintDismissKey(CHECK_CODE[kind]));
  const live = liveShotsInOrder(point, false);
  const last = live.at(-1);
  if (!last) return null;

  // A second serve out, and the returner swung at it all the same.
  const at = live.findLastIndex((s) => s.stroke === "second_serve");
  const serve = live[at];
  if (serve && asked("double_fault")) {
    const after = live.length - 1 - at;
    const open = !missed(serve.result) && !saidIn(serve);
    const call = calledAs(calls[serve.id]);
    const straightOff =
      after === 1 && last.result === "in" && last.hitter === point.winner;
    if (open && ((missed(call) && after <= 1) || straightOff)) {
      return {
        kind: "double_fault",
        shotId: serve.id,
        call: call === "net" ? "net" : missCall(serve),
      };
    }
  }

  // No ending, and the strokes cannot say: the one question a check waits on
  // (`checkPointRows`), so it has no "no". A first serve missed with nothing
  // after it is short of a shot, which its own hint says.
  const end = lastPlayed(point);
  if (
    point.ending === null &&
    end !== null &&
    end.hitter !== null &&
    !missed(end.result) &&
    settledEnding(point) === null
  ) {
    return { kind: "last_shot", shotId: end.id, hitter: end.hitter };
  }

  if (isServeStroke(last.stroke)) return null;
  // Before what became of the ball: whether there was one. The labelling
  // console's "Extra shot at the end?", on the same strokes: over six matches
  // checked by both (2026-12-25), the analyst took the shot out on 35 of 37.
  // Only of the analysis's own last shot: with a later one already taken out,
  // asking again would eat back into the rally. Nor of one placed by hand
  // where its two ends say in or out: whoever placed it saw the ball.
  if (
    isUntracked(calls[last.id]) &&
    live.length > 1 &&
    !last.resultCalled &&
    !(
      isLandingPlaced(last) && deriveShotResult(labelShotValues(last)) !== null
    ) &&
    orderLabelShots(point.shots).at(-1)?.id === last.id &&
    asked("extra_shot")
  ) {
    return { kind: "extra_shot", shotId: last.id };
  }
  if (last.result === "in" && !saidIn(last) && asked("last_ball")) {
    const call = calledAs(calls[last.id]);
    const by = beyond(last);
    const wellOut = by !== null && by >= WELL_OUT_M;
    // Placed past a line on a shot with no hit position, which calls nothing.
    const placedOut = isLandingPlaced(last) && by !== null && by > 0;
    if (missed(call) || wellOut || placedOut) {
      const short = landedOnOwnSide(last);
      return {
        kind: "last_ball",
        shotId: last.id,
        call: call === "net" ? "net" : missCall(last),
        by: wellOut ? by : null,
        short,
      };
    }
  }
  if (
    missed(last.result) &&
    last.hitter !== null &&
    last.hitter === point.winner &&
    asked("missed_but_won")
  ) {
    return {
      kind: "missed_but_won",
      shotId: last.id,
      missedBy: last.hitter,
    };
  }
  return null;
}

/** What the room asks of a groundstroke that may have been a volley. */
export const VOLLEY_QUESTION = MARK_LABEL.groundstroke_at_net;

export interface VolleyCheck {
  shotId: string;
  stroke: "forehand" | "backhand";
  /** The analysis saw no bounce before it, and it was hit from further back. */
  noBounce: boolean;
  dismissKey: string;
}

/**
 * The point's first groundstroke that may have been a volley: the labelling
 * console's own "Volley?" (`groundstrokeAtNet`), so both ask of the same
 * shots. Over 24 labelled matches (2026-12-23) it asks about 10 times a match,
 * is right 47% of the time, and finds 110 of the 151 volleys and overheads
 * the analysis filed as groundstrokes. It never moves the score.
 */
export function volleyCheck(point: LabelPoint): VolleyCheck | null {
  const mark = groundstrokeAtNet(point, false);
  if (!mark) return null;
  const { shotId, stroke, noBounce } = mark.params;
  return {
    shotId,
    stroke,
    noBounce: noBounce === true,
    dismissKey: volleyKey(shotId),
  };
}

/** The check in the list's words; `names` are the players' last names. */
export function checkQuestion(
  check: EndingCheck,
  names: Record<LabelSide, string>,
): string {
  switch (check.kind) {
    case "double_fault":
      return "Double fault?";
    case "last_ball":
      return check.call === "net"
        ? "Was the last ball in the net?"
        : "Was the last ball out?";
    case "missed_but_won":
      return `Did ${names[check.missedBy]} miss this?`;
    case "extra_shot":
      return REVIEW_ITEM_QUESTION[2];
    case "last_shot":
      return `Was ${names[check.hitter]}’s last shot in?`;
  }
}

/**
 * The point the last step ticked and gave to the other player, for the line
 * that says so. Not one whose last ball was called in that same step: whoever
 * answered the question knows what they said.
 */
export function winnerMovedByCheck(
  before: readonly LabelPoint[],
  after: readonly LabelPoint[],
): LabelPoint | null {
  const was = new Map(before.map((p) => [p.id, p]));
  return (
    after.find((now) => {
      const old = was.get(now.id);
      if (!old || old === now) return false;
      if (old.checkedAt !== null || now.checkedAt === null) return false;
      if (now.winner === null || old.winner === now.winner) return false;
      const [a, b] = [lastPlayed(old), lastPlayed(now)];
      return a?.result === b?.result && a?.resultCalled === b?.resultCalled;
    }) ?? null
  );
}

const STROKE_WORD: Partial<Record<string, string>> = {
  forehand: "Forehand",
  backhand: "Backhand",
  forehand_volley: "Volley",
  backhand_volley: "Volley",
  overhead: "Overhead",
};

/** "Volley error by Hong. Now Johnson’s point." */
export function winnerMovedWords(
  point: Pick<LabelPoint, "shots" | "ending" | "endedBy" | "winner">,
  names: Record<LabelSide, string>,
): string | null {
  const { ending, endedBy, winner } = point;
  if (winner === null) return null;
  const now = `Now ${names[winner]}’s point.`;
  const stroke = STROKE_WORD[lastPlayed(point)?.stroke ?? ""];
  const by = (what: string, who: LabelSide | null) =>
    who === null ? now : `${what} by ${names[who]}. ${now}`;
  switch (ending) {
    case "ace":
      return by("Ace", winner);
    // The returner missed: the serve is the server's.
    case "service_winner":
      return by("Service winner", winner);
    case "double_fault":
      return by("Double fault", endedBy);
    case "winner":
      return by(stroke ? `${stroke} winner` : "Winner", endedBy);
    case "error":
      return by(stroke ? `${stroke} error` : "Error", endedBy);
    default:
      return now;
  }
}
