import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";
import {
  placementAskedShots,
  placementMissing,
} from "@/lib/services/labels/marks-state";
import { labelPoint, labelShot } from "./fixtures/label-session";

/** "Place hit" is amber only where the gap is asked for. */
const rally = labelPoint("p", 0, {
  shots: Array.from({ length: 9 }, (_, i) =>
    labelShot(`s${i + 1}`, "p", {
      eventId: i + 1,
      videoTime: i + 1,
      stroke: i === 0 ? "first_serve" : "forehand",
      hitter: i % 2 === 0 ? "p1" : "p2",
      contactX: 0,
      contactY: i % 2 === 0 ? 0 : 23.7,
      landingX: 0,
      landingY: i % 2 === 0 ? 20 : 4,
    }),
  ),
});

test("the first four and the last two are asked for, the middle is not", () => {
  expect([...placementAskedShots(rally, false)]).toEqual([
    "s1",
    "s2",
    "s3",
    "s4",
    "s8",
    "s9",
  ]);
});

test("the rows and the flag agree on every stroke", () => {
  const asked = placementAskedShots(rally, false);
  for (const shot of rally.shots) {
    const gap = {
      ...rally,
      shots: rally.shots.map((s) =>
        s.id === shot.id ? { ...s, contactX: null, contactY: null } : s,
      ),
    };
    expect(placementMissing(gap, false) !== null).toBe(asked.has(shot.id));
  }
});

test("a gap shows on its row whatever else the point asks", () => {
  expect(
    readFileSync(
      "src/components/admin/labels/label-black-shot-row.tsx",
      "utf8",
    ),
  ).toContain("placementAsked={placementAsked.has(shot.id)}");
});
