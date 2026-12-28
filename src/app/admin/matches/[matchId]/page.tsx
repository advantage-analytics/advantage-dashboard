import { RememberAdminReport } from "@/components/admin/matches/admin-report-memory";
import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import nextDynamic from "next/dynamic";
import { ADMIN_REPORT_BOX } from "@/components/admin/matches/admin-report-box";
import {
  AdminReportActions,
  AdminReportCrumb,
  ReadOnlyRailNote,
} from "@/components/admin/matches/admin-report-header";
import {
  AdminMatchReportPageSkeleton,
  AdminMatchReportPending,
} from "@/components/admin/matches/admin-report-skeleton";
import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { AnalysisSteps } from "@/components/dashboard/matches/match-detail/analysis-steps-column";
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportProvider,
  MatchReportRail,
  MatchReportSpacer,
  MatchReportWhen,
} from "@/components/dashboard/matches/match-detail/match-report";
import {
  parseReportView,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import {
  MatchReportTitle,
  MatchReportTitleActions,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import { StatisticsView } from "@/components/dashboard/matches/match-detail/statistics-view";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MATCH_FILTERS_PARAM } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { insightSummaryFor } from "@/lib/data/insight-voice";
import {
  FilmPanePending,
  VisualizationsPanePending,
} from "@/components/dashboard/loading/match-report-pending";
import { AdminUploadActions } from "@/components/admin/uploads/admin-upload-actions";
import { getAdminUploadRecovery } from "@/lib/data/admin-upload-recovery-server";
import {
  getAdminMatchReport,
  getAdminReportHint,
  type AdminReportHint,
} from "@/lib/data/admin-matches-server";
import { isStatsUnavailable, matchPageKind } from "@/lib/data/match-analysis";
import { getSharedMatchVideo } from "@/lib/data/match-video-server";
import { getPreferences } from "@/lib/data/preferences-server";
import { playedSets } from "@/lib/ui/score-format";
import { matchLineResult } from "@/components/dashboard/matches/match-line";

/**
 * Admin › Matches › one match: the player's report inside the admin chrome,
 * read-only, loaded through the service-role client behind
 * `requireAdminOrNotFound()` (`getAdminMatchReport`).
 *
 * Built from the same parts as `/dashboard/matches/[matchId]` under
 * `MatchReportProvider readOnly` — the public share page's recipe — so Share,
 * Ask and the player's ⋯ menu are not drawn; the admin's own actions take
 * their place beside the title (`AdminReportActions`), and the way back is in
 * the admin header (`AdminReportCrumb`). No `match_viewed` or
 * `video_played` event is sent either (`recordView={false}`, and `FilmTab`
 * without its `readOnly` prop, which would mark the room a shared link):
 * PostHog sees this visit only as a page view under `/admin/matches/…`, a
 * path the match's view count never reads.
 * The ball-paths file behind the lob and Passed figures is read from this
 * page's own route (`ballPathsEndpoint`): the match's route asks the caller's
 * RLS, which an admin in neither seat nor the program does not pass.
 *
 * The analysing short-circuit stands (guardrails §3.3): a match still in
 * flight, or failed, renders the analysis steps — never a report of zeroes —
 * decided by the same `matchPageKind` the dashboard page uses. The admin
 * cannot cancel or resend from here (`canAct` false). The exception is a video
 * the console itself is uploading: until it has uploaded, the step offers to
 * pick the video again or to cancel (`AdminUploadActions`).
 *
 * Rendering writes nothing: no reap, no vendor reconcile, no "report seen" stamp.
 */
export const dynamic = "force-dynamic";

const ShotsTab = nextDynamic(
  () =>
    import("@/components/dashboard/matches/match-detail/shots/shots-tab").then(
      (m) => m.ShotsTab,
    ),
  { loading: () => <VisualizationsPanePending saved={false} /> },
);
const FilmTab = nextDynamic(
  () =>
    import("@/components/dashboard/matches/match-detail/film/film-tab").then(
      (m) => m.FilmTab,
    ),
  { loading: () => <FilmPanePending /> },
);

interface PageProps {
  params: Promise<{ matchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: Pick<PageProps, "params">): Promise<Metadata> {
  const { matchId } = await params;
  const report = await getAdminMatchReport(matchId).catch(() => null);
  if (!report) return { title: "Match" };
  const { match } = report.detail;
  return { title: `${match.player1.name} vs ${match.player2.name}` };
}

/** The hint first, so the long load behind it waits in the match's own shape. */
export default async function AdminMatchReportPage({
  params,
  searchParams,
}: PageProps) {
  const [{ matchId }, query] = await Promise.all([params, searchParams]);
  const hint = await getAdminReportHint(matchId);
  if (!hint) notFound();
  return (
    <Suspense fallback={<AdminMatchReportPageSkeleton hint={hint} />}>
      <AdminMatchReport matchId={matchId} query={query} hint={hint} />
    </Suspense>
  );
}

async function AdminMatchReport({
  matchId,
  query,
  hint,
}: {
  matchId: string;
  query: Awaited<PageProps["searchParams"]>;
  hint: AdminReportHint;
}) {
  const report = await getAdminMatchReport(matchId);
  if (!report) notFound();

  const { detail, analysis, labelHref } = report;
  const { match, statsResult, insights } = detail;

  // The single attribution point (guardrails §4), as on the dashboard page.
  const sides = getMatchSides(match, statsResult);
  const lineSets = playedSets(sides.sets);
  // A score whose played sets are level decides nobody: no result mark.
  const lineWon = matchLineResult({ sets: lineSets, won: match.won });

  const isAwaitingAnalysis = matchPageKind(analysis) === "steps";
  if (detail.points === null && !isAwaitingAnalysis) {
    throw new Error(`Failed to load points for match ${matchId}`);
  }
  const points = detail.points ?? [];

  const crumb = (
    <AdminReportCrumb
      matchId={match.id}
      player={sides.you.name}
      opponent={sides.opp.name}
    />
  );
  const actions = (
    <AdminReportActions
      matchId={match.id}
      labelHref={labelHref}
      job={
        analysis.jobId ? { id: analysis.jobId, status: analysis.status } : null
      }
    />
  );

  if (isAwaitingAnalysis) {
    const recovery = await getAdminUploadRecovery(match.id);
    return (
      <div className={`relative ${ADMIN_REPORT_BOX}`}>
        {crumb}
        {/* No title row on this screen for them to sit in. */}
        <div className="absolute top-4 right-6 z-10 flex items-center gap-2">
          {actions}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <AnalysisSteps
            analysis={analysis}
            canAct={false}
            uploadActions={
              recovery ? (
                <AdminUploadActions matchId={match.id} recovery={recovery} />
              ) : undefined
            }
            ownsUpload={recovery?.retryRefusal === null}
            matchId={match.id}
            match={{
              player: sides.you.name,
              opponent: sides.opp.name,
              won: lineWon,
              sets: lineSets,
            }}
          />
        </div>
      </div>
    );
  }

  // Signed only for a match with points, as the share page does: an empty
  // film list would say no points were detected. A storage failure costs the
  // Video view, never the report.
  const [video, preferences] = await Promise.all([
    points.length > 0
      ? getSharedMatchVideo(match.id).catch((cause: unknown) => {
          console.error("[admin report] could not resolve the video", {
            matchId: match.id,
            cause,
          });
          return null;
        })
      : Promise.resolve(null),
    getPreferences().catch(() => null),
  ]);
  const unit = preferences?.unit ?? "ft";

  const p1 = statsResult?.statistics?.player1Stats;
  const p2 = statsResult?.statistics?.player2Stats;
  const statsPublished = Boolean(p1 && p2);
  const userInsights = sides.pick(insights?.player1, insights?.player2);
  // An admin reads about the player, whoever they are (`insight-voice.ts`).
  const summary = insightSummaryFor(userInsights, "observer", {
    you: sides.you.name,
    opp: sides.opp.name,
  });
  const views: readonly ReportView[] = [
    "statistics",
    "shots",
    ...(video ? (["film"] as const) : []),
  ];
  const tab = [query.tab].flat()[0];

  return (
    <div className={ADMIN_REPORT_BOX}>
      {crumb}
      <div className="flex min-h-0 flex-1 flex-col">
        <MatchDataProvider
          key={match.id}
          match={match}
          statsResult={statsResult}
          points={points}
          keyMoments={detail.keyMoments}
          insights={insights}
          kpiHistory={null}
        >
          <Suspense
            fallback={
              <AdminMatchReportPending
                view={parseReportView(tab, "statistics", views)}
                hint={hint}
              />
            }
          >
            <MatchFiltersProvider
              initialQuery={query[MATCH_FILTERS_PARAM]}
              bands={report.bands}
              unit={unit}
            >
              <MatchReportProvider
                matchId={match.id}
                summary={summary}
                isDerived={match.sourceProvider === "splitstep"}
                statsPublished={statsPublished}
                statsUnavailable={isStatsUnavailable(analysis)}
                foldUnreconciled={detail.foldUnreconciled}
                hasPlayableVideo={video !== null}
                defaultView="statistics"
                views={views}
                savedViews={[]}
                workspaceRole="player"
                workspaceKind="personal"
                workspaceName=""
                bandSettings={report.bands}
                canEditBands={false}
                unit={unit}
                readOnly
                recordView={false}
                ballPathsEndpoint={`/admin/matches/${encodeURIComponent(match.id)}/ball-paths`}
              >
                <RememberAdminReport
                  matchId={match.id}
                  video={video !== null}
                  label={labelHref !== null}
                />
                <MatchReportFrame>
                  <MatchReportRail>
                    <MatchReportScoreboard />
                    <MatchReportViewSwitcher />
                    <MatchReportSpacer />
                    <ReadOnlyRailNote />
                  </MatchReportRail>

                  <MatchReportPane>
                    <MatchReportTitleRow>
                      <div className="min-w-0">
                        <MatchReportTitle />
                        <MatchReportFacts />
                      </div>
                      <MatchReportTitleActions>
                        {actions}
                      </MatchReportTitleActions>
                    </MatchReportTitleRow>

                    <MatchReportWhen view="statistics">
                      <StatisticsView />
                    </MatchReportWhen>
                    <MatchReportWhen view="shots">
                      <ShotsTab />
                    </MatchReportWhen>
                    {video && (
                      <MatchReportWhen view="film">
                        {/* No `readOnly` prop: that one means "a shared
                            link" (its plays are counted, its refusals blame
                            the link). The provider's `readOnly` above already
                            turns every write in the room off. */}
                        <FilmTab video={video} unit={unit} />
                      </MatchReportWhen>
                    )}
                  </MatchReportPane>
                </MatchReportFrame>
              </MatchReportProvider>
            </MatchFiltersProvider>
          </Suspense>
        </MatchDataProvider>
      </div>
    </div>
  );
}
