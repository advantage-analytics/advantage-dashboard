import { expect, test } from "@playwright/test";

import {
  CLEAN_COURT,
  ROOM_COURT,
} from "@/components/dashboard/matches/match-detail/film/film-court";
import { filmCourtSize } from "@/components/dashboard/matches/match-detail/film/film-court-card";
import {
  courtMidway,
  courtMorph,
  courtView,
} from "@/components/dashboard/matches/match-detail/film/film-court-morph";

const cornerY = (frame: typeof ROOM_COURT) =>
  (frame.box.top / 100) * frame.height;

test.describe("the court between its two drawings", () => {
  test("the card's view is the card", () => {
    for (const frame of [ROOM_COURT, CLEAN_COURT]) {
      expect(courtView(frame, 1)).toMatchObject(filmCourtSize(frame));
    }
  });

  test("the lines keep their size, and start where they stood", () => {
    for (const [from, to] of [
      [ROOM_COURT, CLEAN_COURT],
      [CLEAN_COURT, ROOM_COURT],
    ]) {
      const was = courtView(from, 1);
      const now = courtView(to, 1);
      const start = courtMorph(was, to, 1);
      expect(start.court.zoom).toBe(1);
      expect(now.corner.x + start.court.x).toBeCloseTo(was.corner.x, 6);
      expect(now.corner.y + start.court.y).toBeCloseTo(was.corner.y, 6);
      expect(start.plate).toEqual({ width: was.width, height: was.height });
      expect(now.height + start.foot).toBe(was.height);
      expect(now.width + start.end).toBe(was.width);
    }
  });

  test("into a card scaled for a short window, from the full one", () => {
    const was = courtView(ROOM_COURT, 1);
    const scale = 0.8;
    const start = courtMorph(was, CLEAN_COURT, scale);
    // What is seen is the card's own px times its scale.
    expect(start.plate.width * scale).toBeCloseTo(was.width, 6);
    expect(start.court.zoom * scale).toBeCloseTo(1, 6);
  });

  test("turned round halfway, it starts from what was on screen", () => {
    // At one scale, and into and out of a card scaled for a short window.
    for (const scale of [1, 0.75]) {
      const rest = courtView(ROOM_COURT, 1);
      const open = courtView(CLEAN_COURT, scale);
      const half = courtMidway(rest, open, 0.5);
      expect(half.height).toBeCloseTo((rest.height + open.height) / 2, 6);
      expect(half.width).toBeGreaterThan(0);
      const back = courtMorph(half, ROOM_COURT, 1);
      expect(back.plate).toEqual({ width: half.width, height: half.height });
      expect(back.court.zoom).toBeCloseTo(half.scale, 6);
      // Its court's corner stays put as the drawing under it changes.
      expect(rest.corner.y - cornerY(ROOM_COURT)).toBeCloseTo(35, 6);
      expect(
        35 + back.court.y + cornerY(ROOM_COURT) * back.court.zoom,
      ).toBeCloseTo(half.corner.y, 6);
    }
    const rest = courtView(ROOM_COURT, 1);
    const open = courtView(CLEAN_COURT, 1);
    expect(courtMidway(rest, open, 0)).toEqual(rest);
    expect(courtMidway(rest, open, 1)).toEqual(open);
  });

  test("nothing moves from a drawing to itself", () => {
    const start = courtMorph(courtView(CLEAN_COURT, 0.8), CLEAN_COURT, 0.8);
    expect(start.court.x).toBeCloseTo(0, 6);
    expect(start.court.y).toBeCloseTo(0, 6);
    expect(start.court.zoom).toBe(1);
    expect(start.end).toBe(0);
    expect(start.foot).toBe(0);
  });
});
