import { useState, type ReactNode, type Ref } from "react";
import {
  MatchesFilterPanel,
  type FilterPanelSection,
} from "@/components/dashboard/matches/matches-filter-panel";
import {
  activeFilterCount,
  EMPTY_MATCH_FILTERS,
  type FilterBandLabels,
  type MatchFilterAvailability,
  type MatchFilters,
} from "../match-filters/model";
import type { CountNoun } from "../match-filters/panel-draft";
import { cn } from "@/lib/utils";
import { isReturnCut, marksAreShots } from "./cut-kinds";
import { LegendMark } from "./legend-mark";
import { LifecycleChip } from "./lifecycle-chip";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { LegendPick, StrokePick } from "./lightbox-points";
import type { LegendItem } from "./viz-labels";
import {
  filterKeysFor,
  type Cut,
  type PressureValue,
  type VizFilters,
  type VizResult,
} from "./viz-model";
import {
  errorChipLabel,
  errorOptionsFor,
  OPTIONS,
  seasonMatchKept,
  type OpponentHandFilter,
  type SeasonFilters,
  type SeasonSurface,
} from "./viz-url";
import { matchesMenuValueLabel } from "./lightbox-matches-sheet";

/* ── Filters panel ─────────────────────────────────────────────────────── */

type PanelKey =
  | "court"
  | "set"
  | "zone"
  | "pressure"
  | "rally"
  | "approachTo"
  | "approachDir";

/** Rally length's segments and what each one counts (board Final-03).
 *  `name` heads a chip's tooltip, which says the chip is a rally length. */
const RALLY_SEGMENTS = [
  {
    value: "short",
    label: "Short",
    name: "Short rallies",
    tooltip: "1–4 shots",
  },
  {
    value: "medium",
    label: "Medium",
    name: "Medium rallies",
    tooltip: "5–8 shots",
  },
  {
    value: "long",
    label: "Long",
    name: "Long rallies",
    tooltip: "9 or more shots",
  },
] as const;

const PRESSURE_VALUES: PressureValue[] = ["pressure", "break", "setMatch"];

/** The scores "Pressure points" means (`isPressurePoint`). */
const PRESSURE_POINTS_SCORES = "30–30, 30–40, 40–30, deuce and ad points";

/** A segmented row's value when the key holds several: matches no option. */
const MIXED_SEGMENT = "__mixed__";

type ApproachToValue = keyof typeof OPTIONS.approachTo;
type ApproachDirValue = keyof typeof OPTIONS.approachDir;

/** One of a season's matches, as the Matches sheet lists it. */
export interface SeasonSheetMatch {
  id: string;
  opponentName: string;
  /** `YYYY-MM-DD`, or null. */
  date: string | null;
  /** The marks it adds to the court under the live shot filters —
   *  counted on the server. */
  count: number;
  /** Won from the player's seat; null where the score cannot say. */
  won: boolean | null;
  /** The score from the player's seat, or null. */
  score: string | null;
  hand: OpponentHandFilter;
  surface: SeasonSurface;
}

/**
 * A player's season only (`season-viz-lightbox.tsx`): which of its matches
 * the court is drawn over — result, opponent's hand, surface and ticked
 * matches, all chosen in the Matches sheet (`lightbox-matches-sheet.tsx`),
 * which the panel's "Matches" row opens. Never passed by the match report:
 * one match is one match.
 */
export interface LightboxSeasonFilters {
  /** The live selection (`VizState.season`), or none. */
  value: SeasonFilters | undefined;
  onChange: (next: SeasonFilters | undefined) => void;
  /** Every analyzed match, newest first. */
  matches: readonly SeasonSheetMatch[];
}

/** The Matches row's quiet line: "All 24", or what narrows it and how many
 *  it leaves ("Won · Left-handed · 4 of 24"). */
