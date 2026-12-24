/**
 * The two marks that follow the LABELLED score: "Wrong side for the score"
 * (`score_side_mismatch`) and "Same side twice" (`service_court_repeat`, with
 * its `missing_point` suggestion). The derivation raises both against the
 * vendor's score; here they are read off the console's rows on every render,
 * the side each serve was hit from (`LabelMarks.serveSides`) against the side
 * the labelled score before the point expects (score.ts). Gone when the two
 * agree.
 *
 * - Expected side: an even number of counted points played in the game → deuce,
 *   odd → ad; the same parity in a tiebreak. None at 40–40 under no-ad, or once
 *   an ordinary game is already decided (`gameDecided`). Lets and `not_a_point`
 *   rows do not move the score.
 * - Once per game: one wrong winner flips the parity of every later point, so
 *   only the first mismatching point carries the mark.
 * - Repeat: two consecutive live points of one game served from one known side.
 *   Not when the second sits at 40–40 under no-ad, not across a let, and never
 *   through a point with no known side (an added point has none, which is how
 *   "Add point" answers it). A `not_a_point` row is neither a point nor a
 *   break.
 * - Replayed serve: when the earlier point of a repeat was only a serve called
 *   in (and at most a return), and the flagged point's serve came 8–30 s after
 *   it, the earlier "point" was most likely a let the vendor scored — the
 *   suggestion carries `replayGap` and the console offers to combine the two
 *   (`replayedServeGap`). Measured over the 9 label sessions on 2026-10-09:
 *   7 fired, 5 combined by the labeller, 0 wrong on reviewed points.
 *
 * - Asked: "Combine 6 and 7?" is put only where the serve came within 16 s of
 *   the last stroke before it (`COMBINE_MAX_GAP`), and once in a run of points
 *   from one side. Measured 2026-12-24 over the 25 finished matches: 50 of 125
 *   pairs, 41 of them combined by the analyst (82%); of the other 75, 11 were.
 *   A second pair in a run was combined 1 time in 24. "Same side twice" still
 *   flags the point either way.
 *
 * - Let or fault: when the earlier point was one serve called in and the serve
 *   came again within 16 s, the question is that serve's (`let_or_fault`,
 *   `serveServedAgain`) and the repeat is not raised beside it.
 *
 * - The side a point was served from is the labeller's before the vendor's
 *   (`labelledServeSide`): an opening serve whose contact the labeller placed
 *   or moved, then the point's own `serve_side`, then the vendor's tracking
 *   (`LabelMarks.serveSides`). A server tracked on the wrong side would
 *   otherwise read as a missing point, and every later point of the game as
 *   wrong with it; placing the contact right clears them.
 *
 * `withLiveScoreMarks` also runs `liveRowMarks`, the other `count` marks
 * read off the rows: "Ending can't be read" (`lastShotUnresolved`) and
 * "Fault, no second serve" (`firstServeFaultAlone`) and "Serve by the
 * receiver" (`serveByReceiver`, all marks-state.ts) on a point whose strokes
 * it is handed.
 */

import {
  BASELINE_M,
  serveCourtSide,
} from "@/lib/services/splitstep/derivation/court";
import { SIDE_DEAD_ZONE_M } from "@/lib/services/splitstep/derivation/flags";
import type { LabelMark, LabelMarks, LabelSuggestion } from "./marks";
import { lockedGameNeeds } from "./game-boundary";
import {
  firstServeFaultAlone,
  lastBallAgainstGame,
  lastShotUnresolved,
  serveByReceiver,
} from "./marks-state";
import { gameDecided, gameKey, isCountedPoint, labelScores } from "./score";
import { scoreServeSide, serveContactSlips } from "./serve-contact-slip";
import {
  isServeStroke,
  liveShotsInOrder,
  type LabelGameType,
  type LabelPoint,
  type LabelServeSide,
  type LabelSide,
  type LabelStartScore,
} from "./session";

/** What the two marks read of a point. A `LabelPoint` satisfies it. */
export type ScoreMarkPoint = Pick<
  LabelPoint,
  | "id"
  | "pointIndex"
  | "status"
  | "setNumber"
  | "gameNumber"
  | "server"
  | "winner"
  | "ending"
  | "gameType"
>;

/** A score-mark point, with its strokes and side when the caller has them. */
type ScoreMarkInput = ScoreMarkPoint &
  Partial<Pick<LabelPoint, "shots" | "serveSide">>;

/**
 * The side the labeller says the point was served from, or null to fall back
 * on the vendor's: the opening serve's contact when the labeller placed it
 * (an added serve) or moved it off its seed, read as the vendor's tracking is
 * (`serveCourtSide`, the same dead zone at the centre mark — label contacts
 * sit `BASELINE_M` up the length from the vendor's frame); else the point's
 * `serve_side`, which only the labeller ever sets.
 */
