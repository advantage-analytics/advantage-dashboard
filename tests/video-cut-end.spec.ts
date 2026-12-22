import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  Conversion,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";

import { planCutEnd, readCutEnd } from "@/lib/video/cut-end";
import { CONVERSION_TRACKS } from "@/lib/video/trim-plan";

/**
 * A cut that ends inside a group of H.264 frames lost one of them, and the
 * vendor refused the 25 fps match it came from (2026-12-15). These run the
 * worker's own Conversion settings on real B-frame footage.
 */
const fixture = (name: string) =>
  readFileSync(resolve(__dirname, "fixtures/match-video", name));
const open = (bytes: Uint8Array | ArrayBuffer) =>
  new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });

async function shownTimestamps(bytes: Uint8Array | ArrayBuffer) {
  const track = await open(bytes).getPrimaryVideoTrack();
  const shown: number[] = [];
  for await (const packet of new EncodedPacketSink(track!).packets(
    undefined,
    undefined,
    { metadataOnly: true },
  )) {
    shown.push(packet.timestamp);
  }
  return shown.sort((a, b) => a - b);
}

async function cut(bytes: Uint8Array | ArrayBuffer, end: number) {
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: false }),
    target: new BufferTarget(),
  });
  const conversion = await Conversion.init({
    input: open(bytes),
    output,
    tracks: CONVERSION_TRACKS,
    trim: { start: 0, end },
    copy: { mode: "forced", shiftTolerance: 0, boundaryPolicy: "expand" },
    showWarnings: false,
  });
  await conversion.execute();
  return output.target.buffer!;
}

const holes = (shown: number[], fps: number) =>
  shown.slice(1).filter((t, i) => t - shown[i] > 1.5 / fps).length;

/** Every half frame across the second second of the clip. */
const endPoints = (fps: number) =>
  Array.from({ length: fps * 2 }, (_, i) => 2 + i / (fps * 2) + 0.001);

for (const fps of [25, 30]) {
  test(`no end point loses a frame at ${fps} fps, and none cuts short`, async () => {
    const bytes = fixture(`h264-bframes-${fps}.mp4`);
    const source = await shownTimestamps(bytes);
    let lostBefore = 0;
    for (const end of endPoints(fps)) {
      lostBefore += holes(await shownTimestamps(await cut(bytes, end)), fps);

      const plan = await readCutEnd(open(bytes), end);
      expect(plan.repairsTail).toBe(false);
      // Later than asked by less than one group, never earlier.
      expect(plan.endSeconds).toBeGreaterThanOrEqual(end);
      expect(plan.endSeconds - end).toBeLessThan(4 / fps);

      const shown = await shownTimestamps(await cut(bytes, plan.endSeconds));
      expect(holes(shown, fps), `end ${end}`).toBe(0);
      expect(shown.length).toBeGreaterThanOrEqual(
        source.filter((t) => t < end).length,
      );
    }
    // Without this the spec would pass on footage that proves nothing.
    expect(lostBefore).toBeGreaterThan(0);
  });
}

/** What another tool's cut looks like: the fixture, cut the old way. */
async function withHoleAtEnd(fps: number) {
  const bytes = fixture(`h264-bframes-${fps}.mp4`);
  for (const end of endPoints(fps)) {
    const damaged = await cut(bytes, end);
    if (holes(await shownTimestamps(damaged), fps) > 0) return damaged;
  }
  throw new Error("no end point left a hole");
}

test("a 25 fps file that arrives with the hole is cut just before it", async () => {
  const damaged = await withHoleAtEnd(25);
  const before = await shownTimestamps(damaged);
  const plan = await readCutEnd(
    open(damaged),
    await open(damaged).computeDuration(),
  );
  expect(plan.repairsTail).toBe(true);

  const after = await shownTimestamps(await cut(damaged, plan.endSeconds));
  expect(holes(after, 25)).toBe(0);
  expect(before.length - after.length).toBeLessThanOrEqual(4);
});

test("a 30 fps file with the same hole keeps every frame it has", async () => {
  // Nothing refuses 29.9998 fps, so dropping frames would buy nothing.
  const damaged = await withHoleAtEnd(30);
  const duration = await open(damaged).computeDuration();
  expect(await readCutEnd(open(damaged), duration)).toEqual({
    endSeconds: duration,
    repairsTail: false,
  });
});

test("a whole, undamaged 25 fps file is left alone", async () => {
  const bytes = fixture("h264-bframes-25.mp4");
  const duration = await open(bytes).computeDuration();
  expect(await readCutEnd(open(bytes), duration)).toEqual({
    endSeconds: duration,
    repairsTail: false,
  });
});

test("containers without a frame index keep the end as asked", async () => {
  for (const name of ["vp9.webm", "vp9.mkv", "audio-only.webm"]) {
    expect(await readCutEnd(open(fixture(name)), 0.5), name).toEqual({
      endSeconds: 0.5,
      repairsTail: false,
    });
  }
});

test("frames stored in display order never move the end", () => {
  const stored = Array.from({ length: 50 }, (_, i) => i / 25);
  expect(planCutEnd(stored, 1.01)).toEqual({
    endSeconds: 1.01,
    repairsTail: false,
  });
  expect(planCutEnd([], 1)).toEqual({ endSeconds: 1, repairsTail: false });
});
