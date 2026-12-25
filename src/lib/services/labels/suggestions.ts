/**
 * A suggestion's life, and the one thing about it that is stored.
 *
 * The marks module proposes (`marks.ts` `LabelSuggestion`): a stroke the vendor
 * probably never detected between two by one player, or a point between two
 * served from one side. "Add shot" is the existing add operation
 * (`planAddedShot`); "Dismiss" appends the suggestion's key to
 * `label_points.dismissed`, the only column this module plans a write for.
 * Whether a suggestion is still open is derived (`suggestionState`).
 *
 * Pure: the console runs `applyDismiss` and `suggestions-session.ts` runs
 * `planDismiss`.
 */

import type { LabelSuggestion } from "./marks";
import type { Planned } from "./operations";
import {
  endsPointWhenMissed,
  isLetServe,
  isMissedResult,
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LiveOrderableShot,
} from "./session";
import {
  effectiveShotResult,
  inServeLandingMiss,
  labellerCall,
  type ResultReadableShot,
} from "./shot-derived";

/**
 * The most live strokes a point's end can carry after the ball that missed:
 * the loser's swing at the dead ball, and at most one more. A "miss" with
 * more strokes than this after it is a mis-tracked bounce, not the point's
 * end. The labels' own constant: the derivation's `MAX_DEAD_TAIL` (flags.ts)
 * happens to be the same number, but it bounds the vendor's stream, and
 * this bounds the labeller's rows — the two may part.
 */
export const DEAD_BALL_TAIL = 2;

/** Whether at most `DEAD_BALL_TAIL` live strokes follow `index`. */
const inDeadBallTail = (live: readonly unknown[], index: number): boolean =>
  live.length - 1 - index <= DEAD_BALL_TAIL;

export type SuggestionState = "open" | "dismissed" | "done";

/**
 * The keys `label_points.dismissed` may hold: a missing shot (by the pair's
 * first event), a missing point, and "Point ended here" (by the stroke the
 * point ended on, `pointEndedKey`) — never a draft stroke's temporary id,
 * which the stroke loses once its insert lands — and any other hint the well
 * draws as a question, by its code (`hintDismissKey`): "Was the last ball
 * in?", "Second serve?", "Different ending?". "Shot placement" and "Volley?"
 * are by their stroke (`placementKey`, `volleyKey`): a point can have several
 * to answer. So is a serve landing nobody placed (`serveLandingKey`) and a
 * return in play landing outside the court (`returnLandingKey`).
 */
export const SUGGESTION_KEY_RE =
  /^(missing_shot:\d+|missing_point|(?:point_ended|placement|volley|serve_landing|return_landing):(?!pending-)[0-9A-Za-z-]+|hint:[a-z_]+)$/;

/** A hint the labeller answered "no" to, as `dismissed` stores it. */
export function hintDismissKey(code: string): string {
  return `hint:${code}`;
}

/** A person said the game is right as it stands; kept on its first point. */
export const GAME_RIGHT_KEY = hintDismissKey("game_right");

/** "Point ended here" on the stroke `shotId`, as `dismissed` stores it. */
export function pointEndedKey(shotId: string): string {
  return `point_ended:${shotId}`;
}

/** "Shot placement" on the stroke `shotId`, as `dismissed` stores it. */
export function placementKey(shotId: string): string {
  return `placement:${shotId}`;
}

/** "Volley?" on the stroke `shotId`, as `dismissed` stores it. */
export function volleyKey(shotId: string): string {
  return `volley:${shotId}`;
}

/**
 * "Serve in, landing outside the box" on the serve `shotId` still landing
 * where the seed put it. By its stroke rather than its code, so a dismissal
 * stored as `hint:serve_in_landing_out` — before 2026-11-29, when the landing
 * was left to the publish — never closes it.
 */
export function serveLandingKey(shotId: string): string {
  return `serve_landing:${shotId}`;
}

/**
 * "Return in, landing outside the court" on the return `shotId`, as
 * `dismissed` stores it: by its stroke, like the serve's.
 */
export function returnLandingKey(shotId: string): string {
  return `return_landing:${shotId}`;
}

export function isSuggestionKey(value: unknown): value is string {
  return typeof value === "string" && SUGGESTION_KEY_RE.test(value);
}

/** What a suggestion's state reads off its point. */
export type SuggestionPoint = Pick<LabelPoint, "dismissed"> & {
  /** Read for a `missing_point`: a replayed let answers it. Optional for a shot's. */
  ending?: LabelPoint["ending"];
  /**
   * Read for a `missing_shot` alone: `afterEventId` for the added stroke,
   * and for the pair's first stroke ruled out or in the net at the point's
   * end, whether each stroke is live and where it sits in the rally
   * (`liveShotsInOrder`), who hit it and its result columns
   * (`effectiveShotResult`).
   */
  shots: readonly (LiveOrderableShot &
    Pick<LabelShot, "afterEventId"> &
    Partial<Pick<LabelShot, "hitter">> &
    ResultReadableShot)[];
};

/** What `addedPointBetween` reads of the session's rows, in rail order. */
export type SuggestionNeighbour = Pick<LabelPoint, "id" | "status">;

