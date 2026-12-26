"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { pointSetQuery } from "@/lib/match-video/point-set";
import { filmHandOffQuery } from "@/components/dashboard/matches/match-detail/film-hand-off";
import {
  CleanRequestProvider,
  type LoadCleanCompare,
  type LoadVendorCalls,
  type RecordCheckMinute,
  type SaveCleanMatch,
  type UndoCleanMatch,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-request-context";
import {
  useClearMatchFilters,
  usePlaylistFilterSwap,
} from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { matchViewSource, track, type MatchViewSource } from "@/lib/analytics";
import {
  ALL_REPORT_VIEWS,
  deletedOpenPlaylist,
  PLAYLIST_PARAM,
  openPlaylistQuery,
  playlistFilterStep,
  parseOpenPlaylist,
  parseReportView,
  reportViewQuery,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import { useOptionalMatchPlaylists } from "@/components/dashboard/matches/match-playlists-context";
import { useOptionalToast } from "@/components/dashboard/toast/toast-provider";
import type { SummaryState } from "@/lib/data/summary-state";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import type { SavedViewRow } from "@/lib/data/saved-views-server";
import type { BandSettings } from "@/lib/data/viz-bands";
import type { ProgramRole, WorkspaceKind } from "@/lib/workspace/types";
import type { DistanceUnit } from "@/lib/format/distance";
import { WallMemoryProvider } from "@/components/dashboard/matches/match-detail/shots/viz-wall-memory";
import { useVizFilterAnalytics } from "@/components/dashboard/matches/match-detail/shots/use-viz-filter-analytics";
import { BallPathsEndpointContext } from "@/components/dashboard/matches/match-detail/film/ball-paths-endpoint";
import { writeCheckIntroSeen } from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import { FilmHeadProvider } from "@/components/dashboard/matches/match-detail/film-head-context";
import {
  FilmCutProvider,
  type FilmCut,
  type FilmCutIntent,
} from "@/components/dashboard/matches/match-detail/film-cut-context";

/**
 * The match report's one context: state, actions and meta (settled Statistics
 * page, design 04 F1–F8). Same shape as `new-match-wizard/UploadWizardProvider.tsx`
 * — React 19 `createContext` read with `use()`, rendered as `<Context value>`.
 *
 * This provider is the only thing that knows where the report's state lives:
 * the active view in the URL (`?tab=`, through `report-view.ts`), the open
 * playlist beside it (`?pl=`, same file) and the
 * insight's collapse in component state. The insight has no dismiss: it is the
 * report's own summary, so it can be folded away but not thrown out. Every `MatchReport` part reads the interface,
 * so none of them can drift from another about which view is showing.
 *
 * `meta` is what `page.tsx` already decided on the server and passes in as
 * props — it never changes on the client. `summary` is the viewer's own
 * insight, already `sides.pick`ed (guardrails §4); nothing below re-picks it.
 */

export type InsightStatus = "expanded" | "collapsed";

export interface MatchReportState {
  view: ReportView;
  insight: InsightStatus;
  /**
   * The open playlist's id (`?pl=`), or `null` for All points. Only ever an
   * id in the loaded playlists (`useMatchPlaylists().playlists`): an unknown
   * one reads as `null` and is dropped from the URL. Read the playlist itself
   * through `openPlaylist`.
   */
  openPlaylistId: string | null;
  /** The playlist `openPlaylistId` names, or `null`. */
  openPlaylist: MatchPlaylist | null;
  /**
   * How many times the open playlist was chosen again. A change asks the
   * Video tab to start it over: its first point, paused, under its cover.
   */
  playlistReopens: number;
  /** How many times All points was chosen: the same ask, for its cover. */
  allPointsOpens: number;
  /**
   * What is left to check, counted from the points as they are now, by the
   * Video tab or for the ⋯ menu. Null until then: `match.toCheck` is the
   * number the match was last saved with, and a newer version of the checks
   * can count differently.
   */
  checkLeft: number | null;
}

export interface MatchReportActions {
  /** One history entry per view, exactly as `match-tabs.tsx`'s `select`. */
  selectView(view: ReportView): void;
  /** Open a timed point in the Video view, with no filter applied. */
  watchPoint(pointId: string): void;
  /**
   * Open the Video view on a statistic's cut: its `MatchFilters` keys land
   * in the shared match filters (the drawer's pills pressed), its Film-only
   * extras stay beside them named by `label` in the filter strip, and the
   * shell player starts on the first point the list admits. The film tab
   * consumes it once (`film-cut-context.tsx`, `landFilmCut`).
   * A no-op without a playable video — there is no Video view to open, and
   * `/m/[token]` has one only when its link carries the video. `section`
   * names the card the click came from, for analytics only (`stat_clicked`).
   */
  watchCut(cut: FilmCut, label: string, section?: string): void;
  /**
   * Open the Video view on a set of points by number — the Video tab's
   * point-set layer (`?pn=`, `lib/match-video/point-set.ts`), named in its
   * strip by `label` (`?pnl=`). The Visualizations lightbox's "Watch these N
   * points". A no-op without a playable video, as `watchCut` is.
   */
  watchPointSet(pointNumbers: readonly number[], label: string): void;
  /**
   * Clean match (prototype): open the Video view with the film room in clean
   * mode. A no-op without a playable video or when the viewer may not clean.
   */
  openCleaning(): void;
  /** Keep a fresh count of what is left to check (`state.checkLeft`). */
  setCheckLeft(left: number | null): void;
  /**
   * Open a playlist: `?pl=` is written with `replaceState`, so choosing one
   * adds no history entry and asks nothing of the server. Off the Video view
   * it also switches there, exactly as `selectView("film")` does (one pushed
   * entry, carrying `pl`). An id not in the loaded playlists, or a report with
   * no playable video, is a no-op. The one already open starts over, clean:
   * back on its cover (`playlistReopens`).
   */
  choosePlaylist(playlistId: string): void;
  /** Back to All points: drops `?pl=` with `replaceState`. Stays on Video. */
  clearPlaylist(): void;
  /**
   * The rail's All points row: `clearPlaylist`, and All points starts over on
   * its cover (`allPointsOpens`). Pressed while already open it also starts
   * clean, as a playlist's row does; coming out of a playlist, the filters
   * set aside come back. With no such cover (a share link) it only leaves the
   * playlist.
   */
  chooseAllPoints(): void;
  collapseInsight(): void;
  expandInsight(): void;
}

/** The two server actions behind the summary card's Update summary. */
export interface UpdateSummary {
  write: (matchId: string) => Promise<{ ok: boolean }>;
  /** One asked for elsewhere (Finish) is still being written. */
  isWriting: (matchId: string) => Promise<boolean>;
}

export interface MatchReportMeta {
  matchId: string;
  /** The viewer's insight, already `sides.pick`ed in `page.tsx`. */
  summary: string | null;
  /** Whether it still says what the statistics do (`summaryStateOf`). */
  summaryState: SummaryState;
  /** Writes it again, for whoever may check the match; null for others. */
  updateSummary: UpdateSummary | null;
  /** `sourceProvider === "splitstep"`. */
  isDerived: boolean;
  /** Both `match_stats` rows present. */
  statsPublished: boolean;
  /**
   * The analysis failed in a way that leaves the match viewable but with no
   * statistics at all — `recovery === "stats_unavailable"` on a failed job
   * (our derivation refused the vendor's data; retrying cannot change it).
   * `page.tsx` lets such a match past the short-circuit, and the Statistics
   * view draws one quiet note in place of every stat section. Defaults to
   * `false`; `/m/[token]` never sets it.
   */
  statsUnavailable: boolean;
  /**
   * The match's newest completed job recorded that the derived point
   * timeline could not be reconciled against the score entered
   * (`derivation_quality->fold.reconciled === false`, T13). Some points may
   * sit in the wrong game even though the score shown is the one entered.
   * Defaults to `false`; a job derived before T13 carries no `fold` key and
   * reads as `false` too — no backfill (guardrails §2). `/m/[token]` never
   * sets it.
   */
  foldUnreconciled: boolean;
  /** A playable match video was resolved on the server. */
  hasPlayableVideo: boolean;
  /**
   * Visualizations-tab saved views (Task 8), loaded once in `page.tsx` via
   * `getSavedViews(activeWorkspace.id)` and threaded down here rather than
   * prop-drilled through `MatchReportWhen`/`ShotsTab`'s dynamic import — this
   * is the one place `shots-tab.tsx` already reads other page-level meta
   * from. Empty on the awaiting-analysis short-circuit, which never renders
   * `ShotsTab`.
   */
  savedViews: SavedViewRow[];
  /** The active workspace's `Workspace.role` — `canManage(view)`'s other half. */
  workspaceRole: ProgramRole;
  /**
   * The active workspace's `Workspace.kind`/`Workspace.name` (Task 9) —
   * `save-view-dialog.tsx`'s "Share with team" row only exists in a team
   * workspace and its micro copy names it. `"personal"`/`""` when there is
   * no active workspace, same fallback `page.tsx` already uses for
   * `workspaceRole`.
   */
  workspaceKind: WorkspaceKind;
  workspaceName: string;
  /**
   * The active workspace's Visualizations-tab depth/contact bands (Phase 2B)
   * — one record per workspace, loaded once in `page.tsx` via
   * `getBandSettings(activeWorkspace.id)` beside `getSavedViews`, and
   * threaded down here for the same reason `savedViews` is: `use-viz-view.ts`
   * is the one data path behind both the focused court and the fullscreen
   * viewer, so reading it there is enough for `computeVizStats` to follow
   * the workspace's bands everywhere. `DEFAULT_BANDS` on the
   * awaiting-analysis short-circuit, which never renders `ShotsTab`.
   */
  bandSettings: BandSettings;
  /**
   * May this viewer change the workspace's bands? Personal workspaces are
   * always editable by their sole owner; a team workspace follows
   * `isProgramStaff` (owner/coach/staff) — a player sees the bands but can't
   * edit them, matching `viz_band_settings`'s own RLS write policy.
   */
  canEditBands: boolean;
  /**
   * Edit and delete this match (`mayManageMatch`): who filed it, and the
   * program's owner on its scouting film. The server decides again.
   */
  canManage: boolean;
  /**
   * Check match gate: an admin, or the personal match's owner, on an analysed
   * match with a playable video. Done saves the edits (`saveCleanMatch`).
   */
  canClean: boolean;
  /** May open Check match's compare with the analyst's labels: admins only. */
  canCompare: boolean;
  /**
   * Forced or unforced: the viewer may set the workspace's own call on an
   * error (`canTagErrors`). A team's owner, coaches and staff; a personal
   * match's creator. The database decides again on every write.
   */
  canTagErrors: boolean;
  /**
   * "Get this match verified": the video's billed length when the viewer may
   * pay for a person's check of this match (their own analysed personal
   * match, neither verified nor waiting), with their plan for the dialog.
   * Null when it is not offered. The server prices and re-checks it.
   */
  verifyOffer: { seconds: number; plan: string } | null;
  /**
   * The viewer's Units preference (Settings › Preferences, Stage 2C) —
   * loaded once in `page.tsx` via `getPreferences()` beside `getSavedViews`/
   * `getBandSettings`, and threaded down here for the same reason: every
   * distance-aware piece of the Visualizations tab reads it from here
   * instead of a prop drilled through `ShotsTab`. Never a per-chart toggle.
   * Band STORAGE stays feet regardless — this only affects display.
   */
  unit: DistanceUnit;
  /**
   * The public share page (`/m/[token]`): an anonymous reader with no
   * workspace, no session and nowhere else in the app to go. A part that
   * offers a way onward into the dashboard — the insight card's "Why this"
   * link, the empty Statistics view's "Open the Video tab" — draws nothing
   * instead, and so does every control that changes or hands out the match:
   * the More menu, Compare and Share each return `null` here, so a page may
   * mount them unconditionally. Everything else reads the same. The sample
   * match (`sample`) sets it too; `false` on every real match under
   * `/dashboard`.
   */
  readOnly: boolean;
  /**
   * The sample match (`/dashboard/matches/sample`): an anonymised, bundled
   * report a new player tours before their own exists. It always rides with
   * `readOnly` — nothing on it belongs to the viewer, so nothing on it may be
   * changed — and adds only what is true of the sample alone (the banner, the
   * tour). Defaults to `false`; `/m/[token]` and every real match leave it.
   */
  sample: boolean;
  /**
   * Where the Video view renews its short-lived playback credential — the
   * sample match's clip is minted by `/api/sample-match/video`. `null` for a
   * real match, whose URL is not renewed. Defaults to `null`.
   */
  playbackEndpoint: string | null;
  /**
   * Where the report asks whether the match has been Verified by Advantage
   * since it rendered (`VerificationWatch`), when the reader cannot ask the
   * database themselves — the share link's `/api/share/${token}/verification`,
   * since its reader has no session. `null` reads `matches.verified_at`
   * through the reader's own browser client. Defaults to `null`.
   */
  verificationEndpoint: string | null;
  /**
   * The views this report offers, in rail order. All three under
   * `/dashboard`; on `/m/[token]` only what the link carries. The rail
   * switcher draws these rows and `?tab=` cannot open anything else.
   */
  views: readonly ReportView[];
}

export interface MatchReportContextValue {
  state: MatchReportState;
  actions: MatchReportActions;
  meta: MatchReportMeta;
}

/** One stable empty list for a mount with no playlists provider. */
const NO_PLAYLISTS: MatchPlaylist[] = [];

const MatchReportContext = createContext<MatchReportContextValue | null>(null);

export function useMatchReport(): MatchReportContextValue {
  const value = use(MatchReportContext);
  if (!value) {
    throw new Error("useMatchReport must be used inside MatchReportProvider");
  }
  return value;
}

/**
 * The same context, or `null` outside a provider — for the one subtree that
 * is mounted both under the report and on its own: the Film tab's browser
 * harness renders `FilmTab` with only the workspace and match-data providers,
 * and a throwing read there would end every playback spec before the
 * `<video>` mounted. `FilmTab` reads `meta.readOnly` and
 * `meta.playbackEndpoint` through this and takes a real match's defaults
 * (`false`, `null`) when there is no provider. Everything else in the report
 * keeps {@link useMatchReport}: a missing provider there is a wiring bug, not
 * a mount the code should quietly tolerate.
 */
export function useOptionalMatchReport(): MatchReportContextValue | null {
  return use(MatchReportContext);
}

export interface MatchReportProviderProps extends Omit<
  MatchReportMeta,
  | "readOnly"
  | "summaryState"
  | "updateSummary"
  | "sample"
  | "playbackEndpoint"
  | "verificationEndpoint"
  | "statsUnavailable"
  | "foldUnreconciled"
  | "views"
  | "canManage"
  | "canClean"
  | "canCompare"
  | "canTagErrors"
  | "verifyOffer"
> {
  /** See `MatchReportMeta.canTagErrors`. Defaults to `false`. */
  canTagErrors?: boolean;
  /** See `MatchReportMeta.canManage`. Defaults to `false`. */
  canManage?: boolean;
  /** See `MatchReportMeta.canClean`. Defaults to `false`. */
  canClean?: boolean;
  /** See `MatchReportMeta.verifyOffer`. Defaults to `null`. */
  verifyOffer?: MatchReportMeta["verifyOffer"];
  /**
   * Clean match's compare mode (admins): the server action that reads the
   * match's analyst labels. Handed down from the page, so no client module
   * imports a server one. Absent: no compare.
   */
  loadCleanCompare?: LoadCleanCompare;
  /** The vendor's own ball calls, for cleaning's checks (admins). */
  loadVendorCalls?: LoadVendorCalls;
  /** Saves a cleaning and rebuilds the statistics (admins). */
  saveCleanMatch?: SaveCleanMatch;
  /** Takes back the last saved cleaning (admins). */
  undoCleanMatch?: UndoCleanMatch;
  /** See `MatchReportMeta.summaryState`. Defaults to `"current"`. */
  summaryState?: SummaryState;
  /** The summary's own actions, for whoever may check the match. */
  updateSummary?: UpdateSummary;
  /** Counts a minute spent checking the match. */
  recordCheckMinute?: RecordCheckMinute;
  /** See `MatchReportMeta.views`. Defaults to every view. */
  views?: readonly ReportView[];
  /** See `MatchReportMeta.statsUnavailable`. Defaults to `false`. */
  statsUnavailable?: boolean;
  /** See `MatchReportMeta.foldUnreconciled`. Defaults to `false`. */
  foldUnreconciled?: boolean;
  /** See `MatchReportMeta.readOnly`. Defaults to `false`. */
  readOnly?: boolean;
  /** See `MatchReportMeta.sample`. Defaults to `false`. */
  sample?: boolean;
  /** See `MatchReportMeta.playbackEndpoint`. Defaults to `null`. */
  playbackEndpoint?: string | null;
  /** See `MatchReportMeta.verificationEndpoint`. Defaults to `null`. */
  verificationEndpoint?: string | null;
  /**
   * Where a read-only mount reads the match's ball-paths file. The match's own
   * `/api/matches/${matchId}/ball-paths` asks the reader's session whether
   * they can see the match, so a read-only mount — a share link, the sample —
   * does not ask at all and its lob figures are a dash. The admin report is
   * read-only too, but its reader is signed in and gated by `is_admin`, so it
   * names `/admin/matches/${matchId}/ball-paths` here and the file is read
   * from that. Not part of `meta`: it is handed to
   * `BallPathsEndpointContext`, which the readers use (`useBallPathsRoute`).
   * `null` — the default — leaves a read-only mount without one;
   * a mount that is not read-only always uses the match's own route.
   */
  ballPathsEndpoint?: string | null;
  /**
   * Whether opening this report sends `match_viewed`. Defaults to `true`. The
   * admin report passes `false`: it is read-only, and a read-only report's
   * view is sent as a `share_link` one, which an admin's visit is not.
   */
  recordView?: boolean;
  /**
   * The view a URL without `?tab=` opens at — the reader's "Match report opens
   * at" preference, resolved in `page.tsx`. An explicit `?tab=` still wins.
   */
  defaultView?: ReportView;
  children: ReactNode;
}

export function MatchReportProvider({
  matchId,
  summary,
  isDerived,
  statsPublished,
  statsUnavailable = false,
  foldUnreconciled = false,
  hasPlayableVideo,
  savedViews,
  workspaceRole,
  workspaceKind,
  workspaceName,
  bandSettings,
  canEditBands,
  canManage = false,
  canClean = false,
  canTagErrors = false,
  verifyOffer = null,
  loadCleanCompare,
  loadVendorCalls,
  saveCleanMatch,
  undoCleanMatch,
  recordCheckMinute,
  summaryState = "current",
  updateSummary,
  unit,
  readOnly = false,
  sample = false,
  playbackEndpoint = null,
  verificationEndpoint = null,
  ballPathsEndpoint = null,
  recordView = true,
  views = ALL_REPORT_VIEWS,
  defaultView = "statistics",
  children,
}: MatchReportProviderProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Anything that is not a known view reads as the default, never an error.
  const view = parseReportView(searchParams.get("tab"), defaultView, views);

  // The open playlist, derived during render from `?pl=` and the loaded list,
  // so an unknown id is never in state — not even for one frame. Outside a
  // playlists provider (admin, sample, `/m/[token]`) the list is empty.
  const playlistsCtx = useOptionalMatchPlaylists();
  const playlists = playlistsCtx?.playlists ?? NO_PLAYLISTS;
  const hasAllPointsCover = !readOnly && playlistsCtx?.mainIdea !== undefined;
  const rawPlaylistId = searchParams.get(PLAYLIST_PARAM);
  const openPlaylistId = parseOpenPlaylist(rawPlaylistId, playlists);
  const openPlaylist = useMemo(
    () => playlists.find((p) => p.id === openPlaylistId) ?? null,
    [playlists, openPlaylistId],
  );
  // …and dropped from the URL too: a gone, hidden or mistyped id must not be
  // carried into a copied link or a later view switch. Native
  // `replaceState`, like the Video tab's filters, so nothing refetches. Reads
  // `window.location` so that once stripped this is a no-op.
  const stalePlaylistParam = rawPlaylistId !== null && openPlaylistId === null;
  useEffect(() => {
    if (!stalePlaylistParam) return;
    const current = window.location.search.replace(/^\?/, "");
    const next = openPlaylistQuery(current, null);
    if (next === current) return;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`,
    );
  }, [stalePlaylistParam]);
  // A playlist deleted while it was open — from the rail, or by another
  // staff member and picked up on a refresh of the list — leaves the Video
  // view on All points (above: the id reads as stale and is dropped), and the
  // viewer is told why the list just widened. Only a deletion: closing it any
  // other way leaves it in the list (`deletedOpenPlaylist`). Outside the
  // dashboard there is no toast to raise, and no playlist to delete.
  const toast = useOptionalToast();
  const lastOpenPlaylist = useRef<MatchPlaylist | null>(null);
  useEffect(() => {
    const gone = deletedOpenPlaylist(
      lastOpenPlaylist.current,
      openPlaylist,
      playlists,
    );
    lastOpenPlaylist.current = openPlaylist;
    if (!gone) return;
    toast?.push({
      tone: "info",
      title: "Playlist deleted",
      body: `“${gone.name}” is gone, so the video shows all points.`,
    });
  }, [openPlaylist, playlists, toast]);

  // A playlist starts clean, and All points gets its filters back on the way
  // out (`usePlaylistFilterSwap`). Read from the open playlist's id however
  // it changed — a rail row, "Go to All points", Back, or a deletion that
  // dropped a stale `?pl=` — so every path agrees. A layout effect, so the
  // list never paints the playlist cut by the old filters (an empty list) in
  // between. A report that loads with `?pl=` already open keeps the filters
  // its URL carries.
  const filterSwap = usePlaylistFilterSwap();
  const [playlistReopens, setPlaylistReopens] = useState(0);
  const [allPointsOpens, setAllPointsOpens] = useState(0);
  const shownPlaylistId = useRef(openPlaylistId);
  useLayoutEffect(() => {
    const step = playlistFilterStep(shownPlaylistId.current, openPlaylistId);
    shownPlaylistId.current = openPlaylistId;
    if (step === "set-aside") filterSwap.setAside();
    else if (step === "restore") filterSwap.restore();
    else if (step === "clear") filterSwap.clearInPlaylist();
  }, [openPlaylistId, filterSwap]);

  // One `match_viewed` per match and tab shown. The sample match is a demo,
  // not a report anyone chose to open, so it is left out; so is a mount that
  // asks not to be counted (`recordView`, the admin report). The source is read
  // once per match, on arrival: a later tab switch must not report the
  // report itself as where the visit came from.
  const viewSourceRef = useRef<{
    matchId: string;
    source: MatchViewSource | null;
  } | null>(null);
  useEffect(() => {
    if (sample || !recordView) return;
    if (viewSourceRef.current?.matchId !== matchId) {
      viewSourceRef.current = {
        matchId,
        source: readOnly ? "share_link" : matchViewSource(pathname),
      };
    }
    track("match_viewed", {
      match_id: matchId,
      tab: view,
      source: viewSourceRef.current.source,
    });
  }, [matchId, view, readOnly, sample, recordView, pathname]);
  // The Visualizations controls, under the same two exclusions.
  useVizFilterAnalytics("match_report", matchId, !sample && recordView);

  // Collapse is only this visit's state; every visit opens expanded.
  const [insight, setInsight] = useState<InsightStatus>("expanded");
  // The "watch this cut" intent, between `watchCut` and the film tab taking
  // it. Component state, not the URL: a statistic's cut is a one-off Film
  // lens, never part of the shared `?f=` filters.
  const [pendingCut, setPendingCut] = useState<FilmCutIntent | null>(null);
  const clearPendingCut = useCallback(() => setPendingCut(null), []);
  // Clean match (prototype): the one-off "open the room in clean mode" ask,
  // read by the film tab through `CleanRequestProvider`.
  const [pendingClean, setPendingClean] = useState(false);
  const clearPendingClean = useCallback(() => setPendingClean(false), []);
  const canCompare = canClean && loadCleanCompare !== undefined;
  const [counted, setCounted] = useState<{
    matchId: string;
    left: number;
  } | null>(null);
  const setCheckLeft = useCallback(
    (left: number | null) =>
      setCounted(left === null ? null : { matchId, left }),
    [matchId],
  );
  const checkLeft = counted?.matchId === matchId ? counted.left : null;

  // Every hand-off to Video starts from nothing applied: the list shows what
  // was clicked, never that AND whatever an earlier visit left behind. The
  // layers go in state AND in the pushed URL (`filmHandOffQuery`), so neither
  // the provider's mirror nor the film tab's arrival effects put one back.
  // Back returns to the entry that still carries them.
  const clearFilters = useClearMatchFilters();

  const actions = useMemo<MatchReportActions>(
    () => ({
      selectView(next) {
        if (next === view) return;
        // Native history rather than `router.push`: Next keeps
        // `useSearchParams`/`usePathname` in sync with it without fetching the
        // report again, and each push is its own entry, so Back restores the
        // previous view. `reportViewQuery` carries every other parameter
        // through.
        const query = reportViewQuery(searchParams, next, defaultView);
        window.history.pushState(
          null,
          "",
          query ? `${pathname}?${query}` : pathname,
        );
      },
      watchPoint(pointId) {
        clearFilters();
        const query = filmHandOffQuery(window.location.search);
        query.set("point", pointId);
        window.history.pushState(null, "", `${pathname}?${query.toString()}`);
      },
      watchPointSet(pointNumbers, label) {
        if (!hasPlayableVideo || pointNumbers.length === 0) return;
        clearFilters();
        const query = pointSetQuery(
          filmHandOffQuery(window.location.search),
          pointNumbers,
          label,
        );
        window.history.pushState(null, "", `${pathname}?${query}`);
      },
      watchCut(cut, label, section) {
        if (!hasPlayableVideo) return;
        // The statistic's own words only: every label is "<stat> · <player>"
        // and the player's name stays out of PostHog.
        track("stat_clicked", {
          match_id: matchId,
          stat_name: label.split(" · ")[0],
          section: section ?? "unknown",
        });
        clearFilters();
        setPendingCut({ cut, label });
        const query = filmHandOffQuery(window.location.search);
        window.history.pushState(null, "", `${pathname}?${query.toString()}`);
      },
      openCleaning() {
        if (!hasPlayableVideo || !canClean) return;
        // The report's first-check notice retires here, for good.
        writeCheckIntroSeen();
        clearFilters();
        setPendingClean(true);
        const query = filmHandOffQuery(window.location.search);
        window.history.pushState(null, "", `${pathname}?${query.toString()}`);
      },
      setCheckLeft,
      choosePlaylist(playlistId) {
        if (!hasPlayableVideo || !views.includes("film")) return;
        if (!playlists.some((p) => p.id === playlistId)) return;
        const current = window.location.search.replace(/^\?/, "");
        const withPlaylist = openPlaylistQuery(current, playlistId);
        if (view !== "film") {
          // The view switch, exactly as `selectView("film")` makes it — one
          // pushed entry, Back returns to the previous view — with `pl`
          // riding in it. The playlist adds no entry of its own.
          const query = reportViewQuery(
            new URLSearchParams(withPlaylist),
            "film",
            defaultView,
          );
          window.history.pushState(
            null,
            "",
            query ? `${pathname}?${query}` : pathname,
          );
          return;
        }
        if (playlistId === openPlaylistId) {
          filterSwap.clearInPlaylist();
          setPlaylistReopens((count) => count + 1);
          return;
        }
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}?${withPlaylist}${window.location.hash}`,
        );
      },
      clearPlaylist() {
        const current = window.location.search.replace(/^\?/, "");
        const next = openPlaylistQuery(current, null);
        if (next === current) return;
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`,
        );
      },
      chooseAllPoints() {
        actions.clearPlaylist();
        if (!hasAllPointsCover) return;
        if (openPlaylistId === null) filterSwap.clearInPlaylist();
        setAllPointsOpens((count) => count + 1);
      },
      collapseInsight() {
        setInsight("collapsed");
      },
      expandInsight() {
        setInsight("expanded");
      },
    }),
    [
      view,
      searchParams,
      pathname,
      defaultView,
      hasPlayableVideo,
      matchId,
      clearFilters,
      canClean,
      setCheckLeft,
      views,
      playlists,
      openPlaylistId,
      filterSwap,
      hasAllPointsCover,
    ],
  );

  const meta = useMemo<MatchReportMeta>(
    () => ({
      matchId,
      summary,
      summaryState,
      updateSummary: updateSummary ?? null,
      isDerived,
      statsPublished,
      statsUnavailable,
      foldUnreconciled,
      hasPlayableVideo,
      savedViews,
      workspaceRole,
      workspaceKind,
      workspaceName,
      bandSettings,
      canEditBands,
      canManage,
      canClean,
      canCompare,
      canTagErrors,
      verifyOffer,
      unit,
      readOnly,
      sample,
      playbackEndpoint,
      verificationEndpoint,
      views,
    }),
    [
      matchId,
      summary,
      summaryState,
      updateSummary,
      isDerived,
      statsPublished,
      statsUnavailable,
      foldUnreconciled,
      hasPlayableVideo,
      savedViews,
      workspaceRole,
      workspaceKind,
      workspaceName,
      bandSettings,
      canEditBands,
      canManage,
      canClean,
      canCompare,
      canTagErrors,
      verifyOffer,
      unit,
      readOnly,
      sample,
      playbackEndpoint,
      verificationEndpoint,
      views,
    ],
  );

  const value = useMemo<MatchReportContextValue>(
    () => ({
      state: {
        view,
        insight,
        openPlaylistId,
        openPlaylist,
        playlistReopens,
        allPointsOpens,
        checkLeft,
      },
      actions,
      meta,
    }),
    [
      view,
      insight,
      openPlaylistId,
      openPlaylist,
      playlistReopens,
      allPointsOpens,
      checkLeft,
      actions,
      meta,
    ],
  );

  // The film head rides alongside, in its own context: it moves several times
  // a second and only the rail scoreboard reads it (`film-head-context.tsx`).
  // The pending cut likewise (`film-cut-context.tsx`): only the film tab reads
  // it, and the film subtree must not depend on this context.
  return (
    <MatchReportContext value={value}>
      {/* Its own context for the same reason: `use-ball-paths.ts` reads it
          without importing this file (`ball-paths-endpoint.ts`). */}
      <BallPathsEndpointContext value={ballPathsEndpoint}>
        <FilmCutProvider cut={pendingCut} onClear={clearPendingCut}>
          <CleanRequestProvider
            canClean={canClean}
            loadCompare={loadCleanCompare ?? null}
            loadCalls={loadVendorCalls ?? null}
            save={saveCleanMatch ?? null}
            undoSave={undoCleanMatch ?? null}
            recordMinute={recordCheckMinute ?? null}
            requested={pendingClean}
            onClear={clearPendingClean}
            reportLeft={setCheckLeft}
          >
            <FilmHeadProvider>
              {/* The Visualizations wall's player and collection, kept across
                  the tab unmounting (Watch → Video → Back). */}
              <WallMemoryProvider>{children}</WallMemoryProvider>
            </FilmHeadProvider>
          </CleanRequestProvider>
        </FilmCutProvider>
      </BallPathsEndpointContext>
    </MatchReportContext>
  );
}
