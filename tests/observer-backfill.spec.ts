import { expect, test } from "@playwright/test";
import {
  bestInsights,
  blankNames,
  missingSeats,
  type Insights,
} from "../scripts/lib/observer-backfill";

/** `scripts/backfill-observer-summaries.ts`: what it picks, and what it keeps. */

const seat = (summary: string | null, observer_summary?: string) => ({
  summary,
  observer_summary,
});
const BEFORE: Insights = { player1: seat("You a."), player2: seat("You b.") };
const FULL: Insights = {
  player1: seat("You c.", "[PLAYER] c."),
  player2: seat("You d.", "[PLAYER] d."),
};
const PARTIAL: Insights = {
  player1: seat("You e.", "[PLAYER] e."),
  player2: seat("You f."),
};
const LOST: Insights = {
  player1: seat("You g.", "[PLAYER] g."),
  player2: seat(null),
};

test("a seat is missing only when it has a summary to reword", () => {
  expect(missingSeats(BEFORE)).toEqual(["player1", "player2"]);
  expect(missingSeats(PARTIAL)).toEqual(["player2"]);
  expect(missingSeats(FULL)).toEqual([]);
  expect(missingSeats(null)).toEqual([]);
  expect(missingSeats({ player1: seat("You.", "  ") })).toEqual(["player1"]);
});

test("a blank name is reported by seat", () => {
  const match = { id: "m", insights: BEFORE };
  expect(
    blankNames({ ...match, player1_name: "Ana Reid", player2_name: " " }),
  ).toEqual(["player2"]);
  expect(
    blankNames({ ...match, player1_name: null, player2_name: "Mia Okafor" }),
  ).toEqual(["player1"]);
  expect(
    blankNames({ ...match, player1_name: "Ana", player2_name: "Mia" }),
  ).toEqual([]);
});

test("the fullest answer is kept, and an answer that gains nothing is not", () => {
  expect(bestInsights(BEFORE, [PARTIAL, FULL])).toBe(FULL);
  expect(bestInsights(BEFORE, [PARTIAL, BEFORE])).toBe(PARTIAL);
  expect(bestInsights(BEFORE, [{ ...BEFORE }])).toBe(BEFORE);
  expect(bestInsights(BEFORE, [])).toBe(BEFORE);
});

test("an answer that lost a summary is never kept", () => {
  expect(bestInsights(BEFORE, [LOST])).toBe(BEFORE);
  expect(bestInsights(BEFORE, [LOST, PARTIAL])).toBe(PARTIAL);
});
