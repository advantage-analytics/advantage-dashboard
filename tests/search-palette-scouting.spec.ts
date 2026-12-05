import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * A scouting match in ⌘K: film of two opponents, with no seat for the viewer.
 * The palette reads it as stored (player 1 v player 2, score unswapped), marks
 * seat one's result like any other row, and leaves both players out of the
 * Opponents group. Loads
 * the real helpers offline, with `youSeat` deciding the seat as the palette
 * does.
 */

const loader = createLoader({ markUnknown: true });

type Row = {
  player1_id: string | null;
  player2_id: string | null;
  player1_name: string;
  player2_name: string;
  score: {
    player1: number[];
    player2: number[];
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
  } | null;
  scouting?: boolean | null;
};

type Sides = {
  playerName: string;
  opponentName: string;
  score: { player1: number; player2: number }[];
  outcome: boolean | null;
  marksResult: boolean;
};

const rows = loader.load("src/components/dashboard/search/match-rows.ts") as {
  paletteMatchSides: (m: Row, isP1: boolean) => Sides;
  countOpponents: (
    rows: Row[],
    isP1Row: (m: Row) => boolean,
  ) => Map<string, number>;
};
const { youSeat } = loader.load("src/lib/data/viewer-side.ts") as {
  youSeat: (m: Row, mine: string[], roster: string[]) => "player1" | "player2";
};

const ME = "viewer";
const isP1Row = (m: Row) => youSeat(m, [ME], []) === "player1";

// The viewer stored as player 2 and losing: the row turns to their side.
const MINE: Row = {
  player1_id: "opp",
  player2_id: ME,
  player1_name: "Sam Ortiz",
  player2_name: "Dana Brooks",
  score: { player1: [6, 6], player2: [3, 4] },
  scouting: false,
};

// Scouting film: both ids null by constraint, so nobody's seat matches.
const SCOUTED: Row = {
  player1_id: null,
  player2_id: null,
  player1_name: "Riley Chen",
  player2_name: "Jordan Park",
  score: { player1: [6, 6], player2: [4, 2] },
  scouting: true,
};

const games = (sides: Sides) => sides.score.map((s) => [s.player1, s.player2]);

test("a scouting match reads player 1 v player 2 as stored, with seat one's mark", () => {
  const sides = rows.paletteMatchSides(SCOUTED, isP1Row(SCOUTED));
  expect(sides.playerName).toBe("Riley Chen");
  expect(sides.opponentName).toBe("Jordan Park");
  expect(games(sides)).toEqual([
    [6, 4],
    [6, 2],
  ]);
  expect(sides.outcome).toBe(true);
  expect(sides.marksResult).toBe(true);

  const lost = rows.paletteMatchSides(
    { ...SCOUTED, score: { player1: [2, 3], player2: [6, 6] } },
    isP1Row(SCOUTED),
  );
  expect(lost.outcome).toBe(false);
});

test("the viewer's own match still turns to their side and marks the result", () => {
  const sides = rows.paletteMatchSides(MINE, isP1Row(MINE));
  expect(sides.playerName).toBe("Dana Brooks");
  expect(sides.opponentName).toBe("Sam Ortiz");
  expect(games(sides)).toEqual([
    [3, 6],
    [4, 6],
  ]);
  expect(sides.outcome).toBe(false);
  expect(sides.marksResult).toBe(true);
});

test("an unscored match marks nothing", () => {
  const sides = rows.paletteMatchSides({ ...MINE, score: null }, false);
  expect(sides.marksResult).toBe(false);
});

test("scouted players never count as opponents", () => {
  const counts = rows.countOpponents([MINE, SCOUTED, MINE], isP1Row);
  expect([...counts.entries()]).toEqual([["Sam Ortiz", 2]]);
});
