import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmFilterStrip } from "@/components/dashboard/matches/match-detail/film/film-filter-strip";
import {
  INERT_FILM_LIST_FILTERS,
  type FilmListFilters,
} from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { FilmPointCard } from "@/components/dashboard/matches/match-detail/film/film-point-card";
import { FilmReadOnlyContext } from "@/components/dashboard/matches/match-detail/film/film-read-only";
import { EMPTY_MATCH_FILTERS } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { Match } from "@/lib/data/types";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";

import { MATCH } from "./approach-points";
import { seedPlaylistRows } from "./match-playlists-client-browser-mock";

/**
 * T9: the Video tab's real "This point" card under the real report and
 * playlists providers, with `@/lib/supabase/client` aliased to the playlists
 * mock (every write waits for `window.__playlistsSettle`).
 *
 * `?role=player` mounts a team player (default a team coach),
 * `?kind=personal` a personal workspace's owner, `?ro=1` a read-only report,
 * `?empty=1` a match with no playlists yet. The card shows point 4, which
 * "Second-serve returns" holds and "Dictating with the backhand" does not.
 *
 * T10: `?strip=a-b` mounts the Video tab's filter strip instead, its cut the
 * points a..b-1 (0-based) under "Kim serving" (`&filter=saved`: "Saved
 * only"; `&filter=none`: nothing applied). `&playlist=1` opens "Second-serve
 * returns" in the strip as well.
 */

const params = new URLSearchParams(window.location.search);
const role = params.get("role") === "player" ? "player" : "coach";
const kind = params.get("kind") === "personal" ? "personal" : "team";
const readOnly = params.get("ro") === "1";
const empty = params.get("empty") === "1";
const strip = params.get("strip");
const filter = params.get("filter") ?? "server";
const inPlaylist = params.get("playlist") === "1";

const MATCH_ID = "card-match";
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
const PLAYLISTS: MatchPlaylist[] = empty
  ? []
  : [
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

const [from, to] = (strip ?? "0-0").split("-").map(Number);
const cutIds = points.slice(from, to).map((p) => p.id);
const stripFilters: FilmListFilters = {
  ...INERT_FILM_LIST_FILTERS,
  shared:
    filter === "server"
      ? { ...EMPTY_MATCH_FILTERS, server: "you" }
      : EMPTY_MATCH_FILTERS,
  savedOnly: filter === "saved",
  playlist: inPlaylist
    ? {
        id: "pl-hidden",
        name: "Second-serve returns",
        pointIds: points.slice(0, 4).map((p) => p.id),
      }
    : null,
};

const point = points[3];
(window as unknown as { __cardPointId: string }).__cardPointId = point.id;

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider match={match} statsResult={null} points={points}>
    <MatchPlaylistsProvider matchId={MATCH_ID} playlists={PLAYLISTS}>
      <MatchFiltersProvider>
        <MatchReportProvider
          matchId={MATCH_ID}
          summary={null}
          isDerived={false}
          statsPublished={false}
          hasPlayableVideo
          savedViews={[]}
          workspaceRole={role}
          workspaceKind={kind}
          workspaceName="Test team"
          bandSettings={DEFAULT_BANDS}
          canEditBands={role !== "player"}
          unit="m"
          recordView={false}
          readOnly={readOnly}
        >
          <FilmReadOnlyContext value={readOnly}>
            {strip !== null ? (
              <div className="flex w-[900px] flex-col gap-4 p-6">
                <FilmFilterStrip
                  filmFilters={stripFilters}
                  names={{ you: "Kim", opponent: "Rivera" }}
                  shown={cutIds.length}
                  total={points.length}
                  pointIds={cutIds}
                />
                <div data-strip-below="" className="h-40" />
              </div>
            ) : (
              <div className="@container flex w-[640px] flex-col p-6">
                <FilmPointCard
                  point={point}
                  position={{ index: 4, total: points.length }}
                  matchId={MATCH_ID}
                  onStep={() => {}}
                  onToggleSaved={readOnly ? undefined : () => {}}
                  canCopyLink={!readOnly}
                />
              </div>
            )}
          </FilmReadOnlyContext>
        </MatchReportProvider>
      </MatchFiltersProvider>
    </MatchPlaylistsProvider>
  </MatchDataProvider>,
);