/**
 * The two ids a `missing_point` is read against — the suggestion's own
 * `pointId` (the flagged point) and `beforePointId`. Optional so a bare
 * `{ kind, key }` still has a state: without them, or without `points`, the
 * add cannot be seen and only a let or a dismissal answers it.
 */
type StatefulSuggestion = Pick<LabelSuggestion, "kind" | "key"> & {
  pointId?: string;
  beforePointId?: string;
};

export const MISSING_SHOT_PREFIX = "missing_shot:";

/** The vendor stroke a `missing_shot` key names — the pair's first. */
function afterEventIdOf(key: string): number | null {
  if (!key.startsWith(MISSING_SHOT_PREFIX)) return null;
  const id = Number(key.slice(MISSING_SHOT_PREFIX.length));
  return Number.isInteger(id) ? id : null;
}

/**
 * Whether a LIVE point the labeller added sits strictly between `beforeId`
 * and `afterId` in `points` (the rows in rail order) — what "Add point" puts
 * there. False when either is missing or they are not in that order.
 */
export function addedPointBetween(
  points: readonly SuggestionNeighbour[],
  beforeId: string,
  afterId: string,
): boolean {
  const a = points.findIndex((point) => point.id === beforeId);
  const b = points.findIndex((point) => point.id === afterId);
  if (a === -1 || b === -1 || b <= a) return false;
  return points.slice(a + 1, b).some((point) => point.status === "added");
}

/** Whether `next` is there and may be `shot`'s own player's again. */
function stillTwoInARow(
  shot: { hitter?: LabelShot["hitter"] },
  next: { hitter?: LabelShot["hitter"] } | undefined,
): boolean {
  if (!next) return false;
  return !shot.hitter || !next.hitter || shot.hitter === next.hitter;
}

/**
 * Where a suggestion stands on its point.
 *
 * A `missing_shot` is `done` once a LIVE stroke the labeller added follows
 * the pair's first vendor stroke (`afterEventId` — what `planAddedShot`
 * writes for a stroke added after it). Deleting that added stroke opens the
 * suggestion again. It is `done` too once the pair's first stroke reads out
 * or net (`effectiveShotResult`, so placed coordinates win) with no more than
 * `DEAD_BALL_TAIL` live strokes after it in rally order — not deleted, and
 * not a ghost while the session draws ghosts (`ghosts`, `drawsGhosts`): the
 * point ended on it. A miss deeper in the rally answers nothing — the rally
 * went on, so the vendor's bounce was wrong, not the gap. Done outranks
 * dismissed: the stroke is there either way.
 *
 * A double fault ends the point however many strokes follow
 * (`doubleFaultAt`): every slot from the second fault on is `done`, so the
 * server knocking the ball back, or a practice swing, asks for no stroke
 * between. Settled 2026-10-26 after "Add the missing shot" was asked on a
 * double-fault point with three dead-ball hits after it.
 *
 * Nothing is missing between two serves either: where the pair's first
 * stroke is a serve and the next live stroke is one too, the slot is `done`.
 * Settled 2026-11-11: an overhead retyped as the second serve still asked
 * for a stroke between it and the first serve out.
 *
 * And the question is only ever about the rows as they stand: with the pair's
 * first stroke gone, nothing live after it, or the next live stroke the other
 * player's (deleted, retyped or added by any road), the two in a row it asked
 * about are no longer there. A miss the labeller called themself at or before
 * the pair ends the point, however many strokes follow: "Did the point end
 * here?" asks about those (2026-12-24, from a point called out with the pair
 * among the strokes that call had removed, still flagged).
 *
 * A `missing_point` is `done` once the flagged point's ending is
 * `let_replayed` — the second serve from that side was the same point played
 * again, so nothing is missing — or once a live added point sits between the
 * two (`addedPointBetween`, which needs the session's `points`). Deleting
 * that added point opens the suggestion again.
 */
