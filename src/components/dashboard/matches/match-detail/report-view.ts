/**
 * The report's rail switcher — Statistics · Visualizations · Video (F1) — and
 * the `?tab=` rule behind it.
 *
 * Same shape as `match-tabs.tsx`'s `MATCH_TABS`/`parseMatchTab`: the query key
 * stays `tab` (spec: "`?tab=` values unchanged") and only the labels move —
 * "Visualizations" and "Video" read better on a rail row than "Shots &
 * placement"/"Film room" did on a tab — so an old `?tab=shots` link still
 * lands on the right view. Kept as its own pure file rather than folded into
 * `match-report-context.tsx` because a plain array, a type and two functions
 * need no React and no `"use client"`; the context is the only file that has
 * to know the view lives in the URL at all.
 *
 * The open playlist (`?pl=`) lives here for the same reason: it is the Video
 * view's sub-row on the same rail.
 */

export const REPORT_VIEWS = [
  { value: "statistics", label: "Statistics" },
  { value: "shots", label: "Visualizations" },
  { value: "film", label: "Video" },
] as const;

export type ReportView = (typeof REPORT_VIEWS)[number]["value"];

export function isReportView(value: unknown): value is ReportView {
  return REPORT_VIEWS.some((view) => view.value === value);
}

/**
 * `?tab=` → the active view. Anything that is not a view — absent, empty,
 * mis-cased, or a stale `"stats"` link — reads as `fallback` rather than as an
 * error. `fallback` is the reader's "Match report opens at" preference
 * (Settings › Preferences), Statistics when there is none. Mirrors
 * `parseMatchTab`.
 *
 * `allowed` is for a report that does not offer every view — the public share
 * page (`/m/[token]`), whose link carries Statistics and perhaps
 * Visualizations. A view outside it reads as `fallback` too, so a pasted
 * `?tab=film` opens the report rather than an empty pane.
 */
export function parseReportView(
  value: string | null | undefined,
  fallback: ReportView = "statistics",
  allowed?: readonly ReportView[],
): ReportView {
  if (!isReportView(value)) return fallback;
  return !allowed || allowed.includes(value) ? value : fallback;
}

/** Every view, in rail order — what a report offers unless told otherwise. */
export const ALL_REPORT_VIEWS: readonly ReportView[] = REPORT_VIEWS.map(
  (view) => view.value,
);

/**
 * A reader's access to the two views a team can keep from its players, as
 * `insightAccessForViewer` (`src/lib/workspace/players-see-insights.ts`)
 * decides it. Restated here rather than imported so this file stays free of
 * imports: `open` opens, `locked` is drawn with a lock and does not open,
 * `absent` is not drawn.
 */
type ViewAccess = "open" | "locked" | "absent";
interface ReaderViewAccess {
  statistics: ViewAccess;
  visualizations: ViewAccess;
}

/** A report view → the access field that governs it. Video is never kept. */
function accessOf(view: ReportView, access: ReaderViewAccess): ViewAccess {
  if (view === "statistics") return access.statistics;
  if (view === "shots") return access.visualizations;
  return "open";
}

/**
 * The views a signed-in reader's report (`/dashboard/matches/[matchId]`)
 * lets them open, in rail order: every view whose access is `open`. All
 * three for staff and on a personal match; for a player, Video and whatever
 * the team and this match leave them. `?tab=` cannot open anything else.
 */
export function memberReportViews(
  access: ReaderViewAccess,
): readonly ReportView[] {
  const open = ALL_REPORT_VIEWS.filter(
    (view) => accessOf(view, access) === "open",
  );
  return open.length === ALL_REPORT_VIEWS.length ? ALL_REPORT_VIEWS : open;
}

/**
 * The views the rail draws with a lock (board 7): hidden from this player on
 * this match alone. They are not in `memberReportViews` and do not open.
 */
export function lockedReportViews(
  access: ReaderViewAccess,
): readonly ReportView[] {
  return ALL_REPORT_VIEWS.filter((view) => accessOf(view, access) === "locked");
}

/**
 * The views a public link (`/m/[token]`) offers, in rail order: Statistics
 * only when the link carries the statistics (`include_statistics`),
 * Visualizations when it carries them, Video when a playable video was
 * resolved. May be empty — the page then draws its unavailable pane rather
 * than a report with nothing in it.
 */
export function sharedReportViews(opts: {
  statistics: boolean;
  visualizations: boolean;
  video: boolean;
}): ReportView[] {
  return [
    ...(opts.statistics ? (["statistics"] as const) : []),
    ...(opts.visualizations ? (["shots"] as const) : []),
    ...(opts.video ? (["film"] as const) : []),
  ];
}

