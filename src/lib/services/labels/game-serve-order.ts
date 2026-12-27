/**
 * Servers that do not alternate: two games in a row of one set served by the
 * same player. "In a row" is row order (`point_index`), as the rail draws the
 * games: a game number is a key, not an order — a game the labeller started
 * (game-shift.ts `planGameSplit`) takes the session's highest number plus one,
 * wherever it sits. A game missing between them is no repeat: an even, upward
 * gap in their numbers that no other game of the set fills (off the video,
 * or deleted) — and that no live point was seeded in: a game whose points
 * the labeller moved into the games beside it (two games made one) was on
 * the video, and the games around it must still alternate. Ordinary games only — a tiebreak keeps its own one-then-two
 * order (tiebreak-serve.ts) — and only within a set: who serves a set's first
 * game hangs on the set before it, a tiebreak or a break off the video. The
 * points a tiebreak fold would take are left out too (`skipPointIds`,
 * `foldedPointIds`): the vendor cuts a tiebreak into "games" as the serve
 * changes hands, so its pieces repeat servers by nature, and the fold is
 * their fix.
 *
 * The games are read in the order they were played: the earlier one's server
 * stands, and the later one is flagged. Its strokes are no argument, since they
 * switch along with a wrong server (2026-12-23: a question asked of the right
 * game moved the clash one game down at every answer). The fix is the game's
 * server operation with the other player (`planGameServer`), the same as
 * picking them in the game band: it rewrites every `server` and switches the
 * players on each point whose serve contradicts the new one.
 *
 * One answer carries on down the set (`run`): a wrong server ripples, so the
 * game after the one put right now clashes with it in turn. Each such game is
 * given the other player too, until one alternates by itself. It stops at a
 * tiebreak, at a game missing from the video, and at a game with a checked
 * point, which is asked about on its own.
 *
 * The analysis's own rows are read `byStrokes` instead, before anyone has
 * changed them: there the flagged game is the one whose serving strokes
 * (player-swap.ts `servingShot`) argue more against its stored server, level
 * the later. A repeat is `autofix` when the strokes settle it on their own
 * (`AUTOFIX_MIN_SERVES`): at least two of the flagged game's serves, and at
 * least half its points, are the other player's, none is the stored server's,
 * and the game beside it has a serve by its own server and none against. The
 * fix then only puts `server` right and switches nobody. The seed applies
 * those when a session is set up (seed.ts `fixSettledServeRepeats`). After
 * that the console settles a repeat itself once the labeller has worked on the
 * game before it (`serveRepeatToSettle`); a server they picked in the band, or
 * put back with ⌘Z, stands and is asked about.
 *
 * Pure: the rail draws the slot, the console runs the fix.
 */

import {
  MAX_SERVER_GAMES,
  gameFirstServer,
  gameTypeOf,
  planGameServer,
  type GameServerPoint,
} from "./game-operations";
import type { LabelGame } from "./operations";
import { servingShot } from "./player-swap";
import { gameKey, type LabelGameBand } from "./score";
import { opponent, type LabelPoint, type LabelSide } from "./session";
import type { TiebreakFold } from "./tiebreak-fold";

export interface GameServeRepeat {
  /** The game to give to the other player. */
  game: LabelGame;
  /** The game's place in its set, counting the set's games on the rows. */
  gameInSet: number;
  /** The neighbour it repeats: the game before it, or after it. */
  other: { game: LabelGame; gameInSet: number };
  /** Who the rows have serving both. */
  server: LabelSide;
  /** Who should serve `game`: the other player. */
  expected: LabelSide;
  /** The game's first live point — where the rail draws the slot. */
  pointId: string;
  /** As the rail numbers that point: `pointIndex + 1`. */
  pointNumber: number;
  /** `game`, then the games after it the same answer switches, in order. */
  run: { game: LabelGame; server: LabelSide }[];
  /** How many points switch players when the whole `run` is written. */
  switched: number;
  /**
   * The labeller has worked on the game before (`workedOn`), so its server is
   * known and the flagged game follows from it.
   */
  reached: boolean;
  /** The strokes settle it and nobody switches: the console fixes it itself. */
  autofix: boolean;
}

interface SetGame {
  game: LabelGame;
  gameInSet: number;
  live: RepeatPoint[];
  server: LabelSide | null;
  ordinary: boolean;
}

type RepeatPoint = GameServerPoint &
  Partial<Pick<LabelPoint, "checkedAt" | "gameStartLocked">>;

