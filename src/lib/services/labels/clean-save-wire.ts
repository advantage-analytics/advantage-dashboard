/**
 * Clean match: a cleaning's rows on their way to the server. A shot nobody
 * touched carries its seed twice over (the row and `seed` say the same), so
 * the seed is dropped on the way and rebuilt on arrival: a long match stays
 * inside a server action's body limit.
 *
 * Pure, no I/O, safe on both sides.
 */

import type { LabelPoint, LabelShot } from "./session";

export type WireShot = Omit<LabelShot, "seed"> & { seed?: LabelShot["seed"] };
export type WirePoint = Omit<LabelPoint, "shots"> & { shots: WireShot[] };

function seedOf(shot: Omit<LabelShot, "seed">): NonNullable<LabelShot["seed"]> {
  return {
    hitter: shot.hitter,
    stroke: shot.stroke,
    result: shot.result,
    spin: shot.spin,
    contact_x: shot.contactX,
    contact_y: shot.contactY,
    landing_x: shot.landingX,
    landing_y: shot.landingY,
    video_time: shot.videoTime,
  };
}

function sameSeed(shot: LabelShot): boolean {
  if (!shot.seed) return false;
  const own: Record<string, unknown> = { ...seedOf(shot) };
  const seed: Record<string, unknown> = { ...shot.seed };
  const keys = Object.keys(seed);
  return (
    keys.length === Object.keys(own).length &&
    keys.every((key) => seed[key] === own[key])
  );
}

export function packRows(rows: readonly LabelPoint[]): WirePoint[] {
  return rows.map((point) => ({
    ...point,
    shots: point.shots.map((shot) => {
      if (!sameSeed(shot)) return shot;
      const { seed: _same, ...rest } = shot;
      return rest;
    }),
  }));
}

export function unpackRows(rows: readonly WirePoint[]): LabelPoint[] {
  return rows.map((point) => ({
    ...point,
    shots: point.shots.map((shot) =>
      "seed" in shot && shot.seed !== undefined
        ? (shot as LabelShot)
        : ({ ...shot, seed: seedOf(shot) } as LabelShot),
    ),
  }));
}
