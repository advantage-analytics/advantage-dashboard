/**
 * Check match: ad or no-ad, changed on a match already analysed.
 *
 * A match filed as no-ad and played with ad reads "Game-40" on every point
 * after 40–40, and the games after it start in the wrong place. So a change
 * of scoring also puts those points where the new count says they go.
 *
 * Pure, no I/O, safe on the client and the server. The entered score is only
 * ever read.
 */

import {
  applyGameShift,
  gameOverflow,
  planGameShift,
} from "@/lib/services/labels/game-shift";
import { applyShotSwaps } from "@/lib/services/labels/player-swap";
import {
  gameKey,
  isCountedPoint,
  labelScores,
} from "@/lib/services/labels/score";
import {
  isNonPointEnding,
  type LabelPoint,
  type LabelStartScore,
  type MatchScore,
} from "@/lib/services/labels/session";
import { hintDismissKey } from "@/lib/services/labels/suggestions";

import { gameGuide, unlocked } from "./clean-games";

/** "No" to "Played with ad?", on the match's first point. */
export const NO_AD_KEY = hintDismissKey("no_ad");

/** Games that must go on past 40–40 before the list asks. */
const ASK_AT = 2;

/**
 * The most points a move may shift for each game it puts right. A move that
 * runs on down the set makes the sums work by changing who served point after
 * point, against what the video showed: that is a guess, and is not made.
 */
const MOST_PER_GAME = 4;

/** How many games of a no-ad match go on after the point at 40–40. */
export function gamesPastDeuce(
  rows: readonly LabelPoint[],
  start: LabelStartScore | null,
): number {
  const over = gameOverflow(unlocked(rows), false, null, start);
  return over.filter((game) => {
    const extra = game.leftovers.filter((p) => !isNonPointEnding(p.ending));
    if (extra.length === 0) return false;
    const left = new Set(game.leftovers.map((p) => p.id));
    const played = rows.filter(
      (p) =>
        p.status !== "deleted" &&
        gameKey(p) === gameKey(game) &&
        !left.has(p.id) &&
        isCountedPoint(p),
    );
    // Seven points decide a no-ad game only when it stood at 40–40.
    return played.length === 7;
  }).length;
}

/** Whether to ask if a no-ad match was played with ad. */
export function asksAboutAd(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  start: LabelStartScore | null,
): boolean {
  if (adScoring) return false;
  const first = rows.find((p) => p.status !== "deleted");
  if (!first || first.dismissed.includes(NO_AD_KEY)) return false;
  return gamesPastDeuce(rows, start) >= ASK_AT;
}

/**
 * The rows counted the other way: a game's leftover points move on to the
 * next game wherever that leaves fewer games that don't add up, the best such
 * move first. A move that helps nothing, or shifts more than a few points for
 * each game it helps, is not made: that game stays for the checker to look at.
 */
export function recountRows(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  matchScore: MatchScore | null,
  start: LabelStartScore | null,
): LabelPoint[] {
  const wrong = (at: readonly LabelPoint[]) =>
    gameGuide(
      {
        rows: at as LabelPoint[],
        scores: labelScores(at as LabelPoint[], adScoring, start),
        adScoring,
        startScore: start,
      },
      matchScore,
      null,
    ).issues.length;
  let now = rows as LabelPoint[];
  let left = wrong(now);
  while (left > 0) {
    let best: { rows: LabelPoint[]; left: number } | null = null;
    for (const game of gameOverflow(now, adScoring, null, start)) {
      const plan = planGameShift(
        now,
        adScoring,
        game.leftovers[0].id,
        null,
        start,
      );
      if ("error" in plan) continue;
      const next = applyShotSwaps(applyGameShift(now, plan.writes), plan.shots);
      const after = wrong(next);
      if (after >= (best?.left ?? left)) continue;
      if (pointsMoved(now, next) > MOST_PER_GAME * (left - after)) continue;
      best = { rows: next, left: after };
    }
    if (!best) break;
    now = best.rows;
    left = best.left;
  }
  return now;
}

/** Points that sit in another game than they did. */
export function pointsMoved(
  before: readonly LabelPoint[],
  after: readonly LabelPoint[],
): number {
  const was = new Map(before.map((p) => [p.id, gameKey(p)]));
  return after.filter((p) => {
    const key = was.get(p.id);
    return key !== undefined && key !== gameKey(p);
  }).length;
}
