import { useMemo } from "react";
import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import {
  FilmPointCard,
  type NotesThread,
} from "@/components/dashboard/matches/match-detail/film/film-point-card";
import {
  FilmReadOnlyContext,
  sharedNotesThread,
} from "@/components/dashboard/matches/match-detail/film/film-read-only";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  MatchReportProvider,
  useMatchReport,
} from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  sharedDefaultView,
  sharedReportViews,
} from "@/components/dashboard/matches/match-detail/report-view";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { ReadOnlyMatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import {
  sharedNotesByPoint,
  sharedPlaylistsForReport,
  type SharedNote,
  type SharedPlaylist,
} from "@/lib/data/match-share-format";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { Match } from "@/lib/data/types";

import { MATCH } from "./approach-points";

/**
 * T19: the public page's (`/m/[token]`) Video view as `page.tsx` composes
 * it — the real report provider under `readOnly`, the real read-only
 * playlists provider seeded through `sharedPlaylistsForReport`, the real
 * rail switcher, and the real This point card reading the link's staff notes
 * through `sharedNotesByPoint` / `sharedNotesThread`, as `FilmTab` does.
 * The views come from `sharedReportViews` / `sharedDefaultView`.
 *
 * `?stats=1` a link that carries the statistics (default off);
 * `?viz=1` one that carries the visualizations (default off). The playing
 * point is the playlist's second (`window.__cardPointId`); `?playing=<id>`
 * plays another.
 */

// The navigation mock reads `window.location`; history writes announce
// themselves so `useSearchParams` follows them (as in the rail harness).
for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["pushState"]>) => {
    original(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
}

const params = new URLSearchParams(window.location.search);

const MATCH_ID = "link-match";
const points = MATCH.map((point, i) => ({ ...point, pointNumber: i + 1 }));

const match = {
  id: MATCH_ID,
  tournamentName: "Test match",
  date: "2026-09-23",
  matchType: "Singles",
  player1: { name: "Avery Kim", school: "West" },
  player2: { name: "Blake Rivera", school: "East" },
  isUserPlayer1: true,
  viewerIsYou: false,
  score: {
    sets: [{ player1: 6, player2: 4 }],
    winner: "player1",
    finalScore: "6-4",
  },
} as Match;

/** What `getSharedMatchData` hands the page: visible playlists only. */
const SHARED_PLAYLISTS: SharedPlaylist[] = [
  {
    id: "pl-shared",
    name: "Dictating with the backhand",
    note: "Watch where the backhand lands before the forehand finishes it.",
    pointIds: points.slice(0, 3).map((p) => p.id),
  },
];

const playing = params.get("playing") ?? points[1].id;
const SHARED_NOTES: SharedNote[] = [
  {
    id: "note-1",
    pointId: points[1].id,
    body: "Early, flat, through the middle. This is the one to copy.",
    createdAt: "2026-11-25T12:00:00.000Z",
    author: { name: "Giacomo Revelli", initials: "GR", avatarUrl: null },
  },
];

declare global {
  interface Window {
    __cardPointId: string;
    __barePointId: string;
  }
}
window.__cardPointId = points[1].id;
window.__barePointId = points[2].id;

const views = sharedReportViews({
  statistics: params.get("stats") === "1",
  visualizations: params.get("viz") === "1",
  video: true,
});
const defaultView = sharedDefaultView(views) ?? "film";
const reportPlaylists = sharedPlaylistsForReport(MATCH_ID, SHARED_PLAYLISTS);
const linkNotes = sharedNotesByPoint(SHARED_NOTES);

function Host() {
  const { state } = useMatchReport();
  const openPlaylist = state.openPlaylist;
  const walk = openPlaylist
    ? points.filter((p) => openPlaylist.pointIds.includes(p.id))
    : points;
  const point = points.find((p) => p.id === playing) ?? null;
  const index = point ? walk.findIndex((p) => p.id === point.id) : -1;
  const notes = useMemo<NotesThread | undefined>(
    () => sharedNotesThread(linkNotes, point?.id ?? null),
    [point],
  );

  return (
    <main data-testid="pane" data-view={state.view} className="flex-1 p-6">
      <p data-testid="open-playlist">{openPlaylist?.name ?? "All points"}</p>
      {state.view === "film" && (
        <div className="@container flex h-[380px] w-[808px] flex-col">
          {/* The film tab's own read-only switch, as `FilmTab readOnly`. */}
          <FilmReadOnlyContext value>
            <FilmPointCard
              point={point}
              position={
                index === -1 ? null : { index: index + 1, total: walk.length }
              }
              matchId={MATCH_ID}
              onStep={() => {}}
              // `FilmTab` on a read-only report: no bookmark, no copy link.
              onToggleSaved={undefined}
              canCopyLink={false}
              notes={notes}
              cutTotal={openPlaylist ? walk.length : undefined}
            />
          </FilmReadOnlyContext>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider match={match} statsResult={null} points={points}>
    <MatchFiltersProvider>
      <ReadOnlyMatchPlaylistsProvider playlists={reportPlaylists}>
        <MatchReportProvider
          matchId={MATCH_ID}
          summary={null}
          isDerived={false}
          statsPublished={false}
          hasPlayableVideo
          savedViews={[]}
          workspaceRole="player"
          workspaceKind="personal"
          workspaceName=""
          bandSettings={DEFAULT_BANDS}
          views={views}
          canEditBands={false}
          unit="ft"
          defaultView={defaultView}
          readOnly
          recordView={false}
        >
          <div className="flex">
            <aside className="flex w-[300px] flex-col" data-testid="rail">
              <MatchReportViewSwitcher />
            </aside>
            <Host />
          </div>
        </MatchReportProvider>
      </ReadOnlyMatchPlaylistsProvider>
    </MatchFiltersProvider>
  </MatchDataProvider>,
);
