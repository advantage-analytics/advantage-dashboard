import { Fragment, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { ChartTooltip } from "../chart-tooltip";
import { statRowTooltip, wonFigureLabel } from "./viz-readout";
import type { StatPick } from "./stat-cut";
import { useTweenedNumber } from "./use-tweened-number";
import {
  statRowAnnouncement,
  statsAreEmpty,
  type Cut,
  type StatGroup,
  type StatRow,
  type VizStats,
} from "./viz-model";

const SERVE_ZONE_ORDER = ["t", "body", "wide"] as const;

/**
 * Serve's six zone rows read as two groups, Deuce court and Ad court, each
 * T · Body · Wide (as the shipped stats card drew them); every other cut's
 * groups are `computeVizStats`' own.
 */
export function displayGroups(stats: VizStats, cut: Cut): StatGroup[] {
  if (cut !== "serve") return stats.groups;
  const rows = stats.groups.flatMap((group) => group.rows);
  return (["deuce", "ad"] as const).map((side) => ({
    key: side,
    label: `${side === "deuce" ? "Deuce" : "Ad"} court`,
    rows: SERVE_ZONE_ORDER.flatMap((zone) =>
      rows.filter((row) => row.key === `${side}-${zone}`),
    ),
  }));
}

/** Points counted and won over every row of a group together. */
function groupTotals(group: StatGroup): { count: number; won: number } {
  return {
    count: group.rows.reduce((n, r) => n + r.count, 0),
    won: group.rows.reduce((n, r) => n + r.won, 0),
  };
}

/** Won of every row together — the group's average, for the row tooltip. */
function groupAverage(group: StatGroup): number | null {
  if (group.rows.some((r) => r.share)) return null;
  const { count, won } = groupTotals(group);
  return count === 0 ? null : Math.round((won / count) * 100);
}

interface Figure {
  key: string;
  label: string;
  count: number;
  of: number;
  /** A bare count over its label (the Approaches tile), not a rate. */
  bare?: boolean;
}

/**
 * The two figures over the groups (overhaul canvas, `N1-Opened`): points
 * won of the points the rows count, and how many landed in of all drawn.
 * Points won reads off the model's first group (`computeVizStats`) — each
 * of its groups splits the same pool, so any one sums to it; NOT the
 * displayed groups, since the serve's Deuce / Ad split halves the pool — and
 * is left out for the errors cut, where every row is a lost point
 * (`share`). Landed in only for a cut that lands (`VizStats.landed`).
 *
 * The first figure is named for what it counts. A rally cut's rows count
 * shots, several to a point (`marksAreShots`), so "Points won · 124 of 233"
 * over 233 shots named the wrong thing — right under a header reading "233
 * shots". There it is "Shots won", the words the rows' own tooltips use.
 */
function summaryFigures(stats: VizStats, cut: Cut): Figure[] {
  // The Approaches cut's KPI tiles (`VizStats.kpi`): its groups each lift
  // their own filter, so none of them sums to the approaches shown.
  if (stats.kpi) {
    const { count, countLabel, won } = stats.kpi;
    return [
      { key: "count", label: countLabel, count, of: count, bare: true },
      { key: "won", label: wonFigureLabel(cut), count: won, of: count },
    ];
  }
  const figures: Figure[] = [];
  const first = stats.groups.find((g) => g.rows.length > 0);
  if (first && !first.rows.some((r) => r.share)) {
    const { count: of, won } = groupTotals(first);
    figures.push({
      key: "won",
      label: wonFigureLabel(cut),
      count: won,
      of,
    });
  }
  if (stats.landed) {
    figures.push({
      key: "landed",
      label: "Landed in",
      count: stats.landed.count,
      of: stats.landed.of,
    });
  }
  return figures;
}

/** Where the row tooltip hangs: the row's box inside the dialog that
 *  hosts it — the column scrolls and clips, the dialog does not. */
interface TipAnchor {
  host: HTMLElement;
  left: number;
  top: number;
  height: number;
}

/**
 * The lightbox's Statistics column (canvas "Statistics bar variations" A2,
 * S09/S16/S17): each group under its eyebrow; each row label · won of count
 * · %, over a 4px bar (no average tick or "Average N%" label since
 * 2026-11-10, user decision; the row's tooltip still says it) — as on the overhaul
 * canvas (`N1-Opened`, statistics variation A2): the label 12px ink-600,
 * ink-900 while the row is hovered, focused or kept; the group's best % 13px
 * 500 ink-900 and the rest 13px ink-500;
 * the hover wash rounded 8px with 8px of room each side. Over the groups,
 * the canvas's two figures (`summaryFigures`): "Points won · 14 of 44" and
 * "Landed in · 44 of 44", each a 16px % over its label and a 4px bar,
 * spread with the groups as the stack's first item. The stack starts 20px
 * under the switch, as drawn, and its items spread down the column 24px
 * apart at least and 56px at most; what is left over falls below it, never
 * above (centred, it left a blank band over the first group that read as a
 * failed render). A list taller than the column scrolls as one stacked at
 * 24px (`GroupSpacer`).
 *
 * Every figure is the row's own (`computeVizStats`). Hovering a row outlines its zone
 * on the court; clicking keeps only its marks there and in Points
 * (`stat-cut.ts`), and clicking it again lets go. Hovering or focusing a
 * row also hangs the dark readout beside it (`statRowTooltip`), to its left
 * over the court column's edge — a label, never a control
 * (`pointer-events-none`), portalled into the dialog so the column's scroll
 * does not clip it.
 */
export function LightboxStats({
  stats,
  cut,
  emptyLine,
  pick,
  onPick,
  onHover,
  highlight = null,
  hint = null,
}: {
  stats: VizStats;
  cut: Cut;
  /** What the column says when nothing is counted: the stage's own line
   *  ("No approaches recorded for … yet", or "… match these filters" only
   *  while a filter is in force), so the two never disagree. */
  emptyLine: string;
  pick: StatPick | null;
  onPick: (pick: StatPick | null) => void;
  onHover: (pick: StatPick | null) => void;
  /**
   * The row of a band or approach lane pinned on the court (plan §8): drawn
   * as if hovered — the same wash and ink — while the pin holds.
   */
  highlight?: { group: string; row: string } | null;
  /** Drawn under the top spacer, above the summary figures
   *  (`WatchHintNotice`): how to watch what a row picks. */
  hint?: ReactNode;
}) {
  // The readout's content outlives the hover by its fade: `open` goes, the
  // last row's words stay until the next row replaces them.
  const [tip, setTip] = useState<{
    group: string;
    row: string;
    anchor: TipAnchor;
  } | null>(null);
  const [tipOpen, setTipOpen] = useState<string | null>(null);
  if (statsAreEmpty(stats)) {
    return (
      <p
        data-stats-empty=""
        className="py-5 text-[12px] leading-[1.6] text-[var(--ink-600)]"
      >
        {emptyLine}
      </p>
    );
  }
  const groups = displayGroups(stats, cut);
  const figures = summaryFigures(stats, cut);
  // The tooltip's words, read off the rows as they are now — a click that
  // keeps the row turns its hint to "Click to show all again" in place.
  const tipGroup =
    tip === null ? undefined : groups.find((g) => g.key === tip.group);
  const tipRow = tipGroup?.rows.find((r) => r.key === tip?.row);
  const tipContent =
    tipGroup && tipRow
      ? statRowTooltip(
          tipRow,
          cut,
          {
            average: groupAverage(tipGroup),
            total: tipGroup.rows.reduce((n, r) => n + r.count, 0),
          },
          pick?.group === tipGroup.key && pick.row === tipRow.key,
        )
      : null;
  return (
    <div className="flex min-h-full flex-col">
      {tip !== null &&
        tipContent !== null &&
        createPortal(
          <span
            aria-hidden="true"
            data-stat-tooltip-anchor=""
            className="pointer-events-none absolute w-0"
            style={{
              left: tip.anchor.left,
              top: tip.anchor.top,
              height: tip.anchor.height,
            }}
          >
            <ChartTooltip
              open={tipOpen === `${tip.group}/${tip.row}`}
              side="left"
              offset={12}
              className="z-[5] px-3 pt-2.5 pb-[11px]"
            >
              <span
                data-stat-tooltip=""
                className="flex flex-col gap-0.5 whitespace-nowrap"
              >
                <span className="mb-0.5 flex items-center">
                  <span className="text-[12px] leading-[1.35] font-medium text-white">
                    {tipContent.title}
                  </span>
                  {tipContent.value !== null && (
                    <span className="ml-auto pl-3.5 text-[11px] leading-[1.35] text-[var(--on-dark)] tabular-nums">
                      {tipContent.value}
                    </span>
                  )}
                </span>
                {tipContent.lines.map((line) => (
                  <span
                    key={line}
                    className="text-[11px] leading-[1.45] text-[var(--on-dark)] tabular-nums"
                  >
                    {line}
                  </span>
                ))}
                <span className="mt-1 border-t border-[rgba(255,255,255,0.12)] pt-1.5 text-[11px] leading-[1.45] text-[var(--on-dark)]">
                  {tipContent.hint}
                </span>
              </span>
            </ChartTooltip>
          </span>,
          tip.anchor.host,
        )}
      <GroupSpacer edge="top" />
      {/* Under the top spacer, not over it: the column has no padding of its
          own, so above it the strip sat flush on the tab row's hairline. */}
      {hint}
      {figures.length > 0 && (
        <>
          <div
            data-stat-summary=""
            className="grid grid-cols-2 gap-x-3 gap-y-4"
          >
            {figures.map((f) =>
              f.bare ? (
                <CountFigure key={f.key} label={f.label} count={f.count} />
              ) : (
                <SummaryFigure
                  key={f.key}
                  label={f.label}
                  count={f.count}
                  of={f.of}
                />
              ),
            )}
          </div>
          <GroupSpacer edge="between" />
        </>
      )}
      {groups.map((group, i) => {
        // Every row at the group's top rate: tied rows read alike, so none
        // looks better than its equal.
        const rates = group.rows
          .filter((r) => r.count > 0 && r.winPct !== null)
          .map((r) => r.winPct!);
        const bestPct = rates.length ? Math.max(...rates) : null;
        return (
          <Fragment key={group.key}>
            {i > 0 && <GroupSpacer edge="between" />}
            <section className="flex flex-col">
              <div className="flex items-baseline gap-2 pb-1">
                {group.label && (
                  <h3 className="m-0 text-[9px] font-normal tracking-[1.5px] text-[var(--ink-400)] uppercase">
                    {group.label}
                  </h3>
                )}
              </div>
              <ul className="m-0 flex list-none flex-col p-0">
                {group.rows.map((row) => (
                  <li key={row.key}>
                    <StatRowButton
                      row={row}
                      cut={cut}
                      best={
                        bestPct !== null &&
                        row.count > 0 &&
                        row.winPct === bestPct &&
                        !row.share
                      }
                      pressed={
                        pick?.group === group.key && pick.row === row.key
                      }
                      highlighted={
                        highlight?.group === group.key &&
                        highlight.row === row.key
                      }
                      onClick={() => {
                        const next = {
                          group: group.key,
                          row: row.key,
                          label: row.label,
                        };
                        onPick(
                          pick?.group === group.key && pick.row === row.key
                            ? null
                            : next,
                        );
                      }}
                      onHover={(el) => {
                        const key = `${group.key}/${row.key}`;
                        const host =
                          el?.closest<HTMLElement>('[role="dialog"]');
                        if (el && host) {
                          const box = el.getBoundingClientRect();
                          const hostBox = host.getBoundingClientRect();
                          setTip({
                            group: group.key,
                            row: row.key,
                            anchor: {
                              host,
                              left: box.left - hostBox.left,
                              top: box.top - hostBox.top,
                              height: box.height,
                            },
                          });
                          setTipOpen(key);
                        } else {
                          setTipOpen((prev) => (prev === key ? null : prev));
                        }
                        onHover(
                          el
                            ? {
                                group: group.key,
                                row: row.key,
                                label: row.label,
                              }
                            : null,
                        );
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          </Fragment>
        );
      })}
      <GroupSpacer edge="bottom" />
    </div>
  );
}

/**
 * The room around the groups: a fixed 20px above, 24–56px between (the
 * between spacers and the bottom one grow alike, the between ones capped),
 * and the rest below. With no room to spare each holds its minimum — 20px
 * above, 24px between, nothing below — and the column scrolls.
 */
function GroupSpacer({ edge }: { edge: "top" | "between" | "bottom" }) {
  return (
    <div
      aria-hidden="true"
      data-stat-spacer={edge}
      className={cn(
        "shrink-0",
        edge === "top" && "h-5",
        edge === "between" && "max-h-14 min-h-6 flex-1",
        edge === "bottom" && "flex-1",
      )}
    />
  );
}

/** A figure that counts to its value. One line, on its own paint layer: Safari
 *  repaints only part of a glyph as a counting figure grows ("68%" with the
 *  6 shaved), and a layer is repainted whole. */
const FIGURE = "whitespace-nowrap [transform:translateZ(0)]";

function StatRowButton({
  row,
  cut,
  best,
  pressed,
  highlighted = false,
  onClick,
  onHover,
}: {
  row: StatRow;
  /** The cut the row belongs to: it decides the announcement's noun. */
  cut: Cut;
  /** The group's best win rate: its % reads 13/500 ink-900, the rest grey. */
  best: boolean;
  pressed: boolean;
  /** Pinned on the court: the row wears its hover look without the pointer. */
  highlighted?: boolean;
  onClick: () => void;
  /** The row's element while hovered or focused, `null` as it lets go. */
  onHover: (el: HTMLElement | null) => void;
}) {
  const pct = row.winPct;
  const empty = row.count === 0;
  const shownPct = useTweenedNumber(pct);
  const shownWon = useTweenedNumber(row.won);
  const shownCount = useTweenedNumber(row.count);
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-highlighted={highlighted && !pressed ? "" : undefined}
      aria-label={statRowAnnouncement(row, cut)}
      disabled={empty}
      onClick={onClick}
      onPointerEnter={(e) => onHover(e.currentTarget)}
      onPointerLeave={() => onHover(null)}
      onFocus={(e) => onHover(e.currentTarget)}
      onBlur={() => onHover(null)}
      className={cn(
        "group -mx-2 flex w-[calc(100%+16px)] cursor-pointer flex-col items-stretch gap-[5px] rounded-[var(--radius-element)] px-2 pt-1.5 pb-2 text-left transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default",
        pressed
          ? "bg-[var(--surface-subtle)]"
          : highlighted
            ? "bg-[var(--surface-page)]"
            : "hover:bg-[var(--surface-page)]",
      )}
    >
      <span
        aria-hidden="true"
        className="grid grid-cols-[minmax(0,1fr)_72px_44px] items-baseline gap-2.5"
      >
        <span
          className={cn(
            "truncate text-[12px] transition-colors duration-[var(--duration-hover)]",
            pressed || highlighted
              ? "text-[var(--ink-900)]"
              : "text-[var(--ink-600)] group-hover:text-[var(--ink-900)] group-focus-visible:text-[var(--ink-900)]",
          )}
        >
          {row.label}
        </span>
        <span className={cn("text-micro text-right tabular-nums", FIGURE)}>
          {row.share ? shownCount : `${shownWon} of ${shownCount}`}
        </span>
        <span
          className={cn(
            "pr-px text-right text-[13px] tabular-nums",
            FIGURE,
            best
              ? "font-medium text-[var(--ink-900)]"
              : "text-[var(--ink-600)]",
          )}
        >
          {shownPct === null ? "—" : `${shownPct}%`}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="relative block h-1 rounded-[2px] bg-[var(--ink-100)]"
      >
        <StatBar pct={pct} />
      </span>
    </button>
  );
}

/**
 * A row's or a figure's bar. Always mounted, so a new rate GLIDES to its
 * width (`--duration-reveal` on `--ease-chart`, the same count the figure
 * beside it runs) instead of the bar being re-drawn; no rate is a width of
 * 0, which collapses it. Width, not a scale: the fill sits absolutely in a
 * fixed track, so nothing around it reflows, and its rounded ends stay
 * round. Reduced motion snaps it.
 */
function StatBar({ pct }: { pct: number | null }) {
  return (
    <i
      className="absolute inset-y-0 left-0 rounded-[2px] bg-[var(--blue)] transition-[width] duration-[var(--duration-reveal)] ease-[var(--ease-chart)] motion-reduce:transition-none"
      style={{ width: `${pct ?? 0}%` }}
    />
  );
}

/** A count over what it counts ("6 · of 9 approaches"), in the summary
 *  figure's type, with no rate and so no bar. */
function CountFigure({ label, count }: { label: string; count: number }) {
  const shownCount = useTweenedNumber(count);
  return (
    <p className="m-0 flex min-w-0 flex-col gap-0.5">
      <span className="sr-only">
        {count} {label}
      </span>
      <span
        aria-hidden="true"
        className="text-[16px] leading-[1.35] text-[var(--ink-900)] tabular-nums"
      >
        {shownCount}
      </span>
      <span
        aria-hidden="true"
        className="text-micro text-[var(--ink-600)] tabular-nums"
      >
        {label}
      </span>
    </p>
  );
}

/** One of the summary's two figures ("51% · Points won · 113 of 223"),
 *  counting to a new value as the rows do. */
function SummaryFigure({
  label,
  count,
  of,
}: {
  label: string;
  count: number;
  of: number;
}) {
  const pct = of === 0 ? null : Math.round((count / of) * 100);
  const shownPct = useTweenedNumber(pct);
  const shownCount = useTweenedNumber(count);
  const shownOf = useTweenedNumber(of);
  return (
    <p className="m-0 flex min-w-0 flex-col gap-0.5">
      <span className="sr-only">
        {label}: {pct === null ? "none yet" : `${pct}%`}, {count} of {of}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "text-[16px] leading-[1.35] text-[var(--ink-900)] tabular-nums",
          FIGURE,
        )}
      >
        {shownPct === null ? "—" : `${shownPct}%`}
      </span>
      <span
        aria-hidden="true"
        className="text-micro text-[var(--ink-600)] tabular-nums"
      >
        {label} · {shownCount} of {shownOf}
      </span>
      <span
        aria-hidden="true"
        className="relative mt-1.5 block h-1 rounded-[2px] bg-[var(--ink-100)]"
      >
        <StatBar pct={pct} />
      </span>
    </p>
  );
}
