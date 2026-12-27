import { expect, test } from "@playwright/test";

import {
  nextShotToFill,
  shotProgress,
} from "@/lib/services/labels/shot-details";
import type { LabelShot } from "@/lib/services/labels/session";
import { spinLabel } from "@/components/admin/labels/label-format";
import { labelPoint, labelShot } from "./fixtures/label-session";

// Setting a spin goes on to the next stroke still lacking a detail.

const rally = (over: Record<number, Partial<LabelShot>> = {}) =>
  labelPoint("p", 0, {
    shots: Array.from({ length: 9 }, (_, i) =>
      labelShot(`s${i}`, "p", {
        videoTime: i,
        stroke: i === 0 ? "first_serve" : "forehand",
        hitter: i % 2 ? "p2" : "p1",
        result: "in",
        spin: "topspin",
        contactX: 1,
        contactY: i % 2 ? 24 : 0,
        landingX: 1,
        landingY: i % 2 ? 6 : 18,
        ...over[i],
      }),
    ),
  });
const next = (over: Record<number, Partial<LabelShot>>, from = "s0") =>
  nextShotToFill(rally(over), from, true);
const NO_LANDING = { landingX: null, landingY: null };

test("a full stroke goes on to the next one lacking something, over the full ones", () => {
  expect(next({ 5: { spin: null }, 6: { spin: null } })).toBe("s5");
  expect(next({ 2: NO_LANDING })).toBe("s2");
  expect(next({ 1: { result: null } })).toBe("s1");
});

test("it stays while the stroke lacks something, and when nothing after it does", () => {
  expect(next({ 0: NO_LANDING, 3: { spin: null } })).toBeNull();
  expect(next({})).toBeNull();
  expect(next({ 1: { spin: null } }, "s4")).toBeNull();
});

test("backspin on a serve is no spin at all; on a rally shot it is one", () => {
  expect(next({ 0: { spin: "backspin" }, 3: { spin: null } })).toBeNull();
  expect(
    next({ 1: { stroke: "second_serve", hitter: "p1", spin: "backspin" } }),
  ).toBe("s1");
  expect(next({ 1: { spin: "backspin" } })).toBeNull();
  expect(spinLabel("first_serve", "backspin")).toBeNull();
  expect(spinLabel("backhand", "backspin")).toBe("Backspin");
});

test("a landing in the middle of a rally is not waited on, nor a spin called unclear", () => {
  expect(next({ 5: NO_LANDING })).toBeNull();
  expect(next({ 5: { spin: null, unclear: ["spin"] } })).toBeNull();
  // Every asked gap is seen, not only the first.
  expect(next({ 1: NO_LANDING, 3: NO_LANDING }, "s2")).toBe("s3");
});

test("a landing reads whether its own stroke is full apart from what is next", () => {
  const read = (over: Record<number, Partial<LabelShot>>) =>
    shotProgress(rally(over), "s0", true);
  expect(read({ 0: { spin: null }, 3: { spin: null } })).toEqual({
    filled: false,
    next: "s3",
  });
  expect(read({})).toEqual({ filled: true, next: null });
});
