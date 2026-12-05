"use client";
import { FilterTrigger } from "@/components/dashboard/shared/list-toolbar-trigger";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

import { useRef, useState, type Ref } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { CheckboxMark } from "@/components/ui/checkbox";
import { floatMenuToneClasses } from "@/components/ui/float-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/**
 * Design 18a's sectioned panel + 18c's chrome (trigger, applied-filter strip
 * lives in the caller) for the Matches list.
 *
 * Two facet shapes, not one:
 *
 * - **Segmented** — a fixed 2-option question with a neutral default ("All",
 *   "Any"), rendered as an equal-width pill row. Result gets a section of its
 *   own; Hand and Backhand share one "Opponent" section, each on its own row
 *   under a smaller sub-label. Single-select by construction — clicking a
 *   pill replaces whatever was active for that key, it never toggles, so a
 *   facet like Result can never end up filtered to "Won AND Lost" (which the
 *   shared filter reducer ANDs into zero rows).
 * - **Checklist** — an open, data-driven value set (Match type, Court,
 *   Source, Analysis, Player), unbounded in size, so it stays a list of
 *   checkbox rows. Multi-select, unchanged from before this design pass.
 *
 * The trigger is a 14px `SlidersHorizontal` and the word "Filters" — no
 * chevron, no count badge (Platform Audit Pb2). 18a and 18c both put the "how
 * many does this leave" answer in the panel's own footer and the applied-filter
 * strip below the toolbar, never on the button itself. Engaged — open, or with
 * a cut applied — it takes the nav-active grammar: surface-subtle wash, ink-900,
 * no border, no dot, no count (Data Table law 6).
 */

export interface FilterOption {
  /** `null` is the neutral option — selecting it clears this facet. */
  value: string | null;
  label: string;
  /** What the short label stands for, on hover (the dark `ChromeTooltip`):
   *  the lightbox's Rally length reads "Short", and "1–4 shots" here. */
  tooltip?: string;
}

export interface SegmentedFacet<K extends string> {
  key: K;
  /** A sub-label above the pill row, for a facet sharing a section with siblings (Hand/Backhand under Opponent). Omitted when the facet IS the section (Result). */
  rowLabel?: string;
  /** First entry must be the neutral option. */
  options: FilterOption[];
}

export interface ChecklistFacet<K extends string> {
  key: K;
  values: string[];
  displayValue?: (value: string) => string;
  /** A quiet second word after the label (11px, ink-500) — the season's
   *  Matches rows put the match's short date here. */
  detail?: (value: string) => string | null;
  /** A count beside each row (the Visualizations lightbox: how many this
   *  option alone would leave). Omitted, rows carry no count. */
  count?: (value: string) => number;
  /** What an option's name leaves out, on hover (the dark `ChromeTooltip`):
   *  the lightbox's "Pressure points" lists the scores it means. */
  tooltip?: (value: string) => string | undefined;
}

export interface FilterPanelSection<K extends string> {
  label: string;
  checklist?: ChecklistFacet<K>;
  segmented?: SegmentedFacet<K>[];
}

interface MatchesFilterPanelProps<K extends string> {
  sections: FilterPanelSection<K>[];
  hasActive: boolean;
  isChecklistActive: (key: K, value: string) => boolean;
  onToggleChecklist: (key: K, value: string) => void;
  segmentedValue: (key: K) => string | null;
  onSelectSegment: (key: K, value: string | null) => void;
  onClear: () => void;
  /** For the footer's "N of M matches" — the live count this panel's own selection leaves. */
  resultCount: number;
  totalCount: number;
  /**
   * What the trigger says it filters, for its title and the panel's accessible
   * name. "Filter matches" unless the list is of something else — the Schedule
   * filters events through this same panel.
   */
  label?: string;
  /** The footer's noun, singular and plural. Matches by default. */
  noun?: { singular: string; plural: string };
  /** The trigger stays engaged for a cut applied outside this panel too
   *  (the lightbox's legend and Statistics row). Defaults to `hasActive`. */
  engaged?: boolean;
  /**
   * The panel's surface. `"panel"` (default) is the Matches list's own 18a
   * box. `"menu"` is the `FloatMenu` surface — 10px radius, 5px inset, the
   * float menu's light shadow and hairline — for a host whose other
   * dropdowns are float menus (the Visualizations lightbox).
   */
  surface?: FilterPanelSurface;
  /**
   * One more row at the panel's foot, above the footer, that closes the
   * popover and hands off to something larger (the Visualizations
   * lightbox's "Advanced filters", which opens its drawer). Focus is not
   * handed back to the trigger as the popover closes: the host moves it.
   */
  footRow?: FilterPanelFootRow;
  /** Several foot rows, top to bottom, under one hairline (the season
   *  lightbox's "Matches" over "Advanced filters"). Wins over `footRow`. */
  footRows?: readonly FilterPanelFootRow[];
  /** The trigger button, for a host that hands focus back to it later. */
  triggerRef?: Ref<HTMLButtonElement>;
}

export type FilterPanelSurface = "panel" | "menu";

