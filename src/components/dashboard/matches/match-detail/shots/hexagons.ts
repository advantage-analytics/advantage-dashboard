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
 * The Heat chart as hexagons, computed and not drawn (`hex-layer.tsx` draws
 * them): an even grid of cells, each reading the shots within 3 ft of its
 * centre. ONE count sizes the hexagon, colours it and fills its label, so the
 * three cannot disagree. Neighbouring cells share shots, so their counts do
 * not add up to the court's.
 *
 * Attribution (guardrails §4): "won" is the dot's own outcome, which
 * `computeViz` resolved against the subject.
 */

/** A hexagon's four sizes, fewest shots first, as shares of its cell. */
export const HEX_SIZES = [0.46, 0.64, 0.82, 1] as const;
/** How near a shot must be to count for a cell. */
const REACH_M = 0.9144;
/** Points either side of 50% at which the colour is at full strength. */
const FULL_AT = 0.2;
/** Cells across the singles court. */
const ACROSS = { serve: 21, landing: 16 } as const;
/** Clear space round a full-size hexagon, in court units. */
const GAP = 0.6;

/**
 * - `card`: the wall card's own half courts (`RETURN_COURT`, lying on its
 *   side; `SERVE_COURT` for a serve).
 * - `viewer`: the opened court (`VIEWER_COURT`), upright. Its far half is
 *   `SERVE_COURT`'s own box, so a serve is one grid in both.
 */
export type HexFrame = "card" | "viewer";

export interface HexCell {
  key: string;
  x: number;
  y: number;
  /** Shots within 3 ft of the centre, and how many of them won the point. */
  count: number;
  won: number;
  size: 0 | 1 | 2 | 3;
  tone: 0 | 1 | 2 | 3 | 4;
}

export interface HexField {
  cells: HexCell[];
  /** The cell's own radius (centre to corner). */
  radius: number;
  /** The court is drawn on its side, so the cells are turned with it. */
  turned: boolean;
  /** Every shot the field reads, for the label's average. */
  total: number;
  totalWon: number;
}

interface Grid {
  radius: number;
  turned: boolean;
  /** The grid's origin: the centre line, and the first row's depth. */
  lateral0: number;
  depth0: number;
  /** Which way the rows run down the court. */
  depthDir: 1 | -1;
  across: number;
  bounds: HeatBounds;
  /** Landing courts hold the grid inside these lines. */
  within: HeatBounds | null;
  perMetre: { lateral: number; depth: number };
}

const VIEWER_BOUNDS: HeatBounds = {
  xMin: VIEWER_COURT.viewBox.minX,
  xMax: VIEWER_COURT.viewBox.minX + VIEWER_COURT.viewBox.w,
  yMin: VIEWER_COURT.viewBox.minY,
  yMax: VIEWER_COURT.viewBox.minY + VIEWER_COURT.viewBox.h,
};

/** The cuts whose zones count only balls that landed in: their hexagons draw
 *  only those too, on a grid cut to the singles court. Errors and approaches
 *  keep every landing, and a contact is left where it was struck. */
function landsIn(cut: Cut): boolean {
  return cut === "returnPlacement" || cut === "rallyPlacement";
}

function gridFor(cut: Cut, frame: HexFrame): Grid {
  const serve = cut === "serve";
  const across = serve ? ACROSS.serve : ACROSS.landing;
  if (serve || frame === "viewer") {
    const width = SERVE_COURT.singlesRight - SERVE_COURT.singlesLeft;
    const radius = width / across / Math.sqrt(3);
    const top = serve ? SERVE_COURT.serviceLineY : VIEWER_COURT.farBaselineY;
    const confined = serve || landsIn(cut);
    const within = {
      xMin: SERVE_COURT.singlesLeft,
      xMax: SERVE_COURT.singlesRight,
      yMin: top,
      yMax: SERVE_COURT.netY,
    };
    return {
      radius,
      turned: false,
      lateral0: SERVE_COURT.centerX,
      depth0: (confined ? top : VIEWER_COURT.nearBaselineY) + radius + 1,
      depthDir: 1,
      across,
      bounds: confined ? within : VIEWER_BOUNDS,
      within: confined ? within : null,
      perMetre: {
        lateral: SERVE_LATERAL_UNITS_PER_METER,
        depth: SERVE_DEPTH_UNITS_PER_METER,
      },
    };
  }
  const width = RETURN_COURT.singlesBottom - RETURN_COURT.singlesTop;
  const radius = width / across / Math.sqrt(3);
  const within = {
    xMin: RETURN_COURT.netX,
    xMax: RETURN_COURT.nearBaselineX,
    yMin: RETURN_COURT.singlesTop,
    yMax: RETURN_COURT.singlesBottom,
  };
  return {
    radius,
    turned: true,
    lateral0: RETURN_COURT.centerY,
    depth0: RETURN_COURT.nearBaselineX - radius - 1,
    depthDir: -1,
    across,
    bounds: landsIn(cut) ? within : heatBoundsFor(cut),
    within: landsIn(cut) ? within : null,
    perMetre: { lateral: UNITS_PER_METER, depth: UNITS_PER_METER },
  };
}

/** The shots a hexagon court reads. A net ball has no landing spot; a missed
 *  serve is a fault, not a point, so it is left out as Zones leaves it. */
function shotsRead(cut: Cut, dots: readonly VizDot[]): VizDot[] {
  return dots.filter(
    (d) =>
      !d.atNet &&
      !(cut === "serve" && d.outcome === "miss") &&
      (!landsIn(cut) || isPlacementRow(d)),
  );
}