export function suggestionState(
  suggestion: StatefulSuggestion,
  point: SuggestionPoint,
  points?: readonly SuggestionNeighbour[],
  ghosts = true,
): SuggestionState {
  if (suggestion.kind === "missing_shot") {
    const after = afterEventIdOf(suggestion.key);
    if (
      after !== null &&
      point.shots.some(
        (shot) => shot.status === "added" && shot.afterEventId === after,
      )
    ) {
      return "done";
    }
    // The pair's first ball out or in the net AT THE POINT'S END: the point
    // ended on it, the second stroke was a swing at a dead ball, and nothing
    // is missing. Only while at most `DEAD_BALL_TAIL` live strokes follow it
    // in rally order — a "miss" three or more strokes before the rally's end
    // is a mis-tracked bounce (both coordinates read on the hitter's side),
    // not an ending, and the gap after it is still in question.
    if (after !== null) {
      const live = liveShotsInOrder(point, ghosts);
      const at = live.findIndex((shot) => shot.eventId === after);
      if (at === -1 && point.shots.some((shot) => shot.eventId === after)) {
        return "done";
      }
      if (at !== -1 && !stillTwoInARow(live[at], live[at + 1])) return "done";
      if (
        live
          .slice(0, at + 1)
          .some(
            (shot) =>
              endsPointWhenMissed(shot.stroke) &&
              isMissedResult(shot.result ?? null) &&
              labellerCall(shot),
          )
      ) {
        return "done";
      }
      const ended = doubleFaultAt(live, point.ending);
      if (at !== -1 && ended !== null && at >= ended) return "done";
      // A serve with a serve right after it: a fault and its second serve,
      // or a let and its replay. Both are the server's, by the rules, so the
      // same player twice is what should be there.
      if (
        at !== -1 &&
        isServeStroke(live[at].stroke ?? null) &&
        live[at + 1] !== undefined &&
        isServeStroke(live[at + 1].stroke ?? null)
      ) {
        return "done";
      }
      if (
        at !== -1 &&
        isMissedResult(effectiveShotResult(live[at])) &&
        inDeadBallTail(live, at)
      ) {
        return "done";
      }
    }
  } else {
    if (point.ending === "let_replayed") return "done";
    if (
      points &&
      suggestion.pointId !== undefined &&
      suggestion.beforePointId !== undefined &&
      addedPointBetween(points, suggestion.beforePointId, suggestion.pointId)
    ) {
      return "done";
    }
  }
  return point.dismissed.includes(suggestion.key) ? "dismissed" : "open";
}

/**
 * Where a point's double fault sits in its live strokes in rally order (as
 * `liveShotsInOrder` gives them): the second serve, lets aside, when both
 * serves read out or net (`effectiveShotResult`) — or, with the point's
 * ending stored as a double fault, its second serve whatever the results
 * say. Null otherwise: no point to end early.
 *
 * A second serve stored in that only its coordinates read as a miss
 * (`inServeLandingMiss`), with more than `DEAD_BALL_TAIL` strokes after it, is
 * no double fault: the rally went on, so the bounce is the wrong one, and the
 * console flags that landing (`serveInLandingOut`). Measured 2026-10-31 over
 * the checked points: 0 double faults in 79 such serves with three or more
 * strokes after, against 29 in 50 with one or two, which stay double faults.
 */
export function doubleFaultAt(
  live: readonly ResultReadableShot[],
  ending?: LabelPoint["ending"],
): number | null {
  const serves: number[] = [];
  live.forEach((shot, index) => {
    const stroke = shot.stroke ?? null;
    if (!isServeStroke(stroke)) return;
    if (isLetServe({ stroke, result: shot.result ?? null })) return;
    serves.push(index);
  });
  if (serves.length < 2) return null;
  const [first, second] = serves;
  if (ending === "double_fault") return second;
  const missed = (index: number) =>
    isMissedResult(effectiveShotResult(live[index]));
  const playedOn =
    inServeLandingMiss(live[second]) !== null && !inDeadBallTail(live, second);
  return missed(first) && missed(second) && !playedOn ? second : null;
}

/**
 * The keys of `dismissed` that name one of `shots` — a missing shot by its
 * pair's first stroke's vendor event, "Point ended here" by the stroke's id —
 * in `dismissed`'s order. What a split hands the new point with the strokes
 * it takes, and a combine the kept point with the later one's strokes: the
 * suggestion follows its stroke (`homeShotSuggestions`, marks.ts), so its
 * answer must too. Point-level keys (a missing point, a hint) stay behind:
 * they answered a question about the point they were written on.
 */
export function strokeDismissals(
  dismissed: readonly string[],
  shots: readonly Partial<Pick<LabelShot, "id" | "eventId">>[],
): string[] {
  const keys = new Set<string>();
  for (const shot of shots) {
    if (shot.eventId != null) keys.add(`${MISSING_SHOT_PREFIX}${shot.eventId}`);
    if (shot.id) {
      keys.add(pointEndedKey(shot.id));
      keys.add(placementKey(shot.id));
      keys.add(volleyKey(shot.id));
      keys.add(serveLandingKey(shot.id));
    }
  }
  return dismissed.filter((key) => keys.has(key));
}

/** The one column Dismiss writes: the array read, plus the key. */
export interface DismissWrite {
  dismissed: string[];
}

/**
 * Dismiss a suggestion: an error unless `key` is one of the two shapes the
 * column holds, and unless it is not there yet — a second Dismiss would write
 * the same array and report a change nobody made.
 */
export function planDismiss(
  point: Pick<LabelPoint, "dismissed">,
  key: unknown,
): Planned<DismissWrite> {
  if (!isSuggestionKey(key)) {
    return { error: "That is not a suggestion this point can dismiss." };
  }
  if (point.dismissed.includes(key)) {
    return { error: "This suggestion is already dismissed." };
  }
  return { ok: true, write: { dismissed: [...point.dismissed, key] } };
}

/** The console's row after Dismiss; unchanged when the plan refuses. */
export function applyDismiss(point: LabelPoint, key: string): LabelPoint {
  const plan = planDismiss(point, key);
  if ("error" in plan) return point;
  return { ...point, dismissed: plan.write.dismissed };
}