export interface FilterPanelFootRow {
  label: string;
  /** The quiet 11px line on the row's right: what is set in it. */
  summary: string;
  /** Picked: the popover has closed (focus stays put); the host opens. */
  onSelect: () => void;
}

/**
 * Pure so a spec can pin it without rendering: the `PopoverContent` classes
 * for each surface. `"panel"` is byte-for-byte the Matches list's shipped
 * box; `"menu"` lays `floatMenuToneClasses("light")` over the same layout
 * and drops the panel's own radius, border colour, inset and shadow, so the
 * `PopoverContent` base hairline (`FloatMenu`'s too) shows through.
 */
export function filterPanelSurfaceClasses(
  surface: FilterPanelSurface = "panel",
): string {
  const layout =
    "flex max-h-[var(--radix-popover-content-available-height)] w-[min(272px,var(--radix-popover-content-available-width))] flex-col overflow-y-auto";
  // The lightbox's menu surface stops taking clicks the moment it starts to
  // close: its exit fade otherwise sits over the court for ~150ms and eats
  // the click that was meant for the dimmed box behind the drawer it opened.
  if (surface === "menu")
    return `${layout} ${floatMenuToneClasses("light")} data-[state=closed]:pointer-events-none`;
  return `${layout} rounded-[var(--radius-dropdown)] border-[var(--border-medium)] p-1.5 shadow-[var(--shadow-dropdown)]`;
}

const SEGMENT_ROW =
  "flex flex-1 items-center justify-center rounded-[var(--radius-button)] text-[11px] cursor-pointer";

