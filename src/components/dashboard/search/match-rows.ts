import {
  matchOutcome,
  setTally,
  type MatchScore,
} from "@/lib/data/match-utils";
import { isScoutingMatch } from "@/lib/matches/match-type";
import { scoreSetsFrom, type ScoreLineSet } from "@/lib/ui/score-format";

/** The columns a palette match row reads its sides from. */
export interface PaletteMatchRow {
  player1_name: string;
  player2_name: string;
  score: MatchScore | null;
  scouting?: boolean | null;
}

/**
 * One match row turned the viewer's way round: their side first, the score
 * swapped with it, and whether a won/lost mark belongs beside it.
 *
 * `isP1` is `youSeat`'s answer, which pins a scouting match to seat one, so
 * that row reads player 1 v player 2 as stored. It draws no mark either way:
 * both players are somebody else's, so a "win" there is nobody's result.
 */
export function paletteMatchSides(
  m: PaletteMatchRow,
  isP1: boolean,
): {
  playerName: string;
  opponentName: string;
  score: ScoreLineSet[];
  outcome: boolean | null;
  marksResult: boolean;
} {
  const scouting = isScoutingMatch(m);
  return {
    playerName: isP1 ? m.player1_name : m.player2_name,
    opponentName: isP1 ? m.player2_name : m.player1_name,
    score: scoreSetsFrom(m.score, { swap: !isP1 }),
    outcome: scouting ? null : matchOutcome(m.score, isP1),
    marksResult: !scouting && setTally(m.score) !== null,
  };
}

/**
 * Opponents the palette's Opponents group offers, with how many matches each
 * has been faced in. A scouting match is left out: neither player in it is
 * anyone the viewer faced, and counting them listed a scouted player as an
 * opponent of the viewer's own.
 */
export function countOpponents<T extends PaletteMatchRow>(
  rows: readonly T[],
  isP1Row: (row: T) => boolean,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of rows) {
    if (isScoutingMatch(m)) continue;
    const opp = isP1Row(m) ? m.player2_name : m.player1_name;
    counts.set(opp, (counts.get(opp) ?? 0) + 1);
  }
  return counts;
}
