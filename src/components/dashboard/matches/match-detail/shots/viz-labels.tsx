"use client";

import type { LucideIcon } from "lucide-react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { Cut, Chart, PlayerFilter, VizFilters } from "./viz-model";
import type { PlayerChipLabels } from "./player-chip-labels";
import { filterKeysFor } from "./viz-model";
import { sameFilterValue, type VizState } from "./viz-url";
import { ACE_STAR_FILL } from "./court-art";
import { cn } from "@/lib/utils";

/**
 * Shared vocabulary for the cut and chart menus (`cut-menu.tsx`,
 * `chart-menu.tsx`) and anything that needs to name a cut or chart in text.
 * Kept apart from the menus so they and the code that hosts them can all
 * import it without a circular import.
 */

export const CUT_LABEL: Record<Cut, string> = {
  serve: "Serve placement",
  // One Returns chart; Placement / Contact is its view (`VizFilters.ends`),
  // each titled by its own name.
  returnPlacement: "Return placement",
  returnContact: "Return contact",
  rallyPosition: "Rally position",
  rallyPlacement: "Rally placement",
  errors: "Errors",
  approaches: "Approaches",
};

export const CHART_LABEL: Record<Chart, string> = {
  scatter: "Scatter",
  zones: "Zones",
  heat: "Heat",
};

/**
 * G2b: the focused court's legend, one entry per glyph `court-art.tsx`
 * actually draws for the given (cut, chart) — built here instead of
 * hardcoded in `viz-focused.tsx` so the encoding is spelled out once and the
 * legend can never drift from what's on the court.
 *
 * `outline: true` marks a shape-only entry (Forehand/Backhand): those encode
 * STROKE, an axis orthogonal to outcome, so they draw as a neutral ink
 * outline rather than a won/lost/miss fill — otherwise a plain circle in
 * `--ink-500` would read as a fourth outcome next to Miss's `--ink-300`.
 *
 * `glyph: "ramp"` (G3b) is the one heat-chart entry — it carries no
 * meaningful `color`/`label`/`outline` (the render site draws the "Fewer" ·
 * 4 swatches · "More" ramp itself off the token, not off this item's
 * fields), it only exists so `legendItemsFor` stays the single place that
 * decides "what does this (cut, chart) legend show".
 */
export interface LegendItem {
  key: string;
  glyph: "circle" | "triangle" | "star" | "ramp";
  color: string;
  label: string;
  outline?: boolean;
}

const WON_ITEM: LegendItem = {
  key: "won",
  glyph: "circle",
  color: "var(--viz-good)",
  // Won / Lost / Out — the lightbox legend's own words (its filter keys,
  // `LEGEND_PICKS`), so the wall and every legend in the tab read alike.
  label: "Won",
};
const LOST_ITEM: LegendItem = {
  key: "lost",
  glyph: "circle",
  color: "var(--viz-bad)",
  label: "Lost",
};
const MISS_ITEM: LegendItem = {
  key: "miss",
  glyph: "circle",
  color: "var(--ink-300)",
  label: "Out",
};
const OUTCOME_ITEMS: LegendItem[] = [WON_ITEM, LOST_ITEM, MISS_ITEM];
const ERROR_ITEM: LegendItem = { ...LOST_ITEM, key: "error", label: "Error" };

// Imports `court-art.tsx`'s own `ACE_STAR_FILL` rather than a second literal
// — one hex, one allowlist entry, and the legend swatch can never drift from
// the court's actual fill.
const ACE_ITEM: LegendItem = {
  key: "ace",
  glyph: "star",
  color: ACE_STAR_FILL,
  label: "Ace",
};

const FOREHAND_ITEM: LegendItem = {
  key: "forehand",
  glyph: "circle",
  color: "var(--ink-600)",
  label: "Forehand",
  outline: true,
};
const BACKHAND_ITEM: LegendItem = {
  key: "backhand",
  glyph: "triangle",
  color: "var(--ink-600)",
  label: "Backhand",
  outline: true,
};

const OTHER_STROKE_ITEM: LegendItem = {
  key: "other-stroke",
  glyph: "circle",
  color: "var(--ink-600)",
  label: "Forehand, serve or other",
  outline: true,
};

