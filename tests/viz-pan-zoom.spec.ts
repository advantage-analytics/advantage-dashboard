import { expect, test } from "@playwright/test";
import {
  BUTTON_STEP,
  KEY_PAN_PX,
  PINCH_MAX_DELTA,
  WHEEL_STEP,
  ZOOM_MAX,
  ZOOM_MIN,
  centreOn,
  clampPan,
  panBy,
  wheelDeltaPx,
  wheelZoomFactor,
  zoomAbout,
  zoomPercentLabel,
  type PanLimits,
  type PanZoom,
} from "@/components/dashboard/matches/match-detail/shots/pan-zoom";
import {
  VIEWER_COURT,
  viewerArtPoint,
  viewerFullCourtTransform,
  viewerInitialTransform,
  viewerPanLimits,
  type FrameCut,
} from "@/components/dashboard/matches/match-detail/shots/court-geometry";

const ART = { w: 595, h: 948 };
const STAGE = { w: 1000, h: 700 };
/** The whole of `art` in view and nothing past it, down to `ZOOM_MIN`. */
const all = (art: { w: number; h: number }, minZ = ZOOM_MIN): PanLimits => ({
  minZ,
  x0: 0,
  y0: 0,
  x1: art.w,
  y1: art.h,
});

/* ── clampPan: art smaller than stage (fits) ─────────────────────────────── */

test("clampPan: art smaller than the stage stays fully within it — no negative offset", () => {
  const result = clampPan({ z: 0.5, px: -500, py: -500 }, ART, STAGE);
  // scaled art: 297.5 x 474, well inside the 1000x700 stage
  expect(result.px).toBeGreaterThanOrEqual(0);
  expect(result.py).toBeGreaterThanOrEqual(0);
  expect(result.px).toBeLessThanOrEqual(STAGE.w - ART.w * 0.5);
  expect(result.py).toBeLessThanOrEqual(STAGE.h - ART.h * 0.5);
});

test("clampPan: art smaller than the stage cannot be pushed past the far edge", () => {
  const result = clampPan({ z: 0.5, px: 9999, py: 9999 }, ART, STAGE);
  expect(result.px).toBeCloseTo(STAGE.w - ART.w * 0.5, 6);
  expect(result.py).toBeCloseTo(STAGE.h - ART.h * 0.5, 6);
});

test("clampPan: art exactly the stage size clamps offset to zero", () => {
  const art = { w: 1000, h: 700 };
  const result = clampPan({ z: 1, px: 50, py: -50 }, art, STAGE);
  expect(result.px).toBe(0);
  expect(result.py).toBe(0);
});

/* ── clampPan: art larger than stage (overflows) ─────────────────────────── */

test("clampPan: art larger than the stage may overhang by at most half the stage on the low side", () => {
  const z = 2; // scaled art 1190x1896, bigger than the 1000x700 stage
  const result = clampPan({ z, px: 9999, py: 9999 }, ART, STAGE);
  expect(result.px).toBeCloseTo(STAGE.w / 2, 6);
  expect(result.py).toBeCloseTo(STAGE.h / 2, 6);
});

test("clampPan: art larger than the stage may overhang by at most half the stage on the high side", () => {
  const z = 2;
  const result = clampPan({ z, px: -9999, py: -9999 }, ART, STAGE);
  expect(result.px).toBeCloseTo(STAGE.w / 2 - ART.w * z, 6);
  expect(result.py).toBeCloseTo(STAGE.h / 2 - ART.h * z, 6);
});

test("clampPan: art larger than the stage — an in-range offset passes through unchanged", () => {
  const z = 2;
  const result = clampPan({ z, px: -300, py: -400 }, ART, STAGE);
  expect(result.px).toBeCloseTo(-300, 6);
  expect(result.py).toBeCloseTo(-400, 6);
});

/* ── zoomAbout ────────────────────────────────────────────────────────────── */

test("zoomAbout: clamps z to ZOOM_MIN/ZOOM_MAX", () => {
  const start = { z: 1, px: 0, py: 0 };
  const zoomedOut = zoomAbout(
    start,
    1 / WHEEL_STEP ** 50,
    { x: 500, y: 350 },
    all(ART),
    STAGE,
  );
  expect(zoomedOut.z).toBeCloseTo(ZOOM_MIN, 6);

  const zoomedIn = zoomAbout(
    start,
    WHEEL_STEP ** 50,
    { x: 500, y: 350 },
    all(ART),
    STAGE,
  );
  expect(zoomedIn.z).toBeCloseTo(ZOOM_MAX, 6);
});