export function matchesRowSummary(season: LightboxSeasonFilters): string {
  const { value, matches } = season;
  const words = [
    value?.result ? matchesMenuValueLabel("result", value.result) : null,
    value?.opponentHand
      ? matchesMenuValueLabel("hand", value.opponentHand)
      : null,
    value?.surface ? matchesMenuValueLabel("surface", value.surface) : null,
  ].filter((w): w is string => w !== null);
  const kept = matches.filter((m) =>
    seasonMatchKept(m, {
      result: value?.result ?? null,
      opponentHand: value?.opponentHand ?? null,
      surface: value?.surface ?? null,
    }),
  );
  const ticked = kept.filter((m) => value?.matches.includes(m.id));
  const n = ticked.length > 0 ? ticked.length : kept.length;
  if (words.length === 0 && n === matches.length) return `All ${n}`;
  return [...words, `${n} of ${matches.length}`].join(" · ");
}

const NOUN: Record<VizResult["noun"], { singular: string; plural: string }> = {
  serves: { singular: "serve", plural: "serves" },
  returns: { singular: "return", plural: "returns" },
  shots: { singular: "shot", plural: "shots" },
  errors: { singular: "error", plural: "errors" },
  approaches: { singular: "approach", plural: "approaches" },
};

/** "Show 9 serves": the advanced drawer's count noun for the court's noun. */
export const COUNT_NOUN: Record<VizResult["noun"], CountNoun> = {
  serves: { one: "serve", many: "serves" },
  returns: { one: "return", many: "returns" },
  shots: { one: "shot", many: "shots" },
  errors: { one: "error", many: "errors" },
  approaches: { one: "approach", many: "approaches" },
};

/**
 * What the panel's "Advanced filters" row needs from its host: the Video
 * tab's `FiltersPanel` options this court can produce, the two names its
 * options use, and — where the host has the points — how many marks the
 * court would hold under a whole set of filters, for its "Show N serves".
 */
export interface LightboxAdvancedFilters {
  /** `optionAvailability` over the match (the season: every match's, united). */
  availability: MatchFilterAvailability;
  youName: string;
  oppName: string;
  /** The court's count under `filters`. Omitted (the season, whose points
   *  stay on the server), the advanced panel shows no count. */
  count?: (filters: VizFilters) => number;
  /** What Contact and Landed in print their options from — the bands the
   *  court is drawn with. Omitted, the default bands in feet. */
  bandLabels?: FilterBandLabels;
}

/**
 * The lightbox's Filters (canvas S15; sections per chart, boards Final-03…09):
 * the Matches list's own panel (`MatchesFilterPanel`, Data Table rule 6) over
 * the cut's existing `VizFilters` keys only. The chart's own lead sections
 * come first — Serves' Zone (Any · Wide · Body · T), Approaches' Approach to
 * and Direction (checklists: the model's groups are multi-select, plan
 * decision Q7) — then Rally length (Any · Short · Medium · Long; not on
 * Rally shots, whose toolbar carries it as `toolbarChipsFor`), Pressure,
 * Court and Set, with Advanced filters last. Errors' type and Approaches'
 * way to the net are toolbar chips (`toolbarChipsFor`), not
 * sections. No chart has a Serve row: the serve is a
 * toolbar chip or Advanced filters › Serve › Type. Segmented
 * rows carry no counts; a checklist option carries the count it alone would
 * leave. Applied live,
 * with Clear and the live count in the footer. Only the keys
 * `filterKeysFor(cut)` allows appear, so a pick can never be one the court
 * then ignores.
 */