// G3b: the one entry `chart === "heat"` ever returns — see `LegendItem`'s
// own doc comment for why its non-key fields are empty.
const RAMP_ITEM: LegendItem = {
  key: "heat-ramp",
  glyph: "ramp",
  color: "",
  label: "",
};

/**
 * `chart === "heat"` always reads as the ramp — the cells' own shade IS the
 * chart there, same reasoning `chart === "zones"` already gets below, so it
 * takes priority over any per-cut dot legend. Otherwise `chart === "zones"`
 * reads as the outcome trio — the cells ARE the chart there
 * (`court-art.tsx`'s `showZones` branch skips dots entirely), so no
 * dot-shape legend applies regardless of `cut`. Otherwise (scatter) each cut
 * adds the shape(s) its own dots vary on beyond outcome colour: serve adds
 * Ace (the only shape a serve dot takes), the two return cuts add
 * Forehand/Backhand (every return dot is one or the other). Fix round 4A: a
 * netted ball folds into Miss's own glyph (grey circle on serve, the cut's
 * own forehand/backhand shape on the two return cuts) — it's a POSITION
 * fact (`VizDot.atNet`), not a distinct glyph, so it has no legend entry of
 * its own; Miss already covers it.
 *
 * `cut === "rallyPosition"` has no Miss class — a rally shot's own outcome
 * is just the subject's point result (`computeRallyViz` never emits
 * `"miss"`), so drawing a Miss swatch nobody's dot will ever match would be
 * a legend entry with an empty meaning. `cut === "approaches"` likewise: a
 * dot is a net point the subject won or lost, shaped by the approach
 * shot's stroke.
 */
export function legendItemsFor(cut: Cut, chart: Chart): LegendItem[] {
  if (chart === "heat") return [RAMP_ITEM];
  if (chart === "zones") return cut === "serve" ? OUTCOME_ITEMS : [];
  if (cut === "rallyPosition" || cut === "approaches") {
    return [WON_ITEM, LOST_ITEM, FOREHAND_ITEM, BACKHAND_ITEM];
  }
  // Every errors dot is a lost point — one swatch, named for what it is.
  // Only backhands draw as triangles here; double-fault serves, volleys and
  // overheads share the circle, so it is not labelled "Forehand".
  if (cut === "errors") {
    return [ERROR_ITEM, OTHER_STROKE_ITEM, BACKHAND_ITEM];
  }
  if (cut === "serve") return [...OUTCOME_ITEMS, ACE_ITEM];
  return [...OUTCOME_ITEMS, FOREHAND_ITEM, BACKHAND_ITEM];
}

/**
 * The wall's one legend, above the four cards (canvas "Legend — as shipped",
 * `cut="all"`): every glyph the four default courts can draw — the outcome
 * trio and the ace star from the serve card, the two stroke shapes from the
 * return, rally and errors cards.
 */
export function wallLegendItems(
  player?: PlayerFilter,
  labels?: PlayerChipLabels,
): LegendItem[] {
  return withOutcomeNames(
    [...OUTCOME_ITEMS, ACE_ITEM, FOREHAND_ITEM, BACKHAND_ITEM],
    player,
    labels,
  );
}

/**
 * The outcome keys named for who won the point (canvas "Won and lost: whose
 * side?", option A): the charted player's green reads "JR won", the red
 * "Shi won" — never Won | Lost, which read as the report player's side on
 * an opponent's chart (Result › Outcome was always theirs). The names are
 * the player chips' (`PlayerChipLabels`: "You" only for the player the
 * report is about). No player or labels: the items as they are.
 */
export function withOutcomeNames(
  items: LegendItem[],
  player: PlayerFilter | undefined,
  labels: PlayerChipLabels | undefined,
): LegendItem[] {
  if (!player || !labels) return items;
  const subject = player === "you" ? labels.you : labels.opponent;
  const other = player === "you" ? labels.opponent : labels.you;
  return items.map((item) =>
    item.key === "won"
      ? { ...item, label: `${subject} won` }
      : item.key === "lost"
        ? { ...item, label: `${other} won` }
        : item,
  );
}

