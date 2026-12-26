import { Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportProvider,
  MatchReportRail,
  MatchReportRailFooter,
  MatchReportSpacer,
  MatchReportWhen,
} from "@/components/dashboard/matches/match-detail/match-report";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import { StatisticsView } from "@/components/dashboard/matches/match-detail/statistics-view";
import { ShotsTab } from "@/components/dashboard/matches/match-detail/shots/shots-tab";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  ShareMatchButton,
  ShareRailTrigger,
} from "@/components/dashboard/matches/match-detail/share-match-button";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { MatchShareState } from "@/lib/data/match-share-server";
import { SAMPLE_MATCH_ID, sampleMatchData } from "@/lib/sample-match";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * The "open a report, then share it" journey: a personal player's own match
 * report with the rail's Share button, in a real browser.
 *
 * `matches/(detail)/[matchId]/page.tsx` is a Server Component, so it cannot
 * be bundled. This mounts the parts it renders for a settled match — the
 * same providers in the same order, the rail (scoreboard, view switcher,
 * Share in the footer) and the pane's Statistics and Visualizations views —
 * over the committed, anonymised sample match (`sampleMatchData()`), turned
 * to its owner: not read-only, not the sample. The page's title row (edit,
 * delete, compare) and the Video view are left out; other specs own those,
 * and the match is offered here as one with no video.
 *
 * The share state is what `getMatchShareState()` answers for the uploader of
 * a personal match with no link yet. The popover's server actions are
 * `share-actions-browser-mock.ts`.
 *
 *   ?reader=1   the same report as a public-link reader sees it (`readOnly`)
 */

const params = new URLSearchParams(window.location.search);
const READER = params.get("reader") === "1";

for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args) => {
    original(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
}

const WORKSPACE: WorkspaceContextValue = {
  active: {
    id: "viewer-1",
    kind: "personal",
    name: "Personal",
    team: null,
    orgType: null,
    timeZone: "UTC",
    role: "owner",
    mark: "RJ",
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
    email: "riley.journey@example.edu",
    name: "Riley Journey",
    firstName: "Riley",
    initials: "RJ",
    avatarUrl: null,
    plan: "free",
    role: null,
    memberSince: null,
    onboardedAt: null,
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

const SHARE: MatchShareState = {
  link: null,
  canShare: true,
  publicLinkOn: false,
  canShareVideo: true,
  canShareStatistics: true,
  audience: { kind: "personal" },
  hold: null,
};

function Report() {
  const { match, statsResult, points, keyMoments, insights, kpiHistory } =
    sampleMatchData();

  const sides = getMatchSides(match, statsResult);
  const summary =
    sides.pick(insights?.player1, insights?.player2)?.summary?.trim() || null;
  const statsPublished = Boolean(
    statsResult?.statistics?.player1Stats &&
    statsResult?.statistics?.player2Stats,
  );

  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
  }, []);

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-white">
      <MatchDataProvider
        key={match.id}
        match={match}
        statsResult={statsResult}
        points={points}
        keyMoments={keyMoments}
        insights={insights}
        kpiHistory={kpiHistory}
      >
        <Suspense fallback={null}>
          <MatchFiltersProvider>
            <MatchReportProvider
              matchId={SAMPLE_MATCH_ID}
              summary={summary}
              isDerived={match.sourceProvider === "splitstep"}
              statsPublished={statsPublished}
              foldUnreconciled={false}
              hasPlayableVideo={false}
              defaultView="statistics"
              savedViews={[]}
              workspaceRole="owner"
              workspaceKind="personal"
              workspaceName=""
              bandSettings={DEFAULT_BANDS}
              canEditBands={false}
              unit="ft"
              // No video on this match, so no Video row: the harness
              // mounts no film view to put behind one.
              views={["statistics", "shots"]}
              readOnly={READER}
            >
              <MatchReportFrame>
                <MatchReportRail>
                  <MatchReportScoreboard />
                  <MatchReportViewSwitcher />
                  <MatchReportSpacer />
                  <MatchReportRailFooter>
                    <ShareMatchButton
                      trigger={ShareRailTrigger}
                      side="top"
                      align="start"
                      share={SHARE}
                      hasVideo={false}
                    />
                  </MatchReportRailFooter>
                </MatchReportRail>

                <MatchReportPane>
                  <MatchReportFacts />
                  <MatchReportWhen view="statistics">
                    <StatisticsView />
                  </MatchReportWhen>
                  <MatchReportWhen view="shots">
                    <ShotsTab />
                  </MatchReportWhen>
                </MatchReportPane>
              </MatchReportFrame>
            </MatchReportProvider>
          </MatchFiltersProvider>
        </Suspense>
      </MatchDataProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    <Report />
  </WorkspaceProvider>,
);
