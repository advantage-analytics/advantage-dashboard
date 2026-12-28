/**
 * SplitStep results JSON → normalized strokes.
 *
 * This is the ONLY place sentinels are handled. Spec §4.1 and handoff §6 both
 * call this non-negotiable, and the reason is that the failure is invisible:
 * a single -9999 surviving into AVG(speed) corrupts a match's statistics
 * without erroring, without looking wrong in the UI, and without appearing in
 * any log.
 *
 * Three sentinel forms exist in the wild:
 *   -9999.0   float fields (bounce_x_m, height_at_net_m, bounce_score, …)
 *   -9999     integer fields (bounce_frame)
 *   "None"    string fields (every ground-truth column, in 100% of rows)
 *
 * A fourth failure mode is not a sentinel at all and the spec does not mention
 * it: coordinates that are numerically fine but physically impossible, up to
 * `bounce_y_m: 371.7` on a court whose fence is at 18.3. One of the two sample
 * matches carries these on 15% of strokes. They are nulled here too, against
 * the playing enclosure defined in court.ts.
 */

import {
  isPlausibleCourtPosition,
  MAX_PLAUSIBLE_X_M,
  MAX_PLAUSIBLE_Y_M,
} from "./court";
import { orderedBounceFrame } from "./frame-clock";
import type {
  RawSplitStepStroke,
  SplitStepStroke,
  StrokeSide,
  StrokeType,
} from "./types";

/** Numeric sentinel the vendor uses for "not measured". */
export const NUMERIC_SENTINEL = -9999;
/** String sentinel the vendor uses for "not provided". */
const STRING_SENTINEL = "None";

const STROKE_TYPES: readonly string[] = ["serve", "groundstroke", "volley"];
const STROKE_SIDES: readonly string[] = ["forehand", "backhand", "overhead"];

/** A numeric field, or null if it carries the sentinel or isn't finite. */
export function num(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isFinite(value)) return null;
  // Compare with a tolerance: the sentinel appears as both -9999 and -9999.0,
  // and float round-tripping through JSON has been observed to shift it.
  if (Math.abs(value - NUMERIC_SENTINEL) < 1) return null;
  return value;
}

/**
 * The bounce frame, or null when it is missing, non-finite, the sentinel, or
 * earlier than the contact frame — `orderedBounceFrame` in frame-clock.ts,
 * the same rule the trajectories file applies in ball-paths.ts. A bounce with
 * no contact frame to anchor it is nulled too: nothing can order it, and the
 * fit in frame-clock.ts would skip that stroke's pair anyway.
 */
function bounceFrame(value: unknown, frame: number | null): number | null {
  return orderedBounceFrame(num(value), frame);
}

/** A string field, or null if it carries the sentinel or is blank. */
function str(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === STRING_SENTINEL) return null;
  return trimmed;
}

/**
 * A score string, with the vendor's undocumented NaN sentinel removed.
 *
 * `"nan-nan"` appears in `pred_set_score` and is a fourth sentinel form the
 * docs do not mention (they list only `-9999.0`, `-9999` and `"None"`).
 *
 * Deliberately NOT part of str(). The rule was originally there, which meant
 * it also ran over `pred_player_id` — and it matches the bare token "Nan", a
 * real given name. A player called Nan would have had every one of their
 * strokes dropped by normalizeStroke's `!playerLabel` guard, silently losing
 * half of every rally.
 */
function scoreStr(value: unknown): string | null {
  const trimmed = str(value);
  if (trimmed === null) return null;
  return /^nan([.-]|$)/i.test(trimmed) ? null : trimmed;
}

/** What the fit columns say of the ball off a stroke; nothing on older files. */
export function ballFit(
  raw: Pick<RawSplitStepStroke, "ball_fit_ok" | "bounce_source">,
): Pick<SplitStepStroke, "ballUntracked" | "ballFitPoor"> {
  if (raw.ball_fit_ok !== false) return {};
  return str(raw.bounce_source) === null
    ? { ballUntracked: true }
    : { ballFitPoor: true };
}

