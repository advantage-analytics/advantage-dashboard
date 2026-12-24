/**
 * Clean match (prototype): what the score says is still wrong, put as
 * something to do. A game that does not add up is the game's own question,
 * on its header: ticking a point, or having dragged its start, answers
 * nothing about it, so it stays until it adds up or the cleaner says it is
 * right. Once every game does, a set that still differs from the entered
 * score has a whole game on the wrong side: who is short of it, and which
 * games to look at.
 *
 * Over 56 hand-labelled matches half the wrong winners sat in games that add
 * up, and some two games a match were won by the wrong player that way. Which
 * one cannot be told from its balls (a first guess was right 56% of the time,
 * 42% by chance), so the games nobody has looked at come first.
 *
 * Pure, no I/O, safe on the client. The entered score is only ever read.
 */

import { gameOverflow } from "@/lib/services/labels/game-shift";
import type { BandQuestion } from "@/lib/services/labels/overflow-questions";
import {
  gameKey,
  isCountedPoint,
  type LabelGameBand,
} from "@/lib/services/labels/score";
import { isNonPointEnding } from "@/lib/services/labels/session";
import type {
  LabelPoint,
  LabelSide,
  LabelStartScore,
  MatchScore,
} from "@/lib/services/labels/session";
import {
  enteredScore,
  labelSetScores,
  scoreMismatch,
  type LabelScoreMismatch,
} from "@/lib/services/labels/set-scores";
import { hintDismissKey } from "@/lib/services/labels/suggestions";

import type { CleanSession } from "./use-clean-session";

export type CleanGamesInput = Pick<
  CleanSession,
  "rows" | "scores" | "adScoring" | "startScore"
>;

/** "It's right", on the game's first point. */
export const GAME_RIGHT_KEY = hintDismissKey("game_right");

interface GameRef {
  /** `gameKey`. */
  key: string;
  setNumber: number;
  gameInSet: number;
  /** Where to start reading it: its first point not checked, else its last. */
  pointId: string;
  firstPointId: string;
}

export interface GameIssue extends GameRef {
  kind: "short" | "over";
  /** On its header: "Not finished at 40–30", "2 points past 40–Game". */
  text: string;
  /** Where its flag goes, when not to `pointId`: the point that won it early. */
  lookId?: string;
  /**
   * The score each point past the game's end starts from, "40-Game", by point.
   * The list prints it over the score the video showed, which played on.
   */
  past?: ReadonlyMap<string, string>;
  /** In the bar, where it stands alone: "Game 10 isn’t finished". */
  sentence: string;
}

export interface SetShort {
  setNumber: number;
  /** Who should have more games than the points give them. */
  side: LabelSide;
  by: number;
  /** The games to look at, the other player's, in order. */
  games: GameRef[];
}

export interface GameGuide {
  issues: GameIssue[];
  /** Only with no issue left: one thing to do at a time. */
  short: SetShort | null;
  /** The set differs some other way: a game too many, or one missing. */
  mismatch: LabelScoreMismatch | null;
}