/**
 * The games the video held as it was seeded, wherever their points sit now: a
 * number the labeller emptied by moving its points into the games beside it is
 * no game missing from the video.
 */
function seededGameNumbers(points: readonly RepeatPoint[]): Set<number> {
  const seeded = new Set<number>();
  for (const point of points) {
    if (point.status === "deleted") continue;
    const number = point.seed?.game_number;
    if (typeof number === "number") seeded.add(number);
  }
  return seeded;
}

/** Every repeat on the rows, in point order. */
export function gameServeRepeats(
  points: readonly RepeatPoint[],
  /** A game with any of these points is not compared (`foldedPointIds`). */
  skipPointIds: ReadonlySet<string> = NO_POINT_IDS,
  /** The setup's own fixes: blame the game its serving strokes argue against. */
  { byStrokes = false }: { byStrokes?: boolean } = {},
): GameServeRepeat[] {
  const sets = new Map<number, Map<number, RepeatPoint[]>>();
  for (const point of [...points].sort((a, b) => a.pointIndex - b.pointIndex)) {
    if (point.status === "deleted") continue;
    if (point.setNumber === null || point.gameNumber === null) continue;
    const games = sets.get(point.setNumber) ?? new Map();
    sets.set(point.setNumber, games);
    const rows = games.get(point.gameNumber);
    if (rows) rows.push(point);
    else games.set(point.gameNumber, [point]);
  }

  const seeded = seededGameNumbers(points);

  const repeats: GameServeRepeat[] = [];
  for (const [setNumber, byNumber] of sets) {
    // In row order: the points went in by `point_index`, so each game's
    // first row is its place.
    const games: SetGame[] = [...byNumber.entries()].map(
      ([gameNumber, live], i) => ({
        game: { setNumber, gameNumber },
        gameInSet: i + 1,
        live,
        server: gameFirstServer(live),
        ordinary: gameTypeOf(live) === "game",
      }),
    );
    const numbers = new Set([...byNumber.keys(), ...seeded]);
    // A game flagged as the later of one pair is not flagged again as the
    // earlier of the next: its fix changes both pairs.
    const flagged = new Set<string>();
    // Whether two games side by side must have different servers. A game
    // missing between them (off the video, or deleted) keeps the turn: games
    // an even number apart have the same server. Only a gap no game of the set
    // fills is a missing game — a started game's number is past every other.
    const compared = (before: SetGame, after: SetGame) =>
      before.ordinary &&
      after.ordinary &&
      !before.live.some((p) => skipPointIds.has(p.id)) &&
      !after.live.some((p) => skipPointIds.has(p.id)) &&
      !missingBetween(before.game.gameNumber, after.game.gameNumber, numbers);
    for (let i = 1; i < games.length; i++) {
      const before = games[i - 1];
      const after = games[i];
      if (before.server === null || before.server !== after.server) continue;
      if (!compared(before, after)) continue;
      if (flagged.has(gameKey(before.game))) continue;
      const beforeWrong =
        byStrokes && againstServer(before) > againstServer(after);
      const [wrong, right] = beforeWrong ? [before, after] : [after, before];
      flagged.add(gameKey(wrong.game));
      const expected = opponent(before.server);
      const run = [{ game: wrong.game, server: expected }];
      for (
        let j = i + 1;
        wrong === after && j < games.length && run.length < MAX_SERVER_GAMES;
        j++
      ) {
        const last = run[run.length - 1].server;
        if (games[j].server !== last || !compared(games[j - 1], games[j]))
          break;
        if (games[j].live.some((p) => p.checkedAt)) break;
        run.push({ game: games[j].game, server: opponent(last) });
      }
      const switches = run.map((one) => {
        const plan = planGameServer(points, one.game, one.server);
        return "error" in plan
          ? 0
          : plan.writes.filter((write) => "winner" in write).length;
      });
      repeats.push({
        game: wrong.game,
        gameInSet: wrong.gameInSet,
        other: { game: right.game, gameInSet: right.gameInSet },
        server: before.server,
        expected,
        pointId: wrong.live[0].id,
        pointNumber: wrong.live[0].pointIndex + 1,
        run,
        switched: switches.reduce((sum, n) => sum + n, 0),
        reached: workedOn(before),
        autofix: switches[0] === 0 && settles(wrong, right),
      });
    }
  }
  return repeats.sort((a, b) => a.pointNumber - b.pointNumber);
}

/**
 * Whether the labeller has settled where the game starts and ends: every
 * point of it checked, its start locked, or points moved into it.
 */
