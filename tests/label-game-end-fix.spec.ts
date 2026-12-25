import { expect, test } from "@playwright/test";

import {
  gameEndFixKey,
  gameEndFixes,
} from "@/lib/services/labels/game-end-fix";
import { slotStops } from "@/lib/services/labels/flag-nav";
import { gameServeRepeats } from "@/lib/services/labels/game-serve-order";
import {
  carriedEnds,
  courtEndSwaps,
  settledSetNumbers,
} from "@/lib/services/labels/court-end";
import {
  applyGameWrites,
  planGameServer,
} from "@/lib/services/labels/game-operations";
import { applyShotSwaps } from "@/lib/services/labels/player-swap";
import { labelScores } from "@/lib/services/labels/score";
import { labelSetScores } from "@/lib/services/labels/set-scores";
import {
  opponent,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";

// Whole games whose players are the wrong way round, given back once the set
// before them is right (game-end-fix.ts).

const NEAR = 0.5;
const FAR = 23.3;

/**
 * A match as it was played: p1 serves first from the near end, servers change
 * every game, ends after every odd one. `winners` is each set's games.
 */
function match(winners: LabelSide[][], points = 4): LabelPoint[] {
  const rows: LabelPoint[] = [];
  let server: LabelSide = "p1";
  let p1Far = false;
  let gameNumber = 0;
  winners.forEach((games, s) => {
    games.forEach((winner, g) => {
      gameNumber += 1;
      for (let k = 0; k < points; k++) {
        const id = `${s + 1}-${g + 1}-${k + 1}`;
        const y = (side: LabelSide) => (p1Far === (side === "p1") ? FAR : NEAR);
        const shot = (n: number, side: LabelSide, stroke: string) =>
          ({
            id: `${id}-${n}`,
            eventId: rows.length * 10 + n,
            videoTime: rows.length * 20 + n,
            status: "kept",
            stroke,
            hitter: side,
            contactX: 0,
            contactY: y(side),
            landingX: 0,
            landingY: null,
            result: "in",
            seed: { hitter: side },
            siteRemoval: null,
            siteRemovalRestoredAt: null,
          }) as unknown as LabelShot;
        rows.push({
          id,
          pointIndex: rows.length,
          status: "unchanged",
          setNumber: s + 1,
          gameNumber,
          gameType: "game",
          gameStartLocked: false,
          server,
          serveSide: null,
          winner,
          ending: "winner",
          endedBy: winner,
          checkedAt: null,
          seed: { server, winner, ended_by: winner },
          shots: [
            shot(1, server, "first_serve"),
            shot(2, opponent(server), "forehand"),
          ],
        } as unknown as LabelPoint);
      }
      server = opponent(server);
      if (g % 2 === 0) p1Far = !p1Far;
    });
  });
  return rows;
}

/** The game given to the other player, strokes, winner and all: the ripple. */
function flipGame(rows: LabelPoint[], setNumber: number, gameInSet: number) {
  const first = rows.find((p) => p.id === `${setNumber}-${gameInSet}-1`)!;
  const plan = planGameServer(
    rows,
    { setNumber, gameNumber: first.gameNumber! },
    opponent(first.server!),
  );
  if ("error" in plan) throw new Error(plan.error);
  return applyShotSwaps(applyGameWrites(rows, plan.writes), plan.shots);
}

const SET_ONE: LabelSide[] = ["p1", "p1", "p1", "p2", "p1", "p1", "p1"];
const SET_TWO: LabelSide[] = ["p2", "p1", "p2", "p2", "p2", "p2", "p2"];
const SCORE = [
  [6, 1],
  [1, 6],
] as const;

function run(
  points: LabelPoint[],
  over: Partial<Parameters<typeof gameEndFixes>[0]> = {},
) {
  return gameEndFixes({
    points,
    games: labelScores(points, true).games,
    finalScore: SCORE,
    matchScore: null,
    videoEndsEarly: null,
    startScore: null,
    ...over,
  });
}

function settle(points: LabelPoint[]) {
  return run(points).reduce((rows, { game, server }) => {
    const plan = planGameServer(rows, game, server, { restore: true });
    if ("error" in plan) throw new Error(plan.error);
    return applyShotSwaps(applyGameWrites(rows, plan.writes), plan.shots);
  }, points);
}

const facts = (rows: LabelPoint[]) =>
  rows.map((p) => [p.server, p.winner, p.shots.map((s) => s.hitter)]);

const right = () => match([SET_ONE, SET_TWO]);
/** Every game of set 2 but its first, the wrong way round. */
const rippled = () =>
  [2, 3, 4, 5, 6, 7].reduce((rows, g) => flipGame(rows, 2, g), right());

test("a match that is right is left as it is", () => {
  expect(run(right())).toEqual([]);
});

test("games left switched by a ripple are given back, exactly", () => {
  expect(run(rippled())).toHaveLength(6);
  expect(facts(settle(rippled()))).toEqual(facts(right()));
  expect(run(settle(rippled()))).toEqual([]);
});

test("the one game that was right is not asked about, though its set outvotes it", () => {
  const rows = rippled();
  const settledSets = settledSetNumbers(
    labelSetScores(rows, labelScores(rows, true).games, null),
    SCORE,
  );
  expect([...settledSets]).toEqual([1]);
  expect(carriedEnds(rows, { settledSets }).get(2)).toEqual({
    p1OwnsKey: false,
    firstServer: "p2",
  });
  const first = rows.find((p) => p.id === "2-1-1")!;
  const locked = rows.map((p) =>
    p.id === first.id ? { ...p, gameStartLocked: true } : p,
  );
  expect(courtEndSwaps(locked, { settledSets })).toEqual([]);
});

test("nothing until the set before makes its score", () => {
  const rows = rippled();
  expect(
    run(rows, {
      finalScore: [
        [6, 2],
        [1, 6],
      ],
    }),
  ).toEqual([]);
  expect(run(rows, { finalScore: null })).toEqual([]);
  expect(run(rows, { videoEndsEarly: true })).toEqual([]);
});

test("serves from the other end mean the games are miscounted: it stops there", () => {
  // Set 2's second game is not on the video, so every game after it counts one short.
  const rows = rippled().filter((p) => !p.id.startsWith("2-2-"));
  expect(run(rows).map((fix) => fix.game.gameNumber)).toEqual([]);
});

test("a set with a game missing is left alone, whichever game it is", () => {
  // Two games out, the serves come from the expected end again: a match that
  // is right would have its later games switched.
  for (const gone of [1, 2, 3, 4, 5, 6, 7]) {
    const rows = right().filter((p) => !p.id.startsWith(`2-${gone}-`));
    expect(run(rows), `game ${gone} missing`).toEqual([]);
  }
});

test("a winner picked by hand keeps its game", () => {
  // A fifth point in that game, so it is still won with the one given away.
  const played = match([SET_ONE, SET_TWO], 5).filter(
    (p) => !p.id.endsWith("-5") || p.id === "2-3-5",
  );
  const rows = [2, 3, 4, 5, 6, 7]
    .reduce((now, g) => flipGame(now, 2, g), played)
    .map((p) => (p.id === "2-3-2" ? { ...p, winner: opponent(p.winner!) } : p));
  expect(run(rows).map((fix) => fix.game.gameNumber)).toEqual([
    9, 11, 12, 13, 14,
  ]);
});

test("an unfinished game stops it, and the games before are still put right", () => {
  const rows = rippled().filter((p) => p.id !== "2-4-4");
  expect(run(rows).map((fix) => fix.game.gameNumber)).toEqual([9, 10]);
});

test("a point the labeller checked keeps its game", () => {
  const rows = rippled().map((p) =>
    p.id === "2-3-2" ? { ...p, checkedAt: "2026-12-23T00:00:00Z" } : p,
  );
  expect(run(rows).map((fix) => fix.game.gameNumber)).toEqual([
    9, 11, 12, 13, 14,
  ]);
});

test("a single stroke given to a player by hand keeps its game", () => {
  const rows = rippled().map((p) =>
    p.id === "2-3-2"
      ? {
          ...p,
          shots: p.shots.map((s, i) =>
            i === 1 ? { ...s, hitter: opponent(s.hitter!) } : s,
          ),
        }
      : p,
  );
  expect(run(rows).map((fix) => fix.game.gameNumber)).not.toContain(10);
});

test("ends are not carried out of a tiebreak, marked or not", () => {
  const games: LabelSide[] = Array.from({ length: 13 }, (_, i) =>
    i % 2 === 0 ? "p1" : "p2",
  );
  const settledSets = new Set([1]);
  const rows = match([games, SET_TWO]);
  expect(carriedEnds(rows, { settledSets }).size).toBe(0);
  const marked = rows.map((p) =>
    p.gameNumber === 13 ? { ...p, gameType: "tiebreak" as const } : p,
  );
  expect(carriedEnds(marked, { settledSets }).size).toBe(0);
});

test("the key names every game and its server", () => {
  const fixes = run(rippled());
  expect(gameEndFixKey(fixes)).toBe(
    "2·9:p1,2·10:p2,2·11:p1,2·12:p2,2·13:p1,2·14:p2",
  );
});

// Set 2's first two games are right and the ripple starts at the third, so
// games 2 and 3 share a server. Game 2's strokes were switched all the same.
function clash() {
  let rows = match([SET_ONE, SET_TWO]);
  for (let g = 3; g <= 7; g++) rows = flipGame(rows, 2, g);
  return rows.map((p) =>
    p.id.startsWith("2-2-")
      ? {
          ...p,
          shots: p.shots.map((s) => ({ ...s, hitter: opponent(s.hitter!) })),
        }
      : p,
  );
}

test("the same-server question takes the game before as right", () => {
  // Asked once the labeller is through game 2.
  const rows = clash().map((p) =>
    p.id.startsWith("2-2-") ? { ...p, checkedAt: "2026-12-24T00:00:00Z" } : p,
  );
  expect(gameServeRepeats(rows).map((r) => [r.gameInSet, r.expected])).toEqual([
    [3, rows.find((p) => p.id === "2-1-1")!.server],
  ]);
  const label = "Same server two games in a row";
  expect(
    slotStops(rows, true, null, null, SCORE)
      .filter((stop) => stop.label === label)
      .map((stop) => stop.pointId),
  ).toEqual(["2-3-1"]);
});

test("one pass puts the whole set right and leaves no question", () => {
  const settled = settle(clash());
  expect(run(settled)).toEqual([]);
  expect(gameServeRepeats(settled)).toEqual([]);
  expect(settled.map((p) => [p.server, p.shots[0].hitter])).toEqual(
    match([SET_ONE, SET_TWO]).map((p) => [p.server, p.shots[0].hitter]),
  );
  // Game 2 kept the analysis's winners: only its strokes had been switched.
  expect(settled.map((p) => p.winner)).toEqual(
    match([SET_ONE, SET_TWO]).map((p) => p.winner),
  );
});

test("a server the labeller picked is not switched back, nor the games after it", () => {
  const rows = rippled();
  const keep = (over: object) =>
    run(rows, over).map((fix) => fix.game.gameNumber);
  // Game 11 of the match, picked as it stands: against what is worked out.
  expect(keep({ picked: new Set(["2\u00b711"]) })).toEqual([9, 10]);
  // Picked as worked out, the rest still follow.
  const right10 = flipGame(rows, 2, 4);
  expect(
    run(right10, { picked: new Set(["2\u00b711"]) }).map(
      (fix) => fix.game.gameNumber,
    ),
  ).toEqual([9, 10, 12, 13, 14]);
});

test("a point whose players were switched by hand keeps its game", () => {
  expect(
    run(rippled(), { switched: new Set(["2-3-2"]) }).map(
      (fix) => fix.game.gameNumber,
    ),
  ).toEqual([9, 11, 12, 13, 14]);
});

test("putting strokes right leaves a winner picked by hand", () => {
  // The analysis named the strokes the wrong way round; the server is right.
  const rows = right().map((p) =>
    p.id.startsWith("2-2-")
      ? {
          ...p,
          winner: p.id === "2-2-1" ? opponent(p.winner!) : p.winner,
          shots: p.shots.map((s) => ({
            ...s,
            hitter: opponent(s.hitter!),
            seed: { ...s.seed!, hitter: opponent(s.hitter!) },
          })),
        }
      : p,
  );
  const [first] = rows.filter((p) => p.id === "2-2-1");
  const plan = planGameServer(
    rows,
    { setNumber: 2, gameNumber: first.gameNumber! },
    first.server!,
    { restore: true },
  );
  if ("error" in plan) throw new Error(plan.error);
  expect(plan.shots.length).toBeGreaterThan(0);
  expect(plan.writes.find((w) => w.id === first.id)?.winner).toBe(first.winner);
});
