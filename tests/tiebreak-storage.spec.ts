import { expect, test } from "@playwright/test";

import {
  setAllowsTiebreak,
  storableTiebreaks,
  tiebreakOf,
  tiebreakWinner,
} from "@/lib/ui/score-format";

/**
 * T30: how a tiebreak is stored and counted. Writers store each player's own
 * points in their own slot, through `storableTiebreaks`; readers read the
 * loser's slot (`tiebreakOf`, unchanged) and count by the set's shape
 * (`tiebreakWinner`), so rows of either older shape still read right.
 */

test.describe("setAllowsTiebreak", () => {
  test("7-6, a 1-0 match tiebreak and a 9-8 pro set can carry one", () => {
    expect(setAllowsTiebreak(7, 6)).toBe(true);
    expect(setAllowsTiebreak(6, 7)).toBe(true);
    expect(setAllowsTiebreak(1, 0)).toBe(true);
    expect(setAllowsTiebreak(9, 8)).toBe(true);
  });

  test("a part-played or two-game-margin set cannot", () => {
    expect(setAllowsTiebreak(5, 4)).toBe(false);
    expect(setAllowsTiebreak(6, 5)).toBe(false);
    expect(setAllowsTiebreak(6, 4)).toBe(false);
    expect(setAllowsTiebreak(7, 5)).toBe(false);
    expect(setAllowsTiebreak(3, 3)).toBe(false);
  });
});

test.describe("storableTiebreaks", () => {
  test("drops SwingVision's 0/0 zero-fill on sets without a tiebreak", () => {
    expect(storableTiebreaks([6, 6], [3, 4], [0, 0], [0, 0])).toEqual({
      player1: [null, null],
      player2: [null, null],
    });
  });

  test("keeps a real tiebreak as each player's own points", () => {
    expect(storableTiebreaks([6, 7], [4, 6], [0, 7], [0, 3])).toEqual({
      player1: [null, 7],
      player2: [null, 3],
    });
  });

  test("drops 0/0 even on a 7-6 set: no tiebreak ends nil-all", () => {
    expect(storableTiebreaks([7], [6], [0], [0])).toEqual({
      player1: [null],
      player2: [null],
    });
  });

  test("drops a tiebreak typed onto a set abandoned at 5-4", () => {
    expect(storableTiebreaks([5], [4], [null], [3])).toEqual({
      player1: [null],
      player2: [null],
    });
  });
});

test.describe("tiebreakWinner · counted by shape, not by slot", () => {
  test("own-points shape credits the set winner", () => {
    const set = {
      player1: 6,
      player2: 7,
      player1Tiebreak: 5,
      player2Tiebreak: 7,
    };
    expect(tiebreakWinner(set)).toBe("player2");
    expect(tiebreakOf(set)).toBe(5);
  });

  test("loser-only shape (winner's slot null) still credits the set winner", () => {
    // The old schedule form's shape: comparing slots credited the loser.
    const set = {
      player1: 7,
      player2: 6,
      player1Tiebreak: null,
      player2Tiebreak: 4,
    };
    expect(tiebreakWinner(set)).toBe("player1");
  });

  test("a two-game-margin set with stored points is not a tiebreak", () => {
    const set = {
      player1: 6,
      player2: 4,
      player1Tiebreak: 7,
      player2Tiebreak: 3,
    };
    expect(tiebreakWinner(set)).toBeNull();
  });
});