test("zoomAbout: the art point under the cursor stays under it (anchor invariance)", () => {
  // Choose a stage/art pair where clampPan is a no-op at the resulting z,
  // so the anchor-invariance property (checked to 1e-6) can be verified
  // end-to-end through the exported function.
  const art = { w: 1000, h: 1000 };
  const stage = { w: 1000, h: 1000 };
  const start = { z: 1, px: 0, py: 0 };
  const anchor = { x: 300, y: 700 };

  const artX = (anchor.x - start.px) / start.z;
  const artY = (anchor.y - start.py) / start.z;

  const next = zoomAbout(start, WHEEL_STEP, anchor, all(art), stage);

  const stageX = next.px + artX * next.z;
  const stageY = next.py + artY * next.z;

  expect(stageX).toBeCloseTo(anchor.x, 6);
  expect(stageY).toBeCloseTo(anchor.y, 6);
});

test("zoomAbout: BUTTON_STEP zoom-in then zoom-out at centre round-trips z", () => {
  const stage = { w: 1000, h: 1000 };
  const art = { w: 1000, h: 1000 };
  const start = { z: 1, px: 0, py: 0 };
  const centre = { x: 500, y: 500 };

  const zoomedIn = zoomAbout(start, BUTTON_STEP, centre, all(art), stage);
  const back = zoomAbout(zoomedIn, 1 / BUTTON_STEP, centre, all(art), stage);

  expect(back.z).toBeCloseTo(1, 6);
});

/* ── panBy ────────────────────────────────────────────────────────────────── */

test("panBy: moves by the delta and then clamps", () => {
  const art = { w: 1000, h: 1000 };
  const stage = { w: 1000, h: 1000 };
  const start = { z: 1, px: 0, py: 0 };

  const moved = panBy(start, KEY_PAN_PX, -KEY_PAN_PX, all(art), stage);
  // scaled art === stage, so any offset clamps straight back to 0.
  expect(moved.px).toBe(0);
  expect(moved.py).toBe(0);
});

test("panBy: an in-range move at high zoom passes through", () => {
  const art = { w: 595, h: 948 };
  const stage = { w: 1000, h: 700 };
  const start = { z: 2, px: -300, py: -400 };

  const moved = panBy(start, 10, -10, all(art), stage);
  expect(moved.px).toBeCloseTo(-290, 6);
  expect(moved.py).toBeCloseTo(-410, 6);
});

/* ── zoomPercentLabel ─────────────────────────────────────────────────────── */

test("zoomPercentLabel: formats as a rounded percent", () => {
  expect(zoomPercentLabel(2.2)).toBe("220%");
  expect(zoomPercentLabel(1)).toBe("100%");
  expect(zoomPercentLabel(ZOOM_MIN)).toBe("30%");
  expect(zoomPercentLabel(ZOOM_MAX)).toBe("600%");
});

// ── Gesture feel: stage-aware zoom floor and continuous pinch ──────────────

const FRAMES: FrameCut[] = [
  "serve",
  "returnPlacement",
  "rallyPlacement",
  "errors",
  "approaches",
  "returnContact",
  "rallyPosition",
  "nearHalf",
];
/** The lightbox at a laptop, a short window, a phone, and two odd shapes. */
const STAGES = [
  { w: 800, h: 610 },
  { w: 800, h: 360 },
  { w: 295, h: 420 },
  { w: 300, h: 900 },
  { w: 1600, h: 400 },
];
const near = (a: PanZoom, b: PanZoom) => {
  expect(a.z).toBeCloseTo(b.z, 6);
  expect(a.px).toBeCloseTo(b.px, 4);
  expect(a.py).toBeCloseTo(b.py, 4);
};

test("viewerPanLimits: zooming out stops at Full court, on every frame and stage", () => {
  for (const cut of FRAMES)
    for (const stage of STAGES) {
      const limits = viewerPanLimits(cut, stage);
      const out = zoomAbout(
        viewerInitialTransform(cut, stage),
        0.001,
        { x: 40, y: 40 },
        limits,
        stage,
      );
      expect(out.z).toBeCloseTo(viewerFullCourtTransform(stage).z, 9);
    }
});

test("viewerPanLimits: 100% and Full court are inside their own limits, so a still hand never shifts them", () => {
  for (const cut of FRAMES)
    for (const stage of STAGES) {
      const limits = viewerPanLimits(cut, stage);
      for (const t of [
        viewerInitialTransform(cut, stage),
        viewerFullCourtTransform(stage),
      ])
        near(panBy(t, 0, 0, limits, stage), t);
    }
});

