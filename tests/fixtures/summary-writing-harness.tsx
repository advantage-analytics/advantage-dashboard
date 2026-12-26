import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { MatchReportInsight } from "@/components/dashboard/matches/match-detail/report-insight-card";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { SummaryState } from "@/lib/data/summary-state";
import { sampleMatchData } from "@/lib/sample-match";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * The report's summary card while a new summary is written and when it comes
 * in, for `summary-writing.spec.ts`: the real card over the sample match, told
 * by `__page` what the page would read.
 */
const OLD =
  "Your serve kept you in this match. You won 71 percent of your first serve points.";
const WORKSPACE = {
  active: { id: "viewer-1", kind: "personal", name: "Personal", role: "owner" },
  available: [],
  viewer: { id: "viewer-1", email: "viewer@example.com", name: "Viewer" },
} as unknown as WorkspaceContextValue;
const UPDATE = {
  write: async () => ({ ok: true }),
  isWriting: async () => true,
};

function Card() {
  const [page, setPage] = useState<{ summary: string; state: SummaryState }>({
    summary: OLD,
    state: "outdated",
  });
  useEffect(() => {
    Object.assign(window, {
      __page: (state: SummaryState, summary?: string) =>
        flushSync(() =>
          setPage((was) => ({ state, summary: summary ?? was.summary })),
        ),
    });
  }, []);
  const { match, statsResult, points, keyMoments, insights, kpiHistory } =
    sampleMatchData();
  return (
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
          summary={page.summary}
          summaryState={page.state}
          updateSummary={UPDATE}
          isDerived
          statsPublished
          hasPlayableVideo
          canManage
          savedViews={[]}
          workspaceRole="owner"
          workspaceKind="personal"
          workspaceName=""
          bandSettings={DEFAULT_BANDS}
          canEditBands={false}
          unit="ft"
        >
          <div style={{ padding: 24 }}>
            <MatchReportInsight />
          </div>
        </MatchReportProvider>
      </MatchFiltersProvider>
    </MatchDataProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    <Card />
  </WorkspaceProvider>,
);
