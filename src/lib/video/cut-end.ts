/**
 * Where a cut can end without losing a frame.
 *
 * H.264 stores frames out of display order: a group is written as its last
 * frame, then the ones between. Mediabunny copies in stored order and stops at
 * the first frame past the end with nothing wanted after it, so an end inside
 * a group keeps the group's last frame and drops the one shown before it. The
 * copy is then one frame short: 24.9998 fps for a 25 fps recording, which the
 * vendor's 25.0 gate refuses as "video is 25.00 fps" (Van Loben Sels v Juuhl
 * Sivertsen, 2026-12-15; on that file 4 end points in 10 did it).
 *
 * Other tools cut the same way, so a file can also arrive with the hole
 * already in it (Ivashka v Radulov, 2026-12-22).
 */

import {
  EncodedPacketSink,
  MP4,
  QTFF,
  type Input,
  type InputFormat,
} from "mediabunny";

import { STEADY_LOW_VIDEO_FPS } from "@/lib/services/splitstep/config";

/** How far back from the end a hole is looked for. */
const TAIL_SECONDS = 1;
/** Stored-order frames past the end before the group is known to be over. */
const LOOKAHEAD_PACKETS = 16;
/** A key frame further back than this is not a recording we can plan for. */
const MAX_PACKETS = 5_000;
/** A step this many times the usual one is a missing frame. */
const HOLE_FACTOR = 1.5;

export interface CutEnd {
  endSeconds: number;
  /**
   * The end moved back past a missing frame, so the file is worth cutting even
   * when the whole clip was kept.
   */
  repairsTail: boolean;
}

/**
 * The end to cut at, given the frames around it in stored order. The requested
 * end is returned unchanged when it already falls between groups.
 *
 * Moving on to the end of the group never drops a selected frame. Moving back
 * past a hole does, a few of them, so it is only done where the hole costs the
 * upload: a steady `STEADY_LOW_VIDEO_FPS` recording, which has no margin over
 * the vendor's gate.
 */
export function planCutEnd(
  storedTimestamps: readonly number[],
  endSeconds: number,
): CutEnd {
  const unchanged: CutEnd = { endSeconds, repairsTail: false };
  const count = storedTimestamps.length;
  if (count < 3) return unchanged;

  // After stored frame i, everything shown up to `lastShown[i]` is in hand
  // exactly when nothing stored later is shown before it.
  const lastShown: number[] = [];
  for (const timestamp of storedTimestamps) {
    lastShown.push(Math.max(lastShown.at(-1) ?? -Infinity, timestamp));
  }
  const nextShown = new Array<number>(count).fill(Infinity);
  for (let i = count - 2; i >= 0; i--) {
    nextShown[i] = Math.min(nextShown[i + 1], storedTimestamps[i + 1]);
  }
  const isGroupEnd = (i: number) => nextShown[i] > lastShown[i];
  /** Halfway to the next frame, so rounding can't land it on either. */
  const between = (i: number) =>
    nextShown[i] === Infinity ? endSeconds : (lastShown[i] + nextShown[i]) / 2;

  const last = storedTimestamps.findIndex(
    (_, i) => isGroupEnd(i) && nextShown[i] >= endSeconds,
  );
  if (last === -1) return unchanged;
  const forward =
    lastShown[last] < endSeconds
      ? unchanged
      : { endSeconds: between(last), repairsTail: false };

  const shown = storedTimestamps.slice(0, last + 1).sort((a, b) => a - b);
  const steps = shown.slice(1).map((timestamp, i) => timestamp - shown[i]);
  const usual = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)];
  const steadyLow = Math.abs(usual * STEADY_LOW_VIDEO_FPS - 1) < 0.02;
  if (!steadyLow) return forward;

  const hole = steps.findIndex(
    (step, i) =>
      step > usual * HOLE_FACTOR && shown[i] >= lastShown[last] - TAIL_SECONDS,
  );
  if (hole === -1) return forward;
  for (let i = last - 1; i >= 0; i--) {
    if (isGroupEnd(i) && lastShown[i] <= shown[hole]) {
      return { endSeconds: between(i), repairsTail: true };
    }
  }
  return forward;
}

/**
 * `planCutEnd` for a real file. Falls back to the requested end for anything
 * it can't read cheaply: only MP4 and MOV index their frames, and another
 * container could mean reading the whole file to find the last second.
 */
export async function readCutEnd(
  input: Input,
  endSeconds: number,
): Promise<CutEnd> {
  const unchanged: CutEnd = { endSeconds, repairsTail: false };
  try {
    const format: InputFormat = await input.getFormat();
    if (format !== MP4 && format !== QTFF) return unchanged;
    const track = await input.getPrimaryVideoTrack();
    if (!track) return unchanged;
    const sink = new EncodedPacketSink(track);
    const metadataOnly = { metadataOnly: true };
    const from =
      (await sink.getKeyPacket(
        Math.max(0, endSeconds - TAIL_SECONDS),
        metadataOnly,
      )) ?? (await sink.getFirstPacket(metadataOnly));
    if (!from) return unchanged;

    const stored: number[] = [];
    let past = 0;
    for await (const packet of sink.packets(from, undefined, metadataOnly)) {
      stored.push(packet.timestamp);
      past = packet.timestamp >= endSeconds ? past + 1 : 0;
      if (past >= LOOKAHEAD_PACKETS) break;
      if (stored.length >= MAX_PACKETS) return unchanged;
    }
    return planCutEnd(stored, endSeconds);
  } catch {
    return unchanged;
  }
}
