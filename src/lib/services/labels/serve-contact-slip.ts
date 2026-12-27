/**
 * In serves that read as landing in the wrong service box only because the
 * server's contact sits on the wrong side of the centre mark. The bounce is in
 * a box, the labelled score says it is the right box, and the point went on:
 * the contact is what is wrong, and nothing on the court views needs it to
 * draw the landing. So the console does not ask about the landing (marks-state
 * `serveInLandingOut`) and the publish keeps it (apply.ts).
 *
 * The score is only as good as the game it is read in, so a slip is called
 * only in a game that is `decided` (no point short, none left over) and whose
 * other serves in all land in the box the score expects, at least one of them.
 * Read off the rows on every call: a boundary or a winner put right moves it.
 *
 * Measured 2026-11-29 over the complete sessions: the score names the box of
 * 98% of in serves that land in one. Replayed on the wrong-box serves
 * labellers had settled, each put back at its seed, the rule calls 51 a slip:
 * they moved the contact alone on 42, the landing on 6, and called 3 out.
 */

import {
  BASELINE_M,
  SERVICE_LINE_M,
  SINGLES_HALF_WIDTH_M,
} from "../splitstep/derivation/court";
import {
  gameDecided,
  gameKey,
  isCountedPoint,
  labelScores,
  type ScorablePoint,
} from "./score";
import {
  isLetServe,
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
  type LabelGameType,
  type LabelPoint,
  type LabelServeSide,
  type LabelShot,
  type LabelSide,
  type LabelStartScore,
} from "./session";
import { hasUntouchedMissLanding, inServeLandingMiss } from "./shot-derived";

/** How far past the centre mark a contact may sit and still be a slip, metres. */
export const CONTACT_SLIP_M = 1;

/**
 * The side the score puts the server on, by points played. Null once an
 * ordinary game is decided, and at 40–40 under no-ad, where the receiver picks.
 */
export function scoreServeSide(
  points: Readonly<Record<LabelSide, number>>,
  type: LabelGameType,
  decided: boolean,
  adScoring: boolean,
): LabelServeSide | null {
  const { p1, p2 } = points;
  if (type === "game") {
    if (decided) return null;
    if (!adScoring && p1 >= 3 && p2 >= 3 && p1 === p2) return null;
  }
  return (p1 + p2) % 2 === 0 ? "deuce" : "ad";
}

/**
 * The side the score puts `pointId`'s server on (`scoreServeSide`), or null
 * with no game to read it in: for a serve whose contact is not placed yet.
 */
export function scoreServeSideAt(
  points: readonly ScorablePoint[],
  pointId: string,
  adScoring: boolean,
  start: LabelStartScore | null = null,
): LabelServeSide | null {
  const live = points.filter(
    (p) =>
      p.status !== "deleted" && p.setNumber !== null && p.gameNumber !== null,
  );
  const target = live.find((p) => p.id === pointId);
  if (!target) return null;
  const key = gameKey(target);
  const game = live.filter((p) => gameKey(p) === key);
  const opening = gameKey(live[0]) === key ? start : null;
  const type = game[0].gameType ?? "game";
  const count = {
    p1: opening?.points[0] ?? 0,
    p2: opening?.points[1] ?? 0,
  };
  let decided = false;
  for (const point of game) {
    if (point.id === pointId) break;
    if (!isCountedPoint(point)) continue;
    count[point.winner] += 1;
    decided ||= type === "game" && gameDecided(count, adScoring);
  }
  return scoreServeSide(count, type, decided, adScoring);
}

/**
 * The service box a serve landed in, as the side it is served from — by the
 * landing and the end it was hit from, never by which side of the centre mark
 * the contact is on. Null off the boxes, on the centre line, or not over the
 * net. Frame: from the near end (y below the net) the deuce box is −x; the
 * far end mirrors it.
 */
export function landedBoxSide(
  shot: Pick<LabelShot, "contactY" | "landingX" | "landingY">,
): LabelServeSide | null {
  const { contactY, landingX, landingY } = shot;
  if (contactY === null || landingX === null || landingY === null) return null;
  const depth = landingY - BASELINE_M;
  if ((contactY - BASELINE_M) * depth >= 0) return null;
  if (
    landingX === 0 ||
    Math.abs(landingX) > SINGLES_HALF_WIDTH_M ||
    Math.abs(depth) > SERVICE_LINE_M
  ) {
    return null;
  }
  const fromFar = contactY > BASELINE_M;
  return landingX > 0 === fromFar ? "deuce" : "ad";
}

type SlipPoint = ScorablePoint & Partial<Pick<LabelPoint, "shots">>;

/** The serves whose miss is only their contact, by shot id. */
export function serveContactSlips(
  points: readonly SlipPoint[],
  adScoring: boolean,
  start: LabelStartScore | null = null,
  given?: ReturnType<typeof labelScores>,
): Record<string, true> {
  const decidedGames = new Set(
    (given ?? labelScores(points, adScoring, start)).games
      .filter((game) => game.outcome.kind === "decided")
      .map(gameKey),
  );
  interface Run {
    type: LabelGameType;
    points: Record<LabelSide, number>;
    decided: boolean;
    agree: number;
    disagree: number;
    candidates: string[];
  }
  const runs = new Map<string, Run>();

  for (const point of points) {
    if (point.status === "deleted") continue;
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
        agree: 0,
        disagree: 0,
        candidates: [],
      };
      runs.set(key, run);
    }

    const expected = scoreServeSide(
      run.points,
      run.type,
      run.decided,
      adScoring,
    );
    if (
      expected !== null &&
      point.shots &&
      !isNonPointEnding(point.ending ?? null)
    ) {
      const live = liveShotsInOrder({ shots: point.shots }, true);
      const at = live.findLastIndex(
        (shot) => isServeStroke(shot.stroke) && !isLetServe(shot),
      );
      const serve = live[at];
      const box = serve ? landedBoxSide(serve) : null;
      if (serve && serve.result === "in" && box !== null) {
        if (inServeLandingMiss(serve) === null) {
          if (box === expected) run.agree += 1;
          else run.disagree += 1;
        } else if (
          box === expected &&
          hasUntouchedMissLanding(serve) &&
          Math.abs(serve.contactX ?? Infinity) <= CONTACT_SLIP_M &&
          (point.ending === "ace" ||
            live.slice(at + 1).some((shot) => shot.hitter !== serve.hitter))
        ) {
          run.candidates.push(serve.id);
        }
      }
    }

    if (isCountedPoint(point)) {
      run.points[point.winner] += 1;
      if (run.type === "game" && !run.decided) {
        run.decided = gameDecided(run.points, adScoring);
      }
    }
  }

  const slips: Record<string, true> = {};
  for (const [key, run] of runs) {
    if (!decidedGames.has(key) || run.agree === 0 || run.disagree > 0) continue;
    for (const id of run.candidates) slips[id] = true;
  }
  return slips;
}