function toneFor(count: number, won: number): HexCell["tone"] {
  // One shot each way is added, so a few points lean toward even and the same
  // rate over many reads stronger.
  const t = ((won + 1) / (count + 2) - 0.5) / FULL_AT;
  if (Math.abs(t) < 1 / 3) return 2;
  if (t < 0) return t < -0.67 ? 0 : 1;
  return t > 0.67 ? 4 : 3;
}

function sizeFor(share: number): HexCell["size"] {
  if (share > 0.55) return 3;
  if (share > 0.3) return 2;
  return share > 0.14 ? 1 : 0;
}

export function buildHexField(
  cut: Cut,
  dots: readonly VizDot[],
  frame: HexFrame,
  /** Where one dot is drawn on that frame. */
  project: (dot: VizDot) => { cx: number; cy: number },
): HexField {
  const grid = gridFor(cut, frame);
  const { radius, turned, bounds, within } = grid;
  const shots = shotsRead(cut, dots).map((dot) => ({
    ...project(dot),
    won: dot.outcome === "won",
  }));
  const field: HexField = {
    cells: [],
    radius,
    turned,
    total: cut === "errors" ? dots.length : shots.length,
    totalWon: shots.filter((s) => s.won).length,
  };
  if (shots.length === 0) return field;

  const colStep = radius * Math.sqrt(3);
  const rowStep = radius * 1.5;
  const reachLateral = REACH_M * grid.perMetre.lateral;
  const reachDepth = REACH_M * grid.perMetre.depth;
  const reachX = turned ? reachDepth : reachLateral;
  const reachY = turned ? reachLateral : reachDepth;
  // One stray shot in hundreds is noise.
  const atLeast = shots.length > 100 ? 2 : 1;

  const depthRange = turned
    ? [bounds.xMin, bounds.xMax]
    : [bounds.yMin, bounds.yMax];
  const lateralRange = turned
    ? [bounds.yMin, bounds.yMax]
    : [bounds.xMin, bounds.xMax];
  const rowAt = (depth: number) =>
    ((depth - grid.depth0) * grid.depthDir) / rowStep;
  const rows = depthRange.map(rowAt).sort((a, b) => a - b);

  const counted: Omit<HexCell, "size" | "tone">[] = [];
  for (let row = Math.ceil(rows[0]); row <= Math.floor(rows[1]); row++) {
    const depth = grid.depth0 + grid.depthDir * row * rowStep;
    // Rows step half a cell sideways; an odd grid keeps a hexagon on the
    // centre line, an even one keeps the line between two.
    const evenRow = row % 2 === 0;
    const shift = evenRow === (grid.across % 2 === 0) ? 0.5 : 0;
    const colAt = (lateral: number) =>
      (lateral - grid.lateral0) / colStep - shift;
    for (
      let col = Math.ceil(colAt(lateralRange[0]));
      col <= Math.floor(colAt(lateralRange[1]));
      col++
    ) {
      const lateral = grid.lateral0 + (col + shift) * colStep;
      const x = turned ? depth : lateral;
      const y = turned ? lateral : depth;
      if (within !== null) {
        const halfX = turned ? radius : colStep / 2;
        const halfY = turned ? colStep / 2 : radius;
        const slack = 0.01;
        if (
          x - halfX < within.xMin - slack ||
          x + halfX > within.xMax + slack ||
          y - halfY < within.yMin - slack ||
          y + halfY > within.yMax + slack
        )
          continue;
      }
      let count = 0;
      let won = 0;
      for (const shot of shots) {
        const dx = (shot.cx - x) / reachX;
        const dy = (shot.cy - y) / reachY;
        if (dx * dx + dy * dy > 1) continue;
        count++;
        if (shot.won) won++;
      }
      if (count >= atLeast)
        counted.push({ key: `${row},${col}`, x, y, count, won });
    }
  }

  const busiest = Math.max(1, ...counted.map((c) => c.count));
  field.cells = counted
    .filter((c) => c.count / busiest >= 0.04)
    .map((c) => ({
      ...c,
      size: sizeFor(c.count / busiest),
      tone: toneFor(c.count, c.won),
    }));
  return field;
}

/** A hexagon's corners, for `points`. */
export function hexPoints(
  x: number,
  y: number,
  radius: number,
  turned = false,
): string {
  const start = (turned ? Math.PI / 2 : 0) + Math.PI / 6;
  return Array.from({ length: 6 }, (_, k) => {
    const angle = start + (k * Math.PI) / 3;
    return `${(x + radius * Math.cos(angle)).toFixed(2)},${(y + radius * Math.sin(angle)).toFixed(2)}`;
  }).join(" ");
}

/** A hexagon's drawn radius: its cell, less the gap, at its size. The mark's
 *  1-unit rounded stroke makes up the half unit taken off. */
export function hexMarkRadius(cell: HexCell, cellRadius: number): number {
  return (cellRadius - GAP) * HEX_SIZES[cell.size] - 0.5;
}

/** The hexagon whose cell a point is in, or null off every one. */
export function hexAt(field: HexField, x: number, y: number): HexCell | null {
  let best: HexCell | null = null;
  let bestDistance = field.radius * field.radius;
  for (const cell of field.cells) {
    const distance = (cell.x - x) ** 2 + (cell.y - y) ** 2;
    if (distance > bestDistance) continue;
    best = cell;
    bestDistance = distance;
  }
  return best;
}