/**
 * Design handoff P1a/P1c/P1f: tile filter pills, applied-filter tokens and
 * Filters-popover pills are full pills (`--radius-pill`). Buttons stay
 * `rounded-[6px]`.
 */
export const VIZ_PILL_RADIUS = "rounded-full";

/**
 * The shared responsive tile grid — the wall's default-cuts rows,
 * the wall-variant `SavedViewsBand`'s saved-views grid, and the focused
 * view's "Views" grid (which replaced an earlier horizontally-scrolling row
 * design, corrected after live review: the frame's "5 views" with three
 * tiles visible meant a second GRID ROW below the fold, not a scroll axis).
 * Pulled out here so the three call sites share one, two, or three columns
 * according to their container width, with the same gap.
 */
export const VIZ_TILE_GRID_CLASS =
  "grid grid-cols-1 gap-4 @min-[420px]:grid-cols-2 @min-[720px]:grid-cols-3";

/**
 * How many of `pillWidths` fit on ONE line of `available` px, folding the
 * rest into a trailing "+n" pill of `moreWidth` px — `court-tile.tsx`'s pill
 * row, which measures its pills and calls this on every resize so a saved
 * view with many active filters (or a wide trio in a narrow grid column)
 * still draws a fixed-height tile with whole pills, never a wrapped second
 * line or a pill sliced by the overflow clip. Returns `pillWidths.length`
 * when everything fits (no "+n" needed); otherwise the largest prefix that
 * fits alongside the "+n" pill, which can be 0 (only "+n" is drawn).
 */
export function fitPillCount(
  pillWidths: readonly number[],
  moreWidth: number,
  gap: number,
  available: number,
): number {
  const widthOf = (count: number, withMore: boolean): number => {
    let total = 0;
    for (let i = 0; i < count; i++) total += (i > 0 ? gap : 0) + pillWidths[i];
    if (withMore) total += (count > 0 ? gap : 0) + moreWidth;
    return total;
  };
  if (widthOf(pillWidths.length, false) <= available) return pillWidths.length;
  for (let n = pillWidths.length - 1; n >= 0; n--) {
    if (widthOf(n, true) <= available) return n;
  }
  return 0;
}

/**
 * A saved view as the menu needs it — just enough to render a row and switch
 * to it. The full saved-view record (with its id's storage/ownership) lives
 * wherever views are persisted; this is the read shape.
 */
export interface SavedViewLite {
  id: string;
  name: string;
  cut: Cut;
  chart: Chart;
  filters: VizFilters;
}

/**
 * Pure — what the "View" trigger should say (F4b P2e: "The trigger shows the
 * saved view's name with a bookmark glyph once one is loaded"). `viewId` set
 * and still resolvable to a `savedViews` entry: show that view's name, with
 * `bookmark: true` only while cut/chart/every filter for that cut is STILL
 * exactly what the view saved — "Editing anything afterwards keeps the name
 * but the trigger drops the bookmark" (P2e). This deliberately does not
 * reuse `viz-url.ts`'s `sameView`: that function's id-shortcut counts a view
 * as "current" by id alone (by design, for the Views-grid ring — see its own
 * doc comment, "a saved view whose filters were themselves just edited
 * elsewhere still reads as 'current' by id"), which is exactly the case the
 * trigger's bookmark must NOT survive. Anything else (no `viewId`, or a
 * `viewId` that no longer resolves — a view deleted out from under the open
 * tab) falls back to the plain cut label, or "View" on the wall.
 *
 * Moved here (fix round 1, Task 5) from `cut-menu.tsx` — both the focused
 * court's fullscreen door (`viz-focused.tsx`) and the fullscreen viewer's own
 * pristine-view check (`viz-fullscreen.tsx`) need it, and this label module
 * (not `cut-menu.tsx`, a menu component) is the shared, dependency-free home
 * for viz label logic.
 */
export function loadedViewLabel(
  state: Pick<VizState, "cut" | "chart" | "filters" | "viewId">,
  savedViews: SavedViewLite[],
): { label: string; bookmark: boolean } {
  if (state.viewId !== null) {
    const view = savedViews.find((v) => v.id === state.viewId);
    if (view) {
      const bookmark =
        state.cut === view.cut &&
        state.chart === view.chart &&
        filterKeysFor(view.cut).every((key) =>
          sameFilterValue(key, state.filters, view.filters),
        );
      return { label: view.name, bookmark };
    }
  }
  return {
    label: state.cut ? CUT_LABEL[state.cut] : "View",
    bookmark: false,
  };
}

