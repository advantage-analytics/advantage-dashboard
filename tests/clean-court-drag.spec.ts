import { expect, test } from "@playwright/test";

import {
  behindBaseline,
  carryMark,
  keepDepth,
  markDistance,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-court-drag";
import {
  CLEAN_COURT,
  COURT_LENGTH_M,
  ROOM_COURT,
  courtPercent,
  fromCourtPercent,
  pointMarks,
  toCourtPercent,
} from "@/components/dashboard/matches/match-detail/film/film-court";
import { filmCourtSize } from "@/components/dashboard/matches/match-detail/film/film-court-card";
import type { MatchShot } from "@/lib/data/match-points-server";

const { box } = CLEAN_COURT;
const PULL = { x: 4, y: 3 };

test.describe("Check match's court", () => {
  test("draws hits the room's own court holds on its edge", () => {
    // 1 m and 4 m back: one place on the room's court, two on this one.
    expect(toCourtPercent(0, -1, true).y).toBe(100);
    expect(toCourtPercent(0, -4, true).y).toBe(100);
    const near = toCourtPercent(0, -1, true, box).y;
    const deep = toCourtPercent(0, -4, true, box).y;
    expect(near).toBeLessThan(deep);
    expect(deep).toBeLessThan(100);
    expect(toCourtPercent(0, COURT_LENGTH_M + 4, true, box).y).toBeGreaterThan(
      0,
    );
  });

  test("reaches 5.5 m behind and 2 m wide, at the room's own scale", () => {
    expect(courtPercent(0, -5.5, true, box).y).toBeCloseTo(100, 6);
    expect(courtPercent(5.485 + 2, 0, true, box).x).toBeCloseTo(100, 6);
    const metre = (f: typeof CLEAN_COURT) =>
      ((f.box.bottom - f.box.top) / 100) * (f.height / COURT_LENGTH_M);
    expect(metre(CLEAN_COURT)).toBeCloseTo(metre(ROOM_COURT), 1);
  });

  test("the room's own card is the size it was", () => {
    expect(filmCourtSize(ROOM_COURT)).toEqual({ width: 168, height: 296 });
    expect(filmCourtSize(CLEAN_COURT)).toEqual({ width: 199, height: 381 });
  });

  test("a click reads back as the place it was drawn", () => {
    for (const youLow of [true, false]) {
      for (const [x, y] of [
        [2.2, -4],
        [-6.4, 11.88],
        [0, 28.9],
      ]) {
        const at = courtPercent(x, y, youLow, box);
        const back = fromCourtPercent(at.x, at.y, youLow, box);
        expect(back.x).toBeCloseTo(x, 2);
        expect(back.y).toBeCloseTo(y, 2);
      }
    }
  });

  test("the film's own marks go on the frame they are asked for", () => {
    const shot = {
      id: "s",
      isPlayer1: true,
      result: "In",
      contactX: 1,
      contactY: -4,
      landingX: 0,
      landingY: 18,
    } as unknown as MatchShot;
    const [hit] = pointMarks([{ shot, contactTime: 0 }], {
      youIsPlayer1: true,
      filmTime: 0,
      view: "camera",
      box,
    });
    expect(hit).toMatchObject(toCourtPercent(1, -4, true, box));
  });
});

test.describe("moving a mark", () => {
  const saved = (from: { x: number; y: number }, by: typeof PULL) => {
    const at = carryMark(courtPercent(from.x, from.y, true, box), by, PULL);
    return fromCourtPercent(at.x, at.y, true, box);
  };

  test("sideways, one deeper than the drawing keeps its depth", () => {
    const to = saved({ x: 2, y: -6.4 }, { x: -20, y: 0 });
    expect(to.y).toBe(-6.4);
    expect(to.x).toBeLessThan(0);
    // A hand that wobbles inward on the way is still going sideways.
    expect(saved({ x: 2, y: -6.4 }, { x: -20, y: -2 }).y).toBe(-6.4);
    // The far end the same.
    expect(saved({ x: 2, y: 30.2 }, { x: -20, y: 2 }).y).toBe(30.2);
  });

  test("one held at the edge is picked up by all of what is drawn", () => {
    const size = { width: CLEAN_COURT.width, height: CLEAN_COURT.height };
    const at = toCourtPercent(0, -6.4, true, box);
    // The ring is 12px, centred 7px inside the edge.
    for (const fromEdge of [1, 7, 13]) {
      const press = { x: at.x, y: 100 - (fromEdge / size.height) * 100 };
      expect(markDistance(at, press, size)).toBeCloseTo(
        Math.abs(fromEdge - 7),
        5,
      );
    }
    // Away from the edges it is the plain distance.
    expect(markDistance({ x: 50, y: 50 }, { x: 50, y: 50 }, size)).toBe(0);
  });

  test("pulled in, it comes off the edge", () => {
    const { y } = saved({ x: 0, y: -6.4 }, { x: 0, y: -10 });
    expect(y).toBeGreaterThan(-5.5);
    expect(y).toBeLessThan(0);
  });

  test("on the drawing, it goes exactly as far as the pointer", () => {
    const from = courtPercent(1, -1, true, box);
    expect(carryMark(from, { x: 3, y: -5 }, PULL)).toEqual({
      x: from.x + 3,
      y: from.y - 5,
    });
  });

  test("no deeper than 8 m by hand, or than it already was", () => {
    expect(keepDepth(-12, -1)).toBe(-8);
    expect(keepDepth(-9.6, -9.6)).toBe(-9.6);
    expect(keepDepth(COURT_LENGTH_M + 12, null)).toBe(COURT_LENGTH_M + 8);
    expect(keepDepth(10, null)).toBe(10);
  });

  test("the distance is named only behind a baseline", () => {
    expect(behindBaseline(-4)).toBe(4);
    expect(behindBaseline(COURT_LENGTH_M + 1.5)).toBeCloseTo(1.5);
    expect(behindBaseline(3)).toBeNull();
  });
});
