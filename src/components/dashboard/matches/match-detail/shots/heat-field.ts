import {
  heatBoundsFor,
  RETURN_COURT,
  SERVE_COURT,
  SERVE_DEPTH_UNITS_PER_METER,
  SERVE_LATERAL_UNITS_PER_METER,
  UNITS_PER_METER,
  VIEWER_COURT,
  type HeatBounds,
} from "./court-geometry";
import { isPlacementRow, type Cut, type VizDot } from "./viz-model";

/**
 * The Heat chart, computed and not drawn (`heat-layer.tsx` draws it): a
 * smoothed map of where the shots are, cut into clear steps of strength, each
 * step coloured by who won the points around it. Plain SVG paths, so it draws
 * on the server and stays sharp at any zoom.
 *
 * `spotAt` is its label's figures: the shots inside the circle drawn round
 * the pointer, so the number and the picture are the same shots.
 *
 * Attribution (guardrails §4): "won" is the dot's own outcome, which
 * `computeViz` resolved against the subject.
 */

/** The hover circle's radius: 3 ft. The two half courts are not drawn to one
 *  scale across and down, so it is the mean of the two. */
const REACH_M = 0.9144;
/** How far one shot's weight spreads, in metres: wider when there are few. */
const spreadFor = (shots: number) =>
  shots > 300 ? 0.51 : shots > 100 ? 0.62 : 0.78;
/** Who won is read over a wider area than where the shots are, so one point
 *  does not flip a colour. */
const TONE_SPREAD = 1.5;
/** Even points added to every place, so a few shots lean toward even. */
const EVEN_POINTS = 3;
/** How far from 50% a place must be to take a colour. */
const TONE_EDGE = 0.034;
/** Steps of strength, and the share of the busiest place each end sits at. */
export const HEAT_STEPS = 5;
const FAINTEST = 0.11;
const STRONGEST = 0.82;
/** Court units between two readings of the map. */
const GRID = 2;

/**
 * - `card`: the wall card's own half courts (`RETURN_COURT`, lying on its
 *   side; `SERVE_COURT` for a serve).
 * - `viewer`: the opened court (`VIEWER_COURT`), upright. Its far half is
 *   `SERVE_COURT`'s own box, so a serve is one map in both.
 */
export type HeatFrame = "card" | "viewer";
export type HeatTone = "won" | "even" | "lost";

interface HeatShot {
  cx: number;
  cy: number;
  won: boolean;
}

export interface HeatLayerPath {
  tone: HeatTone;
  /** 0 is the faintest step, `HEAT_STEPS - 1` the strongest. */
  step: number;
  d: string;
}

export interface HeatField {
  /** In drawing order: a later path covers an earlier one. */
  layers: HeatLayerPath[];
  shots: HeatShot[];
  bounds: HeatBounds;
  /** The hover circle's radius, in court units. */
  radius: number;
  /** Every shot the map reads, for the label's average. */
  total: number;
  totalWon: number;
}

/** The hover circle's centre and what is inside it. */
export interface HeatSpot {
  x: number;
  y: number;
  count: number;
  won: number;
}

const VIEWER_BOUNDS: HeatBounds = {
  xMin: VIEWER_COURT.viewBox.minX,
  xMax: VIEWER_COURT.viewBox.minX + VIEWER_COURT.viewBox.w,
  yMin: VIEWER_COURT.viewBox.minY,
  yMax: VIEWER_COURT.viewBox.minY + VIEWER_COURT.viewBox.h,
};

/** The cuts whose zones count only balls that landed in: their heat reads
 *  only those too, and stops at the singles lines. Errors and approaches
 *  keep every landing, and a contact is left where it was struck. */
function landsIn(cut: Cut): boolean {
  return cut === "returnPlacement" || cut === "rallyPlacement";
}