test("viewerPanLimits: a long drag any way stops at the court's frame, or just past the furthest mark", () => {
  const stage = STAGES[0];
  const limits = viewerPanLimits("serve", stage);
  const start = zoomAbout(
    viewerInitialTransform("serve", stage),
    2,
    { x: stage.w / 2, y: stage.h / 2 },
    limits,
    stage,
  );
  const { courtFrame: frame } = VIEWER_COURT;
  const from = viewerArtPoint(frame.minX, frame.minY);
  const to = viewerArtPoint(frame.minX + frame.w, frame.minY + frame.h);
  const downRight = panBy(start, 9999, 9999, limits, stage);
  const upLeft = panBy(start, -9999, -9999, limits, stage);
  expect(downRight.py + from.y * start.z).toBeCloseTo(0, 6);
  expect(upLeft.py + to.y * upLeft.z).toBeCloseTo(stage.h, 6);
  expect(downRight.px + from.x * start.z).toBeCloseTo(0, 6);
  expect(upLeft.px + to.x * upLeft.z).toBeCloseTo(stage.w, 6);
  // A ball far behind the baseline and one far wide are both reachable.
  for (const mark of [
    { x: 260, y: -100 },
    { x: 430, y: 40 },
  ]) {
    const wide = viewerPanLimits("serve", stage, [mark]);
    const at = viewerArtPoint(mark.x, mark.y);
    expect(wide.x0).toBeLessThanOrEqual(at.x);
    expect(wide.x1).toBeGreaterThan(at.x);
    expect(wide.y0).toBeLessThan(at.y);
    // And 100% still sits still.
    const home = viewerInitialTransform("serve", stage);
    near(panBy(home, 0, 0, wide, stage), home);
  }
});

test("a glide past the limits is not snapped back: it only comes in, and zooming out lands inside", () => {
  const stage = STAGES[0];
  const limits = viewerPanLimits("serve", stage);
  // Centred on the field's top-left corner, well past both edges.
  const glided = centreOn({ x: 0, y: 0 }, 2, VIEWER_COURT.artPx, stage);
  expect(glided.py).toBeGreaterThan(0);
  near(panBy(glided, 0, 0, limits, stage), glided);
  // Further out: refused. Back in: free, and kept.
  near(panBy(glided, 200, 200, limits, stage), glided);
  const back = panBy(glided, -50, -50, limits, stage);
  expect(back.px).toBeCloseTo(glided.px - 50, 6);
  near(panBy(back, 200, 200, limits, stage), back);
  // Zooming in about the centre holds the mark there.
  const centre = { x: stage.w / 2, y: stage.h / 2 };
  const closer = zoomAbout(glided, BUTTON_STEP, centre, limits, stage);
  expect(closer.px).toBeCloseTo(stage.w / 2, 6);
  // All the way out: nothing past the limits is left.
  let t = glided;
  for (let i = 0; i < 20; i++)
    t = zoomAbout(t, 1 / BUTTON_STEP, centre, limits, stage);
  expect(t.z).toBeCloseTo(limits.minZ, 9);
  expect(t.py).toBeLessThanOrEqual(1e-6);
});

test("zoomAbout: zooming out from below the floor never zooms in", () => {
  const limits = all(ART, 0.8);
  const t = { z: 0.6, px: 0, py: 0 };
  expect(zoomAbout(t, 0.5, { x: 0, y: 0 }, limits, STAGE).z).toBe(0.6);
});

test("wheelZoomFactor: continuous, symmetric, gentle, and capped per event", () => {
  expect(wheelZoomFactor(0)).toBe(1);
  // pinch out (negative deltaY) zooms in; pinch in zooms out; exact inverses.
  expect(wheelZoomFactor(-5)).toBeGreaterThan(1);
  expect(wheelZoomFactor(5)).toBeLessThan(1);
  expect(wheelZoomFactor(-5) * wheelZoomFactor(5)).toBeCloseTo(1, 12);
  // a typical pinch tick is a few percent, well under the old fixed 12%.
  expect(wheelZoomFactor(-4)).toBeLessThan(1.04);
  // a mouse wheel notch (100) is capped, not a leap.
  expect(wheelZoomFactor(-100)).toBe(wheelZoomFactor(-PINCH_MAX_DELTA));
  expect(wheelZoomFactor(-100)).toBeLessThan(1.3);
});

test("wheelDeltaPx normalises line and page modes", () => {
  expect(wheelDeltaPx(3, 0)).toBe(3);
  expect(wheelDeltaPx(3, 1)).toBe(48);
  expect(wheelDeltaPx(1, 2)).toBe(400);
});
