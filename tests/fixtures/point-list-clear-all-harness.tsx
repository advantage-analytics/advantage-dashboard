import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { PointList } from "@/components/dashboard/matches/match-detail/film/point-list";
import {
  INERT_FILM_LIST_FILTERS,
  type FilmListFilters,
} from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { EMPTY_MATCH_FILTERS } from "@/components/dashboard/matches/match-detail/match-filters/model";
import type { MatchPoint } from "@/lib/data/match-points-server";
import type { Match } from "@/lib/data/types";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * T8: the header's "Clear all" is a labelled text button, not a bare glyph,
 * and it is drawn only while something is applied (`filmListActive`). It is
 * the fullscreen room's drawer's (`tone="dark"`): the report column states
 * the cut in the filter strip above it, which carries "Clear filter".
 *
 * Two `PointList`s are mounted side by side, in separate root divs so the
 * spec can address each header independently: one with nothing applied (no
 * button), one with the shared Score › Breakpoint applied (exactly one
 * button, and clicking it calls the list filters' `clearAll`). Each root's
 * `clearAll` records itself on the container's `data-cleared` attribute, so
 * the spec can assert it ran without a live React state loop.
 */

const WORKSPACE: WorkspaceContextValue = {
  active: {
    id: "viewer-1",
    kind: "personal",
    name: "Personal",
    team: null,
    orgType: null,
    timeZone: "UTC",
    role: "owner",
    mark: "CG",
    iconUrl: null,
    canSubmitVideo: true,
    programStatus: null,
    playersCanUpload: true,
    memberUploadEnabled: true,
    uploadPolicy: "everyone",
    eventsPolicy: "owner",
    myPlayerId: null,
  },
  available: [],
  viewer: {
    id: "viewer-1",
    email: "viewer@example.com",
    name: "Viewer",
    firstName: "Viewer",
    initials: "CG",
    avatarUrl: null,
    plan: "free",
    role: null,
    memberSince: null,
    onboardedAt: "2026-01-01",
    recordingSource: null,
    workspaceHintDoneAt: null,
    activityHintDoneAt: null,
    joinedAt: null,
    whatsNewSeenAt: null,
    playlistHintDoneAt: null,
    checkMatchTourDoneAt: null,
    sampleTourDoneAt: null,
    firstReportTourDoneAt: null,
    firstReportSeenAt: null,
    firstMatchFeedbackDoneAt: null,
    lastSignInAt: null,
  },
};

const MATCH: Match = {
  id: "clear-all-match",
  tournamentName: "Spring Invitational",
  date: "2026-04-18",
  matchType: "Singles",
  round: "R1",
  player1: { name: "Marcus Reid", school: "Riverside" },
  player2: { name: "Jordan Alvarez", school: "Northgate" },
  score: {
    sets: [{ player1: 6, player2: 4 }],
    winner: "player1",
    finalScore: "6-4",
  },
  won: true,
  isUserPlayer1: true,
  verificationPending: false,
};

function point(overrides: Partial<MatchPoint> & { id: string }): MatchPoint {
  return {
    pointNumber: 1,
    setNumber: 1,
    gameNumber: 1,
    setScore: "0-0",
    gameScore: "0-0",
    pointScore: "0-0",
    resultType: "Forehand Winner",
    eventType: "Forehand Winner",
    description: "Rally",
    player: "player2",
    wonByPlayer1: true,
    serverIsPlayer1: true,
    isBreakPoint: false,
    isSetPoint: false,
    isMatchPoint: false,
    rallyLength: 4,
    duration: null,
    videoTime: null,
    saved: false,
    savedBy: [],
    ...overrides,
  };
}

const POINTS: MatchPoint[] = [point({ id: "only-point" })];

function mount(
  containerId: string,
  filmFilters: FilmListFilters,
  tone: "light" | "dark" = "dark",
): void {
  const container = document.getElementById(containerId)!;
  const root = createRoot(container);
  root.render(
    <WorkspaceProvider value={WORKSPACE}>
      <MatchDataProvider match={MATCH} statsResult={null} points={POINTS}>
        <PointList
          allPoints={POINTS}
          visiblePoints={POINTS}
          filmFilters={{
            ...filmFilters,
            clearAll: () => {
              container.dataset.cleared = "true";
            },
          }}
          tone={tone}
          activePointId={null}
          activeStart={0}
          activeEnd={0}
          onSelect={() => {}}
          onToggleSaved={() => {}}
        />
      </MatchDataProvider>
    </WorkspaceProvider>,
  );
}

mount("no-filters-root", INERT_FILM_LIST_FILTERS);
const BREAK_POINTS: FilmListFilters = {
  ...INERT_FILM_LIST_FILTERS,
  shared: { ...EMPTY_MATCH_FILTERS, scoreType: ["breakpoint"] },
};
mount("with-filters-root", BREAK_POINTS);
// The report column (`tone="light"`), whose cut the filter strip above it
// states with its own "N of M points".
mount("light-no-filters-root", INERT_FILM_LIST_FILTERS, "light");
mount("light-with-filters-root", BREAK_POINTS, "light");

document.documentElement.dataset.hydrated = "true";