/** Where the map may be drawn, and the court's units to a metre there. */
function frameFor(
  cut: Cut,
  frame: HeatFrame,
): { bounds: HeatBounds; perMetreX: number; perMetreY: number } {
  const serve = cut === "serve";
  if (serve || frame === "viewer")
    return {
      bounds:
        serve || landsIn(cut)
          ? {
              xMin: SERVE_COURT.singlesLeft,
              xMax: SERVE_COURT.singlesRight,
              yMin: serve
                ? SERVE_COURT.serviceLineY
                : VIEWER_COURT.farBaselineY,
              yMax: SERVE_COURT.netY,
            }
          : VIEWER_BOUNDS,
      perMetreX: SERVE_LATERAL_UNITS_PER_METER,
      perMetreY: SERVE_DEPTH_UNITS_PER_METER,
    };
  return {
    bounds: landsIn(cut)
      ? {
          xMin: RETURN_COURT.netX,
          xMax: RETURN_COURT.nearBaselineX,
          yMin: RETURN_COURT.singlesTop,
          yMax: RETURN_COURT.singlesBottom,
        }
      : heatBoundsFor(cut),
    perMetreX: UNITS_PER_METER,
    perMetreY: UNITS_PER_METER,
  };
}

/** The shots the map reads. A net ball has no landing spot, so only Errors
 *  keeps it, at the net where its dot sits: a map of misses without them hides
 *  the commonest one. A missed serve is a fault, not a point, so it is left out
 *  as Zones leaves it. */
function shotsRead(cut: Cut, dots: readonly VizDot[]): VizDot[] {
  return dots.filter(
    (d) =>
      (cut === "errors" || !d.atNet) &&
      !(cut === "serve" && d.outcome === "miss") &&
      (!landsIn(cut) || isPlacementRow(d)),
  );
}

/** Evenly spaced readings from `min` to `max`, both included. */
function readings(min: number, max: number): number[] {
  const steps = Math.max(1, Math.round((max - min) / GRID));
  return Array.from(
    { length: steps + 1 },
    (_, i) => min + ((max - min) * i) / steps,
  );
}

/** Every shot's bell curve added up at each reading, row by row. */
function smooth(
  shots: readonly HeatShot[],
  xs: readonly number[],
  ys: readonly number[],
  spreadX: number,
  spreadY: number,
): Float64Array {
  const sum = new Float64Array(xs.length * ys.length);
  const near = (at: readonly number[], centre: number, spread: number) => {
    const weights: [number, number][] = [];
    at.forEach((v, i) => {
      const t = (v - centre) / spread;
      if (Math.abs(t) <= 3.5) weights.push([i, Math.exp(-0.5 * t * t)]);
    });
    return weights;
  };
  for (const shot of shots) {
    const across = near(xs, shot.cx, spreadX);
    for (const [j, down] of near(ys, shot.cy, spreadY))
      for (const [i, weight] of across) sum[j * xs.length + i] += weight * down;
  }
  return sum;
}

/**
 * The outline of everywhere `at` is above zero, as closed loops (marching
 * squares). Outside the readings counts as below zero at the edge itself, so
 * a shape that reaches the bounds is cut along them.
 */