function Segmented<K extends string>({
  facet,
  value,
  onSelect,
}: {
  facet: SegmentedFacet<K>;
  value: string | null;
  onSelect: (v: string | null) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={facet.rowLabel}
      className="flex gap-1 px-2 pb-2"
    >
      {facet.options.map((opt) => {
        const active = opt.value === value;
        const button = (
          <button
            key={opt.label}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(opt.value)}
            className={cn(
              SEGMENT_ROW,
              "h-[26px] border",
              active
                ? "border-[var(--border-medium)] font-medium"
                : "border-[var(--border-hairline)] font-normal",
            )}
            style={{
              background: active ? "var(--surface-subtle)" : "transparent",
              color: active ? "var(--ink-900)" : "var(--ink-600)",
            }}
          >
            {opt.label}
          </button>
        );
        return opt.tooltip ? (
          <ChromeTooltip key={opt.label} label={opt.tooltip} side="top">
            {button}
          </ChromeTooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

export function MatchesFilterPanel<K extends string>({
  sections,
  hasActive,
  isChecklistActive,
  onToggleChecklist,
  segmentedValue,
  onSelectSegment,
  onClear,
  resultCount,
  totalCount,
  label = "Filter matches",
  noun = { singular: "match", plural: "matches" },
  engaged: engagedProp,
  surface = "panel",
  footRow,
  footRows: footRowsProp,
  triggerRef,
}: MatchesFilterPanelProps<K>): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  // The foot row closed the popover: its host takes focus from here, so
  // the trigger must not take it back as the popover unmounts.
  const handedOffRef = useRef(false);

  // Opened from inside a modal dialog (the Visualizations lightbox), the
  // panel portals into that dialog: portaled to <body> it sits outside the
  // dialog's scroll lock, which then cancels every wheel over the panel and
  // its sections cannot scroll. Read from the trigger as it opens.
  const footRows = footRowsProp ?? (footRow ? [footRow] : []);
  const triggerBoxRef = useRef<HTMLSpanElement | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const onOpenChange = (next: boolean) => {
    if (next)
      setContainer(
        triggerBoxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null,
      );
    setOpen(next);
  };

  // A panel with nothing in it is a button that does nothing when pressed.
  if (sections.length === 0) return null;

  const engaged = open || (engagedProp ?? hasActive);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {/* Only so the trigger's dialog can be found; `contents` draws no box. */}
      <span ref={triggerBoxRef} className="contents">
        <PopoverTrigger asChild>
          <FilterTrigger
            ref={triggerRef}
            aria-expanded={open}
            engaged={engaged}
          />
        </PopoverTrigger>
      </span>

      <PopoverContent
        container={container}
        sideOffset={6}
        align="start"
        // Keep the whole panel on screen. Radix shifts it back inside the
        // viewport (12px clear of every edge) and publishes the room left on
        // its side of the trigger; the height and width cap to that room and
        // the list scrolls, instead of a `100vh − 180px` guess that ran off the
        // bottom whenever the toolbar sat lower than the guess assumed.
        collisionPadding={12}
        aria-label={label}
        // The panel keeps its own ↑/↓/Esc: `useRowSelection`'s window key
        // listener stands down for anything under this attribute.
        data-row-keys="ignore"
        // Opening focuses the panel itself, not its first control. That
        // control can carry a dark tooltip (Pressure points, first on Rally
        // shots), and Radix opens a tooltip on focus: the opening's own
        // programmatic focus put it up over the section's heading before the
        // reader had pointed at anything. Focus stays inside the panel (Esc
        // and Tab work as before); Tab reaches the first control, whose
        // tooltip a keyboard reader then asked for.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.target as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (!handedOffRef.current) return;
          handedOffRef.current = false;
          event.preventDefault();
        }}
        className={filterPanelSurfaceClasses(surface)}
      >
        {/* The sections scroll on their own; the foot row and the footer
            below stay put, so a long checklist (a season's Matches) never
            pushes "Advanced filters" or Clear all out of reach. */}
        <div data-filter-panel-sections="" className="min-h-0 overflow-y-auto">
          {sections.map((section, i) => (
            <div key={section.label}>
              {i > 0 &&
                section.checklist === undefined &&
                section.segmented !== undefined &&
                sections[i - 1]?.checklist !== undefined && (
                  // The one divider in 18a — ahead of Opponent, the first
                  // segmented section after a run of checklists. Sections never
                  // rule themselves off from a same-kind neighbour.
                  <div
                    className="mx-2 my-0.5 h-px"
                    style={{ background: "var(--border-hairline)" }}
                  />
                )}
              <p
                className="px-2 pt-2 pb-1 text-[11px]"
                style={{ color: "var(--ink-600)" }}
              >
                {section.label}
              </p>

              {section.checklist && (
                <div className="flex flex-col pb-1.5">
                  {section.checklist.values.map((value) => {
                    const active = isChecklistActive(
                      section.checklist!.key,
                      value,
                    );
                    const tooltip = section.checklist!.tooltip?.(value);
                    const row = (
                      <button
                        key={value}
                        type="button"
                        role="checkbox"
                        aria-checked={active}
                        onClick={() =>
                          onToggleChecklist(section.checklist!.key, value)
                        }
                        className="flex h-8 items-center gap-[9px] rounded-[var(--radius-element)] px-2 text-left transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)]"
                      >
                        <CheckboxMark checked={active} />
                        <span
                          className="min-w-0 flex-1 truncate text-[12px]"
                          style={{ color: "var(--ink-900)" }}
                        >
                          {section.checklist!.displayValue
                            ? section.checklist!.displayValue(value)
                            : value}
                          {/* A real space, so the row's name reads
                                "vs Lee Nov 3", not "vs LeeNov 3". */}
                          {section.checklist!.detail?.(value) && " "}
                          {section.checklist!.detail?.(value) && (
                            <span
                              className="ml-1 text-[11px]"
                              style={{ color: "var(--ink-600)" }}
                            >
                              {section.checklist!.detail(value)}
                            </span>
                          )}
                        </span>
                        {section.checklist!.count && (
                          <span className="text-micro tabular">
                            {section.checklist!.count(value)}
                          </span>
                        )}
                      </button>
                    );
                    return tooltip ? (
                      <ChromeTooltip
                        key={value}
                        label={tooltip}
                        side="top"
                        wrap
                      >
                        {row}
                      </ChromeTooltip>
                    ) : (
                      row
                    );
                  })}
                </div>
              )}

              {section.segmented?.map((facet) => (
                <div key={facet.key}>
                  {facet.rowLabel && (
                    <p
                      className="px-2 pb-1 text-[10px]"
                      style={{ color: "var(--ink-600)" }}
                    >
                      {facet.rowLabel}
                    </p>
                  )}
                  <Segmented
                    facet={facet}
                    value={segmentedValue(facet.key)}
                    onSelect={(v) => onSelectSegment(facet.key, v)}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        {footRows.length > 0 && (
          <div
            className="mx-2 my-0.5 h-px shrink-0"
            style={{ background: "var(--border-hairline)" }}
          />
        )}
        {footRows.map((row) => (
          <button
            key={row.label}
            type="button"
            onClick={() => {
              handedOffRef.current = true;
              setOpen(false);
              row.onSelect();
            }}
            className="flex h-8 shrink-0 items-center gap-[9px] rounded-[var(--radius-element)] px-2 text-left transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)]"
          >
            <span
              className="shrink-0 text-[12px]"
              style={{ color: "var(--ink-900)" }}
            >
              {row.label}
            </span>
            <span
              data-foot-row-summary=""
              className="min-w-0 flex-1 truncate text-right text-[11px]"
              style={{ color: "var(--ink-600)" }}
            >
              {row.summary}
            </span>
            <ChevronRight
              className="size-3 shrink-0"
              strokeWidth={1.5}
              style={{ color: "var(--ink-400)" }}
              aria-hidden="true"
            />
          </button>
        ))}

        {/* Footer — the only place a count lives; the trigger carries none. */}
        <div
          className="mt-0.5 flex shrink-0 items-center gap-2 px-2 pt-2 pb-1"
          style={{ borderTop: "1px solid var(--border-hairline)" }}
        >
          <button
            type="button"
            onClick={onClear}
            disabled={!hasActive}
            className="text-[11px] font-medium disabled:cursor-default"
            style={{ color: hasActive ? "var(--blue)" : "var(--ink-300)" }}
          >
            Clear all
          </button>
          <div className="flex-1" />
          <span className="text-micro tabular">
            {resultCount} of {totalCount}{" "}
            {totalCount === 1 ? noun.singular : noun.plural}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
