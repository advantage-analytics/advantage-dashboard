import { expect, test } from "@playwright/test";

import {
  checkWindow,
  SHOTS_BEFORE,
} from "@/components/dashboard/matches/match-detail/film/clean/check-window";
import type { VendorCalls } from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";
import { roomMarks } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import type { LabelPoint } from "@/lib/services/labels/session";
import {
  REPLAY_LEAD_SECONDS,
  REPLAY_TAIL_SECONDS,
} from "@/lib/services/labels/review-flow";

import { pt } from "./fixtures/film-point";

/** Check match: the film a question about a point's ending plays. */

type Spec = [type: string, p1: boolean, result: string, at?: number | null];

function point(shots: Spec[], p1Won: boolean): LabelPoint {
  return toLabelPoints([
    pt({
      id: "m",
      wonByPlayer1: p1Won,
      resultType: "Winner",
      shots: shots.map(([shotType, isPlayer1, result, at], i) => ({
        id: `s${i + 1}`,
        shotNumber: i + 1,
        isPlayer1,
        shotType,
        spinType: null,
        zone: null,
        result,
        videoTime: at === undefined ? 10 + i * 2 : at,
        bounceVideoTime: null,
        contactX: null,
        contactY: null,
        landingX: null,
        landingY: null,
      })),
    }),
  ])[0];
}

const plays = (p: LabelPoint, calls: VendorCalls, more: LabelPoint[] = []) => {
  const rows = [p, ...more];
  return checkWindow({ rows, marks: roomMarks(rows), calls }, p.id);
};

const RALLY: Spec[] = [
  ["First Serve", true, "In"],
  ["Forehand", false, "In"],
  ["Backhand", true, "In"],
  ["Forehand", false, "In"],
  ["Backhand", true, "In"],
  ["Forehand", false, "In"],
];

test("a last-ball question starts two shots before and stops after the ball", () => {
  const p = point(RALLY, false);
  expect(plays(p, { s6: "out" })).toEqual({
    start: 10 + (5 - SHOTS_BEFORE) * 2 - REPLAY_LEAD_SECONDS,
    stop: 20 + REPLAY_TAIL_SECONDS,
  });
});

test("it never starts before the serve in play", () => {
  const p = point(
    [
      ["First Serve", true, "Net", 10],
      ["Second Serve", true, "In", 30],
      ["Forehand", false, "In", 31],
    ],
    false,
  );
  expect(plays(p, { s3: "out" })?.start).toBe(30 - REPLAY_LEAD_SECONDS);
});

test("“Double fault?” starts at the second serve and plays to the end", () => {
  const p = point(
    [
      ["First Serve", false, "Net", 10],
      ["Second Serve", false, "In", 30],
      ["Backhand", true, "Out", 31],
    ],
    false,
  );
  expect(plays(p, { s2: "out" })).toEqual({
    start: 30 - REPLAY_LEAD_SECONDS,
    stop: 31 + REPLAY_TAIL_SECONDS,
  });
});

test("the next point's serve is never shown", () => {
  const next = { ...point([["First Serve", true, "In", 20.4]], true) };
  next.id = "n";
  next.shots = next.shots.map((s) => ({ ...s, id: "n1" }));
  expect(plays(point(RALLY, false), { s6: "out" }, [next])?.stop).toBe(20.4);
});

test("a point with no such question, or already checked, plays whole", () => {
  const p = point(RALLY, false);
  expect(plays(p, {})).toBeNull();
  expect(plays({ ...p, checkedAt: "now" }, { s6: "out" })).toBeNull();
});

test("shots with no time play whole", () => {
  const p = point(
    RALLY.map(([a, b, c]) => [a, b, c, null]),
    false,
  );
  expect(plays(p, { s6: "out" })).toBeNull();
});
