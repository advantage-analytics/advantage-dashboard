import { formatDistance, type DistanceUnit } from "@/lib/format/distance";
import type { HeatField, HeatSpot } from "./heat-field";
import { rowReadout, type RowReadout } from "./viz-readout";
import type { Cut } from "./viz-model";

/** What one place on a court — a zone or a spot on the heat map — says when pointed at. */
export interface CourtSpot {
  title: string;
  count: number;
  won: number;
  /** The figure it is read against: the whole court, or a serve's own side. */
  average: { name: string; count: number; won: number };
}

/** The heat map's hover circle as a spot, its reach said in the viewer's unit. */
export function heatCourtSpot(
  field: HeatField,
  spot: HeatSpot,
  unit: DistanceUnit,
): CourtSpot {
  return {
    title: `Within ${formatDistance(unit, 3)}`,
    count: spot.count,
    won: spot.won,
    average: { name: "Average", count: field.total, won: field.totalWon },
  };
}

/** A banded court's rows added up: what each of its zones is read against. */
export function rowTotals(rows: readonly { count: number; won: number }[]): {
  count: number;
  won: number;
} {
  return {
    count: rows.reduce((n, row) => n + row.count, 0),
    won: rows.reduce((n, row) => n + row.won, 0),
  };
}

/** A spot's label, in the words a Statistics row uses for the same figures.
 *  Errors have no rate to read, so a spot says its share of them. */
export function spotReadout(
  spot: CourtSpot,
  cut: Cut,
  player: string,
): RowReadout {
  const share = cut === "errors";
  const part = share ? spot.count : spot.won;
  const whole = share ? spot.average.count : spot.count;
  return rowReadout({
    title: spot.title,
    cut,
    player,
    part,
    whole,
    pct: whole > 0 ? Math.round((100 * part) / whole) : null,
    share,
    average: spot.average,
  });
}

/** A spot as attributes on the shape that stands for it, so one listener on
 *  the card's court reads whichever is under the pointer. */
export function courtSpotProps(spot: CourtSpot) {
  return {
    "data-court-spot": spot.title,
    "data-spot-count": spot.count,
    "data-spot-won": spot.won,
    "data-spot-average": spot.average.name,
    "data-spot-average-count": spot.average.count,
    "data-spot-average-won": spot.average.won,
  };
}

export function readCourtSpot(target: EventTarget | null): {
  element: Element;
  spot: CourtSpot;
} | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest<SVGElement>("[data-court-spot]");
  if (element === null) return null;
  const d = element.dataset;
  return {
    element,
    spot: {
      title: d.courtSpot ?? "",
      count: Number(d.spotCount),
      won: Number(d.spotWon),
      average: {
        name: d.spotAverage ?? "Average",
        count: Number(d.spotAverageCount),
        won: Number(d.spotAverageWon),
      },
    },
  };
}
