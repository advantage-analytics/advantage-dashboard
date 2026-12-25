import { expect, test } from "@playwright/test";

import {
  COURT_DRAWN_RATIO,
  COURT_LENGTH,
  DOUBLES_HALF_WIDTH,
  HALF_HEIGHT,
  NET_Y,
  USUAL_RUNOFF,
  behindBaseline,
  courtWindowViewBox,
  fromCourt,
  fromCourtInHalf,
  fromCourtInWindow,
  halfCourtViewBox,
  halfOf,
  halfTopY,
  otherHalf,
  runoffWindowTop,
  shankWindowTop,
  toCourt,
  toCourtInHalf,
  toCourtInWindow,
} from "@/components/admin/labels/court-geometry";
import { CLEAN_COURT } from "@/components/dashboard/matches/match-detail/film/film-court";

test("fixed points land where the board draws them", () => {
  const close = (
    actual: { sx: number; sy: number },
    sx: number,
    sy: number,
  ) => {
    expect(actual.sx).toBeCloseTo(sx, 6);
    expect(actual.sy).toBeCloseTo(sy, 6);
  };

  // Net centre: dead centre of the box.
  close(fromCourt({ x: 0, y: NET_Y }), 50, 50);
  // Near baseline corners, at the bottom: 5.5 m of apron below them.
  close(
    fromCourt({ x: -DOUBLES_HALF_WIDTH, y: 0 }),
    (5.5 / 21.97) * 100,
    (29.27 / 34.77) * 100,
  );
  close(
    fromCourt({ x: DOUBLES_HALF_WIDTH, y: 0 }),
    100 - (5.5 / 21.97) * 100,
    (29.27 / 34.77) * 100,
  );
  // Far baseline centre, at the top.
  close(fromCourt({ x: 0, y: COURT_LENGTH }), 50, (5.5 / 34.77) * 100);
  // The box's own corners.
  close(fromCourt({ x: -10.985, y: 29.27 }), 0, 0);
  close(fromCourt({ x: 10.985, y: -5.5 }), 100, 100);
  // A hit 3.65 m behind the near baseline — the depth that used to clip —
  // is inside the box.
  expect(fromCourt({ x: 0, y: -3.65 }).sy).toBeLessThan(100);
  // A serve hit at (-0.80, -0.32) sits at 46.36% / 85.10%.
  const serve = fromCourt({ x: -0.8, y: -0.32 });
  expect(serve.sx).toBeCloseTo(46.36, 2);
  expect(serve.sy).toBeCloseTo(85.1, 2);
});

test("the whole court is drawn in Check match's proportions", () => {
  // The doubles court there is 134 × 213 px, wider than its metres.
  const { width, height } = CLEAN_COURT;
  const perX = width / (10.97 + 4);
  const perY = height / (23.77 + 11);
  expect(COURT_DRAWN_RATIO).toBeCloseTo((21.97 * perX) / (34.77 * perY), 6);
});

test("toCourt inverts fromCourt, both ways", () => {
  const metres = [
    { x: 0, y: 0 },
    { x: -5.485, y: 23.77 },
    { x: 3.2, y: 17.79 },
    { x: -10.985, y: -5.5 },
    { x: 1.234, y: 11.885 },
  ];
  for (const point of metres) {
    const back = toCourt(fromCourt(point));
    expect(back.x).toBeCloseTo(point.x, 9);
    expect(back.y).toBeCloseTo(point.y, 9);
  }

  const percents = [
    { sx: 0, sy: 0 },
    { sx: 100, sy: 100 },
    { sx: 43.55, sy: 93.64 },
    { sx: 12.5, sy: 61.25 },
  ];
  for (const point of percents) {
    const back = fromCourt(toCourt(point));
    expect(back.sx).toBeCloseTo(point.sx, 9);
    expect(back.sy).toBeCloseTo(point.sy, 9);
  }
});

