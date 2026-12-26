import { createRoot } from "react-dom/client";

import { FilmPaneLoading } from "@/components/dashboard/loading/film-pane-loading";
import { MatchReportPending } from "@/components/dashboard/loading/match-report-pending";
import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmTab } from "@/components/dashboard/matches/match-detail/film/film-tab";
import { SKIP_DEAD_HINT_SEEN_STORAGE_KEY } from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportProvider,
  MatchReportRail,
  MatchReportRailFooter,
  MatchReportSpacer,
  MatchReportWhen,
} from "@/components/dashboard/matches/match-detail/match-report";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import {
  MatchReportTitle,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import {
  parseReportView,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { ShotsTab } from "@/components/dashboard/matches/match-detail/shots/shots-tab";
import { StatisticsView } from "@/components/dashboard/matches/match-detail/statistics-view";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import { sampleMatchData, sampleMatchVideo } from "@/lib/sample-match";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * The match report beside its own skeletons, for `skeleton-shape.spec.ts`:
 * the same frame at the same size, so the two can be measured against each
 * other. The match is the sample match.
 *
 *   ?tab=statistics|shots|film
 *   ?state=loaded    the report (the default)
 *   ?state=route     the route's skeleton, drawn before the match is here
 *   ?state=chunk     Video only: the report with the tab's code on its way
 *   ?state=counting  Video only: loaded, with "to check" still being counted
 *   ?check=1         the viewer may check the match
 */
const params = new URLSearchParams(window.location.search);
const view: ReportView = parseReportView(params.get("tab"));
const state = params.get("state") ?? "loaded";
const canClean = params.get("check") === "1";

const WORKSPACE = {
  active: {
    id: "viewer-1",
    kind: "personal",
    name: "Personal",
    team: null,
    timeZone: "UTC",
    role: "owner",
    mark: "CG",
    iconUrl: null,
    programStatus: null,
    myPlayerId: null,
  },
  available: [],
  viewer: { id: "viewer-1", email: "viewer@example.com", name: "Viewer" },
} as unknown as WorkspaceContextValue;

/** The vendor's calls, never answered: the bar stays counting. */
const neverAnswers = () => new Promise<never>(() => {});

function Report() {
  const { match, statsResult, points, keyMoments, insights, kpiHistory } =
    sampleMatchData();
  const sides = getMatchSides(match, statsResult);
  const summary =
    sides.pick(insights?.player1, insights?.player2)?.summary?.trim() || null;

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <MatchDataProvider
        match={match}
        statsResult={statsResult}
        points={points}
        keyMoments={keyMoments}
        insights={insights}
        kpiHistory={kpiHistory}
      >
        <MatchFiltersProvider>
          <MatchReportProvider
            matchId={match.id}
            summary={summary}
            isDerived
            statsPublished
            hasPlayableVideo
            savedViews={[]}
            workspaceRole="owner"
            workspaceKind="personal"
            workspaceName=""
            bandSettings={DEFAULT_BANDS}
            canEditBands={false}
            unit="ft"
            canClean={canClean}
            loadVendorCalls={state === "counting" ? neverAnswers : undefined}
          >
            <MatchReportFrame>
              <MatchReportRail>
                <MatchReportScoreboard />
                <MatchReportViewSwitcher />
                <MatchReportSpacer />
                <MatchReportRailFooter>
                  <div className="h-8" />
                </MatchReportRailFooter>
              </MatchReportRail>
              <MatchReportPane>
                <MatchReportTitleRow>
                  <div className="min-w-0">
                    <MatchReportTitle />
                    <MatchReportFacts />
                  </div>
                </MatchReportTitleRow>
                <MatchReportWhen view="statistics">
                  <StatisticsView />
                </MatchReportWhen>
                <MatchReportWhen view="shots">
                  <ShotsTab />
                </MatchReportWhen>
                <MatchReportWhen view="film">
                  {state === "chunk" ? (
                    <FilmPaneLoading />
                  ) : (
                    <FilmTab
                      video={sampleMatchVideo()}
                      unit="ft"
                      pending={<FilmPaneLoading />}
                    />
                  )}
                </MatchReportWhen>
              </MatchReportPane>
            </MatchReportFrame>
          </MatchReportProvider>
        </MatchFiltersProvider>
      </MatchDataProvider>
    </div>
  );
}

// The one-card hint over the player is not part of the page's shape.
localStorage.setItem(SKIP_DEAD_HINT_SEEN_STORAGE_KEY, "1");

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    {state === "route" ? (
      <MatchReportPending view={view} checkBar={canClean} />
    ) : (
      <Report />
    )}
  </WorkspaceProvider>,
);