export function gameGuide(
  { rows, scores, adScoring, startScore }: CleanGamesInput,
  matchScore: MatchScore | null,
  /** The point being read: its game stays listed while it is checked through. */
  openPointId: string | null,
): GameGuide {
  const byGame = new Map<string, LabelPoint[]>();
  for (const row of rows) {
    if (row.status === "deleted") continue;
    const key = gameKey(row);
    byGame.set(key, [...(byGame.get(key) ?? []), row]);
  }
  const refOf = (band: LabelGameBand): GameRef | null => {
    const key = gameKey(band);
    const points = byGame.get(key);
    if (!points || points.length === 0) return null;
    const unread = points.find((p) => p.checkedAt === null);
    return {
      key,
      setNumber: band.setNumber,
      gameInSet: band.gameInSet,
      pointId: (unread ?? points[points.length - 1]).id,
      firstPointId: points[0].id,
    };
  };

  // A lock keeps the console from offering to move a game's points; it says
  // nothing about whether the game adds up. A row called a let or not a
  // point after the game was won is no point too many: calling it that is
  // how the cleaner answers the question. One with no winner yet still is.
  const over = new Map(
    gameOverflow(unlocked(rows), adScoring, null, startScore).map((g) => [
      gameKey(g),
      g.leftovers.filter((p) => !isNonPointEnding(p.ending)),
    ]),
  );
  const issues = scores.games.flatMap((band, i): GameIssue[] => {
    const ref = refOf(band);
    if (!ref || band.gameType !== "game") return [];
    const first = byGame.get(ref.key)![0];
    if (first.dismissed.includes(GAME_RIGHT_KEY)) return [];
    const extra = over.get(ref.key);
    if (extra && extra.length > 0) {
      const n = extra.length;
      const points = `${n} ${n === 1 ? "point" : "points"}`;
      const past = new Map(
        extra.flatMap((p) => {
          const score = scores.points.get(p.id)?.scoreBefore;
          return score?.includes("Game")
            ? [[p.id, score.replace("–", "-")] as const]
            : [];
        }),
      );
      const end = scores.points.get(extra[0].id)?.scoreBefore;
      const wonAt = byGame
        .get(ref.key)!
        .findLast(
          (p) => p.pointIndex < extra[0].pointIndex && isCountedPoint(p),
        );
      return [
        {
          ...ref,
          kind: "over",
          lookId: wonAt?.id,
          past,
          text: past.size > 0 ? `${points} past ${end}` : `${points} too many`,
          sentence: `Game ${band.gameInSet} has ${points} too many`,
        },
      ];
    }
    if (band.outcome.kind !== "unfinished") return [];
    if (band.points.p1 + band.points.p2 === 0) return [];
    // With no score entered, the match may simply stop there.
    if (i === scores.games.length - 1 && matchScore === null) return [];
    return [
      {
        ...ref,
        kind: "short",
        text: `Not finished at ${band.outcome.score}`,
        sentence: `Game ${band.gameInSet} isn’t finished`,
      },
    ];
  });
  if (issues.length > 0) return { issues, short: null, mismatch: null };

  const entered = enteredScore(null, matchScore);
  const sets = labelSetScores(rows, scores.games, startScore);
  const mismatch = scoreMismatch(sets, entered);
  if (!mismatch) return { issues, short: null, mismatch: null };
  const have = sets.find((s) => s.setNumber === mismatch.setNumber)?.games;
  const want = entered?.[mismatch.setNumber - 1];
  const gap = have && want ? (want[0] ?? 0) - have[0] : 0;
  if (!have || !want || gap === 0 || (want[1] ?? 0) - have[1] !== -gap) {
    return { issues, short: null, mismatch };
  }
  const side: LabelSide = gap > 0 ? "p1" : "p2";
  const open = rows.find((p) => p.id === openPointId);
  const openKey = open ? gameKey(open) : null;
  const theirs = scores.games.flatMap((band) => {
    if (band.setNumber !== mismatch.setNumber) return [];
    if (band.winner === null || band.winner === side) return [];
    const ref = refOf(band);
    if (!ref) return [];
    const points = byGame.get(ref.key)!;
    const read = points.filter((p) => p.checkedAt !== null).length;
    return [{ ref, left: points.length - read, untouched: read === 0 }];
  });
  // Never looked at; failing that, not looked at whole; failing that, all.
  const untouched = theirs.filter(
    (g) => g.untouched || (g.left > 0 && g.ref.key === openKey),
  );
  const partly = theirs.filter((g) => g.left > 0);
  const games = untouched.some((g) => g.untouched)
    ? untouched
    : partly.length > 0
      ? partly
      : theirs;
  return {
    issues,
    short: {
      setNumber: mismatch.setNumber,
      side,
      by: Math.abs(gap),
      games: games.map((g) => g.ref),
    },
    mismatch: null,
  };
}

/**
 * The header questions worth asking: a game that already adds up does not ask
 * for the points left over in the game before it. Moving them in would only
 * break it; the wrong winner is in that game.
 */
export function neededMoves(
  asked: ReadonlyMap<string, BandQuestion>,
  games: readonly LabelGameBand[],
): Map<string, BandQuestion> {
  const whole = new Set(
    games.filter((g) => g.outcome.kind === "decided").map((g) => gameKey(g)),
  );
  return new Map([...asked].filter(([key]) => !whole.has(key)));
}

/** The rows as if no game's start had been dragged into place. */
export function unlocked(rows: readonly LabelPoint[]): LabelPoint[] {
  return rows.map((p) =>
    p.gameStartLocked ? { ...p, gameStartLocked: false } : p,
  );
}

/** "game 3", "game 3 or 8", "game 3, 8 or 9". */
function gameList(games: readonly GameRef[]): string {
  const numbers = games.map((g) => g.gameInSet);
  const last = numbers.at(-1);
  return numbers.length === 1
    ? `game ${last}`
    : `game ${numbers.slice(0, -1).join(", ")} or ${last}`;
}

/** The bar's line: the one thing left to do, or null when all is checked. */
export function guideWords(
  points: number,
  guide: GameGuide,
  names: Record<LabelSide, string>,
): string | null {
  const { issues, short } = guide;
  const toCheck = `${points} ${points === 1 ? "point" : "points"}`;
  if (points > 0) {
    return issues.length === 0
      ? `${toCheck} to check`
      : `${toCheck}, ${issues.length} ${issues.length === 1 ? "game" : "games"} to check`;
  }
  if (issues.length === 1) return issues[0].sentence;
  if (issues.length > 1) return `${issues.length} games don’t add up`;
  if (short) {
    const who = `${names[short.side]} is ${short.by} ${short.by === 1 ? "game" : "games"} short`;
    return short.games.length > 0 && short.games.length <= 3
      ? `${who}. Check ${gameList(short.games)}`
      : who;
  }
  return null;
}
