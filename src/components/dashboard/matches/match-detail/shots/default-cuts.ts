/**
 * Default cuts for the Visualizations tab: the wall's six court-first cards
 * (canvas W5), in order — All serves, Returns, Return contact, Rally shots,
 * Approaches, Unforced errors. `name` is the card's title and the lightbox's.
 * Return contact is a card again (user ask, 2026-11-10; the wall had dropped
 * it to four on 2026-11-08). Approaches joined after Rally shots (approach
 * heatmap, plan step 8).
 *
 * Pure TypeScript; no React, no "use client".
 */

import type { Cut, Chart, VizFilters } from "./viz-model";

export interface DefaultCut {
  cut: Cut;
  chart: Chart;
  name: string;
  filters: Partial<VizFilters>;
  pills: string[];
  /**
   * The part of `filters` that defines the cut rather than narrowing it:
   * "Clear filter" always comes back to it, even once the reader has
   * loosened it, and the strip never names it while the court holds it —
   * loosened, it reads "Way to the net: any". Omitted, Clear on a loosened
   * card goes to no filters at all ("All serves" loosened is every serve).
   */
  floor?: Partial<VizFilters>;
}

/**
 * The default cuts as a JUDGED match shows them (`errorSplitJudged`) —
 * byte-identical to before forced errors existed. Read through
 * `defaultCutsFor`, never directly, so an unjudged match gets its Errors cut.
 */
export const DEFAULT_CUTS: DefaultCut[] = [
  {
    cut: "serve",
    chart: "scatter",
    name: "All serves",
    // Every serve, first and second — the card opens unfiltered (2026-11-09;
    // it was first serves only). 1st / 2nd stay one Ball pill away.
    filters: {},
    pills: ["All serves", "All zones", "Deuce + Ad"],
  },
  {
    cut: "returnPlacement",
    chart: "scatter",
    name: "Return placement",
    filters: {},
    pills: ["All strokes", "Deuce + Ad"],
  },
  {
    cut: "returnContact",
    chart: "scatter",
    name: "Return contact",
    filters: {},
    pills: ["All strokes", "Deuce + Ad"],
  },
  {
    cut: "rallyPlacement",
    chart: "scatter",
    name: "Rally shots",
    filters: {},
    pills: ["All rally shots"],
  },
  {
    cut: "approaches",
    chart: "scatter",
    name: "Approaches",
    // Approach shots alone: the cut's baseline, not an applied filter —
    // serve-and-volley and drawn-in points stay one "Way to the net" pick
    // away.
    filters: { entry: ["approach"] },
    // Approaches is the card, so Clear after a "Serve and volley" tick is
    // approaches only again, not every net point.
    floor: { entry: ["approach"] },
    pills: ["Approaches"],
  },
  {
    cut: "errors",
    chart: "scatter",
    name: "Unforced errors",
    filters: { error: ["unforced"] },
    pills: ["Unforced", "All strokes"],
  },
];

/**
 * The errors cut on a match whose errors are not judged yet
 * (`MatchFilterContext.errorSplitJudged` false or absent): nobody has called
 * any error forced or unforced, so the cut is named "Errors" and opens on
 * every one of them — both kinds, double faults still out, as on the judged
 * cut. Error type's collapsed "Errors" option stores the same pair
 * (`collapseErrorFilter`).
 */
const UNJUDGED_ERRORS_CUT: DefaultCut = {
  cut: "errors",
  chart: "scatter",
  name: "Errors",
  filters: { error: ["unforced", "forced"] },
  pills: ["Errors", "All strokes"],
};

const UNJUDGED_DEFAULT_CUTS: DefaultCut[] = DEFAULT_CUTS.map((c) =>
  c.cut === "errors" ? UNJUDGED_ERRORS_CUT : c,
);

/** The default cuts for a match, by whether its errors are judged. */
export function defaultCutsFor(errorSplitJudged: boolean): DefaultCut[] {
  return errorSplitJudged ? DEFAULT_CUTS : UNJUDGED_DEFAULT_CUTS;
}