export function LightboxFilterPanel({
  cut,
  filters,
  setFilters,
  onClear,
  hasActive,
  engaged,
  result,
  sets,
  countWith,
  advanced,
  onOpenAdvanced,
  onOpenMatches,
  triggerRef,
  season,
}: {
  cut: Cut;
  filters: VizFilters;
  setFilters: (next: VizFilters) => void;
  onClear: () => void;
  /** The panel's own keys differ from the card's baseline. */
  hasActive: boolean;
  /** Any cut is on — the panel's, the legend's or a Statistics row's. */
  engaged: boolean;
  /** The court's live count, its whole pool, and the noun they count. */
  result: Pick<VizResult, "count" | "total" | "noun">;
  /** The sets there are to pick (the Set row shows only with two or more). */
  sets: readonly number[];
  /** How many marks the court would hold with `patch` applied over the live
   *  filters — each checklist option's count. The match report runs
   *  `computeViz`; a host with no points in the browser answers its own way. */
  countWith: (patch: Partial<VizFilters>) => number;
  /** The "Advanced filters" row, which closes this popover and opens the
   *  lightbox's drawer (`onOpenAdvanced`) over `filters.match`. Either
   *  omitted, or a cut with no `match` key, there is no such row. */
  advanced?: LightboxAdvancedFilters;
  onOpenAdvanced?: () => void;
  /** The Filters trigger — the drawer hands focus back to it on close. */
  triggerRef?: Ref<HTMLButtonElement>;
  /** The season's matches: a "Matches" row above Advanced filters, which
   *  closes this popover and opens the Matches sheet (`onOpenMatches`).
   *  Omitted (the match report), no such row. */
  season?: LightboxSeasonFilters;
  onOpenMatches?: () => void;
}) {
  const keys = new Set(filterKeysFor(cut));

  const sections: FilterPanelSection<PanelKey>[] = [];
  // The chart's own lead sections first — they say what the court is:
  // Serves' Zone, Approaches' target and direction. (Errors' type and
  // Approaches' way to the net are the toolbar's lead chips.)
  if (keys.has("zone"))
    // One lane at a time (board Final-03). The key stays a list, as the
    // Statistics rows and saved views write it; a pick here replaces it with
    // the one lane, and a list of two leaves no segment lit.
    sections.push({
      label: "Zone",
      segmented: [
        {
          key: "zone",
          options: [
            { value: null, label: "Any" },
            { value: "wide", label: OPTIONS.zone.wide },
            { value: "body", label: OPTIONS.zone.body },
            { value: "t", label: OPTIONS.zone.t },
          ],
        },
      ],
    });
  if (keys.has("approachTo"))
    sections.push({
      label: "Approach to",
      checklist: {
        key: "approachTo",
        values: Object.keys(OPTIONS.approachTo),
        displayValue: (v) => OPTIONS.approachTo[v as ApproachToValue],
        count: (v) => countWith({ approachTo: [v as ApproachToValue] }),
      },
    });
  if (keys.has("approachDir"))
    sections.push({
      label: "Direction",
      checklist: {
        key: "approachDir",
        values: Object.keys(OPTIONS.approachDir),
        displayValue: (v) => OPTIONS.approachDir[v as ApproachDirValue],
        count: (v) => countWith({ approachDir: [v as ApproachDirValue] }),
      },
    });
  // Then the shared run: Rally length, Pressure, Court, Set. Rally shots
  // carry Rally length as toolbar chips instead (board Final-07).
  if (keys.has("rally") && !marksAreShots(cut))
    sections.push({
      label: "Rally length",
      segmented: [
        {
          key: "rally",
          options: [{ value: null, label: "Any" }, ...RALLY_SEGMENTS],
        },
      ],
    });
  if (keys.has("pressure"))
    sections.push({
      label: "Pressure",
      checklist: {
        key: "pressure",
        values: PRESSURE_VALUES,
        displayValue: (v) => OPTIONS.pressure[v as PressureValue],
        count: (v) => countWith({ pressure: [v as PressureValue] }),
        tooltip: (v) => (v === "pressure" ? PRESSURE_POINTS_SCORES : undefined),
      },
    });
  if (keys.has("court"))
    sections.push({
      label: "Court",
      segmented: [
        {
          key: "court",
          options: [
            { value: null, label: "Any" },
            { value: "deuce", label: OPTIONS.court.deuce },
            { value: "ad", label: OPTIONS.court.ad },
          ],
        },
      ],
    });
  if (keys.has("set") && sets.length > 1)
    sections.push({
      label: "Set",
      segmented: [
        {
          key: "set",
          options: [
            { value: null, label: "Any" },
            ...sets.map((n) => ({ value: String(n), label: `Set ${n}` })),
          ],
        },
      ],
    });
  function isChecklistActive(key: PanelKey, value: string): boolean {
    return (filters[key as keyof VizFilters] as readonly string[]).includes(
      value,
    );
  }

  function toggleChecklist(key: PanelKey, value: string) {
    const current = filters[key as keyof VizFilters] as readonly string[];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    setFilters({ ...filters, [key]: next } as VizFilters);
  }

  function segmentedValue(key: PanelKey): string | null {
    const current = filters[key as keyof VizFilters] as readonly (
      string | number
    )[];
    // A list of two or more (a Statistics row, a saved view) is no single
    // segment: none is lit, not "Any", which would say nothing is applied.
    if (current.length > 1) return MIXED_SEGMENT;
    return current.length === 1 ? String(current[0]) : null;
  }

  function selectSegment(key: PanelKey, value: string | null) {
    const next =
      value === null ? [] : key === "set" ? [Number(value)] : [value];
    setFilters({ ...filters, [key]: next } as VizFilters);
  }

  return (
    <MatchesFilterPanel<PanelKey>
      sections={sections}
      hasActive={hasActive}
      engaged={engaged}
      isChecklistActive={isChecklistActive}
      onToggleChecklist={toggleChecklist}
      segmentedValue={segmentedValue}
      onSelectSegment={selectSegment}
      onClear={onClear}
      resultCount={result.count}
      totalCount={result.total}
      label="Filter the court"
      noun={NOUN[result.noun]}
      surface="menu"
      triggerRef={triggerRef}
      footRows={[
        ...(season && onOpenMatches && season.matches.length > 0
          ? [
              {
                label: "Matches",
                summary: matchesRowSummary(season),
                onSelect: onOpenMatches,
              },
            ]
          : []),
        ...(advanced && onOpenAdvanced && keys.has("match")
          ? [
              {
                label: "Advanced filters",
                summary: advancedSummary(filters.match ?? EMPTY_MATCH_FILTERS),
                onSelect: onOpenAdvanced,
              },
            ]
          : []),
      ]}
    />
  );
}

