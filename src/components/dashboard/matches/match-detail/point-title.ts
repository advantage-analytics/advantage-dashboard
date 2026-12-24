import type { MatchPoint } from "@/lib/data/match-points-server";
import { formatScoreboardStatus, scoreWinner } from "@/lib/data/match-utils";
import type { Match } from "@/lib/data/types";

type TitledPoint = Pick<
  MatchPoint,
  | "setNumber"
  | "pointScore"
  | "wonByPlayer1"
  | "serverIsPlayer1"
  | "isBreakPoint"
  | "isSetPoint"
  | "isMatchPoint"
  | "winnerGuessed"
  | "scoreFrozen"
>;

/** "40-40", "AD-40", "40-A": a deuce game, where who holds the point is unclear. */
const DEUCE = /^(40|A\w*)-(40|A\w*)$/i;

/**
 * Who won a match that was played to its end, or null. Counted from the sets:
 * `match.score.winner` defaults to player2 when the score cannot say. A
 * retirement ends on no match point, so it has no winner here.
 */
export function finishedMatchWinner(
  match: Pick<Match, "matchContext"> & { score: Pick<Match["score"], "sets"> },
): "player1" | "player2" | null {
  if (formatScoreboardStatus(match.matchContext) !== "FINAL") return null;
  return scoreWinner({
    player1: match.score.sets.map((set) => set.player1),
    player2: match.score.sets.map((set) => set.player2),
  });
}

/**
 * A point's readout title: who won it, in the words its moment earns.
 *
 * `isSetPoint` and `isMatchPoint` say SOMEONE held one, never who, so the
 * winner is only said to have WON it when the set ended there. If the set went
 * on, the holder lost the point and the winner saved it. Imports flag deuce as
 * a set point whatever the scoring, so there the title claims neither.
 *
 * The last point of the data need not end the match (the video can stop early),
 * so it is a match point won only for the side the entered score says won. And
 * where the winner was guessed or the score reading was stuck, the flags are
 * not trusted at all, and a break names nobody.
 *
 * A break of serve outranks the flags. A break point is only ever the
 * returner's, so one the server won was saved.
 */
export function pointTitle(
  points: readonly TitledPoint[],
  index: number,
  winner: string,
  brokeServe: boolean,
  /** `finishedMatchWinner()`. */
  matchWinner: "player1" | "player2" | null,
): string {
  const point = points[index];
  const doubtful = point.winnerGuessed || point.scoreFrozen;
  if (brokeServe) return doubtful ? "Break of serve" : `${winner} broke serve`;

  if (doubtful) return `${winner} won the point`;

  if (point.isMatchPoint || point.isSetPoint) {
    const next = points[index + 1];
    if (!next) {
      const wonMatch =
        matchWinner === (point.wonByPlayer1 ? "player1" : "player2");
      return point.isMatchPoint && wonMatch
        ? `${winner} won match point`
        : `${winner} won the point`;
    }
    if (next.setNumber !== point.setNumber) return `${winner} won set point`;
    if (!DEUCE.test(point.pointScore.trim())) {
      return `${winner} saved ${point.isMatchPoint ? "match" : "set"} point`;
    }
  }

  if (point.isBreakPoint && point.wonByPlayer1 === point.serverIsPlayer1) {
    return `${winner} saved break point`;
  }
  return `${winner} won the point`;
}