function workedOn({ game, live }: SetGame): boolean {
  if (live[0].gameStartLocked) return true;
  if (live.every((point) => point.checkedAt)) return true;
  return live.some(
    ({ seed }) =>
      typeof seed?.game_number === "number" &&
      (seed.game_number !== game.gameNumber ||
        (seed.set_number ?? game.setNumber) !== game.setNumber),
  );
}

/**
 * The repeats to ask about: those the labeller has worked their way to. The
 * analysis often cuts one game in two, and then the game after it looks served
 * by the wrong player until the two are joined. A server they picked
 * themselves (`picked`, by `gameKey`) is asked about at once, on either game
 * of the pair: they have just said who serves, and it clashes.
 */
export function askedServeRepeats(
  repeats: readonly GameServeRepeat[],
  picked: ReadonlySet<string> = NO_POINT_IDS,
): GameServeRepeat[] {
  return repeats.filter(
    (repeat) =>
      repeat.reached ||
      picked.has(gameKey(repeat.game)) ||
      picked.has(gameKey(repeat.other.game)),
  );
}

/** The games whose points finish them, by `gameKey`. */
export function decidedGames(
  games: readonly LabelGameBand[],
): ReadonlySet<string> {
  return new Set(
    games.filter((band) => band.outcome.kind === "decided").map(gameKey),
  );
}

/**
 * The repeat the console puts right itself, from the game before: servers
 * take turns, so once that game stands the one after is the other player's.
 * Never a game with a checked point, nor one whose server the labeller picked
 * (`picked`, by `gameKey`); those are asked about. The games after a picked
 * one follow from it. And only from a game its points finish (`decided`): one
 * the analysis cut in two has its server in both halves, rightly, and to
 * follow from the first would switch every correct game after it.
 *
 * Replayed over 64 finished sessions (2026-12-24), a repeat was the later
 * game's mistake 50 times in 59 once the labeller had finished the game
 * before, against 15 in 97 on the analysis's own rows.
 */
export function serveRepeatToSettle(
  repeats: readonly GameServeRepeat[],
  points: readonly RepeatPoint[],
  decided: ReadonlySet<string>,
  picked: ReadonlySet<string> = NO_POINT_IDS,
): GameServeRepeat | null {
  const repeat =
    repeats.find(
      (repeat) =>
        (repeat.reached || picked.has(gameKey(repeat.other.game))) &&
        decided.has(gameKey(repeat.other.game)) &&
        !picked.has(gameKey(repeat.game)) &&
        !points.some(
          (point) =>
            point.status !== "deleted" &&
            point.checkedAt &&
            gameKey(point) === gameKey(repeat.game),
        ),
    ) ?? null;
  if (!repeat) return null;
  const stop = repeat.run.findIndex((one) => picked.has(gameKey(one.game)));
  return stop === -1 ? repeat : { ...repeat, run: repeat.run.slice(0, stop) };
}

/**
 * What identifies a repeat the console settled, so it never runs one twice:
 * the games it switches, and the points of the game they follow from, since
 * moving that game's boundary makes it a new question.
 */
export function serveRepeatKey(
  repeat: GameServeRepeat,
  points: readonly RepeatPoint[],
): string {
  const other = points
    .filter(
      (p) =>
        p.status !== "deleted" && gameKey(p) === gameKey(repeat.other.game),
    )
    .map((p) => p.id);
  const run = repeat.run.map((one) => `${gameKey(one.game)}:${one.server}`);
  return `${run.join(",")}|${gameKey(repeat.other.game)}:${repeat.server}:${other.join(",")}`;
}

/**
 * The games a server picked in the band switches, in order: that game, then
 * every one after it that alternated with the game before and would now
 * repeat its server. Unlike `gameServeRepeats` it carries on into the next
 * set: the games keep the turns they had, so nothing is said about who starts
 * a set. It stops where that no longer holds: at a tiebreak, at games missing
 * from the video, at a game with a checked point, and at one whose server the
 * labeller picked (`picked`, by `gameKey`).
 */
