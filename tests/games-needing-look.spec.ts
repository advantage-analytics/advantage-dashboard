import { expect, test } from "@playwright/test";

import {
  gamesNeedingLook,
  type GamePoint,
} from "@/lib/data/games-needing-look";

/** One game in set `s`, game `g`, from a string of winners: "1" player1, "2" player2, "?" unknown. */
function game(s: number, g: number, winners: string): GamePoint[] {
  return [...winners].map((c) => ({
    setNumber: s,
    gameNumber: g,
    wonByPlayer1: c === "?" ? null : c === "1",
  }));
}

const held = (s: number, g: number) => game(s, g, "1111");

test.describe("gamesNeedingLook", () => {
  test("a clean match counts nothing", () => {
    const points = [held(1, 1), game(1, 2, "2222"), held(1, 3)].flat();
    expect(gamesNeedingLook(points, { adScoring: true, enteredSets: [] })).toBe(
      0,
    );
  });

  test("a game that runs past its winning point is flagged", () => {
    // Player1 wins 4-0 on the 4th point, then two more points follow.
    const points = [held(1, 1), game(1, 2, "111122"), held(1, 3)].flat();
    expect(gamesNeedingLook(points, { adScoring: true, enteredSets: [] })).toBe(
      1,
    );
  });

  test("a game that never finishes is flagged, except at the film's edge", () => {
    const middle = [held(1, 1), game(1, 2, "1122"), held(1, 3)].flat();
    expect(gamesNeedingLook(middle, { adScoring: true, enteredSets: [] })).toBe(
      1,
    );
    const edges = [game(1, 1, "12"), held(1, 2), game(1, 3, "11")].flat();
    expect(gamesNeedingLook(edges, { adScoring: true, enteredSets: [] })).toBe(
      0,
    );
  });

  test("a point with no winner flags its game", () => {
    const points = [held(1, 1), game(1, 2, "11?11"), held(1, 3)].flat();
    expect(gamesNeedingLook(points, { adScoring: true, enteredSets: [] })).toBe(
      1,
    );
  });

  test("with the format unknown, deuce games and no-ad games both add up", () => {
    const deuce = [held(1, 1), game(1, 2, "1212121211"), held(1, 3)].flat();
    expect(gamesNeedingLook(deuce, { adScoring: null, enteredSets: [] })).toBe(
      0,
    );
    // No-ad: 3-3, then the deciding point.
    const noAd = [held(1, 1), game(1, 2, "1212122"), held(1, 3)].flat();
    expect(gamesNeedingLook(noAd, { adScoring: null, enteredSets: [] })).toBe(
      0,
    );
    expect(gamesNeedingLook(noAd, { adScoring: true, enteredSets: [] })).toBe(
      1,
    );
  });

  test("a tiebreak plays to 7 by two", () => {
    const points = game(1, 13, "11111121");
    const before = Array.from({ length: 12 }, (_, i) => held(1, i + 1)).flat();
    expect(
      gamesNeedingLook([...before, ...points], {
        adScoring: true,
        enteredSets: [],
      }),
    ).toBe(0);
  });

  test("every game missing from the entered score counts once", () => {
    // Entered 6-1 6-2 = 15 games; the points hold 11.
    const points = Array.from({ length: 11 }, (_, i) =>
      held(i < 7 ? 1 : 2, i < 7 ? i + 1 : i - 6),
    ).flat();
    expect(
      gamesNeedingLook(points, {
        adScoring: true,
        enteredSets: [
          { player1: 6, player2: 1 },
          { player1: 6, player2: 2 },
        ],
      }),
    ).toBe(4);
  });

  test("no points, no flags", () => {
    expect(gamesNeedingLook([], { adScoring: null, enteredSets: [] })).toBe(0);
  });
});
