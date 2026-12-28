import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  readShapeCookie,
  SHAPE_COOKIE_MAX,
  shapeHash,
  withShape,
} from "@/components/dashboard/loading/shape-cookie";
import {
  isCount,
  isTally,
  ShapeSeedProvider,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";

/** The reload copy of the shape memory: what a hard load's HTML is sized by. */

const KEY = "list-shape:roster:ws-1";

test("a shape comes back under its hash, never its key", () => {
  const cookie = withShape(undefined, KEY, { rows: 3, label: "José" });
  expect(cookie).toMatch(/^[\w-]+$/);
  expect(readShapeCookie(cookie)).toEqual({
    [shapeHash(KEY)]: { rows: 3, label: "José" },
  });
  expect(atob(cookie.replaceAll("-", "+").replaceAll("_", "/"))).not.toContain(
    "ws-1",
  );
});

test("the newest shapes stay and the oldest go, within the limit", () => {
  let cookie: string | undefined;
  for (let i = 0; i < 200; i++)
    cookie = withShape(cookie, `list-shape:s${i}:w`, { rows: i, more: [i, i] });
  // Drawn again, an old one is new.
  cookie = withShape(cookie, "list-shape:s199:w", { rows: 1 });
  const seed = readShapeCookie(cookie);
  expect(cookie!.length).toBeLessThanOrEqual(SHAPE_COOKIE_MAX);
  expect(Object.keys(seed).length).toBeGreaterThan(20);
  expect(seed[shapeHash("list-shape:s199:w")]).toEqual({ rows: 1 });
  expect(seed[shapeHash("list-shape:s198:w")]).toBeDefined();
  expect(seed[shapeHash("list-shape:s0:w")]).toBeUndefined();
});

test("a shape too big to travel leaves the rest behind it alone", () => {
  const held = withShape(undefined, KEY, 4);
  const next = withShape(held, "list-shape:big:w", "x".repeat(5000));
  expect(readShapeCookie(next)).toEqual({ [shapeHash(KEY)]: 4 });
});

test("a cookie edited by hand is no shapes at all", () => {
  for (const value of [undefined, "", "%%%", btoa("{}"), btoa('[1,["a"]]')])
    expect(readShapeCookie(value)).toEqual({});
});

test("the server draws the shape the layout read, if it is one", () => {
  function Rows() {
    return React.createElement(
      "i",
      null,
      useRecalledShape("roster", "ws-1", isCount) ?? "default",
    );
  }
  const draw = (seed?: Record<string, unknown>) =>
    renderToStaticMarkup(
      seed
        ? React.createElement(
            ShapeSeedProvider,
            { value: seed },
            React.createElement(Rows),
          )
        : React.createElement(Rows),
    );
  expect(draw({ [shapeHash(KEY)]: 7 })).toBe("<i>7</i>");
  expect(draw({ [shapeHash(KEY)]: "seven" })).toBe("<i>default</i>");
  expect(draw()).toBe("<i>default</i>");
});

test("the server takes nothing bigger than a shape from the cookie", () => {
  const big = withShape(undefined, KEY, {
    groups: Array.from({ length: 400 }, () => 1),
  });
  expect(big.length).toBeLessThanOrEqual(SHAPE_COOKIE_MAX);
  expect(readShapeCookie(big)).toEqual({});
  const deep = withShape(big, "list-shape:ok:w", { rows: 3 });
  expect(readShapeCookie(deep)).toEqual({
    [shapeHash("list-shape:ok:w")]: { rows: 3 },
  });
});

test("a count is never more than a list could draw", () => {
  expect(isCount(0)).toBe(true);
  expect(isCount(500)).toBe(true);
  expect(isCount(501)).toBe(false);
  expect(isCount(100_000_000)).toBe(false);
  expect(isCount(-1)).toBe(false);
  expect(isCount(2.5)).toBe(false);
});

test("a number that is only printed may pass a list's ceiling", () => {
  // Admin Teams' pill reads "Programs 1,958": no row is drawn by it.
  expect(isTally(1958)).toBe(true);
  expect(isTally(0)).toBe(true);
  expect(isTally(-1)).toBe(false);
  expect(isTally(1.5)).toBe(false);
  expect(isTally(Number.MAX_SAFE_INTEGER)).toBe(false);
});
