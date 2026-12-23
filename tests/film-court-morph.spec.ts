import { expect, test } from "@playwright/test";

import {
  CLEAN_COURT,
  ROOM_COURT,
} from "@/components/dashboard/matches/match-detail/film/film-court";
import { filmCourtSize } from "@/components/dashboard/matches/match-detail/film/film-court-card";
import {
  courtMorph,
  courtView,
} from "@/components/dashboard/matches/match-detail/film/film-court-morph";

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

  test("nothing moves from a drawing to itself", () => {
    const start = courtMorph(courtView(CLEAN_COURT, 0.8), CLEAN_COURT, 0.8);
    expect(start.court.x).toBeCloseTo(0, 6);
    expect(start.court.y).toBeCloseTo(0, 6);
    expect(start.court.zoom).toBe(1);
    expect(start.end).toBe(0);
    expect(start.foot).toBe(0);
  });
});