export function labelledServeSide(
  point: Partial<Pick<LabelPoint, "shots" | "serveSide">>,
): LabelServeSide | null {
  const serve = point.shots
    ? liveShotsInOrder({ shots: point.shots }, true).find((shot) =>
        isServeStroke(shot.stroke),
      )
    : undefined;
  if (serve && serve.contactX !== null && serve.contactY !== null) {
    const placed =
      serve.seed === null ||
      serve.seed.contact_x !== serve.contactX ||
      serve.seed.contact_y !== serve.contactY;
    if (placed && Math.abs(serve.contactX) >= SIDE_DEAD_ZONE_M) {
      const side = serveCourtSide(serve.contactX, serve.contactY - BASELINE_M);
      if (side) return side;
    }
  }
  return point.serveSide ?? null;
}

/** At most this many live strokes for a point to read as a replayed serve. */
const REPLAY_MAX_STROKES = 2;
/** The gap, in seconds, between a let and the serve played again. */
const REPLAY_MIN_GAP = 8;
const REPLAY_MAX_GAP = 30;
/**
 * The most seconds between a point's last stroke and the next serve for the
 * two to be asked about as one point cut in two.
 */
export const COMBINE_MAX_GAP = 16;

/** Whether `after` was served within `COMBINE_MAX_GAP` of `before`'s end. */
function servedSoonAfter(
  before: Partial<Pick<LabelPoint, "shots">>,
  after: Partial<Pick<LabelPoint, "shots">>,
): boolean {
  if (!before.shots || !after.shots) return false;
  const end = liveShotsInOrder({ shots: before.shots }, true).at(-1);
  const serve = liveShotsInOrder({ shots: after.shots }, true).find((shot) =>
    isServeStroke(shot.stroke),
  );
  if (end?.videoTime == null || serve?.videoTime == null) return false;
  return serve.videoTime - end.videoTime <= COMBINE_MAX_GAP;
}

/**
 * Whether `before` reads as a serve the vendor scored that was then played
 * again in `after`: `before` is one serve called in and at most one more
 * stroke, and `after` opens with a serve 8–30 s later. The gap in seconds, or
 * null. Null whenever either point is handed without its strokes.
 *
 * A changeover is minutes, not seconds, so an ace before a game ends never
 * fires; a point played out between them always has more strokes.
 */
export function replayedServeGap(
  before: Partial<Pick<LabelPoint, "shots">>,
  after: Partial<Pick<LabelPoint, "shots">>,
): number | null {
  if (!before.shots || !after.shots) return null;
  const a = liveShotsInOrder({ shots: before.shots }, true);
  const b = liveShotsInOrder({ shots: after.shots }, true);
  if (a.length === 0 || a.length > REPLAY_MAX_STROKES || b.length === 0) {
    return null;
  }
  if (!isServeStroke(a[0].stroke) || a[0].result !== "in") return null;
  if (!isServeStroke(b[0].stroke)) return null;
  const end = a[a.length - 1].videoTime;
  const start = b[0].videoTime;
  if (end === null || start === null) return null;
  const gap = start - end;
  if (gap < REPLAY_MIN_GAP || gap > REPLAY_MAX_GAP) return null;
  return Math.round(gap);
}

/** The longest a serve and the one played again after it are apart, seconds. */
const SERVED_AGAIN_MAX_GAP = 16;
/** Under this height over the net (m) the serve was mostly a let. */
const LET_HEIGHT_M = 1.05;

/**
 * "Let or fault?" (`let_or_fault`) on `before`: one serve, called in, with at
 * most one stroke after it, and `after` opening with the same player's serve
 * within `SERVED_AGAIN_MAX_GAP` of it. The caller has already read both from
 * one side of one game. Null otherwise.
 *
 * A second serve inside `after` rules a fault out; with none, the serve's
 * height over the net says which is likelier, and with no height it is the
 * commoner fault.
 */
