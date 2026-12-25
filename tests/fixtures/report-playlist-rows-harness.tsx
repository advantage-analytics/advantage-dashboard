import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { AddCutToPlaylist } from "@/components/dashboard/matches/match-detail/film/add-to-playlist-menu";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { PlaylistNotesProvider } from "@/components/dashboard/matches/playlist-notes-context";
import { MatchNewsProvider } from "@/components/dashboard/matches/match-news-context";
import { NO_NEWS, parseMatchNews } from "@/lib/data/match-news";
import { PointList } from "@/components/dashboard/matches/match-detail/film/point-list";
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { Match } from "@/lib/data/types";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";

import { MATCH } from "./approach-points";
import {
  seedPlaylistReplies,
  seedPlaylistRows,
} from "./match-playlists-client-browser-mock";

/**
 * T6: the match report's real rail switcher, under the real report,
 * playlists, filters and match-data providers, with `@/lib/supabase/client`
 * aliased to the playlists mock (every write waits for
 * `window.__playlistsSettle`). `?role=player` mounts a team player; the
 * default is a team coach. `?video=0` mounts a match with no playable video.
 * `?news=1`: the shown playlist is new, the hidden one has a note on point 2.
 * `?replies=1|7`: that many replies under the hidden playlist's message;
 * `window.__repliesFail` refuses the read.
 * `?list=light|dark` draws the points list beside the rail.
 * `?add=1` draws the filter strip's "Add to playlist" beside the rail.
 *
 * The app router keeps `useSearchParams` in step with `pushState` and
 * `replaceState`; the harness's navigation mock only hears `popstate`, so
 * both are patched to send one.
 */

for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["pushState"]>) => {
    original(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
}

const params = new URLSearchParams(window.location.search);
const role = params.get("role") === "player" ? "player" : "coach";
const video = params.get("video") !== "0";

const MATCH_ID = "rail-match";
const points = MATCH.map((point, i) => ({ ...point, pointNumber: i + 1 }));

const match = {
  id: MATCH_ID,
  tournamentName: "Test match",
  date: "2026-09-23",
  matchType: "Singles",
  player1: { name: "Avery Kim", school: "West" },
  player2: { name: "Blake Rivera", school: "East" },
  isUserPlayer1: true,
  viewerIsYou: true,
  score: {
    sets: [{ player1: 6, player2: 4 }],
    winner: "player1",
    finalScore: "6-4",
  },
} as Match;

const at = "2026-12-01T12:00:00.000Z";
const PLAYLISTS: MatchPlaylist[] = [
  {
    id: "pl-shown",
    matchId: MATCH_ID,
    name: "Dictating with the backhand",
    note: null,
    visibleToPlayers: true,
    createdBy: "coach-1",
    createdAt: at,
    updatedAt: at,
    pointIds: points.slice(0, 3).map((p) => p.id),
  },
  {
    id: "pl-hidden",
    matchId: MATCH_ID,
    name: "Second-serve returns",
    note: null,
    visibleToPlayers: false,
    createdBy: "coach-1",
    createdAt: at,
    updatedAt: at,
    pointIds: points.slice(0, 4).map((p) => p.id),
  },
];

seedPlaylistRows(
  PLAYLISTS.map((p) => ({
    id: p.id,
    match_id: MATCH_ID,
    name: p.name,
    note: null,
    visible_to_players: p.visibleToPlayers,
    created_by: p.createdBy,
    created_at: at,
    updated_at: at,
  })),
);

seedPlaylistReplies({
  viewerId: "coach-1",
  replies: Array.from(
    { length: Number(params.get("replies") ?? 0) },
    (_, i) => ({
      id: `reply-${i}`,
      playlist_id: "pl-hidden",
      author_id: "staff-1",
      body: `Reply number ${i + 1}, about the returns.`,
      created_at: at,
    }),
  ),
  people: [
    {
      user_id: "staff-1",
      display_name: "Theo Park",
      avatar_path: null,
      role: "staff",
    },
  ],
  readers: [],
});

const newsBase = {
  match_id: MATCH_ID,
  at,
  read: false,
  for_me: true,
  seat_two: false,
  player1_name: "Avery Kim",
  player2_name: "Blake Rivera",
  actor_id: "coach-1",
  actor_name: "Dana Reid",
  actor_avatar_path: null,
};
const NEWS =
  params.get("news") === "1"
    ? parseMatchNews(
        {
          playlists: [
            { ...newsBase, id: "pl-shown", name: "Dictating", point_count: 3 },
          ],
          notes: [
            {
              ...newsBase,
              id: "note-1",
              point_id: points[1].id,
              body: "Earlier",
              replied: false,
              playlist_ids: ["pl-hidden"],
            },
          ],
        },
        (path) => path,
      )
    : NO_NEWS;
const list = params.get("list");

/** What the Video tab reads to start the open playlist over. */
function Reopens() {
  return (
    <output data-testid="reopens" className="sr-only">
      {useMatchReport().state.playlistReopens}
    </output>
  );
}

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider match={match} statsResult={null} points={points}>
    <MatchPlaylistsProvider matchId={MATCH_ID} playlists={PLAYLISTS}>
      <PlaylistNotesProvider matchId={MATCH_ID}>
        <MatchNewsProvider news={NEWS}>
          <MatchFiltersProvider>
            <MatchReportProvider
              matchId={MATCH_ID}
              summary={null}
              isDerived={false}
              statsPublished={false}
              hasPlayableVideo={video}
              savedViews={[]}
              workspaceRole={role}
              workspaceKind="team"
              workspaceName="Test team"
              bandSettings={DEFAULT_BANDS}
              canEditBands={role !== "player"}
              unit="m"
              recordView={false}
            >
              <aside className="flex w-[300px] flex-col" data-testid="rail">
                <MatchReportViewSwitcher />
              </aside>
              <Reopens />
              {list && (
                <div
                  data-testid="points"
                  className="absolute top-0 left-[340px] flex h-[600px] w-[320px] flex-col"
                  style={{ background: list === "dark" ? "#0d0d0d" : "#fff" }}
                >
                  <PointList
                    allPoints={points}
                    visiblePoints={points}
                    activePointId={null}
                    activeStart={0}
                    activeEnd={0}
                    onSelect={() => {}}
                    onToggleSaved={() => {}}
                    tone={list === "dark" ? "dark" : "light"}
                  />
                </div>
              )}
              {params.get("add") === "1" && (
                <div className="absolute top-6 left-[600px]">
                  <AddCutToPlaylist
                    pointIds={points.map((p) => p.id)}
                    suggestedName="Break points"
                  />
                </div>
              )}
            </MatchReportProvider>
          </MatchFiltersProvider>
        </MatchNewsProvider>
      </PlaylistNotesProvider>
    </MatchPlaylistsProvider>
  </MatchDataProvider>,
);
