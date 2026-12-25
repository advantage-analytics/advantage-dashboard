/**
 * Whole games whose players are the wrong way round, put right by the console
 * itself from where the players stand.
 *
 * A game boundary moved early in a match can ripple down it: every later game
 * takes the other server and its players switch with it (game-shift.ts). When
 * the boundary is then put right, those games stay switched. A real match
 * (2026-12-22) lost eleven games of its third set that way: the analysis had
 * them right, and the labeller was asked about the one game that still was.
 *
 * Once the set before makes its entered score, everything about the next set
 * follows: which end each player starts at and who serves first
 * (court-end.ts `carriedEnds`), then a change of end after every odd game and
 * a change of server after every game. So each game has one server and one end
 * they serve from. The check needs no names: the serves of the game must come
 * from that end. If they do not, the count of games is off and the rule stops
 * there. If they do, and the rows name the other player, the game is given to
 * its server and each point served by the wrong name switches players
 * (game-operations.ts `planGameServer`).
 *
 * Left alone: a set with more or fewer games than its entered score, a
 * tiebreak, a game that is not decided yet and every game after it, and a game
 * where a point to switch was checked, had its winner picked, or had its
 * players or single strokes switched by hand. A game whose server the labeller
 * picked is theirs, and where it is not the one worked out here, so is every
 * later game of its set. Positions are never moved. Pure.
 */

import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";
import {
  NET_DEAD_ZONE_M,
  carriedEnds,
  settledSetNumbers,
  trustedLockedGames,
} from "./court-end";
import { gameServer, type LabelGame } from "./operations";
import { liveSwapShots, servingShot } from "./player-swap";
import { gameKey, type LabelGameBand } from "./score";
import {
  opponent,
  type LabelPoint,
  type LabelSide,
  type LabelStartScore,
  type MatchScore,
} from "./session";
import { enteredScore, labelSetScores } from "./set-scores";

export interface GameEndFix {
  game: LabelGame;
  server: LabelSide;
}

/** A game whose server the court settles, whatever its rows say. */
export interface SettledGameServer {
  game: LabelGame;
  server: LabelSide;
  live: readonly LabelPoint[];
}

/** One serve in this many may be placed at the wrong end and the game still read. */
const STRAY_SERVES = 5;

/**
 * Each game whose server follows from the set before it and from the end its
 * serves are hit from, in order; the set stops at the first that does not.
 */
export function settledGameServers(
  points: readonly LabelPoint[],
  games: readonly LabelGameBand[],
  entered: readonly (readonly number[])[] | null,
  startScore: LabelStartScore | null,
): SettledGameServer[] {
  if (entered === null) return [];
  const settledSets = settledSetNumbers(
    labelSetScores(points, games, startScore),
    entered,
  );
  const trusted = trustedLockedGames(games, settledSets);
  const ends = carriedEnds(points, { settledSets, startScore });

  const settled: SettledGameServer[] = [];
  for (const [setNumber, { p1OwnsKey, firstServer }] of ends) {
    if (firstServer === null) continue;
    const bands = games.filter((band) => band.setNumber === setNumber);
    // A game missing from the rows, or one cut in two, puts every game after
    // it a turn out, and two games out the serves come from the expected end
    // again: only a set with all its games says whose turn it is.
    const [a = 0, b = 0] = entered[setNumber - 1] ?? [];
    if (bands.length !== a + b) continue;
    for (const [i, band] of bands.entries()) {
      if (!trusted.has(gameKey(band)) || band.outcome.kind !== "decided") break;
      const live = points.filter(
        (point) =>
          point.status !== "deleted" &&
          point.setNumber === setNumber &&
          point.gameNumber === band.gameNumber,
      );
      if (live.some((point) => point.gameType !== "game")) break;
      const server = i % 2 === 0 ? firstServer : opponent(firstServer);
      const p1Far = p1OwnsKey !== (Math.floor((i + 1) / 2) % 2 === 1);
      if (!servesFrom(live, p1Far === (server === "p1"))) break;
      settled.push({
        game: { setNumber, gameNumber: band.gameNumber },
        server,
        live,
      });
    }
  }
  return settled;
}

/** Every game to give to its other player, in point order. */
export function gameEndFixes(input: {
  points: readonly LabelPoint[];
  /** `labelScores(points, adScoring, startScore).games`. */
  games: readonly LabelGameBand[];
  finalScore: readonly (readonly number[])[] | null;
  matchScore: MatchScore | null;
  videoEndsEarly: boolean | null;
  startScore: LabelStartScore | null;
  /** Games whose server the labeller picked, by `gameKey`. */
  picked?: ReadonlySet<string>;
  /** Points whose players the labeller switched by hand. */
  switched?: ReadonlySet<string>;
}): GameEndFix[] {
  if (input.videoEndsEarly === true) return [];
  // A picked server that is not the one worked out here says the working out
  // is wrong for the rest of its set too.
  const overruled = new Set<number>();
  return settledGameServers(
    input.points,
    input.games,
    enteredScore(input.finalScore, input.matchScore),
    input.startScore,
  ).flatMap(({ game, server, live }) => {
    if (overruled.has(game.setNumber)) return [];
    if (input.picked?.has(gameKey(game))) {
      if (gameServer(live) !== server) overruled.add(game.setNumber);
      return [];
    }
    const wrong = live.filter(
      (point) => servingShot(point.shots)?.hitter === opponent(server),
    );
    return wrong.length === 0 ||
      wrong.some(
        (point) => input.switched?.has(point.id) || labellersOwn(point, server),
      )
      ? []
      : [{ game, server }];
  });
}

/** Whether the game's serves are hit from the far end, or from the near one. */
function servesFrom(live: readonly LabelPoint[], far: boolean): boolean {
  let there = 0;
  let across = 0;
  for (const point of live) {
    const y = servingShot(point.shots)?.contactY ?? null;
    if (y === null || Math.abs(y - BASELINE_M) <= NET_DEAD_ZONE_M) continue;
    if (y > BASELINE_M === far) there += 1;
    else across += 1;
  }
  return there > 0 && across * STRAY_SERVES <= there + across;
}

/**
 * Whether the point's players are the labeller's word: they checked it, or
 * some of its strokes are off the analysis's hitter and some are not. All of
 * them off it is a whole point switched, which this gives back. A switch takes
 * the winner with the strokes, so a winner that did not go with them was
 * picked by hand; on a point that has its server already the winner is kept
 * (`planGameServer`'s `restore`), so there it does not matter.
 */
function labellersOwn(point: LabelPoint, server: LabelSide): boolean {
  if (point.checkedAt !== null) return true;
  const seeded = liveSwapShots(point.shots).filter(
    (shot) => shot.hitter !== null && shot.seed !== null,
  );
  const off = seeded.filter((shot) => shot.hitter !== shot.seed?.hitter).length;
  if (off > 0 && off < seeded.length) return true;
  if (point.server === server || point.winner === null) return false;
  const seedWinner = point.seed?.winner ?? null;
  if (seedWinner === null) return true;
  return point.winner !== (off > 0 ? opponent(seedWinner) : seedWinner);
}

/** What identifies the fixes, so the console never runs the same ones twice. */
export function gameEndFixKey(fixes: readonly GameEndFix[]): string {
  return fixes.map((fix) => `${gameKey(fix.game)}:${fix.server}`).join(",");
}
