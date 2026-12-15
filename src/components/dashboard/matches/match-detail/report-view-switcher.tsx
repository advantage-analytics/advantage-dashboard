"use client";

import { ScatterChart, Table2, Video, type LucideIcon } from "lucide-react";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  ReportPlaylistRows,
  usePlaylistRowsShown,
} from "@/components/dashboard/matches/match-detail/report-playlist-rows";
import {
  REPORT_VIEWS,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import { cn } from "@/lib/utils";
import { controlName } from "@/lib/ui/control-name";

export const VIEW_ICONS: Record<ReportView, LucideIcon> = {
  statistics: Table2,
  shots: ScatterChart,
  film: Video,
};

/**
 * One switcher row's classes, exported so the route skeleton
 * (`loading/match-report-pending.tsx`) can draw the same three rows — real
 * labels and icons are chrome the page already knows — without becoming a
 * second copy of them.
 */
export function viewRowClass(isActive: boolean): string {
  return cn(
    "flex h-10 cursor-pointer items-center rounded-[var(--radius-element)] text-[13px]",
    "transition-colors duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
    isActive
      ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
      : "text-[var(--nav-fg)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]",
  );
}

/**
 * The rail's view switcher (design 04 F1): Statistics · Visualizations · Video,
 * one 40px row each, under the scoreboard. It replaces the old top tab strip
 * (`match-tabs.tsx`) and keeps its semantics — a vertical tablist whose rows
 * are tabs — while the labels, the order and the `?tab=` rule come from
 * `REPORT_VIEWS`, and the active view and the history push from
 * `useMatchReport()`. Nothing here knows the view lives in the URL. A report
 * that offers fewer views (`meta.views`, the public share page) draws fewer
 * rows.
 *
 * On the Video view of a match whose playlists are loaded, the playlist rows
 * (`report-playlist-rows.tsx`, boards 3, 3b) hang under the Video row, outside
 * the tablist; the open one carries the wash then, so the Video row keeps its
 * dark label and gives up its own.
 *
 * No focus classes: every row is a `<button>`, and `focus.css` rings buttons.
 */
export function MatchReportViewSwitcher() {
  const { state, actions, meta } = useMatchReport();
  const nested = usePlaylistRowsShown();

  return (
    <div className="px-3 pt-2.5">
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label="Match report views"
        className="flex flex-col gap-0.5"
      >
        {REPORT_VIEWS.filter((view) => meta.views.includes(view.value)).map(
          (view) => {
            const Icon = VIEW_ICONS[view.value];
            const isActive = view.value === state.view;
            return (
              <button
                key={view.value}
                type="button"
                role="tab"
                aria-selected={isActive}
                {...controlName(`report_tab_${view.value}`)}
                data-tour={
                  view.value === "shots" || view.value === "film"
                    ? view.value
                    : undefined
                }
                onClick={() => actions.selectView(view.value)}
                className={
                  nested && view.value === "film"
                    ? cn(viewRowClass(false), "text-[var(--ink-900)]")
                    : viewRowClass(isActive)
                }
              >
                <span className="flex size-10 shrink-0 items-center justify-center">
                  <Icon
                    className="size-4"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </span>
                {/* `text-left`: a button centres its label by default, and this
                one fills the row. */}
                <span className="min-w-0 flex-1 truncate text-left">
                  {view.label}
                </span>
              </button>
            );
          },
        )}
      </div>
      <ReportPlaylistRows />
    </div>
  );
}