/**
 * Shared trigger for both menus (P1d step 1): 28px tall, `surface-subtle` at
 * rest, `surface-muted` on hover **and while open**, a 13px leading glyph,
 * 12/500 label and a 12px chevron that flips to `chevron-up` while open.
 *
 * `meta` (Phase 2B) is an optional node between the label and the chevron —
 * the bands trigger's mono scheme name ("THIRDS"), which is not part of the
 * label and must not truncate with it. Absent everywhere else, and the
 * markup is byte-identical when it is: the light toolbar's triggers are
 * unchanged.
 *
 * `haspopup` defaults to `"menu"` (the `cut-menu`/`chart-menu` shape); pass
 * `"dialog"` for a trigger that opens a `role="dialog"` panel instead —
 * `lightbox-filters.tsx`'s Filters trigger opens a form, not a `role="menu"`
 * list, and `aria-haspopup` needs to say so. It is applied AFTER
 * `...buttonProps` (which the prop type excludes it from anyway) so nothing
 * can shadow it back to the hardcoded default.
 */
export function VizMenuTrigger({
  icon: Icon,
  label,
  meta,
  open,
  engaged = false,
  haspopup = "menu",
  tone = "light",
  className,
  ref,
  ...buttonProps
}: {
  icon: LucideIcon;
  label: string;
  /** An optional node between the label and the chevron — see the doc
   *  comment. Never truncates; the label gives up width first. */
  meta?: React.ReactNode;
  open: boolean;
  /** A choice away from the default is applied: the trigger keeps the
   *  open wash (the Matches toolbar's engaged grammar). */
  engaged?: boolean;
  haspopup?: "menu" | "dialog";
  /**
   * Phase 2A: the dark fullscreen-viewer chrome (f4b-report P2d — 28px
   * `rgba(255,255,255,.1)` → `.18` at rest/hover, `.18` + `chevron-up` while
   * open, 13px icon at 70% white, 12/500 white label). Defaults `"light"`;
   * light output is unchanged.
   */
  tone?: "light" | "dark";
  className?: string;
  /**
   * React 19 ref-as-prop — `save-view-dialog.tsx` anchors under this exact
   * button (`cut-menu.tsx` forwards its own `triggerRef` here) rather than
   * hand-rolling a second position. Unused by `chart-menu.tsx`/
   * `lightbox-filters.tsx`, which have nothing anchoring to them.
   */
  ref?: React.Ref<HTMLButtonElement>;
} & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "type" | "aria-expanded" | "aria-haspopup"
>) {
  const Chevron = open ? ChevronUp : ChevronDown;
  const dark = tone === "dark";
  return (
    <button
      ref={ref}
      type="button"
      {...buttonProps}
      aria-haspopup={haspopup}
      aria-expanded={open}
      className={cn(
        "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 px-2 text-[12px] font-medium transition-colors duration-[var(--duration-hover)]",
        dark
          ? cn(
              "text-white",
              open ? "bg-white/[0.18]" : "bg-white/10 hover:bg-white/[0.18]",
            )
          : // The Matches toolbar's trigger grammar (DS Data Table rule 6):
            // no fill at rest, the subtle wash on hover, and the wash plus
            // ink-900 while open or engaged.
            open || engaged
            ? "bg-[var(--surface-subtle)] text-[var(--ink-900)]"
            : "text-[var(--ink-700)] hover:bg-[var(--surface-subtle)]",
        className,
      )}
      style={{ borderRadius: "var(--radius-element)" }}
    >
      <Icon
        className={cn(
          "size-[13px] shrink-0",
          dark ? "text-[var(--on-dark)]" : "text-[var(--ink-400)]",
        )}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="truncate">{label}</span>
      {meta}
      <Chevron
        className={cn(
          "size-3 shrink-0",
          dark ? "text-[var(--on-dark)]" : "text-[var(--ink-400)]",
        )}
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}
