import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { FilmPaneLoading } from "@/components/dashboard/loading/film-pane-loading";
import { MatchReportSkeleton } from "@/components/dashboard/loading/match-report-skeleton";
import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmTab } from "@/components/dashboard/matches/match-detail/film/film-tab";
import { CheckFirstNotice } from "@/components/dashboard/matches/match-detail/check-first-notice";
import {
  CHECK_INTRO_SEEN_STORAGE_KEY,
  SKIP_DEAD_HINT_SEEN_STORAGE_KEY,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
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
import { MatchReportMoreMenu } from "@/components/dashboard/matches/match-detail/report-more-menu";
import {
  MatchReportAskLink,
  MatchReportTitle,
  MatchReportTitleActions,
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
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import { sampleMatchData, sampleMatchVideo } from "@/lib/sample-match";
import { errorSplitJudged } from "@/lib/data/error-split";
import {
  SampleSendOwnMatch,
  SampleTitle,
} from "@/components/dashboard/onboarding/sample-title";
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
 *   ?check=1         the match is the viewer's own and may be checked
 *   ?notice=1        its owner has never opened the Check room
 *   ?summary=0       no summary was written for it
 *   ?video=0         a SwingVision match, which has none
 *   ?left=0          nothing was left to check when it was last counted
 *   ?staff=1         a team's match, read by its coach
 */
const params = new URLSearchParams(window.location.search);
const view: ReportView = parseReportView(params.get("tab"));
const state = params.get("state") ?? "loaded";
const canClean = params.get("check") === "1";
const notice = params.get("notice") === "1";
const hasVideo = params.get("video") !== "0";
const hasSummary = params.get("summary") !== "0";
/** The sample match (`matches/sample`): read-only, and nobody's own. */
const isSample = params.get("sample") === "1";
/** What the match says is left to check, before the tab counts it. */
const toCheck = Number(params.get("left") ?? 4);
/** A team's match: its coach sets which views the players may open. */
const isStaff = params.get("staff") === "1";
const TEAM = { id: "team-1", kind: "team", name: "Team", role: "coach" };
const OWNER = {
  createdBy: "viewer-1",
  programId: isStaff ? TEAM.id : null,
  sourceProvider: hasVideo ? "splitstep" : "swing-vision",
};

// An import calls its own errors; the sample's video match is not judged yet.
const errorsJudged = errorSplitJudged({ sourceProvider: OWNER.sourceProvider });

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
  available: isStaff ? [TEAM] : [],
  viewer: { id: "viewer-1", email: "viewer@example.com", name: "Viewer" },
} as unknown as WorkspaceContextValue;

/** The vendor's calls, never answered: the bar stays counting. */
const neverAnswers = () => new Promise<never>(() => {});

/** The sample report mounts none, so its rail has no rows under Video. */
function Playlists({
  matchId,
  children,
}: {
  matchId: string;
  children: ReactNode;
}) {
  if (isSample) return children;
  return (
    <MatchPlaylistsProvider matchId={matchId} playlists={[]} mainIdea={null}>
      {children}
    </MatchPlaylistsProvider>
  );
}

function Report() {
  const { statsResult, points, keyMoments, insights, kpiHistory, ...sample } =
    sampleMatchData();
  const match = {
    ...sample.match,
    ...OWNER,
    toCheck,
    errorSplitJudged: errorsJudged,
  };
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
        <Playlists matchId={match.id}>
          <MatchFiltersProvider>
            <MatchReportProvider
              matchId={match.id}
              summary={hasSummary ? summary : null}
              isDerived={hasVideo}
              statsPublished
              hasPlayableVideo={hasVideo}
              canManage={!isSample}
              readOnly={isSample}
              sample={isSample}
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
                  <MatchReportViewSwitcher
                    playerViews={
                      isStaff
                        ? {
                            kind: "staff",
                            matchId: match.id,
                            teamShows: true,
                            overrides: {
                              statistics: null,
                              visualizations: null,
                            },
                            onChange: async () => ({ ok: true }),
                          }
                        : undefined
                    }
                  />
                  <MatchReportSpacer />
                  <MatchReportRailFooter>
                    <div className="h-8" />
                  </MatchReportRailFooter>
                </MatchReportRail>
                <MatchReportPane>
                  <CheckFirstNotice />
                  <MatchReportTitleRow>
                    <div className="min-w-0">
                      {isSample ? <SampleTitle /> : <MatchReportTitle />}
                      <MatchReportFacts />
                    </div>
                    <MatchReportTitleActions>
                      {isSample ? (
                        <SampleSendOwnMatch />
                      ) : (
                        <>
                          <MatchReportAskLink />
                          <MatchReportMoreMenu />
                        </>
                      )}
                    </MatchReportTitleActions>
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
                        video={hasVideo ? sampleMatchVideo() : null}
                        unit="ft"
                        pending={<FilmPaneLoading />}
                      />
                    )}
                  </MatchReportWhen>
                </MatchReportPane>
              </MatchReportFrame>
            </MatchReportProvider>
          </MatchFiltersProvider>
        </Playlists>
      </MatchDataProvider>
    </div>
  );
}

// The one-card hint over the player is not part of the page's shape.
localStorage.setItem(SKIP_DEAD_HINT_SEEN_STORAGE_KEY, "1");
if (notice) localStorage.removeItem(CHECK_INTRO_SEEN_STORAGE_KEY);
else localStorage.setItem(CHECK_INTRO_SEEN_STORAGE_KEY, "1");

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    {state === "route" ? (
      <MatchReportSkeleton
        hint={
          isSample
            ? undefined
            : {
                checkBar: canClean,
                checkFirst: canClean,
                allChecked: toCheck === 0,
                hasVideo,
                hasSummary,
                errorsJudged,
                match: { ...OWNER, scouting: false },
              }
        }
      />
    ) : (
      <Report />
    )}
  </WorkspaceProvider>,
);
