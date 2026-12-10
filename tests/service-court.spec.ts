import { expect, test } from "@playwright/test";

import {
  courtFactsOf,
  courtSidesOf,
} from "@/components/dashboard/matches/match-detail/match-filters/score";
import { positionCourtOf } from "@/lib/data/service-court";

import cases from "./fixtures/service-court-cases.json";

interface CourtCaseServe {
  n: number;
  type: string;
  result: string;
  cx: number | null;
  cy: number | null;
  lx: number | null;
  ly: number | null;
}
interface CourtCasePoint {
  game: number;
  score: string | null;
  serves: CourtCaseServe[];
  /** Rally shots after the serve, in the same shape; coordinates unused. */
  strokes?: CourtCaseServe[];
  /** court, court_source, court_mismatch — as the database names them. */
  expect: (string | boolean)[];
}
const COURT_CASES = cases as { name: string; points: CourtCasePoint[] }[];

/**
 * The service court from where the server stood (`lib/data/service-court.ts`,
 * `courtFactsOf`), and the score only as its fallback.
 *
 * The cases live in `fixtures/service-court-cases.json` so that
 * `tests/database/point-courts.test.mjs` can hold the SQL twin,
 * `ask_private.point_courts()`, to the very same points.
 */

function matchPoints(points: readonly CourtCasePoint[]) {
  return points.map((p) => ({
    pointScore: p.score ?? "0-0",
    pointScoreRaw: p.score,
    setNumber: 1,
    gameNumber: p.game,
    shots: [...p.serves, ...(p.strokes ?? [])].map((s) => ({
      shotNumber: s.n,
      shotType: s.type,
      result: s.result,
      contactX: s.cx,
      contactY: s.cy,
      landingX: s.lx,
      landingY: s.ly,
    })),
  }));
}

for (const scenario of COURT_CASES) {
  test(scenario.name, () => {
    const facts = courtFactsOf(matchPoints(scenario.points));
    expect(
      facts.map((f) => [
        f.court === "deuce" ? "Deuce" : "Ad",
        f.source,
        f.mismatch,
      ]),
    ).toEqual(scenario.points.map((p) => p.expect));
  });
}

test("courtSidesOf is courtFactsOf's court, point for point", () => {
  const points = matchPoints(COURT_CASES[0].points);
  expect(courtSidesOf(points)).toEqual(
    courtFactsOf(points).map((f) => f.court),
  );
});

test("a point with no shots, or no serve among them, has no position", () => {
  expect(positionCourtOf(undefined)).toBeNull();
  expect(positionCourtOf([])).toBeNull();
  expect(
    positionCourtOf([
      {
        shotNumber: 2,
        shotType: "Forehand",
        result: "In",
        contactX: -3,
        contactY: 23,
        landingX: 2,
        landingY: 3,
      },
    ]),
  ).toBeNull();
});
