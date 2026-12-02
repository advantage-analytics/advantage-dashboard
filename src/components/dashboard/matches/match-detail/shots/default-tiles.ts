/**
 * F4: the shared builder behind the twelve default tiles (`DEFAULT_CUTS` × [you,
 * opp]) — extracted out of `viz-wall.tsx` so the wall and the focused view's
 * Views grid (a wrapping grid reached by scrolling the page, not a scrolling
 * row) draw the identical set of tiles, in the identical order, and can
 * never drift against each other. Pure TypeScript; no React.
 *
 * Attribution (guardrails §4): `subjectIsPlayer1` comes only from
 * `sides.you.isPlayer1` / `sides.opp.isPlayer1` — never re-derived here, and
 * nothing in this file reads player1/player2 off a match or a point.
 */

import type { MatchPoint } from "@/lib/data/match-points-server";
import { depthBandRows, type BandSettings } from "@/lib/data/viz-bands";
import type { DistanceUnit } from "@/lib/format/distance";
import { defaultCutsFor } from "./default-cuts";
import { wallSummaryFor, type WallSummary } from "./wall-summary";
import {
  EMPTY_VIZ_FILTERS,
  chartView,
  computeViz,
  computeVizStats,
  errorsJudgedIn,
  tileCountLabel,
  type Chart,
  type Cut,
  type PlayerFilter,
  type VizDot,
} from "./viz-model";
import type { VizState } from "./viz-url";
import type { MatchFilterContext } from "../match-filters/model";

export interface DefaultTileSide {
  isPlayer1: boolean;
  name: string;
}

export interface DefaultTile {
  /** Stable, order-independent key: `"you:serve"`, `"opponent:returnContact"`, etc. */
  key: string;
  playerName: string;
  subject: PlayerFilter;
  name: string;
  pills: string[];
  countLabel: string;
  cut: Cut;
  /** The tile's own chart, so a non-scatter default cut (e.g. a future Heat
   * default) can't silently fall back to `CourtTile`'s `chart = "scatter"`
   * default. */
  chart: Chart;
  dots: VizDot[];
  state: VizState;
  href: string;
  /** Drawable points in the cut's pool — `0` for every one of a subject's
   * tiles means that subject has nothing to show (mirrors `viz-wall.tsx`'s
   * `EmptySubjectRow` rule). */
  total: number;
  /** The wall card's footer (count, split bar, key) — built only when the
   *  caller passes `bands`, from `computeVizStats` over this tile's own
   *  `computeViz` result. */
  summary?: WallSummary;
}

/**
 * The twelve default tiles in wall order: your six (all serves, returns,
 * return contact, rally shots, approaches, unforced errors — or Errors,
 * unjudged), then the opponent's six. `hrefFor` is the caller's
 * `useVizState().hrefFor` (or an equivalent pure function in a test), applied
 * to each tile's own `VizState` to build its `href`.
 */
export function buildDefaultTiles(
  points: MatchPoint[],
  sides: { you: DefaultTileSide; opp: DefaultTileSide },
  hrefFor: (next: VizState) => string,
  /** The report's filter context (`useMatchFilters().context`): its
   *  `errorSplitJudged` picks the errors cut (`defaultCutsFor`) and how the
   *  cut reads error kinds. Omitted = judged (`errorsJudgedIn`). */
  matchCtx?: MatchFilterContext,
  /** The workspace's bands and the viewer's unit (`useVizBands()`): given,
   *  every tile also carries its wall `summary`, bucketed exactly as the
   *  lightbox's Statistics column is. */
  bands?: { bands: BandSettings; unit: DistanceUnit },
): DefaultTile[] {
  const cuts = defaultCutsFor(errorsJudgedIn(matchCtx));
  const rows: { subject: PlayerFilter; side: DefaultTileSide }[] = [
    { subject: "you", side: sides.you },
    { subject: "opponent", side: sides.opp },
  ];

  const tiles: DefaultTile[] = [];
  for (const row of rows) {
    for (const cut of cuts) {
      const filters = {
        ...EMPTY_VIZ_FILTERS,
        ...cut.filters,
        player: row.subject,
      };
      const result = computeViz(
        points,
        cut.cut,
        filters,
        row.side.isPlayer1,
        cut.chart,
        matchCtx,
      );
      // What the card opens: the chart, which for "Return contact" is
      // Returns with its view set to Contact (`chartView`). The card itself
      // (`cut`, `dots`, `summary`) stays the contact court.
      const state: VizState = {
        ...chartView(cut.cut, filters),
        chart: cut.chart,
        viewId: null,
      };
      tiles.push({
        key: `${row.subject}:${cut.cut}`,
        playerName: row.side.name,
        subject: row.subject,
        name: cut.name,
        pills: cut.pills,
        countLabel: tileCountLabel(result),
        cut: cut.cut,
        chart: cut.chart,
        dots: result.dots,
        state,
        href: hrefFor(state),
        total: result.total,
        summary: bands
          ? wallSummaryFor(
              cut.cut,
              result,
              computeVizStats(
                points,
                cut.cut,
                filters,
                row.side.isPlayer1,
                result,
                bands.bands,
                bands.unit,
                matchCtx,
                cut.chart,
              ),
              depthBandRows(bands.bands, bands.unit),
            )
          : undefined,
      });
    }
  }
  return tiles;
}
