import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { memberReportViews } from "@/components/dashboard/matches/match-detail/report-view";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import {
  railPlayerViewsFor,
  type PlayerViewChangeResult,
} from "@/components/dashboard/matches/match-detail/report-player-views";
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import {
  insightAccessForViewer,
  playersSeeInsightsRefusal,
  teamShows,
  type MatchPlayerOverrides,
} from "@/lib/workspace/players-see-insights";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { Match } from "@/lib/data/types";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";

import { MATCH } from "./approach-points";
import { seedPlaylistRows } from "./match-playlists-client-browser-mock";

/**
 * T24: the match report's real rail switcher with the per-match player
 * views (boards 4, 7, 7b), built from the real decision
 * (`insightAccessForViewer`) and the real props builder (`railPlayerViewsFor`)
 * the way `page.tsx` builds them, over the real report, playlists, filters
 * and match-data providers.
 *
 * Query: `role=coach|player`, `team=on|off` (`players_see_insights`),
 * `stats=` and `viz=` each `null|true|false` (the match's overrides),
 * `tab=` as the page. The write is a recording stand-in for
 * `setMatchPlayerView`: `window.__playerViewCalls`, and
 * `window.__playerViewRefusal` makes it refuse.
 */

for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["pushState"]>) => {
    original(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
}

declare global {
  interface Window {
    __playerViewCalls?: Array<[string, string, boolean | null]>;
    __playerViewRefusal?: string;
    /** Keeps a write waiting while set. */
    __playerViewHold?: boolean;
  }
}

const params = new URLSearchParams(window.location.search);
const role = params.get("role") === "player" ? "player" : "coach";
const team = params.get("team") !== "off";
const override = (key: string): boolean | null => {
  const raw = params.get(key);
  return raw === "true" ? true : raw === "false" ? false : null;
};
const overrides: MatchPlayerOverrides = {
  statistics: override("stats"),
  visualizations: override("viz"),
};

const MATCH_ID = "11111111-2222-4333-8444-555555555555";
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

// What the loader decides (`resolveInsightAccess`) for this reader.
const access = insightAccessForViewer({
  matchProgramId: "program-1",
  role,
  playersSeeInsights: team,
  overrides,
});
const settings =
  playersSeeInsightsRefusal(role) === null
    ? { teamShows: teamShows(team), overrides }
    : null;

async function onChange(
  matchId: string,
  view: string,
  value: boolean | null,
): Promise<PlayerViewChangeResult> {
  (window.__playerViewCalls ??= []).push([matchId, view, value]);
  do await new Promise((resolve) => setTimeout(resolve, 30));
  while (window.__playerViewHold);
  return window.__playerViewRefusal
    ? { ok: false, error: window.__playerViewRefusal }
    : { ok: true };
}

const views = memberReportViews(access);
const playerViews = railPlayerViewsFor({
  matchId: MATCH_ID,
  access,
  settings,
  onChange,
});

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
          workspaceKind="team"
          workspaceName="Test team"
          bandSettings={DEFAULT_BANDS}
          canEditBands={role !== "player"}
          unit="m"
          recordView={false}
          views={views}
          defaultView="film"
        >
          <aside className="flex w-[300px] flex-col" data-testid="rail">
            <MatchReportViewSwitcher playerViews={playerViews} />
          </aside>
        </MatchReportProvider>
      </MatchFiltersProvider>
    </MatchPlaylistsProvider>
  </MatchDataProvider>,
);
