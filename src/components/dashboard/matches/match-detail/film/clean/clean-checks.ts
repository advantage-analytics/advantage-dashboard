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

import {
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";
import { hintDismissKey } from "@/lib/services/labels/suggestions";
import { SINGLES_HALF_WIDTH_M } from "@/lib/services/splitstep/derivation/court";
import { COURT_LENGTH_M } from "../film-court";

/** The vendor's own call on a ball, before the derivation read the point. */
export type VendorCall = "in" | "out" | "net";
/** By shot id; a shot with none was never called, or is not the vendor's. */
export type VendorCalls = Readonly<Record<string, VendorCall>>;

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
    }
  | { kind: "missed_but_won"; shotId: string; missedBy: LabelSide };

/** The mark code each check is asked and dismissed under. */
export const CHECK_CODE = {
  double_fault: "second_serve_called_out",
  last_ball: "last_call_overruled",
  missed_but_won: "ending_contradicts_winner",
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
    const open = !missed(serve.result) && !serve.resultCalled;
    const call = calls[serve.id];
    const straightOff =
      after === 1 && last.result === "in" && last.hitter === point.winner;
    if (open && ((missed(call) && after <= 1) || straightOff)) {
      return {
        kind: "double_fault",
        shotId: serve.id,
        call: call === "net" ? "net" : "out",
      };
    }
  }

  if (isServeStroke(last.stroke)) return null;
  if (last.result === "in" && !last.resultCalled && asked("last_ball")) {
    const call = calls[last.id];
    const by = beyond(last);
    const wellOut = by !== null && by >= WELL_OUT_M;
    if (missed(call) || wellOut) {
      return {
        kind: "last_ball",
        shotId: last.id,
        call: call === "net" ? "net" : "out",
        by: wellOut ? by : null,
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
  }
}