export function serveServedAgain(
  before: ScoreMarkInput,
  after: ScoreMarkInput,
  side: LabelServeSide,
  netHeights: Readonly<Record<string, number>> = {},
): Extract<LabelMark, { code: "let_or_fault" }> | null {
  if (!before.shots || !after.shots) return null;
  if (before.server === null || before.server !== after.server) return null;
  const a = liveShotsInOrder({ shots: before.shots }, true);
  const b = liveShotsInOrder({ shots: after.shots }, true);
  const serve = a[0];
  if (!serve || a.length > REPLAY_MAX_STROKES) return null;
  if (!isServeStroke(serve.stroke) || serve.result !== "in") return null;
  // Called in by the labeller: neither a let nor a fault, and said so.
  if (serve.resultCalled) return null;
  if (a.slice(1).some((shot) => isServeStroke(shot.stroke))) return null;
  if (!b[0] || !isServeStroke(b[0].stroke)) return null;
  if (serve.videoTime === null || b[0].videoTime === null) return null;
  const gap = b[0].videoTime - serve.videoTime;
  if (gap <= 0 || gap > SERVED_AGAIN_MAX_GAP) return null;
  const height = netHeights[serve.id];
  const why = b.slice(1).some((shot) => shot.stroke === "second_serve")
    ? "second_serve"
    : height === undefined
      ? null
      : height < LET_HEIGHT_M
        ? "low"
        : "clear";
  return {
    code: "let_or_fault",
    tier: "count",
    scope: "point",
    params: {
      shotId: serve.id,
      side,
      gap: Math.round(gap),
      likely: why === "low" || why === "second_serve" ? "let" : "fault",
      why,
    },
  };
}

/** The marks and suggestions the labelled score raises, by point id. */
export interface LiveScoreMarks {
  points: Record<string, LabelMark[]>;
  suggestions: LabelSuggestion[];
}

interface GameRun {
  type: LabelGameType;
  points: Record<LabelSide, number>;
  decided: boolean;
  /** A point of this game already carries "Wrong side for the score". */
  mismatched: boolean;
  /** The last live point of the game with a known side, for the repeat. */
  previous: {
    id: string;
    point: ScoreMarkInput;
    side: LabelServeSide;
    number: number;
    let: boolean;
  } | null;
}

/** 40–40 before the point, where no-ad lets the receiver choose. */
function decidingPoint(run: GameRun, adScoring: boolean): boolean {
  const { p1, p2 } = run.points;
  return !adScoring && run.type === "game" && p1 >= 3 && p2 >= 3 && p1 === p2;
}

/** Read the two marks off the rows (rail order, tombstones included). */
export function liveScoreMarks(
  points: readonly ScoreMarkInput[],
  adScoring: boolean,
  serveSides: Readonly<Record<string, LabelServeSide>>,
  given?: ReturnType<typeof labelScores>,
  /**
   * Where the video starts in the match: the first game in point order opens
   * at its `points`, as the scoreboard's does. Null: at 0–0.
   */
  start: LabelStartScore | null = null,
  netHeights: Readonly<Record<string, number>> = {},
): LiveScoreMarks {
  const scores = given ?? labelScores(points, adScoring, start);
  const out: LiveScoreMarks = { points: {}, suggestions: [] };
  const runs = new Map<string, GameRun>();
  // The live row above: what "Let or fault?" would combine with.
  let above: string | null = null;
  // The flagged point of the last pair: a pair opening on it is the same run.
  let runAt: string | null = null;

  for (const point of points) {
    if (point.status === "deleted") continue;
    const rowAbove = above;
    above = point.id;
    if (point.setNumber === null || point.gameNumber === null) continue;
    const key = gameKey(point);
    let run = runs.get(key);
    if (!run) {
      const opening = runs.size === 0 ? start : null;
      run = {
        type: point.gameType ?? "game",
        points: opening
          ? { p1: opening.points[0], p2: opening.points[1] }
          : { p1: 0, p2: 0 },
        decided: false,
        mismatched: false,
        previous: null,
      };
      runs.set(key, run);
    }

    if (point.ending !== "not_a_point") {
      const actual = labelledServeSide(point) ?? serveSides[point.id] ?? null;
      const expected = scoreServeSide(
        run.points,
        run.type,
        run.decided,
        adScoring,
      );
      if (
        !run.mismatched &&
        actual !== null &&
        expected !== null &&
        actual !== expected
      ) {
        run.mismatched = true;
        (out.points[point.id] ??= []).push({
          code: "score_side_mismatch",
          tier: "count",
          scope: "point",
          params: {
            score: scores.points.get(point.id)?.scoreBefore ?? null,
            expected,
            actual,
          },
        });
      }

      if (actual === null) {
        run.previous = null;
      } else {
        const let_ = point.ending === "let_replayed";
        const before = run.previous;
        if (
          before &&
          before.side === actual &&
          !before.let &&
          !let_ &&
          !run.decided &&
          !decidingPoint(run, adScoring)
        ) {
          // Asked under the serve itself, and once: the later point then has
          // no "Same side twice" of its own, whatever the answer.
          const again =
            before.id === rowAbove
              ? serveServedAgain(before.point, point, actual, netHeights)
              : null;
          if (again) {
            (out.points[before.id] ??= []).push(again);
          } else {
            (out.points[point.id] ??= []).push({
              code: "service_court_repeat",
              tier: "count",
              scope: "point",
              params: { side: actual },
            });
            const replayGap = replayedServeGap(before.point, point);
            const asked =
              before.id !== runAt &&
              (replayGap !== null || servedSoonAfter(before.point, point));
            runAt = point.id;
            out.suggestions.push({
              kind: "missing_point",
              key: "missing_point",
              pointId: point.id,
              beforePointId: before.id,
              side: actual,
              pointNumbers: [before.number, point.pointIndex + 1],
              ...(replayGap === null ? {} : { replayGap }),
              ...(asked ? { asked } : {}),
            });
          }
        }
        run.previous = {
          id: point.id,
          point,
          side: actual,
          number: point.pointIndex + 1,
          let: let_,
        };
      }
    }

    if (isCountedPoint(point)) {
      run.points[point.winner] += 1;
      if (
        run.type === "game" &&
        !run.decided &&
        gameDecided(run.points, adScoring)
      ) {
        run.decided = true;
      }
    }
  }

  return out;
}

