import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  createStallWatch,
  stallLimitMs,
  TRIM_CANCEL_GRACE_MS,
  TRIM_READING_STALL_MS,
  TRIM_STALL_MS,
  TRIM_START_MS,
  TRIM_WATCH_INTERVAL_MS,
} from "@/lib/video/trim-watchdog";

/**
 * A cut whose worker goes silent is stopped, not waited on (2026-12-05: three
 * uploads sat on "Starting…" for up to thirteen minutes, and Cancel waited
 * with them). The rule is pure; the wiring is pinned by source, as in
 * `trim-copy-fallback.spec.ts`.
 */
const source = (path: string) => readFileSync(resolve(path), "utf8");
const STEP = TRIM_WATCH_INTERVAL_MS;

test("a worker that keeps talking is never stopped", () => {
  const watch = createStallWatch(0);
  for (let now = STEP; now <= TRIM_STALL_MS * 3; now += STEP) {
    watch.heard(now - 1);
    expect(watch.tick(now, TRIM_STALL_MS)).toBe(false);
  }
});

test("a worker silent from the start is stopped at the limit, not before", () => {
  const watch = createStallWatch(0);
  for (let now = STEP; now < TRIM_STALL_MS; now += STEP) {
    expect(watch.tick(now, TRIM_STALL_MS)).toBe(false);
  }
  expect(watch.tick(TRIM_STALL_MS, TRIM_STALL_MS)).toBe(true);
});

test("silence is counted from the worker's last word", () => {
  const watch = createStallWatch(0);
  watch.heard(60_000);
  for (let now = 60_000 + STEP; now < 60_000 + TRIM_STALL_MS; now += STEP) {
    expect(watch.tick(now, TRIM_STALL_MS)).toBe(false);
  }
  expect(watch.tick(60_000 + TRIM_STALL_MS, TRIM_STALL_MS)).toBe(true);
});

test("a computer that slept adds one check's worth of silence, not the hours", () => {
  const watch = createStallWatch(0);
  expect(watch.tick(STEP, TRIM_STALL_MS)).toBe(false);
  // The next check arrives an hour late. It is not an hour of silence.
  const woke = STEP + 60 * 60_000;
  expect(watch.tick(woke, TRIM_STALL_MS)).toBe(false);
  // A worker still silent after waking is stopped once the rest has passed.
  const counted = STEP + STEP * 3;
  const left = TRIM_STALL_MS - counted;
  for (let passed = STEP; passed < left; passed += STEP) {
    expect(watch.tick(woke + passed, TRIM_STALL_MS)).toBe(false);
  }
  expect(watch.tick(woke + left, TRIM_STALL_MS)).toBe(true);
});

test("a hidden tab, checked once a minute, still stops a silent worker", () => {
  // Restarting the clock on every late check left such a tab waiting forever.
  const watch = createStallWatch(0);
  const MINUTE = 60_000;
  let stoppedAt = 0;
  for (let now = MINUTE; now <= 30 * MINUTE && !stoppedAt; now += MINUTE) {
    if (watch.tick(now, TRIM_STALL_MS)) stoppedAt = now;
  }
  // Each check counts three intervals: 15 s of the 120 s, so the eighth.
  expect(stoppedAt).toBe(8 * MINUTE);
});

test("a worker that never starts is given seconds, and a length read is given minutes", () => {
  expect(stallLimitMs("starting")).toBe(TRIM_START_MS);
  expect(TRIM_START_MS).toBeLessThanOrEqual(30_000);
  expect(stallLimitMs("reading")).toBe(TRIM_READING_STALL_MS);
  expect(TRIM_READING_STALL_MS).toBeGreaterThan(TRIM_STALL_MS);
  for (const stage of ["storage", "planning", "writing", "finishing"] as const)
    expect(stallLimitMs(stage)).toBe(TRIM_STALL_MS);

  const watch = createStallWatch(0);
  for (let now = STEP; now < TRIM_START_MS; now += STEP) {
    expect(watch.tick(now, stallLimitMs("starting"))).toBe(false);
  }
  expect(watch.tick(TRIM_START_MS, stallLimitMs("starting"))).toBe(true);
});

test("Cancel waits on the worker for a moment, not for an answer", () => {
  expect(TRIM_CANCEL_GRACE_MS).toBeLessThanOrEqual(2_000);
  const trim = source("src/lib/video/trim.ts");
  expect(trim).toContain('() => settle({ type: "cancelled" }),');
  expect(trim).toContain("TRIM_CANCEL_GRACE_MS,");
});

test("a stalled worker becomes a skip that names the step, and every message resets the clock", () => {
  const trim = source("src/lib/video/trim.ts");
  expect(trim).toContain('cause: "worker-stalled",');
  expect(trim).toContain("detail: `stalled while ${stage}`,");
  expect(trim).toContain("watch.heard(Date.now());");
  // The limit is the one for the step the worker last named.
  expect(trim).toContain("watch.tick(Date.now(), stallLimitMs(stage))");
  // Every way out clears the timers, so nothing fires after the answer.
  expect(trim).toContain("clearInterval(watchTimer);");
  expect(trim).toContain("clearTimeout(cancelTimer);");
});

test("the worker names each step before it starts it", () => {
  const worker = source("src/lib/video/trim.worker.ts");
  const order = ["reading", "storage", "planning", "writing", "finishing"].map(
    (stage) => worker.indexOf(`post({ type: "stage", stage: "${stage}" });`),
  );
  expect(order.every((at) => at > 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // Before the await it guards, not after.
  expect(order[0]).toBeLessThan(worker.indexOf("input.computeDuration()"));
  expect(order[1]).toBeLessThan(
    worker.indexOf("navigator.storage.getDirectory()"),
  );
  expect(order[3]).toBeLessThan(worker.indexOf("createSyncAccessHandle()"));
});