/* ── Toolbar chips ─────────────────────────────────────────────────────── */

/** One chip group's options: `null` is "All", which empties the key. A
 *  `tooltip` names what a bare word means ("Short" is a rally length). */
type ChipOption<V extends string> = {
  value: V | null;
  label: string;
  tooltip?: { label: string; detail: string };
};

/**
 * A toolbar's lead chips (board Final-04): one key's options as
 * `LifecycleChip`s, one at a time. A pick replaces the key with that one
 * value; All empties it. A list of two or more (a saved view, a Statistics
 * row) lights none, as the panel's segmented rows do.
 */
function FilterChips<K extends "ball" | "rally" | "entry">({
  label,
  filterKey,
  options,
  filters,
  setFilters,
  onTooltipEscape,
}: {
  label: string;
  filterKey: K;
  options: readonly ChipOption<VizFilters[K][number]>[];
  filters: VizFilters;
  setFilters: (next: VizFilters) => void;
  onTooltipEscape?: () => void;
}) {
  const values = filters[filterKey] as readonly string[];
  const current =
    values.length === 0
      ? null
      : values.length === 1
        ? values[0]
        : MIXED_SEGMENT;
  return (
    <div className="flex gap-1.5" role="group" aria-label={label}>
      {options.map((option) => {
        const chip = (
          <LifecycleChip
            key={option.label}
            pressed={current === option.value}
            onClick={() =>
              setFilters({
                ...filters,
                [filterKey]: option.value === null ? [] : [option.value],
              })
            }
          >
            {option.label}
          </LifecycleChip>
        );
        return option.tooltip ? (
          <ChromeTooltip
            key={option.label}
            label={option.tooltip.label}
            detail={option.tooltip.detail}
            onEscapeKeyDown={onTooltipEscape}
          >
            {chip}
          </ChromeTooltip>
        ) : (
          chip
        );
      })}
    </div>
  );
}

const SERVE_RETURNED = [
  { value: null, label: "All" },
  { value: "first", label: "vs 1st serve" },
  { value: "second", label: "vs 2nd serve" },
] as const;

const SERVE_CHIPS = [
  { value: null, label: "All" },
  { value: "first", label: "1st serve" },
  { value: "second", label: "2nd serve" },
] as const;

const RALLY_CHIPS = [
  { value: null, label: "All" },
  ...RALLY_SEGMENTS.map(({ value, label, name, tooltip }) => ({
    value,
    label,
    tooltip: { label: name, detail: tooltip },
  })),
] as const;