/** A point `liveRowMarks` can read: its strokes, when the caller has them. */
export type RowMarkPoint = Pick<LabelPoint, "id" | "status"> &
  Partial<Pick<LabelPoint, "shots" | "ending" | "server">>;

/**
 * "Ending can't be read" on every live point whose last stroke has neither a
 * landing nor a result, and "Fault, no second serve" on one that stops on a
 * missed first serve, and "Serve by the receiver" on one with a serve its
 * server did not hit, by point id. A point handed without its strokes (the
 * scorecard's seeded rows) raises nothing. Ghosts are not strokes here, as in
 * the console.
 */
export function liveRowMarks(
  points: readonly RowMarkPoint[],
): Record<string, LabelMark[]> {
  const out: Record<string, LabelMark[]> = {};
  for (const point of points) {
    if (point.status === "deleted" || !point.shots) continue;
    const own = [
      lastShotUnresolved({ shots: point.shots }, true),
      firstServeFaultAlone({ shots: point.shots, ending: point.ending }, true),
      serveByReceiver(
        { shots: point.shots, ending: point.ending, server: point.server },
        true,
      ),
    ].filter((mark): mark is NonNullable<typeof mark> => mark !== null);
    if (own.length > 0) out[point.id] = own;
  }
  return out;
}

/** A point `lockedGameMarks` can read: a row mark's, with its lock. */
export type LockedMarkPoint = ScoreMarkPoint &
  RowMarkPoint &
  Partial<Pick<LabelPoint, "gameStartLocked">>;

/**
 * "Was the last ball out?" (`lastBallAgainstGame`) on each point of a locked
 * game that does not add up (`lockedGameNeeds`) whose last ball, called the
 * other way, gives it to the side the game needs, by point id. What a
 * dragged game boundary asks of its points, beside the band's "Check N
 * points" slot. A point handed without its strokes raises nothing; ghosts
 * are not strokes here, as in `liveRowMarks`.
 */
export function lockedGameMarks(
  points: readonly LockedMarkPoint[],
  adScoring: boolean,
  start: LabelStartScore | null = null,
): Record<string, LabelMark[]> {
  const out: Record<string, LabelMark[]> = {};
  const needs = lockedGameNeeds(points, adScoring, start);
  if (needs.size === 0) return out;
  for (const point of points) {
    const gameWinner = needs.get(point.id);
    if (gameWinner === undefined || !point.shots) continue;
    const mark = lastBallAgainstGame(
      { winner: point.winner, ending: point.ending, shots: point.shots },
      gameWinner,
      true,
    );
    if (mark) out[point.id] = [mark];
  }
  return out;
}

/**
 * The session's marks with the two score marks read off the live rows, then
 * `liveRowMarks` and `lockedGameMarks`, appended after each point's other
 * marks, and the score marks' `missing_point` suggestions after the file's.
 * `contactSlips` is read with them. Everything else passes through untouched.
 */
export function withLiveScoreMarks(
  marks: LabelMarks,
  points: readonly LockedMarkPoint[],
  adScoring: boolean,
  scores?: ReturnType<typeof labelScores>,
  /** Where the video starts in the match; null: at the beginning. */
  start: LabelStartScore | null = null,
): LabelMarks {
  const live = liveScoreMarks(
    points,
    adScoring,
    marks.serveSides,
    scores,
    start,
    marks.netHeights,
  );
  const merged: Record<string, LabelMark[]> = { ...marks.points };
  for (const list of [
    live.points,
    liveRowMarks(points),
    lockedGameMarks(points, adScoring, start),
  ]) {
    for (const [id, own] of Object.entries(list)) {
      merged[id] = [...(merged[id] ?? []), ...own];
    }
  }
  return {
    ...marks,
    points: merged,
    suggestions: [...marks.suggestions, ...live.suggestions],
    contactSlips: serveContactSlips(points, adScoring, start, scores),
  };
}
