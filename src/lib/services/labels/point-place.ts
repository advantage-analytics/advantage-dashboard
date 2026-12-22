/**
 * Where a point sits, in words a person can find it by. The Check room's
 * list never shows a point's number: it shows the set and game on each
 * game's header and the score on each row, so a message about one point
 * names it that way ("the point at 30–15 in Set 2, Game 9"), never as
 * "Point 82".
 *
 * Pure, no I/O.
 */

import { labelScores } from "./score";
import type { LabelPoint, LabelStartScore } from "./session";

/**
 * "the point at 30–15 in Set 2, Game 9". Falls back by what the rows know:
 * "a point in Set 2, Game 9" with no score, "a point" with no game. Reads as
 * the subject of a sentence; capitalise it with `sentenceCase`.
 */
export function pointPlace(
  rows: readonly LabelPoint[],
  adScoring: boolean,
  start: LabelStartScore | null,
  pointId: string,
): string {
  const row = rows.find((p) => p.id === pointId);
  const score = labelScores(rows as LabelPoint[], adScoring, start).points.get(
    pointId,
  );
  if (!row || row.setNumber === null || !score || score.gameInSet === null) {
    return "a point";
  }
  const game = `Set ${row.setNumber}, Game ${score.gameInSet}`;
  return score.scoreBefore === null
    ? `a point in ${game}`
    : `the point at ${score.scoreBefore} in ${game}`;
}

/** "the point at…" as the start of a sentence. */
export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