export function pickedServerRun(
  points: readonly RepeatPoint[],
  game: LabelGame,
  server: LabelSide,
  {
    picked = NO_POINT_IDS,
    skipPointIds = NO_POINT_IDS,
  }: {
    picked?: ReadonlySet<string>;
    skipPointIds?: ReadonlySet<string>;
  } = {},
): { game: LabelGame; server: LabelSide }[] {
  const games = new Map<string, RepeatPoint[]>();
  const numbers = seededGameNumbers(points);
  for (const point of [...points].sort((a, b) => a.pointIndex - b.pointIndex)) {
    if (point.status === "deleted") continue;
    if (point.setNumber === null || point.gameNumber === null) continue;
    numbers.add(point.gameNumber);
    const key = gameKey(point);
    const rows = games.get(key);
    if (rows) rows.push(point);
    else games.set(key, [point]);
  }
  const run = [{ game, server }];
  const order = [...games.values()];
  const at = order.findIndex((live) => gameKey(live[0]) === gameKey(game));
  const follows = (live: readonly RepeatPoint[]) =>
    gameTypeOf(live) === "game" && !live.some((p) => skipPointIds.has(p.id));
  if (at === -1 || !follows(order[at])) return run;
  for (
    let i = at + 1;
    i < order.length && run.length < MAX_SERVER_GAMES;
    i += 1
  ) {
    const [before, live] = [order[i - 1][0], order[i]];
    const [first] = live;
    const last = run[run.length - 1].server;
    if (!follows(live) || gameFirstServer(live) !== last) break;
    if (picked.has(gameKey(first)) || live.some((p) => p.checkedAt)) break;
    const sets = first.setNumber! - before.setNumber!;
    if (sets !== 0 && sets !== 1) break;
    if (missingBetween(before.gameNumber!, first.gameNumber!, numbers)) break;
    run.push({
      game: { setNumber: first.setNumber!, gameNumber: first.gameNumber! },
      server: opponent(last),
    });
  }
  return run;
}

const NO_POINT_IDS: ReadonlySet<string> = new Set();

/**
 * Whether games `from` and `to`, side by side in row order, have an even
 * number of games missing between them: an upward gap of their numbers that
 * none of the set's own numbers fills.
 */
function missingBetween(
  from: number,
  to: number,
  numbers: ReadonlySet<number>,
): boolean {
  const gap = to - from;
  if (gap <= 0 || gap % 2 !== 0) return false;
  for (let n = from + 1; n < to; n++) if (numbers.has(n)) return false;
  return true;
}

/** Every point the tiebreak folds take (tiebreak-fold.ts `tiebreakFolds`). */
export function foldedPointIds(
  folds: readonly Pick<TiebreakFold, "pointIds">[],
): ReadonlySet<string> {
  return new Set(folds.flatMap((fold) => fold.pointIds));
}

/** How many of the game's serving strokes name the other player as server. */
function againstServer(game: SetGame): number {
  return game.live.filter((point) => {
    const hitter = servingShot(point.shots)?.hitter ?? null;
    return hitter !== null && hitter !== game.server;
  }).length;
}

/** The fewest serves by the other player that settle a repeat on their own. */
export const AUTOFIX_MIN_SERVES = 2;

/**
 * Whether the strokes alone say `wrong`'s stored server is the mistake: most
 * of its points, and at least `AUTOFIX_MIN_SERVES`, served by the other
 * player and none by the stored one; and `right` served by its own server
 * with nothing against it.
 */
function settles(wrong: SetGame, right: SetGame): boolean {
  const against = againstServer(wrong);
  return (
    against >= AUTOFIX_MIN_SERVES &&
    against * 2 >= wrong.live.length &&
    servedBy(wrong, wrong.server) === 0 &&
    servedBy(right, right.server) > 0 &&
    againstServer(right) === 0
  );
}

/** How many of the game's serving strokes are `side`'s. */
function servedBy(game: SetGame, side: LabelSide | null): number {
  return game.live.filter(
    (point) => (servingShot(point.shots)?.hitter ?? null) === side,
  ).length;
}

/** Each repeat, keyed by its game's first live point — where the rail draws it. */
export function gameServeRepeatBeforePoints(
  repeats: readonly GameServeRepeat[],
): ReadonlyMap<string, GameServeRepeat> {
  return new Map(repeats.map((repeat) => [repeat.pointId, repeat]));
}

/**
 * "Lee serves games 3 and 4" — the slot's reason, and which games the answer
 * switches when it carries on: "Lee serves games 3 and 4. Switches games 4–9".
 */
export function gameServeRepeatReason(
  repeat: GameServeRepeat,
  names: Record<LabelSide, string>,
): string {
  const [a, b] = [repeat.gameInSet, repeat.other.gameInSet].sort(
    (x, y) => x - y,
  );
  const reason = `${names[repeat.server]} serves games ${a} and ${b}`;
  const more = repeat.run.length - 1;
  return more === 0
    ? reason
    : `${reason}. Switches games ${repeat.gameInSet}–${repeat.gameInSet + more}`;
}