const ENTRY_CHIPS = [
  { value: null, label: "All" },
  ...(Object.keys(OPTIONS.entry) as (keyof typeof OPTIONS.entry)[]).map(
    (value) => ({ value, label: OPTIONS.entry[value] }),
  ),
];

/**
 * A chart's toolbar lead chips (boards Final-04…09), or none: Returns'
 * "Serve returned" (All · vs 1st serve · vs 2nd serve over the `ball` key,
 * which on a return cut already reads the serve being returned), Serves'
 * 1st/2nd serve, Rally shots' Rally length, Approaches' Way to the net (a
 * list of two lights no chip, as the Zone row does) and Errors' type. Their
 * Filters menus carry no such row: this is where each is chosen.
 */
export function toolbarChipsFor({
  cut,
  filters,
  setFilters,
  errorSplitJudged,
  onTooltipEscape,
}: {
  cut: Cut;
  filters: VizFilters;
  setFilters: (next: VizFilters) => void;
  errorSplitJudged: boolean;
  /** A chip tooltip's Esc, forwarded to the lightbox (`escapeFromTooltip`). */
  onTooltipEscape?: () => void;
}): ReactNode {
  if (cut === "errors")
    return (
      <ErrorTypeChips
        filters={filters}
        setFilters={setFilters}
        errorSplitJudged={errorSplitJudged}
      />
    );
  const chipProps = { filters, setFilters };
  if (isReturnCut(cut))
    return (
      <FilterChips
        label="Serve returned"
        filterKey="ball"
        options={SERVE_RETURNED}
        {...chipProps}
      />
    );
  if (cut === "serve")
    return (
      <FilterChips
        label="Serve"
        filterKey="ball"
        options={SERVE_CHIPS}
        {...chipProps}
      />
    );
  if (marksAreShots(cut))
    return (
      <FilterChips
        label="Rally length"
        filterKey="rally"
        options={RALLY_CHIPS}
        onTooltipEscape={onTooltipEscape}
        {...chipProps}
      />
    );
  if (cut === "approaches")
    return (
      <FilterChips
        label="Way to the net"
        filterKey="entry"
        options={ENTRY_CHIPS}
        {...chipProps}
      />
    );
  return null;
}

/**
 * Errors' toolbar chips (the Final boards): All, then the Error type options
 * the menu used to offer (`errorOptionsFor`) — Unforced · Forced · Double
 * faults on a match whose errors are judged; on one whose are not, the one
 * "Errors" option that holds both kinds, then Double faults, so no chip can
 * draw a court nobody judged. A pick replaces the `error` key with that
 * option's values; All empties it. A chip is lit only when the key holds
 * exactly its values, so a list no single chip stands for lights none.
 */
function ErrorTypeChips({
  filters,
  setFilters,
  errorSplitJudged,
}: {
  filters: VizFilters;
  setFilters: (next: VizFilters) => void;
  errorSplitJudged: boolean;
}) {
  const options = errorOptionsFor(errorSplitJudged);
  const current = new Set<string>(filters.error);

  const holdsExactly = (values: readonly string[]) =>
    values.length === current.size && values.every((v) => current.has(v));
  return (
    <div className="flex gap-1.5" role="group" aria-label="Error type">
      <LifecycleChip
        pressed={current.size === 0}
        onClick={() => setFilters({ ...filters, error: [] })}
      >
        All
      </LifecycleChip>
      {options.map((option) => (
        <LifecycleChip
          key={option.label}
          pressed={holdsExactly(option.values)}
          onClick={() => setFilters({ ...filters, error: [...option.values] })}
        >
          {errorChipLabel(option)}
        </LifecycleChip>
      ))}
    </div>
  );
}

/** The Advanced filters row's quiet line: what it holds, or what is in it. */
function advancedSummary(match: MatchFilters): string {
  const n = activeFilterCount(match);
  return n === 0 ? "Score, return, result…" : `${n} applied`;
}

/* ── Legend as a filter ────────────────────────────────────────────────── */

/** The legend keys a pick stands for, by the shipped legend's own key. */
const PICK_FOR_ITEM: Record<string, LegendPick> = {
  won: "won",
  lost: "lost",
  miss: "out",
  ace: "ace",
};

/** The stroke keys a pick stands for. On Errors the circle is "Forehand,
 *  serve or other" (`other-stroke`). */