function strokeType(value: unknown): StrokeType | null {
  const s = str(value)?.toLowerCase();
  return s && STROKE_TYPES.includes(s) ? (s as StrokeType) : null;
}

function strokeSide(value: unknown): StrokeSide | null {
  const s = str(value)?.toLowerCase();
  return s && STROKE_SIDES.includes(s) ? (s as StrokeSide) : null;
}

/**
 * A coordinate pair, nulled together.
 *
 * Nulled as a pair on purpose: half a position is worse than none. A valid x
 * with a corrupt y would place a bounce at a real sideline and a nonsense
 * depth, which reads as a plausible shot on a court diagram.
 */
function position(
  rawX: unknown,
  rawY: unknown,
): { x: number | null; y: number | null } {
  const x = num(rawX);
  const y = num(rawY);
  if (x === null || y === null) return { x: null, y: null };
  if (!isPlausibleCourtPosition(x, y)) return { x: null, y: null };
  return { x, y };
}

export interface ParseOptions {
  /**
   * Trim start, in seconds, relative to the original video.
   *
   * The vendor's `time` is relative to the TRIMMED video they processed. Our
   * `points.video_time` / `shots.video_time` are relative to the original,
   * because that is what the player component seeks against. Adding the offset
   * here — once, at the boundary — is the whole of spec §3.6.
   */
  startTimeSeconds?: number;
}

export interface ParseResult {
  strokes: SplitStepStroke[];
  /** Rows dropped for being structurally unusable (no rally id, no time). */
  droppedCount: number;
}

/**
 * Normalize one raw stroke. Exported for tests; callers want parseStrokes.
 */
export function normalizeStroke(
  raw: RawSplitStepStroke,
  startTimeSeconds: number,
): SplitStepStroke | null {
  const rallyId = num(raw.pred_rally_id);
  const strokeNumber = num(raw.pred_rally_stroke_number);
  const time = num(raw.time);
  const playerLabel = str(raw.pred_player_id);

  // Without a rally, a position in it, a timestamp, and a hitter there is
  // nothing to derive. Drop rather than guess.
  if (
    rallyId === null ||
    strokeNumber === null ||
    time === null ||
    !playerLabel
  ) {
    return null;
  }

  const bounce = position(raw.bounce_x_m, raw.bounce_y_m);
  const player = position(raw.player_x_m, raw.player_y_m);
  const opponent = position(raw.opponent_x_m, raw.opponent_y_m);
  const frame = num(raw.frame);

  return {
    eventId: num(raw.event_id) ?? -1,
    videoTime: time + startTimeSeconds,
    trimmedFrame: frame ?? -1,
    bounceFrame: bounceFrame(raw.bounce_frame, frame),

    rallyId,
    strokeNumber,
    playerLabel,

    predPointScore: scoreStr(raw.pred_point_score),
    predGameScore: scoreStr(raw.pred_game_score),
    predSetScore: scoreStr(raw.pred_set_score),

    strokeType: strokeType(raw.stroke_type),
    strokeSide: strokeSide(raw.stroke_side),
    strokeScore: num(raw.stroke_score),
    sideScore: num(raw.side_score),

    playerX: player.x,
    playerY: player.y,
    opponentX: opponent.x,
    opponentY: opponent.y,

    // `ball_`-prefixed first: the vendor's announced rename. The old name
    // stays as the fallback so files from before it keep parsing.
    speedKmh: num(raw.ball_speed_kmh ?? raw.speed_kmh),
    spinType: str(raw.ball_spin_type ?? raw.spin_type),
    initialHeightM: num(raw.ball_initial_height_m ?? raw.initial_height_m),
    heightAtNetM: num(raw.ball_height_at_net_m ?? raw.height_at_net_m),
    angVelMagRpm: num(raw.ball_ang_vel_mag_rpm ?? raw.ang_vel_mag_rpm),
    netHit: raw.net_hit === true,

    bounceX: bounce.x,
    bounceY: bounce.y,
    bounceScore: num(raw.bounce_score),

    in: raw.in === true,
    lineConfidence: num(raw.line_confidence),
    // Only a file with the fit columns can say this, so the key is set only
    // when it does: older files parse exactly as before.
    ...ballFit(raw),
  };
}