test.describe("the half-court zoom (board 08i)", () => {
  test("each half is a 276 × 222 window with the run-off round it", () => {
    // 4.6 m beside each doubles sideline; 3.5 m behind the baseline; the
    // rest of the height runs just past the net.
    expect(halfCourtViewBox("near")).toBe("-10.085 11.046 20.17 16.224");
    expect(halfCourtViewBox("far")).toBe("-10.085 -3.5 20.17 16.224");
    const [, , width, height] = halfCourtViewBox("near").split(" ").map(Number);
    expect(width / height).toBeCloseTo(276 / 222, 3);
  });

  test("the surround is court too: a corner of the box is metres off the lines", () => {
    // Bottom-left of the near half: wide of the sideline, behind the baseline.
    const out = toCourtInHalf("near", { sx: 0, sy: 100 });
    expect(out.x).toBeCloseTo(-10.085, 9);
    expect(out.y).toBeCloseTo(-3.5, 9);
    // Top-right of the far half: long and wide.
    const long = toCourtInHalf("far", { sx: 100, sy: 0 });
    expect(long.x).toBeCloseTo(10.085, 9);
    expect(long.y).toBeCloseTo(27.27, 9);
  });

  test("toCourtInHalf inverts fromCourtInHalf, both ways, in both halves", () => {
    for (const half of ["near", "far"] as const) {
      for (const point of [
        { x: 0, y: 0 },
        { x: -5.485, y: 23.77 },
        { x: 9.9, y: -3.2 },
        { x: 1.234, y: 11.885 },
      ]) {
        const back = toCourtInHalf(half, fromCourtInHalf(half, point));
        expect(back.x).toBeCloseTo(point.x, 9);
        expect(back.y).toBeCloseTo(point.y, 9);
      }
      for (const point of [
        { sx: 0, sy: 0 },
        { sx: 100, sy: 100 },
        { sx: 12.5, sy: 61.25 },
      ]) {
        const back = fromCourtInHalf(half, toCourtInHalf(half, point));
        expect(back.sx).toBeCloseTo(point.sx, 9);
        expect(back.sy).toBeCloseTo(point.sy, 9);
      }
    }
  });

  test("a y is in the near half below the net, the far half from it up", () => {
    expect(halfOf(-2)).toBe("near");
    expect(halfOf(11.88)).toBe("near");
    expect(halfOf(NET_Y)).toBe("far");
    expect(halfOf(24)).toBe("far");
    expect(otherHalf("near")).toBe("far");
    expect(otherHalf("far")).toBe("near");
  });
});

test.describe("slid windows: the half's box size, moved", () => {
  test("the usual run-off is the half's own box; more slides it back", () => {
    expect(runoffWindowTop("near", USUAL_RUNOFF)).toBeCloseTo(
      halfTopY("near"),
      9,
    );
    expect(runoffWindowTop("far", USUAL_RUNOFF)).toBeCloseTo(
      halfTopY("far"),
      9,
    );
    // 7.5 m behind the near baseline: the box's bottom edge is y = −7.5.
    const top = runoffWindowTop("near", 7.5);
    expect(toCourtInWindow(top, { sx: 50, sy: 100 }).y).toBeCloseTo(-7.5, 9);
    expect(courtWindowViewBox(runoffWindowTop("far", 5.5))).toBe(
      "-10.085 -5.5 20.17 16.224",
    );
    expect(behindBaseline("near", -4)).toBe(4);
    expect(behindBaseline("far", COURT_LENGTH + 2)).toBeCloseTo(2, 9);
    expect(behindBaseline("near", 3)).toBe(-3);
  });

  test("a click is never clamped: the box's edge and past it are metres too", () => {
    const top = runoffWindowTop("near", 5.5);
    for (const point of [
      { x: 0, y: -5.4 },
      { x: -9.5, y: -6.2 },
      { x: 3, y: 2 },
    ]) {
      const back = toCourtInWindow(top, fromCourtInWindow(top, point));
      expect(back.x).toBeCloseTo(point.x, 9);
      expect(back.y).toBeCloseTo(point.y, 9);
    }
    expect(toCourtInWindow(top, { sx: 50, sy: 120 }).y).toBeLessThan(-5.5);
  });

  test("the short ball's window straddles the net with the hitter's side in view", () => {
    // Near hitter: 9.885 m of the far side above the net, 6.34 m of his own
    // below it.
    const near = shankWindowTop("near", 9);
    expect(near).toBeCloseTo(NET_Y + 9.885, 9);
    expect(near - HALF_HEIGHT).toBeCloseTo(5.546, 3);
    // A deeper bounce slides it further, the net always in view.
    const deeper = shankWindowTop("near", 2);
    expect(deeper - HALF_HEIGHT).toBeCloseTo(1.5, 9);
    expect(deeper).toBeGreaterThan(NET_Y);
    expect(shankWindowTop("near", -3)).toBeCloseTo(halfTopY("near"), 9);
    // Far hitter: the mirror.
    const far = shankWindowTop("far", 14.885);
    expect(far - HALF_HEIGHT).toBeCloseTo(NET_Y - 9.885, 9);
    expect(shankWindowTop("far", 26)).toBeCloseTo(26.5, 9);
    expect(shankWindowTop("far", 28)).toBeCloseTo(halfTopY("far"), 9);
  });
});