/**
 * The view a public link opens at when its URL names none: Statistics when
 * the link carries it, as before; otherwise Video when there is one (the
 * playlists and notes live there), else Visualizations. `null` for a link
 * that offers no view.
 */
export function sharedDefaultView(
  views: readonly ReportView[],
): ReportView | null {
  if (views.includes("statistics")) return "statistics";
  if (views.includes("film")) return "film";
  return views[0] ?? null;
}

/**
 * The active view → the query string, carrying every other parameter through
 * so switching views never drops one. Selecting the default view clears `tab`
 * rather than writing it — the same "absent is default" rule `setScopeQuery`
 * uses for `?set=`. Any other view is written out, Statistics included, so a
 * reload stays on the view the reader picked instead of their saved default.
 *
 * Returns a new string; `params` is never mutated, since callers hold onto
 * their own copy of the live search params after this call.
 */
export function reportViewQuery(
  params: URLSearchParams,
  view: ReportView,
  defaultView: ReportView = "statistics",
): string {
  const next = new URLSearchParams(params.toString());
  if (view === defaultView) next.delete("tab");
  else next.set("tab", view);
  return next.toString();
}

/**
 * The open playlist's query key: `?tab=film&pl=<playlistId>` (saved point
 * folders, design "URLs"). Absent means All points.
 */
export const PLAYLIST_PARAM = "pl";

/**
 * `?pl=` → the open playlist's id, or `null` for All points. Only an id in
 * `playlists` — what row security let this reader load — is open: a deleted
 * playlist, one hidden from players, a stale or hand-edited link all read as
 * `null`, never as an error, the same way `parseReportView` reads an unknown
 * `?tab=`. The provider then drops the parameter (`openPlaylistQuery(…, null)`).
 */
export function parseOpenPlaylist(
  value: string | null | undefined,
  playlists: readonly { id: string }[],
): string | null {
  if (!value) return null;
  return playlists.some((playlist) => playlist.id === value) ? value : null;
}

/**
 * The open playlist → the query string, carrying every other parameter
 * through. `null` clears `pl` (All points). Written with `replaceState`, never
 * pushed: choosing a playlist is a lens on the Video view, like its filters,
 * not a place Back should step through. Returns a new string; `params` is
 * never mutated.
 */
export function openPlaylistQuery(
  params: URLSearchParams | string,
  playlistId: string | null,
): string {
  const next = new URLSearchParams(params.toString());
  if (playlistId) next.set(PLAYLIST_PARAM, playlistId);
  else next.delete(PLAYLIST_PARAM);
  return next.toString();
}

/**
 * The playlist that was open and has just been deleted, or `null`. `previous`
 * is the open playlist one commit ago, `current` the one now, `playlists`
 * what is loaded now. A playlist closed some other way — All points, another
 * playlist chosen, Back — is still in `playlists`, so only a playlist that
 * left the list while it was open counts. The report then falls back to All
 * points (its `?pl=` is already dropped as stale) and says so in a toast.
 */
export function deletedOpenPlaylist<T extends { id: string }>(
  previous: T | null,
  current: T | null,
  playlists: readonly { id: string }[],
): T | null {
  if (!previous || current) return null;
  return playlists.some((p) => p.id === previous.id) ? null : previous;
}

/**
 * The reader's "Match report opens at" preference → the view a bare URL
 * actually opens at. Video without a playable video would open on an empty
 * player, so that one case falls back to Statistics.
 *
 * `views` is what this reader's report offers (`memberReportViews`). A
 * preference outside it cannot be honoured, so the report opens on Video
 * when that is offered, else on the first view it has: the Video-only report
 * opens on Video whatever the preference says, playable video or not.
 */
export function resolveDefaultView(
  preference: ReportView,
  hasPlayableVideo: boolean,
  views: readonly ReportView[] = ALL_REPORT_VIEWS,
): ReportView {
  const view: ReportView =
    preference === "film" && !hasPlayableVideo ? "statistics" : preference;
  if (views.includes(view)) return view;
  return views.includes("film") ? "film" : (views[0] ?? view);
}

/**
 * What a change of open playlist does to the Video list's filters (Cj,
 * 2026-12-16): a playlist starts clean. From All points into a playlist sets
 * All points' filters aside; from one playlist to another clears the
 * playlist's own; back to All points restores what was set aside. `null` is
 * no change. Read by `MatchReportProvider` (the shared filters) and the
 * Video tab (Saved only, a point set), so both move on the same rule.
 */
export type PlaylistFilterStep = "set-aside" | "clear" | "restore";

export function playlistFilterStep(
  before: string | null,
  after: string | null,
): PlaylistFilterStep | null {
  if (before === after) return null;
  if (before === null) return "set-aside";
  if (after === null) return "restore";
  return "clear";
}