/**
 * The results rows with one row per `event_id`.
 *
 * The vendor has been seen to cross-join two strokes it detected on the same
 * frame with the two rally slots they fill: job 4e0dac8e carries event 410
 * and event 411 twice each, once as stroke 12 by one player and once as
 * stroke 13 by the other, every measured field identical between an event's
 * copies. Kept as-is, the rally gains two phantom strokes and the label seed
 * writes one `event_id` twice into a session.
 *
 * Each repeated event keeps the first copy whose rally slot
 * (`pred_rally_id`, `pred_rally_stroke_number`) no kept row holds yet, so the
 * pair is matched one slot each, in file order — on 4e0dac8e that is the
 * pairing the player positions agree with. An event every copy of which
 * collides keeps its first copy. A row with no numeric `event_id` passes
 * through untouched; normalizeStroke judges it.
 */
export function uniqueRawStrokes(raw: readonly unknown[]): unknown[] {
  const eventId = (row: unknown): number | null =>
    row && typeof row === "object"
      ? num((row as RawSplitStepStroke).event_id)
      : null;
  const slot = (row: unknown): string => {
    const r = row as RawSplitStepStroke;
    return `${String(r.pred_rally_id)}:${String(r.pred_rally_stroke_number)}`;
  };

  const copies = new Map<number, number>();
  for (const row of raw) {
    const id = eventId(row);
    if (id !== null) copies.set(id, (copies.get(id) ?? 0) + 1);
  }
  if ([...copies.values()].every((n) => n === 1)) return [...raw];

  const kept = new Set<number>();
  const keptIds = new Set<number>();
  const slots = new Set<string>();
  raw.forEach((row, index) => {
    const id = eventId(row);
    if (id === null || copies.get(id) === 1) {
      kept.add(index);
      if (id !== null) slots.add(slot(row));
    }
  });
  raw.forEach((row, index) => {
    const id = eventId(row);
    if (id === null || copies.get(id) === 1 || keptIds.has(id)) return;
    if (slots.has(slot(row))) return;
    kept.add(index);
    keptIds.add(id);
    slots.add(slot(row));
  });
  raw.forEach((row, index) => {
    const id = eventId(row);
    if (id === null || copies.get(id) === 1 || keptIds.has(id)) return;
    kept.add(index);
    keptIds.add(id);
  });

  return raw.filter((_, index) => kept.has(index));
}

/**
 * Parse a full results payload.
 *
 * Accepts the parsed JSON array. Callers reading from Supabase Storage should
 * JSON.parse first — keeping this function off the I/O path is what makes it
 * testable against a fixture.
 */
export function parseStrokes(
  raw: unknown,
  options: ParseOptions = {},
): ParseResult {
  if (!Array.isArray(raw)) {
    throw new Error("SplitStep results must be a JSON array of stroke objects");
  }

  const startTimeSeconds = options.startTimeSeconds ?? 0;
  const strokes: SplitStepStroke[] = [];
  let droppedCount = 0;

  for (const row of uniqueRawStrokes(raw)) {
    const stroke = normalizeStroke(row as RawSplitStepStroke, startTimeSeconds);
    if (stroke) strokes.push(stroke);
    else droppedCount += 1;
  }

  return { strokes, droppedCount };
}

/** Re-exported so callers can report the geometry bounds they were held to. */
export const GEOMETRY_BOUNDS = {
  maxX: MAX_PLAUSIBLE_X_M,
  maxY: MAX_PLAUSIBLE_Y_M,
} as const;
