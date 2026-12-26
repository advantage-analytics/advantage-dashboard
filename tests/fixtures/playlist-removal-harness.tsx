import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmFilterStrip } from "@/components/dashboard/matches/match-detail/film/film-filter-strip";
import {
  INERT_FILM_LIST_FILTERS,
  type FilmListFilters,
} from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { PlaylistRemovalProvider } from "@/components/dashboard/matches/match-detail/film/playlist-removal";
import { PointList } from "@/components/dashboard/matches/match-detail/film/point-list";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  MatchPlaylistsProvider,
  useMatchPlaylists,
} from "@/components/dashboard/matches/match-playlists-context";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import type { Match } from "@/lib/data/types";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";

import { MATCH } from "./approach-points";
import { seedPlaylistRows } from "./match-playlists-client-browser-mock";

/**
 * The Video tab's strip and point list over one playlist of the match's first
 * four points, wired as `film-tab.tsx` wires them. `?role=player` mounts a
 * team player (default a coach), `?open=0` the same match on All points.
 */

const params = new URLSearchParams(window.location.search);
const role = params.get("role") === "player" ? "player" : "coach";
const open = params.get("open") !== "0";

const MATCH_ID = "removal-match";
const points = MATCH.map((point, i) => ({ ...point, pointNumber: i + 1 }));
const at = "2026-12-01T12:00:00.000Z";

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

const PLAYLIST: MatchPlaylist = {
  id: "pl",
  matchId: MATCH_ID,
  name: "Second-serve returns",
  note: null,
  visibleToPlayers: true,
  createdBy: "coach-1",
  createdAt: at,
  updatedAt: at,
  pointIds: points.slice(0, 4).map((p) => p.id),
};

seedPlaylistRows([
  {
    id: PLAYLIST.id,
    match_id: MATCH_ID,
    name: PLAYLIST.name,
    note: null,
    visible_to_players: true,
    created_by: "coach-1",
    created_at: at,
    updated_at: at,
  },
]);

function Film() {
  const { playlists } = useMatchPlaylists();
  const playlist = open ? playlists[0] : null;
  const visible = playlist
    ? points.filter((p) => playlist.pointIds.includes(p.id))
    : points;
  const filmFilters: FilmListFilters = {
    ...INERT_FILM_LIST_FILTERS,
    playlist: playlist && {
      id: playlist.id,
      name: playlist.name,
      pointIds: playlist.pointIds,
    },
  };
  return (
    <PlaylistRemovalProvider playlist={playlist}>
      <div className="flex h-[640px] w-[900px] flex-col gap-4 p-6">
        <FilmFilterStrip
          filmFilters={filmFilters}
          names={{ you: "Kim", opponent: "Rivera" }}
          shown={visible.length}
          total={points.length}
          pointIds={visible.map((p) => p.id)}
        />
        <div className="flex min-h-0 w-[320px] flex-1 flex-col">
          <PointList
            allPoints={points}
            visiblePoints={visible}
            filmFilters={filmFilters}
            activePointId={null}
            activeStart={0}
            activeEnd={0}
            onSelect={(point) => {
              document.body.dataset.selected = point.id;
            }}
            onToggleSaved={() => {}}
          />
        </div>
      </div>
    </PlaylistRemovalProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider match={match} statsResult={null} points={points}>
    <MatchPlaylistsProvider matchId={MATCH_ID} playlists={[PLAYLIST]}>
      <MatchFiltersProvider>
        <MatchReportProvider
          matchId={MATCH_ID}
          summary={null}
          isDerived={false}
          statsPublished={false}
          hasPlayableVideo
          savedViews={[]}
          workspaceRole={role}
          workspaceKind="team"
          workspaceName="Test team"
          bandSettings={DEFAULT_BANDS}
          canEditBands={role !== "player"}
          unit="m"
          recordView={false}
        >
          <Film />
        </MatchReportProvider>
      </MatchFiltersProvider>
    </MatchPlaylistsProvider>
  </MatchDataProvider>,
);
