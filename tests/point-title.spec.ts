import { expect, test } from "@playwright/test";

import {
  finishedMatchWinner,
  pointTitle,
} from "../src/components/dashboard/matches/match-detail/point-title";

/**
 * The Performance tracker's readout title. The set and match point flags do
 * not say who held the point, so a saved one must never read as won.
 */

const point = (over = {}) => ({
  setNumber: 1,
  pointScore: "40-30",
  wonByPlayer1: true,
  serverIsPlayer1: true,
  isBreakPoint: false,
  isSetPoint: false,
  isMatchPoint: false,
  ...over,
});
const SET = { isSetPoint: true };
const MATCH = { isSetPoint: true, isMatchPoint: true };

test("a set point is won only when the set ends on it", () => {
  const next = point({ setNumber: 2 });
  expect(pointTitle([point(SET), next], 0, "Reid", false, "player1")).toBe(
    "Reid won set point",
  );
  expect(pointTitle([point(SET), point()], 0, "Cole", false, "player1")).toBe(
    "Cole saved set point",
  );
});

test("a match point is won only as the match's last point", () => {
  expect(pointTitle([point(MATCH)], 0, "Reid", false, "player1")).toBe(
    "Reid won match point",
  );
  expect(pointTitle([point(MATCH), point()], 0, "Cole", false, "player1")).toBe(
    "Cole saved match point",
  );
});

test("the data's last point claims a match point only for the match's winner", () => {
  const last = [point(MATCH)];
  // The video stopped on a saved match point, or the score cannot say.
  for (const winner of ["player2", null] as const) {
    expect(pointTitle(last, 0, "Cole", false, winner)).toBe(
      "Cole won the point",
    );
  }
  expect(pointTitle([point(SET)], 0, "Cole", false, "player1")).toBe(
    "Cole won the point",
  );
});

test("a guessed winner or a stuck score claims nothing more", () => {
  for (const doubt of [{ winnerGuessed: true }, { scoreFrozen: true }]) {
    const p = point({ ...MATCH, isBreakPoint: true, ...doubt });
    expect(pointTitle([p], 0, "Reid", true, "player1")).toBe("Break of serve");
    expect(pointTitle([p, point()], 0, "Reid", false, "player1")).toBe(
      "Reid won the point",
    );
  }
});

test("a deuce point the set went on from claims neither", () => {
  for (const pointScore of ["40-40", "AD-40", "40-A"]) {
    expect(
      pointTitle(
        [point({ ...SET, pointScore }), point()],
        0,
        "Reid",
        false,
        "player1",
      ),
    ).toBe("Reid won the point");
  }
});

test("a break point the server won was saved", () => {
  const bp = { isBreakPoint: true };
  expect(pointTitle([point(bp)], 0, "Reid", false, "player1")).toBe(
    "Reid saved break point",
  );
  expect(
    pointTitle(
      [point({ ...bp, wonByPlayer1: false })],
      0,
      "Cole",
      false,
      "player1",
    ),
  ).toBe("Cole won the point");
});

test("a break of serve outranks the flags", () => {
  expect(pointTitle([point(MATCH)], 0, "Cole", true, "player1")).toBe(
    "Cole broke serve",
  );
});

test("only a match played to its end has a winner", () => {
  const sets = [
    { player1: 6, player2: 3 },
    { player1: 7, player2: 5 },
  ];
  expect(finishedMatchWinner({ score: { sets } })).toBe("player1");
  expect(finishedMatchWinner({ score: { sets: [] } })).toBe(null);
  for (const matchContext of ["Retired", "Unfinished"]) {
    expect(finishedMatchWinner({ matchContext, score: { sets } })).toBe(null);
  }
});
