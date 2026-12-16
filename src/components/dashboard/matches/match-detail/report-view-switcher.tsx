"use client";

import { useState, useTransition } from "react";
import {
  Eye,
  EyeOff,
  Lock,
  ScatterChart,
  Table2,
  Video,
  type LucideIcon,
} from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  ReportPlaylistRows,
  usePlaylistRowsShown,
} from "@/components/dashboard/matches/match-detail/report-playlist-rows";
import {
  REPORT_VIEWS,
  lockedReportViews,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import {
  overrideFor,
  playersSee,
  type InsightAccess,
  type MatchPlayerOverrides,
  type PlayerInsightView,
} from "@/lib/workspace/players-see-insights";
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

/** A view's write result, as `setMatchPlayerView` answers it. */
export type PlayerViewChangeResult =
  { ok: true } | { ok: false; error: string };

/**
 * What the rail is told about players and this match's two hideable views
 * (`page.tsx`, from the loader's `insightAccess` and `playerViewSettings`).
 *
 * - `player`: the views hidden from this player on this match alone, drawn
 *   with a lock (board 7). A view the team hides is simply not in the rail
 *   (board 7b), so it is in neither `meta.views` nor here.
 * - `staff`: the team setting and this match's overrides, and the write
 *   (`setMatchPlayerView`, a server action the page hands in so this file
 *   imports nothing of the server), for the quiet eye on each row (board 4).
 *
 * Absent everywhere else: a personal match, the share page, the admin
 * report and the sample draw the rail as before.
 */
export type RailPlayerViews =
  | { kind: "player"; locked: readonly ReportView[] }
  | {
      kind: "staff";
      matchId: string;
      teamShows: boolean;
      overrides: MatchPlayerOverrides;
      onChange: (
        matchId: string,
        view: PlayerInsightView,
        value: boolean | null,
      ) => Promise<PlayerViewChangeResult>;
    };

/**
 * The loader's two facts (`insightAccess`, `playerViewSettings`) → what the
 * rail is told. Staff of the match's team get the control; a player with a
 * view hidden on this match alone gets the lock; everyone else nothing.
 * `page.tsx` and `tests/match-player-views.spec.ts` both build it here.
 */
export function railPlayerViewsFor({
  matchId,
  access,
  settings,
  onChange,
}: {
  matchId: string;
  access: InsightAccess;
  settings: { teamShows: boolean; overrides: MatchPlayerOverrides } | null;
  onChange: Extract<RailPlayerViews, { kind: "staff" }>["onChange"];
}): RailPlayerViews | undefined {
  if (settings) {
    return {
      kind: "staff",
      matchId,
      teamShows: settings.teamShows,
      overrides: settings.overrides,
      onChange,
    };
  }
  const locked = lockedReportViews(access);
  return locked.length > 0 ? { kind: "player", locked } : undefined;
}

/** The two rows that carry the control, and the settings field each one is. */
const PLAYER_VIEW_OF: Partial<Record<ReportView, PlayerInsightView>> = {
  statistics: "statistics",
  shots: "visualizations",
};

const LABEL_OF: Record<PlayerInsightView, string> = {
  statistics: "Statistics",
  visualizations: "Visualizations",
};

/** "Statistics", or "Statistics and Visualizations": rail order. */
function viewNames(views: readonly PlayerInsightView[]): string {
  return views.map((view) => LABEL_OF[view]).join(" and ");
}

export const PLAYER_VIEW_COPY = {
  eye: (label: string) => `Show ${label} to players`,
  shownTip: "Players can open this",
  hiddenMatchTip: "Hidden from players on this match",
  hiddenTeamTip: "Hidden from players by your team setting",
  lockedRow: (label: string) => `${label}, hidden for this match`,
  failed: "Players' view of that could not be changed. Try again.",
  /**
   * Board 4's line, for the views whose override differs from the team.
   * They all differ the same way: the team has one setting for both.
   */
  staffNote: (views: readonly PlayerInsightView[], shownHere: boolean) => {
    const many = views.length > 1;
    return `${viewNames(views)} ${many ? "are" : "is"} ${
      shownHere ? "shown" : "hidden"
    } on this match only. Your team setting ${shownHere ? "hides" : "shows"} ${
      many ? "them" : "it"
    }. Point at a row to change it.`;
  },
  /** Board 7's line, for the locked rows. */
  playerNote: (views: readonly PlayerInsightView[]) =>
    `Your coach has hidden ${viewNames(views)} for this match.`,
} as const;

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
 * `playerViews` (team matches under `/dashboard` only) adds what players are
 * shown of Statistics and Visualizations on this match: a lock on a row
 * hidden from this player on this match alone, or, for staff, an eye on both
 * rows that hides or shows the view for players here (boards 4, 7, 7b). The
 * line under the rail says why when this match differs from the team.
 *
 * No focus classes: every row is a `<button>`, and `focus.css` rings buttons.
 */
export function MatchReportViewSwitcher({
  playerViews,
}: {
  playerViews?: RailPlayerViews;
} = {}) {
  const { state, actions, meta } = useMatchReport();
  const nested = usePlaylistRowsShown();
  const staff = playerViews?.kind === "staff" ? playerViews : null;
  const locked = playerViews?.kind === "player" ? playerViews.locked : [];

  // Staff's overrides, optimistic and seeded from the server: a write shows
  // at once and steps back with the reason if it is refused. A new render
  // from the server (the action revalidates the page) seeds them again.
  const [overrides, setOverrides] = useState(staff?.overrides ?? null);
  const [seeded, setSeeded] = useState(staff?.overrides ?? null);
  if (seeded !== (staff?.overrides ?? null)) {
    setSeeded(staff?.overrides ?? null);
    setOverrides(staff?.overrides ?? null);
  }
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  function toggle(view: PlayerInsightView) {
    if (!staff || !overrides || saving) return;
    const before = overrides;
    const next = overrideFor(
      staff.teamShows,
      !playersSee(staff.teamShows, before[view]),
    );
    setNotice(null);
    setOverrides({ ...before, [view]: next });
    startSaving(async () => {
      // A rejected call inside a transition would reach the error boundary;
      // step the eye back with the reason instead.
      const result = await staff
        .onChange(staff.matchId, view, next)
        .catch((): PlayerViewChangeResult => ({
          ok: false,
          error: PLAYER_VIEW_COPY.failed,
        }));
      if (!result.ok) {
        setOverrides(before);
        setNotice(result.error);
      }
    });
  }

  // The views whose override differs from the team, for board 4's line. An
  // override equal to the team is the team's own answer and says nothing.
  const differing =
    staff && overrides
      ? (["statistics", "visualizations"] as const).filter(
          (view) =>
            overrides[view] !== null && overrides[view] !== staff.teamShows,
        )
      : [];
  const lockedViews = REPORT_VIEWS.flatMap((view) => {
    const field = PLAYER_VIEW_OF[view.value];
    return field && locked.includes(view.value) ? [field] : [];
  });
  const note =
    differing.length > 0 && staff
      ? PLAYER_VIEW_COPY.staffNote(differing, !staff.teamShows)
      : lockedViews.length > 0
        ? PLAYER_VIEW_COPY.playerNote(lockedViews)
        : null;

  return (
    <div className="px-3 pt-2.5">
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label="Match report views"
        className="flex flex-col gap-0.5"
      >
        {REPORT_VIEWS.filter(
          (view) =>
            meta.views.includes(view.value) || locked.includes(view.value),
        ).map((view) => {
          const Icon = VIEW_ICONS[view.value];
          const isActive = view.value === state.view;
          const field = PLAYER_VIEW_OF[view.value];
          const isLocked =
            locked.includes(view.value) && !meta.views.includes(view.value);
          const label = (
            <>
              <span className="flex size-10 shrink-0 items-center justify-center">
                <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </span>
              {/* `text-left`: a button centres its label by default, and this
                one fills the row. */}
              <span className="min-w-0 flex-1 truncate text-left">
                {view.label}
              </span>
            </>
          );

          if (isLocked) {
            // Board 7: drawn, dimmed, and going nowhere. Still a tab so the
            // list reads the same, but disabled; its data is not on the page.
            return (
              <button
                key={view.value}
                type="button"
                role="tab"
                aria-selected={false}
                aria-disabled="true"
                aria-label={PLAYER_VIEW_COPY.lockedRow(view.label)}
                data-locked-view={view.value}
                className={cn(
                  viewRowClass(false),
                  "cursor-default opacity-50 hover:bg-transparent hover:text-[var(--nav-fg)]",
                )}
              >
                {label}
                <span className="mr-[7px] flex size-[26px] shrink-0 items-center justify-center">
                  <Lock
                    className="size-[13px] text-[var(--ink-500)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </span>
              </button>
            );
          }

          const tab = (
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
              className={cn(
                nested && view.value === "film"
                  ? cn(viewRowClass(false), "text-[var(--ink-900)]")
                  : viewRowClass(isActive),
                // Room for the eye, and the row's wash while the pointer is
                // on the eye rather than on the tab itself.
                staff &&
                  field &&
                  "w-full pr-9 group-hover/view:bg-[var(--surface-subtle)] group-hover/view:text-[var(--ink-900)]",
              )}
            >
              {label}
            </button>
          );
          if (!staff || !overrides || !field) return tab;

          const shown = playersSee(staff.teamShows, overrides[field]);
          return (
            <div
              key={view.value}
              role="none"
              data-player-view={field}
              className="group/view relative flex"
            >
              {tab}
              <PlayersEye
                label={view.label}
                shown={shown}
                byTeam={!shown && overrides[field] === null}
                // The open row keeps its eye in sight, as an open playlist
                // keeps its ⋯ (board 3); a hidden view always shows its own.
                revealed={!shown || isActive}
                disabled={saving}
                onToggle={() => toggle(field)}
              />
            </div>
          );
        })}
      </div>
      <ReportPlaylistRows quietCaption={note !== null} />
      {note && (
        <p
          data-player-view-note=""
          className="text-micro mx-3 mt-2.5 leading-[1.5]"
        >
          {note}
        </p>
      )}
      {notice && (
        <p
          role="alert"
          className="mx-3 mt-1.5 text-[11px] text-[var(--danger-text)]"
        >
          {notice}
        </p>
      )}
    </div>
  );
}

/**
 * The quiet eye at the end of a staff row (board 4): open when players may
 * open the view on this match, struck through when they may not. Revealed on
 * hover and focus while open, like a playlist row's ⋯; always drawn while
 * hidden, so the hidden state is never invisible. A finger has no hover, so
 * on touch it is simply there.
 */
function PlayersEye({
  label,
  shown,
  byTeam,
  revealed,
  disabled,
  onToggle,
}: {
  label: string;
  shown: boolean;
  /** Hidden because the team hides it, not because of this match. */
  byTeam: boolean;
  revealed: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const Icon = shown ? Eye : EyeOff;
  return (
    <span className="absolute top-1/2 right-[7px] -translate-y-1/2">
      <ChromeTooltip
        label={
          shown
            ? PLAYER_VIEW_COPY.shownTip
            : byTeam
              ? PLAYER_VIEW_COPY.hiddenTeamTip
              : PLAYER_VIEW_COPY.hiddenMatchTip
        }
        side="top"
      >
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          aria-label={PLAYER_VIEW_COPY.eye(label)}
          disabled={disabled}
          data-player-view-eye=""
          onClick={onToggle}
          className={cn(
            "flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] transition-[opacity,color,background-color] duration-[var(--duration-hover)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-900)] disabled:cursor-default disabled:hover:bg-transparent touch:hit-area",
            shown ? "text-[var(--ink-700)]" : "text-[var(--ink-400)]",
            revealed
              ? "opacity-100"
              : "opacity-0 group-focus-within/view:opacity-100 group-hover/view:opacity-100 touch:opacity-100",
          )}
        >
          <Icon className="size-[15px]" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </ChromeTooltip>
    </span>
  );
}