function outline(
  at: (index: number) => number,
  xs: readonly number[],
  ys: readonly number[],
): string {
  const w = xs.length;
  const h = ys.length;
  const value = (i: number, j: number) =>
    i < 0 || j < 0 || i >= w || j >= h ? -1 : at(j * w + i);
  const clamp = (i: number, size: number) => Math.min(size - 1, Math.max(0, i));

  const points = new Map<number, string>();
  const next = new Map<number, number>();
  const cross = (i: number, j: number, down: boolean): number => {
    const id = 2 * ((j + 1) * (w + 2) + (i + 1)) + (down ? 1 : 0);
    if (!points.has(id)) {
      const a = value(i, j);
      const b = down ? value(i, j + 1) : value(i + 1, j);
      const t = a / (a - b);
      const x0 = xs[clamp(i, w)];
      const y0 = ys[clamp(j, h)];
      const x = down ? x0 : x0 + t * (xs[clamp(i + 1, w)] - x0);
      const y = down ? y0 + t * (ys[clamp(j + 1, h)] - y0) : y0;
      points.set(id, `${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return id;
  };

  for (let j = -1; j < h; j++)
    for (let i = -1; i < w; i++) {
      const corners = [
        value(i, j),
        value(i + 1, j),
        value(i + 1, j + 1),
        value(i, j + 1),
      ];
      const inside = corners.map((v) => v > 0);
      if (inside.every((v) => v === inside[0])) continue;
      // Round the square: where the shape is left, and where it is entered.
      const edges = [
        () => cross(i, j, false),
        () => cross(i + 1, j, true),
        () => cross(i, j + 1, false),
        () => cross(i, j, true),
      ];
      const crossed = edges.flatMap((edge, k) =>
        inside[k] === inside[(k + 1) % 4]
          ? []
          : [{ id: edge(), leaves: inside[k] }],
      );
      // Two opposite corners in and two out: joined through the middle or
      // not, by what the middle reads.
      const joined = corners.reduce((a, b) => a + b, 0) > 0;
      crossed.forEach((edge, k) => {
        if (!edge.leaves) return;
        const step = joined ? 1 : crossed.length - 1;
        next.set(edge.id, crossed[(k + step) % crossed.length].id);
      });
    }

  let d = "";
  while (next.size > 0) {
    let id = next.keys().next().value as number;
    let command = "M";
    while (next.has(id)) {
      d += command + points.get(id);
      command = "L";
      const to = next.get(id)!;
      next.delete(id);
      id = to;
    }
    d += "Z";
  }
  return d;
}

export function buildHeatField(
  cut: Cut,
  dots: readonly VizDot[],
  frame: HeatFrame,
  /** Where one dot is drawn on that frame. */
  project: (dot: VizDot) => { cx: number; cy: number },
): HeatField {
  const { bounds, perMetreX, perMetreY } = frameFor(cut, frame);
  const shots = shotsRead(cut, dots).map((dot) => {
    const { cx, cy } = project(dot);
    return { cx, cy, won: dot.outcome === "won" };
  });
  const won = shots.filter((s) => s.won);
  const field: HeatField = {
    layers: [],
    shots,
    bounds,
    radius: REACH_M * Math.sqrt(perMetreX * perMetreY),
    total: shots.length,
    totalWon: won.length,
  };
  if (shots.length === 0) return field;

  const xs = readings(bounds.xMin, bounds.xMax);
  const ys = readings(bounds.yMin, bounds.yMax);
  const spread = spreadFor(shots.length);
  const read = (from: readonly HeatShot[], wider: number) =>
    smooth(
      from,
      xs,
      ys,
      spread * wider * perMetreX,
      spread * wider * perMetreY,
    );
  const count = read(shots, 1);
  const busiest = count.reduce((a, b) => Math.max(a, b), 0);
  // Every shot fell outside the court the map is drawn on.
  if (busiest === 0) return field;
  const near = read(shots, TONE_SPREAD);
  const nearWon = read(won, TONE_SPREAD);
  const lean = (i: number) =>
    (nearWon[i] + EVEN_POINTS / 2) / (near[i] + EVEN_POINTS) - 0.5;

  // Every error is a point lost, so an errors map has the one colour. The
  // even steps lie under the coloured ones, so no seam shows between two.
  const tones: { tone: HeatTone; margin: (i: number) => number }[] =
    cut === "errors"
      ? [{ tone: "lost", margin: () => 1 }]
      : [
          { tone: "even", margin: () => 1 },
          { tone: "won", margin: (i) => (lean(i) - TONE_EDGE) * 7 },
          { tone: "lost", margin: (i) => (-lean(i) - TONE_EDGE) * 7 },
        ];
  for (const { tone, margin } of tones)
    for (let step = 0; step < HEAT_STEPS; step++) {
      const level = FAINTEST + ((STRONGEST - FAINTEST) * step) / HEAT_STEPS;
      const d = outline(
        (i) => Math.min(count[i] / busiest - level, margin(i)),
        xs,
        ys,
      );
      if (d !== "") field.layers.push({ tone, step, d });
    }
  return field;
}

/** What the hover circle centred on a point holds, or null where there is
 *  nothing in it to read. */
export function spotAt(
  field: HeatField,
  x: number,
  y: number,
): HeatSpot | null {
  let count = 0;
  let won = 0;
  for (const shot of field.shots) {
    if (Math.hypot(shot.cx - x, shot.cy - y) > field.radius) continue;
    count++;
    if (shot.won) won++;
  }
  return count === 0 ? null : { x, y, count, won };
}
