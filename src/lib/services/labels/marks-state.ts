/**
 * A mark's life-cycle and what the point row shows of its marks. Derived, never
 * stored; the one stored piece is `label_points.dismissed`.
 *
 * Only a `count` mark (marks.ts `LabelMarkTier`) has a life: `open` until the
 * labeller changes the point (`settled`; a move to another game settles only
 * what asks about the game, `changeAnswers`), confirms it unchanged
 * (`checked-as-is`), does both (`checked`) or dismisses the suggestion it
 * opened (`dismissed`). Unchecking a point reopens every mark the labeller did
 * not settle. A `hint` has no state; a `hidden` mark is dropped.
 *
 * The live marks (score-marks.ts) are read off the labelled rows on every
 * render, so one that no longer holds is simply not there — as are the hints
 * read off the rows (`pointEndedEarly`, `endingStale`, `secondServeAsFirst`,
 * `lastLandingMissing`, `serveAfterServeIn`).
 */

import type { LabelPointPatch } from "./edit";
import { SIDE_DEAD_ZONE_M } from "../splitstep/derivation/flags";
import { BASELINE_M, SERVICE_LINE_M } from "../splitstep/derivation/court";
import { landingTakesContact } from "./volley-link";
import { approachShotIndices, isAirStroke } from "./approach-shot";
import {
  landedElsewhere,
  deriveEnding,
  storedEndingContradicted,
  winnerContradicted,
  winnerSettledByHand,
} from "./ending-derived";
import {
  type LabelMark,
  type LabelMarkCode,
  type LabelMarks,
  type LabelSuggestion,
} from "./marks";
import {
  lastCallQuestion,
  MARK_LABEL,
  placementQuestion,
  markHover,
  markLabel,
  REVIEW_ITEM_QUESTION,
  type MarkNames,
} from "./marks-copy";
import {
  endsPointWhenMissed,
  isLiveShot,
  isMissedResult,
  isNonPointEnding,
  isLetServe,
  isReplayedServe,
  isServeStroke,
  isWithdrawnAdd,
  liveShotsInOrder,
  orderLabelShots,
  strokesBeforeNextServe,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "./session";
import {
  deriveShotResult,
  effectiveShotResult,
  labellerCall,
  hasUntouchedMissLanding,
  inServeLandingMiss,
  isServeByReceiver,
  missCall,
  pastNet,
  type ResultReadableShot,
  type ShotEnds,
} from "./shot-derived";
import {
  addedPointBetween,
  hintDismissKey,
  placementKey,
  pointEndedKey,
  returnLandingKey,
  serveLandingKey,
  volleyKey,
  suggestionState,
  type SuggestionNeighbour,
} from "./suggestions";

export type MarkState =
  "open" | "settled" | "checked" | "checked-as-is" | "dismissed";

/**
 * `afterEventId` is read for "Missing shot?" alone — the added stroke that
 * answers its slot — and may be left out where the mark is not in question.
 */
export type MarkStateShot = Pick<
  LabelShot,
  "status" | "siteRemovalRestoredAt"
> &
  Partial<
    Pick<
      LabelShot,
      | "id"
      | "afterEventId"
      | "eventId"
      | "videoTime"
      | "hitter"
      | "siteRemoval"
      | "statusBeforeDelete"
    >
  > &
  ResultReadableShot;

export type MarkStatePoint = Pick<
  LabelPoint,
  "id" | "status" | "checkedAt" | "dismissed"
> & {
  shots: readonly MarkStateShot[];
  /** A stored double fault ends the point for its slots (`doubleFaultAt`). */
  ending?: LabelPoint["ending"];
} & Partial<
    Pick<
      LabelPoint,
      | "seed"
      | "setNumber"
      | "gameNumber"
      | "server"
      | "serveSide"
      | "winner"
      | "endedBy"
    >
  >;

/**
 * Whether the labeller changed the point or any of its shots — a shot they
 * edited, added or removed, or a ghost they put back. What settles a mark,
 * and what draws the row's pencil.
 */
export function pointChanged(point: MarkStatePoint): boolean {
  if (point.status === "edited" || point.status === "added") return true;
  return strokesChanged(point);
}

function strokesChanged(point: Pick<MarkStatePoint, "shots">): boolean {
  return point.shots.some(
    (shot) =>
      !isWithdrawnAdd(shot) &&
      (shot.siteRemovalRestoredAt !== null ||
        shot.status === "edited" ||
        shot.status === "deleted" ||
        shot.status === "added"),
  );
}

/**
 * Whether the only thing the labeller changed is the game the point is in: a
 * header dragged over it, a game shift, a set break. That answers what asks
 * about the game (`MOVE_ANSWERS`) and nothing about the point's strokes,
 * ending or winner, which it leaves as they were. False with no seed to
 * compare, and for any change to a stroke (`pointChanged`).
 */
export function pointMovedOnly(point: MarkStatePoint): boolean {
  const { seed } = point;
  if (point.status !== "edited" || !seed || strokesChanged(point)) return false;
  const moved =
    point.setNumber !== seed.set_number ||
    point.gameNumber !== seed.game_number;
  return (
    moved &&
    point.server === seed.server &&
    point.serveSide === seed.serve_side &&
    point.winner === seed.winner &&
    point.ending === seed.ending &&
    point.endedBy === seed.ended_by
  );
}

/** The marks that ask which game the point is in: what a move answers. */
const MOVE_ANSWERS: ReadonlySet<LabelMarkCode> = new Set([
  "score_side_mismatch",
  "service_court_repeat",
  "tiebreak_score_off_six_all",
  "segment_proposal_differs",
]);

/** Whether what the labeller changed on the point answers `code`. */
function changeAnswers(code: LabelMarkCode, point: MarkStatePoint): boolean {
  return (
    pointChanged(point) && (MOVE_ANSWERS.has(code) || !pointMovedOnly(point))
  );
}

/**
 * Whether the `missing_point` suggestion on `point` was answered with "Add
 * point": a live added point now sits between the two served from one side
 * (`addedPointBetween`). Needs the session's `suggestions` and `points`; false
 * without either. The one change that settles a mark from outside the point.
 */
export function missingPointAdded(
  point: Pick<MarkStatePoint, "id">,
  suggestions?: readonly LabelSuggestion[],
  points?: readonly SuggestionNeighbour[],
): boolean {
  if (!suggestions || !points) return false;
  return suggestions.some(
    (s) =>
      s.kind === "missing_point" &&
      s.pointId === point.id &&
      addedPointBetween(points, s.beforePointId, s.pointId),
  );
}

/**
 * The states of the `missing_shot` slots a "Missing shot?" mark opened on
 * `point` (`suggestionState`); empty without the session's `suggestions`.
 */
function missingShotStates(
  point: MarkStatePoint,
  suggestions?: readonly LabelSuggestion[],
): ReturnType<typeof suggestionState>[] {
  const mine = suggestions?.filter(
    (s) => s.kind === "missing_shot" && s.pointId === point.id,
  );
  if (!mine?.length) return [];
  // The rows a rule may have been handed without them read as a stroke with
  // no id, time or site removal: live, in row order.
  const shots = point.shots.map((shot) => ({
    ...shot,
    id: shot.id ?? "",
    afterEventId: shot.afterEventId ?? null,
    eventId: shot.eventId ?? null,
    videoTime: shot.videoTime ?? null,
    siteRemoval: shot.siteRemoval ?? null,
  }));
  return mine.map((s) =>
    suggestionState(s, {
      dismissed: point.dismissed,
      ending: point.ending,
      shots,
    }),
  );
}

/**
 * Where a `count` mark is in its life. `points` — the session's rows in rail
 * order — lets a "Same side twice" question read settled once a point was
 * added between the two (`missingPointAdded`); without them that answer is
 * not seen. "Missing shot?" reads its slots the same way: open while any slot
 * is open, settled once none is and one was answered with "Add shot" (or the
 * point ended on the pair's first stroke), dismissed once every one is
 * dismissed.
 */
export function markState(
  mark: LabelMark,
  point: MarkStatePoint,
  suggestions?: readonly LabelSuggestion[],
  points?: readonly SuggestionNeighbour[],
): MarkState {
  const checked = point.checkedAt !== null;

  // Answered outranks dismissed, as it does for the suggestion itself: the
  // point is there either way.
  if (
    mark.code === "service_court_repeat" &&
    missingPointAdded(point, suggestions, points)
  ) {
    return checked ? "checked" : "settled";
  }

  // "Same side twice" opens the missing-point slot; "Dismiss" on it stores
  // `missing_point`.
  if (
    mark.code === "service_court_repeat" &&
    point.dismissed.includes("missing_point")
  ) {
    return "dismissed";
  }

  // "Missing shot?" is as open as its slots. A point with several gaps (one
  // player hitting three or four strokes in a row) opens a slot per gap, and
  // answering one of them answers nothing about the others — so the mark
  // settles only once no slot is open: settled when one was answered with
  // "Add shot" or the point ended on the pair's first stroke, dismissed when
  // every one was waved away. While a slot is still open an unchecked point
  // keeps the mark open even if the labeller edited it elsewhere: an edit
  // that leaves the gap in place has not answered the gap. Once the point is
  // checked the general reading below applies (`checked` for an edited point,
  // `checked-as-is` otherwise), as it does for every other count mark.
  if (mark.code === "same_player_consecutive") {
    const slots = missingShotStates(point, suggestions);
    if (slots.length > 0 && !slots.includes("open")) {
      if (slots.includes("done")) return checked ? "checked" : "settled";
      return "dismissed";
    }
    if (slots.includes("open") && !checked) return "open";
  }

  // A counted mark whose question the well asks ("Was the last ball in?")
  // and the labeller waved away there.
  if (point.dismissed.includes(hintDismissKey(mark.code))) return "dismissed";

  // Read off the rows as they stand, so while it is there it is still true:
  // an edit that leaves the point stopping on a missed first serve has not
  // settled it.
  if (
    mark.code === "first_serve_fault_alone" ||
    mark.code === "serve_by_receiver" ||
    mark.code === "let_or_fault"
  ) {
    return checked ? "checked-as-is" : "open";
  }

  // The last ball called by hand says who won: nothing is guessed any more.
  if (
    mark.code === "winner_guessed" &&
    winnerSettledByHand({
      shots: point.shots as LabelPoint["shots"],
      ending: point.ending ?? null,
      winner: point.winner ?? null,
    })
  ) {
    return checked ? "checked" : "settled";
  }

  if (changeAnswers(mark.code, point)) return checked ? "checked" : "settled";
  return checked ? "checked-as-is" : "open";
}

/** A hover in the dark tooltip's two lines: the name, then what it means. */
export interface MarkHoverParts {
  /** The mark's short name, with its state once it is no longer open. */
  name: string;
  /** The sentence under it; null when the name says everything. */
  detail: string | null;
}

/**
 * A mark's hover in a state, in two parts. `sentence` is the point as the rail
 * reads it now, passed as a string so `lib/` never imports from `components/`.
 *
 * An open mark is named by its label over its own line. Every other state is
 * "{label} · {state}" over what the labeller did; nothing under a dismissal. A
 * "Same side twice" settled by "Add point" (`pointAdded`) says that instead:
 * the marked point's ending never changed.
 */
export function stateHoverParts(
  mark: LabelMark,
  state: MarkState,
  names: MarkNames,
  sentence: string,
  pointAdded = false,
): MarkHoverParts {
  const label = markLabel(mark);
  switch (state) {
    case "open":
      return { name: label, detail: markHover(mark, names) };
    case "settled":
    case "checked":
      return {
        name: `${label} · settled`,
        detail:
          pointAdded && mark.code === "service_court_repeat"
            ? "You added the missing point."
            : `You changed the ending to ${sentence}.`,
      };
    case "checked-as-is":
      return {
        name: `${label} · checked as is`,
        detail: "You confirmed the point without changing it.",
      };
    case "dismissed":
      return { name: `${label} · dismissed`, detail: null };
  }
}

/** A hover's two parts as one line: the chip's accessible name. */
export function hoverLine({ name, detail }: MarkHoverParts): string {
  const stop = /[.?!]$/.test(name) ? "" : ".";
  return detail ? `${name}${stop} ${detail}` : `${name}${stop}`;
}

/** What the roll-up reads off a label point. A `LabelPoint` satisfies it. */
export type MarkListPoint = Pick<LabelPoint, "id"> & {
  shots: readonly (Pick<
    LabelShot,
    "id" | "status" | "siteRemoval" | "siteRemovalRestoredAt"
  > &
    Partial<Pick<LabelShot, "eventId">> &
    ShotEnds)[];
};

/**
 * "Was the last ball out?" put as net where that ball came down before the
 * net (`missCall`): the vendor's out says it missed, and the bounce says how.
 */
function asLanded(mark: LabelMark, shots: MarkListPoint["shots"]): LabelMark {
  if (mark.code !== "last_call_overruled") return mark;
  const { vendorCall, eventId } = mark.params;
  const ball = shots.find((shot) => shot.eventId === eventId);
  if (vendorCall !== "out" || !ball || missCall(ball) === "out") return mark;
  return {
    ...mark,
    params: { ...mark.params, vendorCall: "net", short: true },
  };
}

/** What a point shows of the session's marks, by tier. */
export interface PointRowMarkList {
  /** The amber chip's marks, which the header counts. */
  count: LabelMark[];
  /** The open point's quiet line. Never on a closed row, never counted. */
  hints: LabelMark[];
}

/**
 * The marks a point stands for, by tier: the one roll-up the row, the well and
 * the header all read.
 *
 * `count` is the point's own count marks and those of its live strokes. `hints`
 * is the point's own hints, then those of its last live stroke only
 * (`isLiveShot`): a hint on a stroke is about how the point ended. Each hint
 * code is listed once. A `hidden` mark is in neither list.
 */
export function pointRowMarkList(
  point: MarkListPoint,
  marks: LabelMarks,
): PointRowMarkList {
  const own = marks.points[point.id] ?? [];
  const live = point.shots.filter((shot) => shot.status !== "deleted");
  const last = point.shots.findLast((shot) => isLiveShot(shot));
  const hints: LabelMark[] = [];
  for (const mark of [...own, ...(last ? (marks.shots[last.id] ?? []) : [])]) {
    if (mark.tier !== "hint") continue;
    if (hints.some((seen) => seen.code === mark.code)) continue;
    hints.push(mark);
  }
  return {
    count: [...own, ...live.flatMap((shot) => marks.shots[shot.id] ?? [])]
      .filter((mark) => mark.tier === "count")
      .map((mark) => asLanded(mark, live)),
    hints,
  };
}

/**
 * Whether the session draws the site's removed strokes as ghosts — the
 * `ghosts` every reading of a point's rows takes (`isLiveShot`). The marks
 * are built for a session labelled with marks on and not otherwise, so the
 * marks' presence is the answer.
 */
export function drawsGhosts(marks: LabelMarks | null | undefined): boolean {
  return !!marks;
}

/**
 * "Point ended here": the point's second-to-last live stroke, when it is not a
 * first serve and its ball reads out — a rally ball, or a second serve's
 * double fault (`endsPointWhenMissed`). The one stroke after it was hit after
 * the point ended, so the hint offers to remove it or to split there. Live
 * means not deleted and, with `ghosts` on, not a ghost. Not once the labeller
 * has settled it or anything after it.
 *
 * Only at the end, and never a net call. Measured 2026-10-10 over every
 * checked label point: a stroke read missed from the vendor's bounce with a
 * whole rally after it was a ball in play on 247 of 251 strokes in Andy
 * Nguyen v Shaurya Bharadwaj alone. That bounce is often the wrong bounce,
 * the incoming one on the hitter's own side, which reads as a net ball. Held to
 * the second-to-last stroke, an out read ended the point 25 times in 47, and
 * a net read 6 times in 40.
 *
 * A miss the labeller called is no read (`calledMissPlayedOn`): out or net,
 * anywhere in the rally, with any number of strokes after it. Marking a ball
 * out takes one or two strokes with it (operations.ts `deadBallsAfterMiss`);
 * three or more stay, and this is where "Yes, remove N" and "Split here" are
 * offered for them.
 */
export function pointEndedEarly(
  point: Pick<LabelPoint, "shots"> & Partial<Pick<LabelPoint, "dismissed">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "shot_after_point_end" }> | null {
  const live = liveShotsInOrder(point, ghosts);
  if (live.length < 2) return null;
  // The question at `live[i]`, unless it is settled: the labeller has looked
  // at this stroke or one after it — dismissed the question there, or
  // edited, added or deleted a stroke after it.
  const askedAt = (
    i: number,
    called: boolean,
  ): Extract<LabelMark, { code: "shot_after_point_end" }> | null => {
    const shot = live[i];
    const ordered = orderLabelShots(point.shots);
    const dismissed = new Set(point.dismissed ?? []);
    const at = ordered.findIndex((s) => s.id === shot.id);
    const settled =
      dismissed.has(pointEndedKey(shot.id)) ||
      ordered.slice(at + 1).some(
        (s) =>
          dismissed.has(pointEndedKey(s.id)) ||
          s.status === "edited" ||
          s.status === "added" ||
          // Called by hand, even as the analysis had it (the row stays kept).
          s.resultCalled ||
          // A stroke added and deleted by mistake was never looked at. After
          // a miss the labeller called, deleting one stroke of several
          // answers nothing about the rest: the question stays while any is
          // live.
          (!called && s.status === "deleted" && !isWithdrawnAdd(s)),
      );
    if (settled) return null;
    return {
      code: "shot_after_point_end",
      tier: "hint",
      scope: "point",
      params: {
        shotId: shot.id,
        after: live.slice(i + 1).map((s) => s.id),
      },
    };
  };
  // A miss the labeller called comes first; once that one is settled, the
  // end of the rally is still read as before.
  const called = calledMissPlayedOn(live);
  const asked = called === -1 ? null : askedAt(called, true);
  if (asked) return asked;
  const i = live.length - 2;
  if (i === called) return null;
  const shot = live[i];
  if (!endsPointWhenMissed(shot.stroke)) return null;
  if (effectiveShotResult(shot) !== "out") return null;
  // Met in the air where it reads out: played on, not a point over.
  if (landingTakesContact(shot, live[i + 1], false)) return null;
  return askedAt(i, false);
}

/**
 * The index in `live` of the first stroke the labeller called out or into the
 * net that ends the point (`endsPointWhenMissed`) and still has a live stroke
 * after it; -1 when there is none. The stored call, and the labeller's
 * (`labellerCall`): a seeded miss is the vendor's read, which
 * `pointEndedEarly` trusts only at the end.
 */
function calledMissPlayedOn(live: readonly LabelShot[]): number {
  return live.findIndex(
    (shot, at) =>
      at < live.length - 1 &&
      endsPointWhenMissed(shot.stroke) &&
      isMissedResult(shot.result) &&
      labellerCall(shot),
  );
}

/** A stroke with no landing placed, the labeller not having called it unclear. */
export function landingMissingOn(shot: LabelShot): boolean {
  if (shot.landingX !== null && shot.landingY !== null) return false;
  return !shot.unclear.some((f) => f === "landing_x" || f === "landing_y");
}

/** A contact the labeller has neither placed nor called unclear. */
export function contactMissingOn(shot: LabelShot): boolean {
  if (shot.contactX !== null && shot.contactY !== null) return false;
  return !shot.unclear.some((f) => f === "contact_x" || f === "contact_y");
}

/** A last ball called in that came down this close past the net is asked. */
export const NEAR_NET_M = 1;

/**
 * "Into the net?", read off the rows: the point's last live stroke, a rally
 * ball called in, came down within `NEAR_NET_M` past the net. Measured
 * 2026-11-11 on the checked points of every hand-label session: such a ball
 * was labelled Net about four times in five (17 of 21 across old and new
 * vendor files), against 13% for one that landed one to two metres past and
 * 39% for one down on the hitter's own side — so only this band is asked, and
 * it is asked, never written: twenty strokes are too few to overrule a call
 * unseen. Null for a serve, a let, a ball not called in, and any other
 * landing.
 */
export function lastBallNearNet(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "net_by_trajectory" }> | null {
  const last = liveShotsInOrder(point, ghosts).at(-1);
  if (!last || isServeStroke(last.stroke)) return null;
  // A call the labeller made is theirs: only the landing's own reading asks.
  // Stored in and read in: a ball stored as a miss whose landing reads in
  // is "Different ending?"'s to ask, not a second question about the net.
  if (last.resultCalled || last.result !== "in") return null;
  // So is a landing they put there, or a whole stroke.
  if (last.status === "added") return null;
  if (
    last.seed &&
    landedElsewhere(last, { x: last.seed.landing_x, y: last.seed.landing_y })
  ) {
    return null;
  }
  if (effectiveShotResult(last) !== "in") return null;
  const depth = pastNet(last);
  if (depth === null || depth >= NEAR_NET_M) return null;
  return {
    code: "net_by_trajectory",
    tier: "hint",
    scope: "point",
    params: { by: "landing" },
  };
}

/**
 * "No landing on the last shot": the point's last live stroke has no landing
 * placed and the labeller has not marked it unclear. The result is derived
 * from the coordinates, so until the bounce is placed the ending stays
 * whatever was stored. Not once the labeller has called the ball in, out or
 * net themself (`labellerCall`): that says how it ended, bounce or none.
 */
export function lastLandingMissing(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "last_landing_missing" }> | null {
  const last = liveShotsInOrder(point, ghosts).at(-1);
  if (!last || !landingMissingOn(last)) return null;
  if (last.result !== null && labellerCall(last)) return null;
  return {
    code: "last_landing_missing",
    tier: "hint",
    scope: "point",
    params: {},
  };
}

/**
 * "Ending can't be read": the last live stroke is missing its landing
 * (`lastLandingMissing`) and has no stored result either, so nothing says how
 * the point ended. A `count` mark, raised live by score-marks.ts; gone once a
 * landing or a result is set.
 */
export function lastShotUnresolved(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "last_shot_unresolved" }> | null {
  // Cheap exit before the sort: some stroke must have neither.
  if (
    !point.shots.some(
      (shot) =>
        shot.result === null &&
        (shot.landingX === null || shot.landingY === null),
    )
  ) {
    return null;
  }
  const last = liveShotsInOrder(point, ghosts).at(-1);
  if (!last || last.result !== null || !landingMissingOn(last)) return null;
  return {
    code: "last_shot_unresolved",
    tier: "count",
    scope: "point",
    params: {},
  };
}

/**
 * "Fault, no second serve": the point's last live stroke is a first serve
 * stored out or in the net (by its landing, with nothing stored), so the rows stop
 * where a point cannot — a second serve followed, or the serve was in and a
 * rally did. A `count` mark, raised live by score-marks.ts; gone once a
 * stroke follows it or its call changes. Never on a replayed let or a
 * non-point, whose ending says the rows do not decide it, nor on the serve
 * "Second serve?" already asks about.
 */
export function firstServeFaultAlone(
  point: Pick<LabelPoint, "shots"> & Partial<Pick<LabelPoint, "ending">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "first_serve_fault_alone" }> | null {
  if (isNonPointEnding(point.ending ?? null)) return null;
  // Cheap exit before the sort: some stroke must be a first serve.
  if (!point.shots.some((shot) => shot.stroke === "first_serve")) return null;
  const last = liveShotsInOrder(point, ghosts).at(-1);
  if (!last || last.stroke !== "first_serve") return null;
  // The result the row shows and the publish writes: the stored one. A serve
  // stored in with a landing outside the box is "Serve in, landing outside
  // the box" (`serveInLandingOut`), not a fault.
  if (!isMissedResult(last.result ?? effectiveShotResult(last))) return null;
  // After an earlier fault it is the second serve under the wrong name:
  // "Second serve?" asks that, and retyping it makes a double fault.
  if (secondServeAsFirst(point, ghosts)?.params.shotId === last.id) {
    return null;
  }
  return {
    code: "first_serve_fault_alone",
    tier: "count",
    scope: "point",
    params: {},
  };
}

/**
 * "Serve by the receiver": a live stroke typed as a serve whose hitter is not
 * the point's server — a mid-rally overhead the vendor read as a serve (the
 * rally it cut in two there then combined back), or a point whose server is
 * wrong. A `count` mark, raised live by score-marks.ts; gone once the stroke
 * is retyped, its hitter changed or the server corrected. The first such
 * stroke in video order. Nothing on a non-point, or while the server or the
 * hitter is not set. Published as it stands the stroke would be a second
 * serve for the wrong player; `countedServeIndex` (apply.ts) no longer lets
 * it be the serve the rally is numbered from.
 */
export function serveByReceiver(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "server">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "serve_by_receiver" }> | null {
  const server = point.server ?? null;
  if (server === null || isNonPointEnding(point.ending ?? null)) return null;
  const wrong = (shot: LabelShot) => isServeByReceiver(shot, server);
  // Cheap exit before the sort.
  if (!point.shots.some(wrong)) return null;
  const shot = liveShotsInOrder(point, ghosts).find(wrong);
  if (!shot || shot.hitter === null) return null;
  return {
    code: "serve_by_receiver",
    tier: "count",
    scope: "point",
    params: { shotId: shot.id, hitter: shot.hitter, server },
  };
}

/**
 * "Serve in, landing outside the box": a live serve stored `in` whose own
 * coordinates read out or net (`deriveShotResult`). The seed stores a first
 * serve as in when a rally follows it with no second serve — it must have
 * been — but keeps the vendor's bounce, which is often the wrong one; the
 * publish writes such a serve as in, with no landing until one is placed by
 * hand (apply.ts). Measured 2026-10-11 over the checked points of six
 * hand-labelled sessions: 60 such serves, the landing re-placed on 5. A
 * quiet hint, never counted: the score is right either way. The first such
 * serve in video order; a let is replayed and not read — but a serve that
 * publishes as in with its landing untouched comes first (`untouched`,
 * `hasUntouchedMissLanding`): the publish leaves that one off, so it is the
 * one to place. It publishes as in only as the point's last serve
 * (`servedAgainAfterIn`, apply.ts), and not at all off a point that counts
 * for nothing. One of `slips` is not asked about: only its contact is wrong.
 */
export function serveInLandingOut(
  point: Pick<LabelPoint, "shots"> & Partial<Pick<LabelPoint, "ending">>,
  ghosts: boolean,
  /** `LabelMarks.contactSlips`: serves with a landing the score bears out. */
  slips: LabelMarks["contactSlips"] = {},
): Extract<LabelMark, { code: "serve_in_landing_out" }> | null {
  // Cheap exit before the sort: some serve must be stored in.
  if (
    !point.shots.some(
      (shot) => shot.result === "in" && isServeStroke(shot.stroke),
    )
  ) {
    return null;
  }
  const serves = liveShotsInOrder(point, ghosts).filter((shot) =>
    isServeStroke(shot.stroke),
  );
  const last = serves.findLast((shot) => !isLetServe(shot));
  const untouched =
    last !== undefined &&
    !slips[last.id] &&
    !isNonPointEnding(point.ending ?? null) &&
    hasUntouchedMissLanding(last)
      ? last
      : undefined;
  const shot =
    untouched ??
    serves.find(
      (serve) => !slips[serve.id] && inServeLandingMiss(serve) !== null,
    );
  const landing = shot ? inServeLandingMiss(shot) : null;
  if (!shot || landing === null) return null;
  return {
    code: "serve_in_landing_out",
    tier: "hint",
    scope: "shot",
    params: {
      shotId: shot.id,
      landing,
      ...(untouched ? { untouched: true as const } : {}),
    },
  };
}

/** How many strokes from the start of a point must carry their coordinates. */
export const PLACED_FIRST_STROKES = 4;

/** How many strokes from the end of a point must carry their coordinates. */
export const PLACED_LAST_STROKES = 2;

const placedByPosition = (i: number, length: number) =>
  i < PLACED_FIRST_STROKES || i >= length - PLACED_LAST_STROKES;

/** Every gap `placementMissing`'s rule asks for, in video order. */
export function* placementGapMarks(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed">>,
  ghosts: boolean,
): Generator<Extract<LabelMark, { code: "placement_missing" }>, void> {
  if (isNonPointEnding(point.ending ?? null)) return;
  // Cheap exit before the sort: most points have every coordinate.
  if (point.shots.every(hasEveryCoordinate)) return;
  const inOrder = liveShotsInOrder(point, ghosts);
  const last = inOrder.at(-1);
  const live = inOrder.filter((s) => !isLetServe(s));
  const serveAt = live.findLastIndex((shot) => isServeStroke(shot.stroke));
  // An approach shot is asked on its own (`approachPlacementMissing`), and
  // no check closes it.
  const approaches = new Set(approachShotIndices(live));
  for (const [i, shot] of live.entries()) {
    if (approaches.has(i)) continue;
    if (!placedByPosition(i, live.length)) continue;
    if (point.dismissed?.includes(placementKey(shot.id))) continue;
    const next = live[i + 1]?.stroke;
    const noLanding =
      // A let after it means this is not what "the last shot" reads.
      shot === last ||
      next === "forehand_volley" ||
      next === "backhand_volley" ||
      next === "overhead" ||
      (i <= serveAt && isMissedResult(shot.result));
    const landing = !noLanding && landingMissingOn(shot);
    const contact = contactMissingOn(shot);
    if (!landing && !contact) continue;
    yield {
      code: "placement_missing",
      tier: "hint",
      scope: "shot",
      params: {
        shotId: shot.id,
        stroke:
          i === serveAt && landing
            ? "serve"
            : serveAt !== -1 && i === serveAt + 1
              ? "return"
              : "shot",
        missing: contact && landing ? "both" : contact ? "contact" : "landing",
      },
    };
  }
}

/**
 * "Shot placement": the first four strokes and the last two must carry their
 * coordinates, so how a point opened and ended can be read in full. A serve's
 * zone is read off its landing and a return's off its contact and landing
 * (apply.ts), which is all `calculate_match_stats` counts; the rest of these
 * strokes feed the court views and filters. The first gap in video order.
 *
 * Not asked, because there is no landing to place: a faulted serve, and a ball
 * volleyed or smashed back, which never bounced. Nor a last stroke's landing,
 * which is "No landing on the last shot". A contact is asked on any of them. A
 * stroke dismissed is passed over for the next gap: the labeller said the video
 * doesn't show that one.
 *
 * Measured 2026-10-31 over 42 matches: this flags 33% of points, about 7 more
 * per 100 than the serve and return alone plus the last-shot hint, where taking
 * every gap in these strokes would add about 14 and every stroke of the rally
 * more still. Over the checked points of 19 complete sessions, unprompted,
 * labellers placed 31 of 104 serves in, 34 of 102 returns and 88 of 165
 * second-last balls. Winner changed on 36.5% of those serves' points against
 * 32.5% of the rest, so a quiet hint, never counted.
 */
export function placementMissing(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "placement_missing" }> | null {
  return placementGapMarks(point, ghosts).next().value ?? null;
}

/**
 * The strokes whose missing hit or landing is asked for: the first four, the
 * last two and every approach (`placementMissing`,
 * `approachPlacementMissing`). A gap in the middle of a rally can be placed,
 * and nothing waits on it.
 */
export function placementAskedShots(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): ReadonlySet<string> {
  const live = liveShotsInOrder(point, ghosts).filter((s) => !isLetServe(s));
  const approaches = new Set(approachShotIndices(live));
  return new Set(
    live.flatMap((shot, i) =>
      placedByPosition(i, live.length) || approaches.has(i) ? [shot.id] : [],
    ),
  );
}

export const hasEveryCoordinate = (shot: LabelShot) =>
  shot.contactX !== null &&
  shot.contactY !== null &&
  shot.landingX !== null &&
  shot.landingY !== null;

/** Every gap `approachPlacementMissing`'s rule asks for, in video order. */
export function* approachGapMarks(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed">>,
  ghosts: boolean,
): Generator<Extract<LabelMark, { code: "placement_missing" }>, void> {
  if (isNonPointEnding(point.ending ?? null)) return;
  // Cheap exit before the sort: most points have every coordinate.
  if (point.shots.every(hasEveryCoordinate)) return;
  const inOrder = liveShotsInOrder(point, ghosts);
  const last = inOrder.at(-1);
  const live = inOrder.filter((s) => !isLetServe(s));
  for (const i of approachShotIndices(live)) {
    const shot = live[i];
    if (point.dismissed?.includes(placementKey(shot.id))) continue;
    const next = live[i + 1]?.stroke;
    const noLanding = shot === last || isAirStroke(next);
    const landing = !noLanding && landingMissingOn(shot);
    const contact = contactMissingOn(shot);
    if (!landing && !contact) continue;
    yield {
      code: "placement_missing",
      tier: "hint",
      scope: "shot",
      params: {
        shotId: shot.id,
        stroke: "approach",
        missing: contact && landing ? "both" : contact ? "contact" : "landing",
      },
    };
  }
}

/**
 * "Shot placement" on an approach shot: the stroke the match report's
 * Approaches card plots for a side that came to the net (approach-shot.ts),
 * missing its contact point or its landing. The card counts every approach
 * and lists one with no placement as "not drawn: no landing recorded", so
 * this is asked of every approach in the rally, not only the first four and
 * last two strokes, and no check closes it (`mustBePlaced`): it is placed, or
 * dismissed when the video doesn't show it. That includes the serve of a
 * serve and volley and a returner's approach off the return, which
 * `placementMissing` leaves to this.
 *
 * Not asked of the landing where the ball never bounced — volleyed or smashed
 * back, or the point's last stroke ("No landing on the last shot").
 */
export function approachPlacementMissing(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "placement_missing" }> | null {
  return approachGapMarks(point, ghosts).next().value ?? null;
}

/**
 * "Return in, landing outside the court": the return of a point that was
 * played on — stored in, or with a stroke after it — whose own coordinates
 * read out or in the net (`deriveShotResult`). The Return placement chart
 * would draw a ball in play outside the court, so the landing (or the
 * contact, which decides which side of the net it reads) is wrong. A grey
 * flag until the landing is re-placed or its stroke's dismissal is stored:
 * hidden from 2026-12-07 to 2026-12-24, when Publish still listed it and
 * nothing in the rail had asked (marks.ts). Not counted where the next stroke took the
 * ball out of the air: that landing is where it was met, not a bounce, and
 * may well lie past the baseline. Nor while "Did the point end here?" asks
 * about that same return (`pointEndedEarly`): one bounce, one question, and
 * that one settles it first, as `serveLandingHint` does for a serve. A check
 * closes that question without moving the landing, so a checked point is
 * asked this one.
 */
export function returnInLandingOut(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed" | "checkedAt">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "return_in_landing_out" }> | null {
  if (isNonPointEnding(point.ending ?? null)) return null;
  const live = liveShotsInOrder(point, ghosts).filter((s) => !isLetServe(s));
  const serveAt = live.findLastIndex((shot) => isServeStroke(shot.stroke));
  if (serveAt === -1) return null;
  const shot = live[serveAt + 1];
  const next = live[serveAt + 2];
  if (!shot || !next || isServeStroke(shot.stroke)) return null;
  if (isAirStroke(next.stroke)) return null;
  if (shot.result !== null && shot.result !== "in") return null;
  if (point.dismissed?.includes(returnLandingKey(shot.id))) return null;
  const landing = deriveShotResult({
    stroke: shot.stroke,
    contact_x: shot.contactX,
    contact_y: shot.contactY,
    landing_x: shot.landingX,
    landing_y: shot.landingY,
  });
  if (landing !== "out" && landing !== "net") return null;
  // A check closes that question and not this landing, so on a checked point
  // this one is asked.
  if (
    !point.checkedAt &&
    pointEndedEarly(point, ghosts)?.params.shotId === shot.id
  ) {
    return null;
  }
  return {
    code: "return_in_landing_out",
    tier: "hint",
    scope: "shot",
    params: { shotId: shot.id, landing },
  };
}

/**
 * A hint about graph data a check does not close: the publish would draw it
 * wrong or not at all, so it is placed or dismissed, never confirmed as it
 * stands. A serve in with the seed's landing outside the box, a return in
 * play landing outside the court, and an approach with no placement.
 */
export function mustBePlaced(mark: LabelMark): boolean {
  switch (mark.code) {
    case "serve_in_landing_out":
      return mark.params.untouched === true;
    case "return_in_landing_out":
      return true;
    case "placement_missing":
      return mark.params.stroke === "approach";
    default:
      return false;
  }
}

/**
 * "Volley?": a vendor groundstroke hit from inside the service line — within
 * `SERVICE_LINE_M` of the net by its contact, which is where the hitter stood
 * — or from up to `NO_BOUNCE_VOLLEY_M` when the vendor saw no bounce on the
 * ball before it (`noBounce`, below).
 * The vendor most often misses a volley this way round: on the 37 complete
 * analyst sessions (2026-11-17) labellers turned 195 vendor groundstrokes
 * into volleys or overheads and only 11 the other way. One hit from inside
 * the service line was made a volley 112 times in 378 (30%), against under 1%
 * of the rest, and those 112 are 57% of every such fix. About 10 a match.
 *
 * Asked only while the stroke is still the vendor's: a stroke the labeller
 * added or retyped is their call. Not a return, which can't be volleyed, nor a
 * stroke the labeller dismissed: the next one is asked instead, like "Shot
 * placement".
 *
 * The missing bounce widens the question rather than narrowing it. Requiring
 * it INSIDE the service line was measured and left out (2026-11-17): the
 * November 2026 vendor files give nearly every ball a bounce, fitted where
 * none was seen, so it would rarely fire there. Past the service line it is
 * what separates volleys: on the 11 complete sessions seeded from the
 * November 2026 files (2026-11-19), inside the service line the question
 * held at 57 volleys in 112 (51%); past it, a groundstroke after a vendor
 * ball seeded with no landing was a volley 20 times in 28 out to
 * `NO_BOUNCE_VOLLEY_M` (6.4–8 m 7/8, 8–10 m 13/20), against 22 in 79 at
 * 6.4–8 m with a landing and under 1% everywhere else. About three a match.
 */
export const NO_BOUNCE_VOLLEY_M = 10;

export function groundstrokeAtNet(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "ending" | "dismissed">>,
  ghosts: boolean,
): Extract<LabelMark, { code: "groundstroke_at_net" }> | null {
  if (isNonPointEnding(point.ending ?? null)) return null;
  const live = liveShotsInOrder(point, ghosts).filter((s) => !isLetServe(s));
  const serveAt = live.findLastIndex((shot) => isServeStroke(shot.stroke));
  for (const [i, shot] of live.entries()) {
    const stroke = shot.stroke;
    if (stroke !== "forehand" && stroke !== "backhand") continue;
    // The return: the ball it meets has to bounce in the box first.
    if (serveAt !== -1 && i === serveAt + 1) continue;
    if (shot.eventId === null || shot.seed?.stroke !== stroke) continue;
    if (shot.contactY === null) continue;
    const fromNet = Math.abs(shot.contactY - BASELINE_M);
    if (fromNet > NO_BOUNCE_VOLLEY_M) continue;
    const pastServiceLine = fromNet > SERVICE_LINE_M;
    // The ball it met: the other player's vendor stroke, seeded with no
    // landing and given none since. A stroke the labeller added starts with
    // no coordinates, and one whose landing they cleared had a bounce: neither
    // is the vendor saying it saw none, which is all that was measured.
    const before = live[i - 1];
    const noBounce =
      before !== undefined &&
      !isServeStroke(before.stroke) &&
      (before.hitter === null || before.hitter !== shot.hitter) &&
      before.seed !== null &&
      (before.seed.landing_x === null || before.seed.landing_y === null) &&
      (before.landingX === null || before.landingY === null);
    if (pastServiceLine && !noBounce) continue;
    if (point.dismissed?.includes(volleyKey(shot.id))) continue;
    return {
      code: "groundstroke_at_net",
      tier: "hint",
      scope: "shot",
      params: pastServiceLine
        ? { shotId: shot.id, stroke, noBounce: true }
        : { shotId: shot.id, stroke },
    };
  }
  return null;
}

/** The share of seeded serves in play with no landing that reads as thin. */
export const THIN_TRACKING_SHARE = 0.2;

/** Fewer serves than this are too few to call the tracking thin. */
export const THIN_TRACKING_MIN_SERVES = 20;

/**
 * Whether the vendor's tracking lost a big share of this match's serves: the
 * serve in play of each live point, read off its seed so that placing them does
 * not take the note away halfway. Null when the share is ordinary. Measured
 * 2026-10-31 over 42 matches with 20 or more serves in play: median 7%, 90th
 * percentile 28%, top 46%, and 8 of them at this share or above: on those the
 * gap is the match, not a point. Added strokes have no seed and are not counted.
 */
export function thinTracking(
  points: readonly LabelPoint[],
  ghosts: boolean,
): { missing: number; serves: number } | null {
  let serves = 0;
  let missing = 0;
  for (const point of points) {
    if (point.status === "deleted" || isNonPointEnding(point.ending)) continue;
    const live = liveShotsInOrder(point, ghosts).filter((s) => !isLetServe(s));
    const seed = live.findLast((shot) => isServeStroke(shot.stroke))?.seed;
    if (!seed || seed.result !== "in") continue;
    serves += 1;
    if (seed.landing_x === null || seed.landing_y === null) missing += 1;
  }
  return serves >= THIN_TRACKING_MIN_SERVES &&
    missing / serves >= THIN_TRACKING_SHARE
    ? { missing, serves }
    : null;
}

/**
 * "Serve after a serve in play": a live serve whose previous live stroke is a
 * serve with a stored result of `in` — a let that was played on, or two points
 * the vendor ran into one rally. The first such serve in video order; the
 * action splits the point there.
 */
export function serveAfterServeIn(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "serve_after_serve_in" }> | null {
  const live = liveShotsInOrder(point, ghosts);
  for (let i = 1; i < live.length; i += 1) {
    const before = live[i - 1];
    if (!isServeStroke(live[i].stroke)) continue;
    if (!isServeStroke(before.stroke) || before.result !== "in") continue;
    return {
      code: "serve_after_serve_in",
      tier: "hint",
      scope: "shot",
      params: { shotId: live[i].id },
    };
  }
  return null;
}

/**
 * "Hit before the serve?": a let, or a first serve that missed, followed by
 * live strokes that are not serves and then the same server's next serve —
 * swings at a ball nobody was playing (`strokesBeforeNextServe`). Pressing L
 * or marking the fault now takes them in the same write (operations.ts
 * `deadBallsAfterMiss`); this asks about rows written before that, and about
 * a let or fault the seed or a combine brought in. The first such serve in
 * video order; "Remove N" takes the strokes (`writeLabelShotsRemoveAfter`
 * reads the same rule off a replayed serve).
 */
export function hitBeforeServe(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "hit_before_serve" }> | null {
  const live = liveShotsInOrder(point, ghosts);
  for (const [i, shot] of live.entries()) {
    if (!isReplayedServe(shot)) continue;
    const strokes = strokesBeforeNextServe(live.slice(i + 1), shot.hitter);
    if (strokes.length === 0) continue;
    return {
      code: "hit_before_serve",
      tier: "hint",
      scope: "shot",
      params: { shotId: shot.id, strokes: strokes.map((s) => s.id) },
    };
  }
  return null;
}

/**
 * "First serve after a let?": a live serve typed `second_serve` with no
 * missed serve before it in the point, only a let — a let is replayed with
 * the serve it interrupted, so after a first serve's let comes a first serve.
 * The first such serve in video order; the action retypes it
 * (`{ stroke: "first_serve" }`). The inverse of "Second serve?".
 */
export function firstServeAfterLet(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "first_serve_after_let" }> | null {
  let faulted = false;
  let let_ = false;
  for (const shot of liveShotsInOrder(point, ghosts)) {
    if (!isServeStroke(shot.stroke)) continue;
    if (isLetServe(shot)) {
      // A let on a second serve replays a second serve.
      if (shot.stroke === "first_serve") let_ = true;
      else faulted = true;
      continue;
    }
    if (shot.stroke === "second_serve" && let_ && !faulted) {
      return {
        code: "first_serve_after_let",
        tier: "hint",
        scope: "shot",
        params: { shotId: shot.id },
      };
    }
    if (isMissedResult(shot.result)) faulted = true;
  }
  return null;
}

/**
 * "Serves from both sides": two live serves by one player, one after the
 * other among the point's serves, hit from different sides of the centre
 * mark — a server changes sides only for a new point, so the vendor most
 * likely ran two points into one rally. Both contacts must be placed and
 * clear of the centre (`SIDE_DEAD_ZONE_M`, as the serve-side marks read
 * it). The later serve is named: the action splits the point there.
 * Not where "Serve after a serve in play" already asks at that serve.
 *
 * Measured 2026-11-13 on the 31 complete analyst sessions, over each pair
 * of successive serves the vendor put in one rally: from different sides,
 * the labeller split the point between them on 8 of 11; from the same
 * side, on 21 of 1,138.
 */
export function servesFromBothSides(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "serves_from_both_sides" }> | null {
  const serves = liveShotsInOrder(point, ghosts).filter((shot) =>
    isServeStroke(shot.stroke),
  );
  const side = (shot: LabelShot): number =>
    shot.contactX === null || Math.abs(shot.contactX) < SIDE_DEAD_ZONE_M
      ? 0
      : Math.sign(shot.contactX);
  for (let i = 1; i < serves.length; i += 1) {
    const before = serves[i - 1];
    const serve = serves[i];
    if (before.hitter === null || before.hitter !== serve.hitter) continue;
    if (side(before) === 0 || side(before) + side(serve) !== 0) continue;
    if (serveAfterServeIn(point, ghosts)?.params.shotId === serve.id) {
      return null;
    }
    return {
      code: "serves_from_both_sides",
      tier: "hint",
      scope: "shot",
      params: { shotId: serve.id },
    };
  }
  return null;
}

/**
 * "Different ending?": the point's stored ending is not what its strokes
 * derive (`deriveEnding`) — the ending or the ended-by differ, none is
 * stored at all, or the two agree but the point's winner is the player the
 * strokes say lost (`winnerContradicted`; until 2026-10-13 that last case
 * raised nothing, and "error by Quan" sat under Quan as the winner). How a point whose ending was left behind (a stroke edited
 * before the server kept the two in step, a point added by hand) gets fixed:
 * on a click of "Make it …", never on load. Nothing for a let or a non-point,
 * whose ending says the rows do not decide it, and nothing while the rows
 * say nothing. `ghosts` is whether a site-removed stroke is still a ghost.
 */
export function endingStale(
  point: Pick<LabelPoint, "ending" | "endedBy" | "winner" | "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "ending_stale" }> | null {
  if (isNonPointEnding(point.ending)) return null;
  const derived = deriveEnding(point, ghosts);
  if (!derived) return null;
  if (
    point.ending !== null &&
    point.ending === derived.ending &&
    point.endedBy === derived.endedBy &&
    !winnerContradicted(point, derived)
  ) {
    return null;
  }
  return {
    code: "ending_stale",
    tier: "hint",
    scope: "point",
    params: {
      ending: derived.ending,
      endedBy: derived.endedBy,
      winner: derived.winner,
    },
  };
}

/**
 * "Ending and winner disagree": the stored ending cannot be true of the winner
 * (`storedEndingContradicted`) and "Different ending?" has nothing to say,
 * because the strokes settle nothing or add up to that same ending. Nothing
 * while `endingStale` is raised: that question, and its "Make it …", already
 * cover the point. A grey hint with no fix to offer: the rows do not say which
 * of the ending, the winner or the server is wrong.
 */
export function endingContradiction(
  point: Pick<LabelPoint, "ending" | "endedBy" | "winner" | "server" | "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "ending_contradicts_winner" }> | null {
  const { ending, endedBy, winner, server } = point;
  if (ending === null || winner === null) return null;
  if (!storedEndingContradicted(point) || endingStale(point, ghosts)) {
    return null;
  }
  return {
    code: "ending_contradicts_winner",
    tier: "hint",
    scope: "point",
    params: { ending, endedBy, winner, server },
  };
}

/**
 * "Was the last ball in?"'s answer: the point's `last_call_overruled` count
 * mark, and the stroke it was built for (`eventId`) to write the vendor's call
 * onto — only while that stroke is still the point's last live stroke with a
 * result, and still carries its seeded result. Null once the labeller has
 * deleted it, added a stroke after it or changed its result, and with no such
 * mark. Trailing strokes with no result (a phantom swing at a dead ball) do
 * not count as after it. Offered on a click, never applied on load: across
 * the checked points of three hand-labelled matches the vendor's call was
 * right 41 times in 52, too few to overrule the landing unseen.
 */
export function lastCallAnswer(
  point: Pick<LabelPoint, "shots">,
  countMarks: readonly LabelMark[],
  ghosts: boolean,
): {
  mark: Extract<LabelMark, { code: "last_call_overruled" }>;
  shotId: string;
} | null {
  const mark = countMarks.find(
    (m): m is Extract<LabelMark, { code: "last_call_overruled" }> =>
      m.code === "last_call_overruled",
  );
  if (!mark) return null;
  const last = liveShotsInOrder(point, ghosts).findLast(
    (shot) => shot.result !== null,
  );
  if (!last || last.eventId !== mark.params.eventId || !last.seed) return null;
  if (last.result !== last.seed.result) return null;
  if (last.result === mark.params.vendorCall) return null;
  return { mark, shotId: last.id };
}

/**
 * "Was the last ball out?" (or in) on a point of a locked game that does not
 * add up: `gameWinner` is the side that game needs the point won by
 * (game-boundary.ts `lockedGameNeeds`). Raised only when the point's last
 * ball — the last live stroke, lets aside, as `deriveEnding` reads it — has a
 * result, the strokes do not already give the point to `gameWinner`, and the
 * opposite call on that ball would: In to Out, or to Net where it came down
 * before the net (`missCall`), for a ball the other side hit
 * in, Out or Net to In for one `gameWinner` missed. A dragged boundary is the
 * labeller's word, so the winner the game needs is likelier right than the
 * call on the last ball — unless that call is the labeller's own, or the
 * ball's coordinates read the same as its stored call (2026-11-13: asked only
 * where the landing and the call disagree). Null otherwise — a point the strokes already give to
 * `gameWinner` is "Different ending?"'s, and one whose last ball settles
 * nothing has no call to flip. Offered on a click, never applied: the answer
 * writes the call (`result_called`), and the ending and winner follow it.
 */
export function lastBallAgainstGame(
  point: Pick<LabelPoint, "winner" | "shots" | "ending">,
  gameWinner: LabelSide,
  ghosts: boolean,
): Extract<LabelMark, { code: "last_ball_against_game" }> | null {
  if (isNonPointEnding(point.ending)) return null;
  const now = deriveEnding(point, ghosts);
  if (!now || now.winner === null || now.winner === gameWinner) return null;
  const last = liveShotsInOrder(point, ghosts)
    .filter((shot) => !isLetServe(shot))
    .at(-1);
  if (!last || last.result === null) return null;
  // A call the labeller made on this ball is theirs (`labellerCall`): they
  // answered "Was the last ball out?" or set it themself, and asking the
  // opposite straight after only invites them to undo it. The band's "Check
  // N points" still says the game does not add up.
  if (labellerCall(last)) return null;
  // Only where the ball's own coordinates read differently from its stored
  // call: with the landing and the call agreeing there is nothing on the
  // court to doubt, and a ball with an end unplaced has no reading to
  // disagree. The band's "Check N points" covers the game either way.
  const read = deriveShotResult({
    stroke: last.stroke,
    contact_x: last.contactX,
    contact_y: last.contactY,
    landing_x: last.landingX,
    landing_y: last.landingY,
  });
  // In against a miss, either way round: out read on a ball stored net (or
  // the reverse) is a miss by both, and no reason to ask whether it was in.
  if (
    read === null ||
    isMissedResult(read) === isMissedResult(last.result) ||
    (read !== "in" && !isMissedResult(read))
  ) {
    return null;
  }
  const call = isMissedResult(last.result) ? "in" : missCall(last);
  const flipped = deriveEnding(
    {
      winner: point.winner,
      shots: point.shots.map((shot) =>
        shot.id === last.id ? { ...shot, result: call } : shot,
      ),
    },
    ghosts,
  );
  if (flipped?.winner !== gameWinner) return null;
  return {
    code: "last_ball_against_game",
    tier: "hint",
    scope: "point",
    params: { shotId: last.id, call, gameWinner },
  };
}

/**
 * "Serve in, landing outside the box" as the well and the flag lists draw it:
 * `serveInLandingOut`, unless "Did the point end here?" already asks about
 * that same serve. A second serve stored in whose landing reads out raises
 * both off the one bounce, and the first is the question that settles it:
 * answered yes, the serve is a double fault and no placement is owed;
 * dismissed, this one is asked again. A check closes that question and not an
 * untouched landing, so on a checked point this one is asked.
 */
export function serveLandingHint(
  point: Pick<LabelPoint, "shots"> &
    Partial<Pick<LabelPoint, "dismissed" | "checkedAt" | "ending">>,
  ghosts: boolean,
  slips: LabelMarks["contactSlips"] = {},
): ReturnType<typeof serveInLandingOut> {
  const outside = serveInLandingOut(point, ghosts, slips);
  if (!outside) return null;
  if (outside.params.untouched && point.checkedAt) return outside;
  return pointEndedEarly(point, ghosts)?.params.shotId === outside.params.shotId
    ? null
    : outside;
}

/**
 * The point's own hints less a locked game's "Was the last ball out?" where
 * the vendor's call already asks the same of the same ball
 * (`lastCallAnswer`): one question, one answer. Kept when the two ask
 * opposite calls — then they disagree, and the labeller sees both.
 */
export function withoutRepeatedLastCall(
  own: readonly LabelMark[],
  lastCall: ReturnType<typeof lastCallAnswer>,
): LabelMark[] {
  if (!lastCall) return [...own];
  return own.filter(
    (mark) =>
      mark.code !== "last_ball_against_game" ||
      mark.params.shotId !== lastCall.shotId ||
      mark.params.call !== lastCall.mark.params.vendorCall,
  );
}

/**
 * "Second serve?": a live serve typed `first_serve` that follows an earlier
 * live serve of the point whose ball missed — by structure the second serve,
 * however the vendor typed it. A let between them is replayed and changes
 * nothing: it neither faults nor clears an earlier fault, and a first serve
 * after a let alone is a first serve. The first such serve in video order;
 * the action retypes it (`{ stroke: "second_serve" }`).
 */
export function secondServeAsFirst(
  point: Pick<LabelPoint, "shots">,
  ghosts: boolean,
): Extract<LabelMark, { code: "second_serve_as_first" }> | null {
  const live = liveShotsInOrder(point, ghosts);
  let faulted = false;
  for (const shot of live) {
    if (!isServeStroke(shot.stroke) || isLetServe(shot)) continue;
    if (faulted && shot.stroke === "first_serve") {
      return {
        code: "second_serve_as_first",
        tier: "hint",
        scope: "shot",
        params: { shotId: shot.id },
      };
    }
    faulted = isMissedResult(shot.result);
  }
  return null;
}

/** What the rail header counts across the match. */
export interface MarkSummary {
  /** `count` marks still open — what is left to check. */
  open: number;
  /** Live points carrying at least one open mark. */
  openPoints: number;
}

/**
 * The match's total, over every live point — marks, not points, counted
 * exactly as the rows roll them up (`pointRowMarkList`, `markStates`). Hints
 * and hidden marks are not in it.
 */
export function markSummary(
  points: readonly LabelPoint[],
  marks: LabelMarks,
): MarkSummary {
  const summary: MarkSummary = { open: 0, openPoints: 0 };
  for (const point of points) {
    if (point.status === "deleted") continue;
    const { count } = pointRowMarkList(point, marks);
    const states = markStates(count, point, marks.suggestions, points);
    const open = states.filter((state) => state === "open").length;
    summary.open += open;
    if (open > 0) summary.openPoints += 1;
  }
  return summary;
}

/** One state per `count` mark, in order: what `reviewFlag` folds into items. */
export function markStates(
  countMarks: readonly LabelMark[],
  point: MarkStatePoint,
  suggestions?: readonly LabelSuggestion[],
  points?: readonly SuggestionNeighbour[],
): MarkState[] {
  return countMarks.map((mark) => markState(mark, point, suggestions, points));
}

/**
 * The hints still open on a point, as the well lists them (`pointHints`,
 * label-black-mark.tsx): the marks' own, then the ones read off the rows,
 * less any the labeller dismissed. "Was the last ball in?" is not among them:
 * it is a counted mark. What the header's grey count and the `]` / `[` jumps
 * read, so a grey chip on a row is a flag in the list too.
 */
export function openHintMarks(
  point: LabelPoint,
  marks: LabelMarks,
): LabelMark[] {
  const ghosts = drawsGhosts(marks);
  const { hints: own, count } = pointRowMarkList(point, marks);
  const lastCall = lastCallAnswer(point, count, ghosts);
  const live: (LabelMark | null)[] = [
    pointEndedEarly(point, ghosts),
    endingStale(point, ghosts),
    endingContradiction(point, ghosts),
    secondServeAsFirst(point, ghosts),
    firstServeAfterLet(point, ghosts),
    lastLandingMissing(point, ghosts),
    serveAfterServeIn(point, ghosts),
    hitBeforeServe(point, ghosts),
    servesFromBothSides(point, ghosts),
    serveLandingHint(point, ghosts, marks.contactSlips),
    placementMissing(point, ghosts),
    approachPlacementMissing(point, ghosts),
    returnInLandingOut(point, ghosts),
    groundstrokeAtNet(point, ghosts),
    // Not twice: the derivation's own "Into the net?" already asks.
    own.some((mark) => mark.code === "net_by_trajectory") ||
    count.some((mark) => mark.code === "net_by_trajectory")
      ? null
      : lastBallNearNet(point, ghosts),
  ];
  return [
    ...(lastCall
      ? withoutRepeatedLastCall(own, lastCall).filter(
          (mark) => mark.code !== "net_hit_contradicts_height",
        )
      : own),
    ...live.filter((mark): mark is LabelMark => mark !== null),
  ].filter((mark) => {
    // `placementMissing` and `groundstrokeAtNet` have already passed over a
    // dismissed stroke.
    const key = strokeHintKey(mark) ?? hintDismissKey(mark.code);
    return !point.dismissed.includes(key);
  });
}

/**
 * "Different ending?"'s fix: the ending and ended-by the strokes derive, and
 * the winner with them where the strokes settle one. What its "Make it …"
 * writes, and what a check writes first (`acceptAsIs`).
 */
export function staleEndingPatch(
  params: Extract<LabelMark, { code: "ending_stale" }>["params"],
): LabelPointPatch {
  const { ending, endedBy, winner } = params;
  return {
    ending,
    ended_by: endedBy,
    ...(winner !== null ? { winner } : {}),
  };
}

/**
 * What a check writes before it, so the point is taken as the rows hold it.
 * A checked point leaves two hints open (`reviewFlag`): "Different ending?"
 * with the winner contradicted, which takes the strokes' ending
 * (`staleEndingPatch`), and "Ending and winner disagree", which the rows
 * cannot fix and so is dismissed while it doubts the winner; as a data
 * question it waits for its own answer (`TICK_KEEPS_DATA_FROM`). Null patch
 * and no keys with neither open.
 */
export function acceptAsIs(
  point: LabelPoint,
  marks: LabelMarks,
): { patch: LabelPointPatch | null; dismiss: string[] } {
  let patch: LabelPointPatch | null = null;
  const dismiss: string[] = [];
  const contradicted = pointWinnerContradicted(point, marks);
  for (const mark of openHintMarks(point, marks)) {
    if (mark.code === "ending_stale") patch = staleEndingPatch(mark.params);
    if (mark.code === "ending_contradicts_winner" && contradicted) {
      dismiss.push(hintDismissKey(mark.code));
    }
  }
  return { patch, dismiss };
}

/**
 * The derivation's hint about how the vendor's last ball ended: "Close to
 * the line" ("Winner or error?" and "Net or out?" were hidden and "Ending
 * unknown" counted on 2026-11-05, marks.ts `LABEL_MARK_META`). It
 * describes the ball as the vendor sent it, so once the labeller has answered
 * that ball (`lastBallAnswered`) it settles, as a counted mark settles on
 * any edit. The row-read hints under the same question ("Different
 * ending?", "No landing on the last shot") are not here: they are read off
 * the rows as they stand, so while they are drawn they are still true.
 *
 * Measured 2026-10-23 over 14 completed sessions, read unticked: "How did the
 * last ball end?" stayed open on 191 points whose last ball the labeller had
 * edited, added or cut a dead-ball tail after, every one on hints alone —
 * 101 "Close to the line", 42 "Net or out?", 34 "Winner or error?", 12
 * "Ending unknown".
 */
const LAST_BALL_HINT_CODES: ReadonlySet<LabelMarkCode> = new Set([
  "ending_suspect_line",
]);

/**
 * Whether the labeller has answered the point's last ball: its ending,
 * ended-by or winner is off its seed, the last live stroke is one they added
 * or edited, or a stroke after it was removed (a dead-ball tail cut, so the
 * vendor's last ball is gone). Live means not deleted and, with `ghosts` on,
 * not a ghost.
 */
export function lastBallAnswered(point: LabelPoint, ghosts: boolean): boolean {
  const seed = point.seed;
  if (
    seed &&
    (point.ending !== seed.ending ||
      point.endedBy !== seed.ended_by ||
      point.winner !== seed.winner)
  ) {
    return true;
  }
  const live = liveShotsInOrder(point, ghosts);
  const last = live[live.length - 1];
  if (!last) return false;
  if (last.status === "added" || last.status === "edited") return true;
  const after = last.videoTime ?? -Infinity;
  return point.shots.some(
    (shot) =>
      shot.status === "deleted" &&
      !isWithdrawnAdd(shot) &&
      (shot.videoTime ?? -Infinity) > after,
  );
}

/**
 * Whether the point's winner is the player its strokes say lost. The one
 * hint that is not about the data: it is the score, so its chip is amber and
 * stays on a checked point until it is put right.
 */
export function pointWinnerContradicted(
  point: Pick<LabelPoint, "ending" | "winner" | "shots">,
  marks: LabelMarks,
): boolean {
  if (isNonPointEnding(point.ending)) return false;
  return winnerContradicted(point, deriveEnding(point, drawsGhosts(marks)));
}

/** Amber (`score`) for what to fix first, grey (`data`) for what is worth a look. */
export type MarkTone = "score" | "data";

/** Most open first: a chip is as open as its most open member. */
const OPENNESS: readonly MarkState[] = [
  "open",
  "settled",
  "dismissed",
  "checked-as-is",
  "checked",
];

export function mostOpen(states: readonly MarkState[]): MarkState {
  return OPENNESS.find((state) => states.includes(state)) ?? "checked";
}

// ── The review flag ─────────────────────────────────────────────────────────

/** The eight questions a point's review flag can ask, by id (`REVIEW_ITEMS`). */
export type ReviewItemId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** "Shot placement": never the score, so never the amber list's or chip's. */
export const PLACEMENT_ITEM: ReviewItemId = 7;

/** "Volley?": a stroke's type, never the score, like "Shot placement". */
const VOLLEY_ITEM: ReviewItemId = 8;

/**
 * The items about one stroke's data alone: grey always, and drawn grey in the
 * open point too.
 */
export const STROKE_DATA_ITEMS: ReadonlySet<ReviewItemId> = new Set([
  PLACEMENT_ITEM,
  VOLLEY_ITEM,
]);

/** One row of `REVIEW_ITEMS`: an item, its question and the codes it absorbs. */
export interface ReviewItemDef {
  id: ReviewItemId;
  question: string;
  codes: readonly LabelMarkCode[];
}

/**
 * The flag's items in the order they are answered, each with the mark codes
 * it absorbs. Strokes first, then the last ball, its ending, the winner, the
 * game: each item reads what the ones above decide — a stroke change moves
 * the last ball, the last ball's call derives the ending, the winner drives
 * the labelled score, and `score_side_mismatch` / `service_court_repeat` are
 * read live off it. Placement comes last: it moves no score. Every `count`
 * and `hint` code in `LABEL_MARK_META` is named by exactly one item; a
 * `hidden` code by none, and it is never a member. Item 4 is put as the vendor called it (`lastCallQuestion`) where
 * `last_call_overruled` is a member, and `ending_stale` is its "Then:"
 * consequence line, never a question of its own.
 */
export const REVIEW_ITEMS: readonly ReviewItemDef[] = [
  {
    id: 1,
    question: REVIEW_ITEM_QUESTION[1],
    codes: ["same_player_consecutive"],
  },
  {
    id: 2,
    question: REVIEW_ITEM_QUESTION[2],
    codes: ["shot_after_point_end", "last_shot_untracked"],
  },
  {
    id: 3,
    question: REVIEW_ITEM_QUESTION[3],
    codes: [
      "let_or_fault",
      "second_serve_as_first",
      "first_serve_after_let",
      "hit_before_serve",
      "first_serve_fault_alone",
      "serve_by_receiver",
      "second_serve_called_out",
      "serve_in_landing_out",
      // A serve after a serve in play is a question about the serves, not
      // about a stroke too many at the end: asked here, apart from item 2.
      "serve_after_serve_in",
      "serves_from_both_sides",
    ],
  },
  {
    id: 4,
    question: REVIEW_ITEM_QUESTION[4],
    codes: [
      "last_call_overruled",
      "last_ball_against_game",
      "net_by_trajectory",
      "winner_disputed",
      "ending_suspect_line",
      "ending_stale",
      "ending_contradicts_winner",
      "last_landing_missing",
      "last_shot_unresolved",
      "result_type_unknown",
    ],
  },
  {
    id: 5,
    question: REVIEW_ITEM_QUESTION[5],
    codes: ["pick_winner", "winner_guessed"],
  },
  {
    id: 6,
    question: REVIEW_ITEM_QUESTION[6],
    codes: [
      "score_side_mismatch",
      "service_court_repeat",
      "tiebreak_score_off_six_all",
      "segment_proposal_differs",
    ],
  },
  {
    id: 7,
    question: REVIEW_ITEM_QUESTION[7],
    codes: ["placement_missing", "return_in_landing_out"],
  },
  {
    id: 8,
    question: REVIEW_ITEM_QUESTION[8],
    codes: ["groundstroke_at_net"],
  },
];

/**
 * Whether `code` belongs to a `STROKE_DATA_ITEMS` item: a hint about one
 * stroke's data, which the well draws grey like the flag list does.
 */
export function isStrokeDataCode(code: LabelMarkCode): boolean {
  return REVIEW_ITEMS.some(
    (item) => STROKE_DATA_ITEMS.has(item.id) && item.codes.includes(code),
  );
}

/**
 * One mark under an item, with where it is in its life and the `dismissed`
 * key a per-item Dismiss stores for it — `pointEndedKey` for "Did the point
 * end here?", `missing_point` for "Same side twice" (what its slot's Dismiss
 * stores), `hintDismissKey` for the rest. "Missing shot?" has none: its
 * dismissal lives on its `missing_shot` slots.
 */
export interface ReviewMember {
  mark: LabelMark;
  state: MarkState;
  dismissKey?: string;
}

/** One item of a point's flag: the question and the marks that raised it. */
export interface ReviewItem {
  id: ReviewItemId;
  question: string;
  /** Amber when the item is one to fix first, grey when it is worth a look. */
  tone: MarkTone;
  /** `mostOpen` of its members' states. */
  state: MarkState;
  /** In the order the marks were gathered: count marks first, then hints. */
  members: ReviewMember[];
}

/**
 * A point's one flag: its items in id order (an item with no members is
 * absent), amber if an open item is (any item, once none is open), as open
 * as its most open item.
 *
 * `demoted` marks the grey flag the design note leaves off the row and out of
 * the counts — one whose only open item is item 4 and whose open members
 * are exactly {`ending_suspect_line`} (the other two sets it once listed
 * lost their members to `hidden` on 2026-11-05). On the 8 complete
 * sessions those were 99 of 907 points, changed on 36–46% against a 52%
 * base. It is a boolean rather than a null so the open point can still draw
 * the evidence lines.
 */
export interface ReviewFlag {
  tone: MarkTone;
  state: MarkState;
  items: ReviewItem[];
  demoted: boolean;
}

/** The `dismissed` key of a hint about one stroke: by that stroke, not its code. */
export function strokeHintKey(mark: LabelMark): string | undefined {
  switch (mark.code) {
    case "shot_after_point_end":
      return pointEndedKey(mark.params.shotId);
    case "placement_missing":
      return placementKey(mark.params.shotId);
    case "return_in_landing_out":
      return returnLandingKey(mark.params.shotId);
    case "groundstroke_at_net":
      return volleyKey(mark.params.shotId);
    case "serve_in_landing_out":
      return mark.params.untouched
        ? serveLandingKey(mark.params.shotId)
        : undefined;
    default:
      return undefined;
  }
}

/** The `dismissed` key a per-item Dismiss stores for `mark`, if it has one. */
export function memberDismissKey(mark: LabelMark): string | undefined {
  const byStroke = strokeHintKey(mark);
  if (byStroke) return byStroke;
  switch (mark.code) {
    case "service_court_repeat":
      return "missing_point";
    case "same_player_consecutive":
      return undefined;
    default:
      return hintDismissKey(mark.code);
  }
}

/**
 * The open member sets a grey flag is demoted for, when they are all it has.
 * Only hints: a counted mark is on Publish's list while it is open
 * (session-status.ts), so it is always a flag first. "Winner guessed" was
 * here for a day (2026-12-24) and Publish listed points nothing had asked
 * about, though alone it is wrong no more often than a point with no flag.
 */
const DEMOTED_SIGNATURES: readonly (readonly LabelMarkCode[])[] = [
  ["ending_suspect_line"],
];

/**
 * Whether a flag is demoted (`ReviewFlag.demoted`): grey, open on one item
 * alone, and the codes open there one of `DEMOTED_SIGNATURES`.
 */
function isDemoted(tone: MarkTone, items: readonly ReviewItem[]): boolean {
  if (tone !== "data") return false;
  const open = items.filter((item) => item.state === "open");
  if (open.length !== 1) return false;
  const codes = [
    ...new Set(
      open[0].members
        .filter((member) => member.state === "open")
        .map((member) => member.mark.code),
    ),
  ].sort();
  return DEMOTED_SIGNATURES.some(
    (signature) =>
      signature.length === codes.length &&
      [...signature].sort().every((code, i) => code === codes[i]),
  );
}

/** Item 4's codes that say the last ball's call, or its ending, is in doubt. */
const LAST_BALL_FIRST: readonly LabelMarkCode[] = [
  "last_call_overruled",
  "last_ball_against_game",
  "result_type_unknown",
  "winner_disputed",
];

/**
 * Which rule makes an item amber. `first` is the console's: what to fix first
 * (`reviewItemTone`). `score` adds everything else that can move the score
 * (`canMoveScore`), the console's own rule until 2026-12-24: Check match still
 * asks all of it, since its "N to check" and "Cleaned" are read off that.
 */
export type FlagRule = "first" | "score";

/** What the `score` rule asks beyond the `first` one. */
function canMoveScore(
  id: ReviewItemId,
  members: readonly ReviewMember[],
): boolean {
  switch (id) {
    case 3:
      return members.some(
        ({ mark }) => mark.code === "second_serve_called_out",
      );
    case 4:
      return members.some(({ mark }) => mark.tier === "count");
    case 5:
      return true;
    case 6:
      // A match-wide "Game cut differs" (`systemic`) is the entered score
      // more than the point.
      return members.some(
        ({ mark }) =>
          mark.code !== "segment_proposal_differs" || !mark.params.systemic,
      );
    default:
      return false;
  }
}

/**
 * An item's tone from its members: amber for the first list ("to fix"), grey
 * for the second ("worth a look"). Amber is what most often means a wrong
 * winner or ending, measured 2026-12-24 on the 25 finished matches: 36 points
 * a match, down from 46, that still hold 60% of the wrong winners and 55% of
 * the wrong endings (all 46 held 69% and 65%). Nothing left the lists: what is
 * no longer amber is grey.
 *
 * - Item 3: a point cut in two or served by the wrong player. "Double fault?"
 *   (`second_serve_called_out`) went grey.
 * - Item 4: the last ball's call in doubt (`LAST_BALL_FIRST`), or the point's
 *   winner is the player its strokes say lost. A last ball with no landing, or
 *   one close to the line, is grey.
 * - Item 5: only where nobody is named yet. A guessed winner went grey.
 * - Item 6: a serve from the wrong side for the score.
 *
 * Like the flag (`foldReviewItems`), an item speaks for its open members while
 * any is open, and for all of them once none is: a settled "Check the ending"
 * does not keep the grey hints still open beside it amber. `contradicted` is
 * `pointWinnerContradicted`, when the caller has it.
 */
function reviewItemTone(
  id: ReviewItemId,
  all: readonly ReviewMember[],
  point: LabelPoint,
  marks: LabelMarks,
  contradicted?: boolean,
  rule: FlagRule = "first",
): MarkTone {
  const members = openOrAll(all, (member) => member.state);
  const has = (...codes: LabelMarkCode[]) =>
    members.some((member) => codes.includes(member.mark.code));
  if (rule === "score" && canMoveScore(id, members)) return "score";
  switch (id) {
    case 1:
    case 2:
      return "data";
    case 3:
      // Two points in one is a point missing from the score.
      return has(
        "let_or_fault",
        "first_serve_fault_alone",
        "serve_by_receiver",
        "serves_from_both_sides",
      )
        ? "score"
        : "data";
    case 4:
      return has(...LAST_BALL_FIRST) ||
        // Never one of Check match's.
        (rule === "first" && has("net_by_trajectory")) ||
        (contradicted ?? pointWinnerContradicted(point, marks))
        ? "score"
        : "data";
    case 5:
      return has("pick_winner") ? "score" : "data";
    case 6:
      return has("score_side_mismatch", "service_court_repeat")
        ? "score"
        : "data";
    case 7:
    case 8:
      return "data";
  }
}

/**
 * A tick says the point was watched. It answers the amber questions, and since
 * this moment it leaves the grey ones open, each until it is fixed or
 * dismissed, so no missing data goes by unseen (the user, 2026-12-27).
 * Earlier ticks settled both, and still do: finished matches stay finished.
 * Measured then on 40 finished matches: a tick had closed a median of 2 grey
 * questions a match that nobody had answered.
 *
 * It is the release that carries the rule: a tick made in production before
 * then was made under the old one. Move it if that release moves.
 */
export const TICK_KEEPS_DATA_FROM = "2026-12-29T18:00:00Z";

/**
 * Whether the point's tick left its grey questions open. Not with no stroke
 * left on it ("Can't see this point"): there is no data to ask about.
 */
function tickKeepsData(
  point: Pick<LabelPoint, "checkedAt" | "shots">,
): boolean {
  return (
    point.checkedAt !== null &&
    Date.parse(point.checkedAt) >= Date.parse(TICK_KEEPS_DATA_FROM) &&
    liveShotsInOrder(point, false).length > 0
  );
}

/**
 * The point's review flag, or null for a deleted point or one with nothing
 * to ask. Members are gathered exactly as the row reads them today: the
 * `count` marks via `pointRowMarkList` with `markStates` (`points` lets
 * "Same side twice" read settled by an added point), then the hints and the
 * live row-read marks via `openHintMarks` — so a dismissed hint is not a
 * member (and "Net or out?", were it shown, is dropped while "Was the last
 * ball in?" still has its answer). On a checked point a hint member reads `checked-as-is`,
 * except "Different ending?" with the winner contradicted, which stays
 * `open`: the score, as `openFlags` has always read it. It also stays open
 * when the stored ending cannot be true of the winner
 * (`storedEndingContradicted`), in the grey tone since the score is right, and
 * so does "Ending and winner disagree", which asks the same where "Different
 * ending?" has nothing to say. Only a Dismiss closes either. A serve landing
 * nobody placed (`untouched`) stays open too, until it is placed or dismissed.
 *
 * That is a tick made before `TICK_KEEPS_DATA_FROM`. A later one closes the
 * amber items alone: a grey one reads as it would unticked. Check match's rule
 * (`score`) is left as it was: a player's tick still settles the point.
 */
export function reviewFlag(
  point: LabelPoint,
  marks: LabelMarks,
  points: readonly LabelPoint[],
  rule: FlagRule = "first",
): ReviewFlag | null {
  if (point.status === "deleted") return null;
  const { count } = pointRowMarkList(point, marks);
  const states = markStates(count, point, marks.suggestions, points);
  const checked = point.checkedAt !== null;
  const contradicted = pointWinnerContradicted(point, marks);
  const answered = lastBallAnswered(point, drawsGhosts(marks));
  const endingWrong = contradicted || storedEndingContradicted(point);
  const hintState = (mark: LabelMark): MarkState => {
    // Checked or not, the publish draws it wrong or not at all until it is
    // placed (or dismissed by its stroke).
    if (mustBePlaced(mark)) return "open";
    if (checked) {
      return endingWrong &&
        (mark.code === "ending_stale" ||
          mark.code === "ending_contradicts_winner")
        ? "open"
        : "checked-as-is";
    }
    return answered && LAST_BALL_HINT_CODES.has(mark.code) ? "settled" : "open";
  };
  const members: ReviewMember[] = [
    ...count.map((mark, i) => ({
      mark,
      state: states[i],
      dismissKey: memberDismissKey(mark),
    })),
    ...openHintMarks(point, marks).map((mark) => ({
      mark,
      state: hintState(mark),
      dismissKey: memberDismissKey(mark),
    })),
  ];
  const flag = foldReviewItems(members, point, marks, contradicted, rule);
  if (!flag || rule !== "first" || !tickKeepsData(point)) return flag;
  const unticked = reviewFlag({ ...point, checkedAt: null }, marks, points);
  if (!unticked) return flag;
  const ticked = new Map(flag.items.map((item) => [item.id, item]));
  const items = unticked.items.map((item) =>
    item.state === "open" && item.tone === "data"
      ? item
      : (ticked.get(item.id) ?? item),
  );
  // What no tick closes is asked on a ticked point alone where "Did the point
  // end here?" was in its way (`serveLandingHint`, `returnInLandingOut`).
  const asked = new Set(items.map((item) => item.id));
  const extraOpen = items.some(
    (item) => item.id === 2 && item.state === "open",
  );
  for (const item of flag.items) {
    if (item.state !== "open" || asked.has(item.id) || extraOpen) continue;
    items.push(item);
  }
  return flagOf(items.sort((a, b) => a.id - b.id));
}

/**
 * The members (or items) a tone speaks for: the open ones while any is open,
 * every one once none is — as the row's chip always read its marks.
 */
function openOrAll<T>(
  list: readonly T[],
  state: (entry: T) => MarkState,
): readonly T[] {
  const open = list.filter((entry) => state(entry) === "open");
  return open.length > 0 ? open : list;
}

/**
 * One question about the end of a point: while "Extra shot at the end?" is
 * open, "How did the last ball end?" waits behind it, since it asks about the
 * very shot that may go, and the first takes its tone. Answered or dismissed,
 * the last ball is asked about again, off the shots that are left. Measured
 * 2026-12-24 on the 25 finished matches: both were open on 11.4 points a
 * match, and on 74% of them the analyst deleted the last shot.
 */
function extraShotFirst(items: ReviewItem[]): void {
  const extra = items.find((item) => item.id === 2 && item.state === "open");
  const last = items.findIndex(
    (item) => item.id === 4 && item.state === "open",
  );
  if (!extra || last === -1) return;
  if (items[last].tone === "score") extra.tone = "score";
  items.splice(last, 1);
}

/**
 * Fold `members` into a point's flag: each item with at least one member, in
 * id order, its tone and state, then the flag's own. Null when no item has a
 * member. What `reviewFlag` and the scorecard's opening reading share, so the
 * tone and demotion rules live in one place.
 */
export function foldReviewItems(
  members: readonly ReviewMember[],
  point: LabelPoint,
  marks: LabelMarks,
  /** `pointWinnerContradicted`, when the caller has already read it. */
  contradicted?: boolean,
  rule: FlagRule = "first",
): ReviewFlag | null {
  const items: ReviewItem[] = [];
  for (const def of REVIEW_ITEMS) {
    const mine = members.filter((member) =>
      def.codes.includes(member.mark.code),
    );
    if (mine.length === 0) continue;
    items.push({
      id: def.id,
      question: def.question,
      tone: reviewItemTone(def.id, mine, point, marks, contradicted, rule),
      state: mostOpen(mine.map((member) => member.state)),
      members: mine,
    });
  }
  if (items.length === 0) return null;
  if (rule === "first") extraShotFirst(items);
  return flagOf(items);
}

/** The flag `items` add up to: its tone, its state and whether it is demoted. */
function flagOf(items: ReviewItem[]): ReviewFlag {
  // Amber while an open item is one to fix first, or, with none open, while
  // any item was: a point whose amber question is answered and whose grey
  // one is still open is a data point to review, not a score one.
  const tone = openOrAll(items, (item) => item.state).some(
    (item) => item.tone === "score",
  )
    ? "score"
    : "data";
  return {
    tone,
    state: mostOpen(items.map((item) => item.state)),
    items,
    demoted: isDemoted(tone, items),
  };
}

/**
 * The words an item is asked in: its question, but item 4 as the vendor
 * called the last ball ("Was the last ball out?") where `last_call_overruled`
 * is one of its members, and item 7 as "Contact point" where its open stroke
 * has a landing and only the contact is missing.
 */
export function reviewItemQuestion(
  item: Pick<ReviewItem, "id" | "question" | "members">,
): string {
  if (item.id === 3) {
    // Its own words while it is the one thing asked about the serves.
    const open = item.members.filter((member) => member.state === "open");
    if (open.length > 0 && open.every((m) => m.mark.code === "let_or_fault")) {
      return MARK_LABEL.let_or_fault;
    }
  }
  if (item.id === 4) {
    // Its open members' words while any is open: a call already answered does
    // not name what is still asked beside it.
    const asked = openOrAll(item.members, (member) => member.state);
    for (const { mark } of asked) {
      if (mark.code === "last_call_overruled") {
        return lastCallQuestion(mark.params.vendorCall);
      }
    }
    const forGame = asked.find(
      ({ mark }) => mark.code === "last_ball_against_game",
    )?.mark;
    if (forGame?.code === "last_ball_against_game") {
      return lastCallQuestion(forGame.params.call);
    }
  }
  if (item.id === PLACEMENT_ITEM) {
    // The gap no check closes first: it is the one that has to be placed.
    const gaps = item.members.filter(
      ({ mark, state }) =>
        mark.code === "placement_missing" && state === "open",
    );
    const gap = (gaps.find(({ mark }) => mustBePlaced(mark)) ?? gaps[0])?.mark;
    if (gap?.code === "placement_missing") {
      return placementQuestion(gap.params.missing);
    }
  }
  return item.question;
}

/** The point row's one chip, as `reviewChip` reads it off the flag. */
export interface ReviewChip {
  /** The words, or null for the quiet outline that has none. */
  text: string | null;
  /** The flag's items, open or not. */
  count: number;
  state: MarkState;
  tone: MarkTone;
  /** The items still open, in id order: what the words and hover speak for. */
  open: ReviewItem[];
}

/**
 * What the point row draws of its flag: null for a demoted flag, which the
 * row leaves off as the header leaves it out (the open point still asks it).
 * It asks one thing, its first open question (`reviewItemQuestion`), and its
 * hover lists any others; with none open the chip is the quiet outline, no words —
 * but only where a `count` mark is among the members, as the row drew it
 * before the flag: a flag of hints alone leaves no trace once answered, so a
 * finished match is not strewn with outlines. Every demoted signature is
 * hints alone, so a flag that would be demoted once checked draws nothing
 * either. Tone and state are the flag's. An amber chip speaks for its amber
 * questions alone: a grey one beside them stays the grey list's (`openFlags`).
 */
export function reviewChip(flag: ReviewFlag): ReviewChip | null {
  if (flag.demoted) return null;
  const open = flag.items.filter(
    (item) =>
      item.state === "open" && (flag.tone !== "score" || item.tone === "score"),
  );
  if (
    open.length === 0 &&
    !flag.items.some((item) =>
      item.members.some((member) => member.mark.tier === "count"),
    )
  ) {
    return null;
  }
  return {
    text: open.length === 0 ? null : reviewItemQuestion(open[0]),
    count: flag.items.length,
    state: flag.state,
    tone: flag.tone,
    open,
  };
}
