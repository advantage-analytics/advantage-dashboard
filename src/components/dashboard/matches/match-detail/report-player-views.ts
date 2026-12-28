/**
 * What the report rail is told about players and this match's two hideable
 * views, and the pure builder for it. No React and no `"use client"`, so the
 * server page can call `railPlayerViewsFor()`; the switcher only takes its
 * types. (It lived in `report-view-switcher.tsx` until a server call into
 * that client file broke every match page.)
 */
import {
  lockedReportViews,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import type {
  InsightAccess,
  MatchPlayerOverrides,
  PlayerInsightView,
} from "@/lib/workspace/players-see-insights";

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
