import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { startPlacement } from "@/components/admin/labels/court-placement";
import {
  COURT_ZOOM_STORAGE_KEY,
  isSecondPress,
  openingSide,
  sideAfter,
  type SideClue,
} from "@/components/admin/labels/court-zoom";
import { liveShotsInOrder } from "@/lib/services/labels/session";
import {
  FIXTURE_POINT_IDS,
  labelSessionFixture,
} from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/** The placing court's Zoom: which half it opens on, turns to and remembers. */

const clue = (over: Partial<SideClue> = {}): SideClue => ({
  target: "contact",
  contactX: null,
  landingX: null,
  ...over,
});

test("a stroke opens on the hitter's half, or the other when only its landing is missing", () => {
  expect(openingSide(clue())).toBe("contact");
  expect(openingSide(clue({ contactX: 1, landingX: 2 }))).toBe("contact");
  expect(openingSide(clue({ contactX: 1 }))).toBe("landing");
  expect(openingSide(clue({ target: "landing", contactX: 1 }))).toBe("landing");
});

test("placing the hit turns the court to the landing, and a corrected end keeps its half", () => {
  const empty = clue();
  expect(sideAfter(empty, clue({ target: "landing", contactX: 1 }))).toBe(
    "landing",
  );
  expect(sideAfter(empty, clue({ contactX: 1 }))).toBe("landing");
  // The landing first: the hit is what is left.
  expect(sideAfter(empty, clue({ landingX: 1 }))).toBe("contact");
  const both = clue({ target: "landing", contactX: 1, landingX: 1 });
  expect(sideAfter(both, { ...both, landingX: 3 })).toBe("landing");
});

test("a double click's second press is told from the next placement", () => {
  const first = { time: 1000, x: 200, y: 300 };
  expect(isSecondPress(null, first)).toBe(false);
  expect(isSecondPress(first, { time: 1180, x: 202, y: 301 })).toBe(true);
  // A quick next placement somewhere else, and a later one on the same spot.
  expect(isSecondPress(first, { time: 1180, x: 240, y: 300 })).toBe(false);
  expect(isSecondPress(first, { time: 1700, x: 200, y: 300 })).toBe(false);
});

type Zoom = typeof import("@/components/admin/labels/court-zoom");

function zoomModule(storage: unknown) {
  return createLoader({ globals: { window: { localStorage: storage } } }).load(
    "src/components/admin/labels/court-zoom.ts",
  ) as Zoom;
}

test("Zoom is off until chosen, then kept, and still works with storage blocked", () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const first = zoomModule(storage);
  expect(first.courtZoomed()).toBe(false);
  let told = 0;
  const stop = first.subscribeCourtZoom(() => (told += 1));
  first.setCourtZoomed(true);
  stop();
  first.setCourtZoomed(true);
  expect(told).toBe(1);
  expect(kept.get(COURT_ZOOM_STORAGE_KEY)).toBe("1");
  // The next visit.
  expect(zoomModule(storage).courtZoomed()).toBe(true);

  const refuse = () => {
    throw new Error("blocked");
  };
  const blocked = zoomModule({ getItem: refuse, setItem: refuse });
  expect(blocked.courtZoomed()).toBe(false);
  blocked.setCourtZoomed(true);
  expect(blocked.courtZoomed()).toBe(true);
});

function placeCourt(props: Record<string, unknown> = {}) {
  const { LabelPlaceCourt } = createLoader().load(
    "src/components/admin/labels/label-place-court.tsx",
  ) as { LabelPlaceCourt: React.ComponentType<Record<string, unknown>> };
  const point = labelSessionFixture().points.find(
    (p) => p.id === FIXTURE_POINT_IDS.P1,
  )!;
  return renderToStaticMarkup(
    React.createElement(LabelPlaceCourt, {
      points: [point],
      point,
      names: { p1: "Ana", p2: "Bea" },
      placement: startPlacement(liveShotsInOrder(point, true)[0].id),
      onPlace: () => {},
      onNet: () => {},
      ...props,
    }),
  );
}

test("the placing court carries the Zoom button, and no half to pick until it is on", () => {
  const html = placeCourt();
  expect(html).toMatch(/aria-pressed="false"[^>]*data-court-zoom=""/);
  expect(html).not.toContain("data-court-sides");
});

test("the court only pointed at while the film plays has no Zoom: it stays whole", () => {
  const html = placeCourt({ hovered: true });
  expect(html).toContain("data-place-court");
  expect(html).not.toContain("data-court-zoom");
});
