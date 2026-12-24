/**
 * "Game won, a point still after it", asked on the game bands (Match
 * Cleaning canvas, Final screens: variant D) — the film room's review, where
 * the label console instead draws its own row (`BlackGameOverflow`).
 *
 * The overflowing game's band asks "One point too many · Recheck": by these
 * winners the game ended early, and usually (74% of flagged games on the new
 * model, 2026-12) one of its winners is wrong. The next game's band offers
 * the other answer, "Point 68 may start here · Move it here" — unless the
 * leftover was served from the ad side: every game starts on the deuce side,
 * so it cannot open the next game and only Recheck is offered.
 *
 * Pure, no I/O: data the rail binds to its own handlers.
 */

import type { GameOverflow } from "./game-shift";
import { gameKey, isCountedPoint, type LabelGameBand } from "./score";
import { labelledServeSide } from "./score-marks";
import type { LabelPoint, LabelServeSide } from "./session";
import { capitalize } from "@/lib/utils";

export type BandQuestionAction =
  | { kind: "recheck"; label: string; pointId: string }
  | { kind: "move"; label: string; fromPointId: string };

export interface BandQuestion {
  /** The amber question after the band's server: "One point too many". */
  text: string;
  /** The longer why, for the tooltip. */
  title: string;
  actions: BandQuestionAction[];
}

const plural = (n: number, one: string, many: string) =>
  n === 1 ? one : many.replace("{n}", String(n));

function pointsLabel(numbers: readonly number[]): string {
  if (numbers.length === 1) return `Point ${numbers[0]}`;
  return `Points ${numbers[0]}–${numbers[numbers.length - 1]}`;
}

/**
 * The bands' questions, keyed by `gameKey`. `serveSides` is the marks' own
 * (`LabelMarks.serveSides`): where the analysis placed each opening serve.
 */
export function overflowBandQuestions(
  overflows: readonly GameOverflow[],
  games: readonly LabelGameBand[],
  points: readonly LabelPoint[],
  serveSides: Readonly<Record<string, LabelServeSide>> = {},
  /**
   * Whether the reader's list prints point numbers. The labelling console's
   * does; the Check room's does not, and there a point is named by where it
   * sits ("its last point") instead of "Point 68".
   */
  numbered = true,
): Map<string, BandQuestion> {
  const out = new Map<string, BandQuestion>();
  const byId = new Map(points.map((p) => [p.id, p]));
  for (const overflow of overflows) {
    const key = gameKey(overflow);
    const at = games.findIndex((g) => gameKey(g) === key);
    if (at === -1 || overflow.leftovers.length === 0) continue;
    const band = games[at];
    const next = games[at + 1];
    const sameSet = next && next.setNumber === band.setNumber;
    // A row the reviewer called a let or not a point is answered: only the
    // points that still count are "too many".
    const leftovers = overflow.leftovers
      .map((l) => byId.get(l.id))
      .filter((p): p is LabelPoint => p !== undefined && isCountedPoint(p));
    const first = leftovers[0];
    if (!first) continue;
    const numbers = leftovers.map((p) => p.pointIndex + 1);
    const lastWon = first.pointIndex; // the point before, 1-based
    const gameName = `game ${band.gameInSet}`;
    const nextName = `game ${band.gameInSet + 1}`;
    const live = points.filter(
      (p) =>
        p.status !== "deleted" &&
        p.setNumber === band.setNumber &&
        p.gameNumber === band.gameNumber,
    );
    const recheckAt = live.find((p) => !p.checkedAt) ?? live[0] ?? first;
    const side = labelledServeSide(first) ?? serveSides[first.id] ?? null;
    const adSide = side === "ad";

    const subject = pointsLabel(numbers);
    // The room's list prints no point numbers: there the points are named
    // by where they sit, the end of the game they are filed under.
    const n = leftovers.length;
    const theirs = n === 1 ? "its last point" : `its last ${n} points`;
    const say = numbered
      ? {
          adSide: `${subject} was served from the ad side, so it belongs to ${gameName}: one of ${gameName}’s winners is wrong.`,
          tooMany: `By these winners, ${gameName} ends at point ${lastWon}. Usually one of them is wrong; if they are all right, ${subject.toLowerCase()} ${n === 1 ? "starts" : "start"} ${nextName}.`,
          startsHere: `${subject} may start here`,
          move: `By these winners, ${gameName} ends at point ${lastWon}. Move ${subject.toLowerCase()} into ${nextName}.`,
        }
      : {
          adSide: `${capitalize(theirs)} was served from the ad side, so it belongs to ${gameName}: one of ${gameName}’s winners is wrong.`,
          tooMany: `By these winners, ${gameName} is won before ${theirs}. Usually one of them is wrong; if they are all right, ${theirs} ${n === 1 ? "starts" : "start"} ${nextName}.`,
          startsHere:
            n === 1 ? "Starts a point earlier?" : `Starts ${n} points earlier?`,
          move: `By these winners, ${gameName} is won before ${theirs}. Move ${n === 1 ? "that point" : "those points"} into ${nextName}.`,
        };
    out.set(key, {
      text: plural(
        leftovers.length,
        "One point too many",
        "{n} points too many",
      ),
      title: adSide ? say.adSide : say.tooMany,
      actions: [
        { kind: "recheck", label: "Recheck", pointId: recheckAt.id },
        // No next band to ask on: the move is offered here.
        ...(!adSide && !sameSet
          ? [
              {
                kind: "move" as const,
                label: `Start ${nextName}`,
                fromPointId: first.id,
              },
            ]
          : []),
      ],
    });
    if (adSide || !sameSet) continue;
    out.set(gameKey(next), {
      text: say.startsHere,
      title: say.move,
      actions: [
        {
          kind: "move",
          label: numbered
            ? "Move it here"
            : n === 1
              ? "Yes, move it"
              : "Yes, move them",
          fromPointId: first.id,
        },
      ],
    });
  }
  return out;
}
