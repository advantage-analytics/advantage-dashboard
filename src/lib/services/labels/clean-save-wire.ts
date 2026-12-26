/**
 * Clean match: a cleaning's rows on their way to the server. A shot nobody
 * touched carries its seed twice over (the row and `seed` say the same), so
 * the seed is dropped on the way and rebuilt on arrival: a long match stays
 * inside a server action's body limit.
 *
 * Pure, no I/O, safe on both sides.
 */

import {
  LABEL_ENDINGS,
  LABEL_SHOT_RESULTS,
  LABEL_SIDES,
  LABEL_SPINS,
  LABEL_STROKES,
} from "./edit";
import type { LabelPoint, LabelShot } from "./session";
import { parseLabelStartScore } from "./session-fields";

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

/**
 * A second list of a match's rows: which they are, in order, and only the ones
 * that are not as in the list sent beside it.
 */
export interface WireAgainst {
  ids: string[];
  rows: WirePoint[];
}

/** `rows` beside `other`: two whole copies of a long match are too much. */
export function packAgainst(
  rows: readonly WirePoint[],
  other: readonly WirePoint[],
): WireAgainst {
  const there = new Map(other.map((row) => [row.id, JSON.stringify(row)]));
  return {
    ids: rows.map((row) => row.id),
    rows: rows.filter((row) => there.get(row.id) !== JSON.stringify(row)),
  };
}

/** The same row named twice: no check sends that, and each is a whole copy. */
export const repeats = (ids: readonly string[]) =>
  new Set(ids).size !== ids.length;

/** Five times the longest match there is (201 points, 1,229 shots; 2026). */
const MOST_ROWS = 1000;
const MOST_SHOTS = 6000;

/** A set, a game or a count of either: the scoring counts up from it. */
const smallCount = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1000;

/** No check sends this many rows or shots, the same row twice, or set -5. */
export function tooMany(rows: readonly WirePoint[]): boolean {
  if (rows.length > MOST_ROWS || repeats(rows.map((row) => row.id))) {
    return true;
  }
  let shots = 0;
  for (const { shots: own, setNumber, gameNumber } of rows) {
    // Anything else says any length it likes.
    if (!Array.isArray(own)) return true;
    shots += own.length;
    if (shots > MOST_SHOTS) return true;
    if (setNumber !== null && !smallCount(setNumber)) return true;
    if (gameNumber !== null && !smallCount(gameNumber)) return true;
  }
  return false;
}

/**
 * Every side, stroke, call, spin and ending is one there is, or none: what a
 * row is stored as is looked up by them. For rows `tooMany` let through.
 */
export function knownWords(rows: readonly WirePoint[]): boolean {
  const among = (list: readonly string[], ...values: unknown[]) =>
    values.every((value) => value == null || list.includes(value as string));
  return rows.every(
    (row) =>
      among(LABEL_SIDES, row.server, row.winner, row.endedBy) &&
      among(LABEL_ENDINGS, row.ending) &&
      row.shots.every(
        (shot) =>
          among(LABEL_SIDES, shot.hitter) &&
          among(LABEL_STROKES, shot.stroke) &&
          among(LABEL_SHOT_RESULTS, shot.result) &&
          among(LABEL_SPINS, shot.spin),
      ),
  );
}

/** The score a check began at is one, or none was given. */
export function soundScore(start: unknown): boolean {
  if (start == null) return true;
  const score = parseLabelStartScore(start);
  return (
    score !== null &&
    [...score.sets, ...score.games, ...score.points].every(smallCount)
  );
}

/**
 * A save as it arrived, or null. Only text is read: anything else is turned
 * into text first, and a list can name one long piece of it any number of
 * times.
 */
export function readSent(sent: unknown): unknown {
  if (typeof sent !== "string") return null;
  try {
    return JSON.parse(sent);
  } catch {
    return null;
  }
}

/**
 * Whether a save nobody heard back from added a point that is stored now and
 * that the check does not know is: it landed, though no point it began from
 * looks any different.
 */
export function addedUnheard(
  sourceIds: readonly string[],
  unanswered: readonly string[] | undefined,
  stored: ReadonlyMap<string, unknown>,
): boolean {
  if (!unanswered) return false;
  const known = new Set(sourceIds);
  return unanswered.some((id) => stored.has(id) && !known.has(id));
}

export function unpackAgainst(
  { ids, rows }: WireAgainst,
  other: readonly WirePoint[],
): WirePoint[] {
  const byId = new Map([...other, ...rows].map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