const STROKE_FOR_ITEM: Record<string, StrokePick> = {
  forehand: "forehand",
  "other-stroke": "other",
  backhand: "backhand",
};

/** One legend key as a filter: its glyph, its word and its count. */
function LegendKey({
  item,
  count,
  on,
  dimmed,
  onClick,
}: {
  item: LegendItem;
  count: number;
  on: boolean;
  /** Another key of its group is chosen. */
  dimmed: boolean;
  onClick: () => void;
}) {
  // Renamed since first paint (the player chips swapped whose win this key
  // names): the word and count re-mount on each rename and settle in
  // (globals.css `[data-legend-swap]`). Never on first paint, and a count
  // that moves under another filter keeps its word and does not animate.
  const [firstLabel] = useState(item.label);
  const renamed = item.label !== firstLabel;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={count === 0 && !on}
      onClick={onClick}
      className={cn(
        "-mx-0.5 inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[var(--radius-button)] px-2 text-[11px] leading-[1.4] transition-[background-color,color,opacity] duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent",
        on ? "font-medium text-[var(--ink-900)]" : "text-[var(--ink-600)]",
        dimmed && "opacity-35",
      )}
    >
      <LegendMark item={item} glyphOnly />
      <span
        key={item.label}
        data-legend-swap={renamed ? "" : undefined}
        className="inline-flex items-center gap-1.5"
      >
        {item.label}
        <span className="font-normal text-[var(--ink-600)] tabular-nums">
          {count}
        </span>
      </span>
    </button>
  );
}

/**
 * The court's legend (canvas S06/S07) as two single-choice filters, each key
 * with its count: the OUTCOME keys (Won · Lost · Out · Ace) and, behind a
 * hairline, the STROKE keys (Forehand · Backhand), which a mark's shape says.
 * They combine — one of each — so "Park won" and "Backhand" is the backhands
 * Park won. A chosen key keeps full ink and its group's others sit back at
 * 35%; choosing it again clears it. A key with no marks is not offered, and a
 * key that stands for every mark (Errors' "Error") stays plain legend.
 */
export function LegendFilter({
  items,
  counts,
  pick,
  onPick,
  strokeCounts,
  stroke,
  onStroke,
}: {
  items: LegendItem[];
  counts: Record<LegendPick, number>;
  pick: LegendPick | null;
  onPick: (pick: LegendPick | null) => void;
  strokeCounts: Record<StrokePick, number>;
  stroke: StrokePick | null;
  onStroke: (pick: StrokePick | null) => void;
}) {
  const strokeItems = items.filter((i) => STROKE_FOR_ITEM[i.key] !== undefined);
  const outcomeItems = items.filter(
    (i) => STROKE_FOR_ITEM[i.key] === undefined,
  );
  const group = "flex min-h-6 flex-wrap items-center gap-x-2 gap-y-0.5";
  return (
    <div className={group}>
      <div role="group" aria-label="Filter by outcome" className={group}>
        {outcomeItems.map((item) => {
          const key = PICK_FOR_ITEM[item.key];
          if (key === undefined)
            return (
              <span
                key={item.key}
                className="inline-flex h-6 items-center px-1"
              >
                <LegendMark item={item} />
              </span>
            );
          const on = pick === key;
          return (
            // The item's own word: Won | Lost arrive named for the winner
            // (`withOutcomeNames`).
            <LegendKey
              key={item.key}
              item={item}
              count={counts[key]}
              on={on}
              dimmed={pick !== null && !on}
              onClick={() => onPick(on ? null : key)}
            />
          );
        })}
      </div>
      {strokeItems.length > 0 && (
        <>
          <span
            aria-hidden="true"
            className="mx-1 h-3 w-px bg-[var(--border-card)]"
          />
          <div role="group" aria-label="Filter by stroke" className={group}>
            {strokeItems.map((item) => {
              const key = STROKE_FOR_ITEM[item.key];
              const on = stroke === key;
              return (
                <LegendKey
                  key={item.key}
                  item={item}
                  count={strokeCounts[key]}
                  on={on}
                  dimmed={stroke !== null && !on}
                  onClick={() => onStroke(on ? null : key)}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
