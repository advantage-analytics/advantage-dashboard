import { recordCheckMinute } from "./check-minute-actions";
import {
  countLeftToCheck,
  loadCleanCompare,
  loadVendorCalls,
} from "./clean-compare-actions";
import {
  readSummaryWriting,
  saveCleanMatch,
  undoCleanMatch,
  updateMatchSummary,
} from "./clean-save-actions";
import {
  cleaningOffered,
  ownsPersonalMatch,
} from "@/lib/data/match-verification";
import { isUuid } from "@/lib/admin/validation";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentMatchAnalysis } from "@/lib/data/match-analysis-current-server";

import { getMatchDetailData } from "@/lib/data/match-detail-server";
import { getMatchShareState } from "@/lib/data/match-share-server";
import { getSavedViews } from "@/lib/data/saved-views-server";
import { getBandSettings } from "@/lib/data/viz-bands-server";
import { getPreferences } from "@/lib/data/preferences-server";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { canEditBandsFor } from "@/lib/workspace/types";
import { mayManageMatch } from "@/lib/matches/manage-match";
import { canTagErrors } from "@/lib/data/point-error-tags-logic";
import {
  isStatsUnavailable,
  matchPageKind,
  withStatsPublished,
} from "@/lib/data/match-analysis";
import { analysisFor } from "@/lib/data/match-analysis-server";
import { AnalysisSteps } from "@/components/dashboard/matches/match-detail/analysis-steps-column";
import { MarkReportSeen } from "@/components/dashboard/matches/match-detail/mark-report-seen";

// The report's parts, by their named exports rather than the `MatchReport`
// namespace object: this file is a Server Component, and dotting into a
// `"use client"` module's object export from the server throws ("You cannot
// dot into a client module from a server component"). The parts that live in
// their own files are imported from there for the same reason —
// `match-report.tsx` puts them on the object but does not re-export them.
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportProvider,
  MatchReportRail,
  MatchReportRailFooter,
  MatchReportSpacer,
  MatchReportWhen,
} from "@/components/dashboard/matches/match-detail/match-report";
import {
  memberReportViews,
  resolveDefaultView,
} from "@/components/dashboard/matches/match-detail/report-view";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { railPlayerViewsFor } from "@/components/dashboard/matches/match-detail/report-player-views";
import { setMatchPlayerView } from "./player-view-actions";
import { PointReportProvider } from "@/components/dashboard/matches/match-detail/point-report-context";
import { getFlaggedPoints } from "@/lib/data/flagged-points-server";
import { CheckFirstNotice } from "@/components/dashboard/matches/match-detail/check-first-notice";
import {
  MatchReportAskLink,
  MatchReportTitle,
  MatchReportTitleActions,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import { RememberReportFacts } from "@/components/dashboard/matches/match-detail/report-facts-memory";
import { VerificationWatch } from "@/components/dashboard/matches/match-detail/verification-watch";
import { MatchReportMoreMenu } from "@/components/dashboard/matches/match-detail/report-more-menu";
import {
  ShareMatchButton,
  ShareRailTrigger,
} from "@/components/dashboard/matches/match-detail/share-match-button";
import { StatisticsView } from "@/components/dashboard/matches/match-detail/statistics-view";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { MATCH_FILTERS_PARAM } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { FilmPaneLoading } from "@/components/dashboard/loading/film-pane-loading";
import { VisualizationsPanePending } from "@/components/dashboard/loading/match-report-pending";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { insightSummaryFor } from "@/lib/data/insight-voice";
import { summaryStateOf } from "@/lib/data/summary-state";
import { playedSets } from "@/lib/ui/score-format";
import { matchLineResult } from "@/components/dashboard/matches/match-line";
import { getMatchVideo } from "@/lib/data/match-video-server";
import { countFinishedMatchesFor } from "@/lib/data/finished-match-count-server";
import {
  markFirstReportSeen,
  markTourDone,
} from "@/app/dashboard/onboarding-actions";
import {
  firstReportTourEligible,
  hasSeenAReport,
} from "@/lib/onboarding/tours";
import { isProgramStaff } from "@/lib/workspace/types";
import { FeatureTours } from "@/components/dashboard/onboarding/feature-tours";
import { TourRunner } from "@/components/dashboard/onboarding/tour-runner";
import { checkAdmin } from "@/lib/services/programs/admin-guard";
import { plansOnSale } from "@/lib/billing/plans";

// Statistics is the default view and loads eagerly with the page; Shots and
// Film are each a substantial subtree (filters, an SVG court, a video
// player) that a visitor landing on Statistics never needs — code-split so
// their JS is fetched only once the view is actually opened.
// Each carries its pane's skeleton as the chunk fallback: the first click on
// a view otherwise paints nothing at all while its JS downloads. The
// Visualizations fallback draws the wall — the focused court is a `?cut=`
// deep link, and the chunk is sub-second either way.
const ShotsTab = dynamic(
  () =>
    import("@/components/dashboard/matches/match-detail/shots/shots-tab").then(
      (m) => m.ShotsTab,
    ),
  { loading: () => <VisualizationsPanePending /> },
);
const FilmTab = dynamic(
  () =>
    import("@/components/dashboard/matches/match-detail/film/film-tab").then(
      (m) => m.FilmTab,
    ),
  { loading: () => <FilmPaneLoading /> },
);

interface PageProps {
  params: Promise<{ matchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// `getMatchDetailData` is `cache()`d, so the layout and page reads this shares
// cost no extra query. A match the viewer cannot see falls back to the section name.
export async function generateMetadata({
  params,
}: Pick<PageProps, "params">): Promise<Metadata> {
  const { matchId } = await params;
  if (!isUuid(matchId)) return { title: "Match" };
  // A transient read error must not take the page down for the sake of a tab
  // label: the layout and page own that failure and route it to `error.tsx`.
  const data = await getMatchDetailData(matchId).catch(() => null);
  if (!data) return { title: "Match" };
  return { title: `${data.match.player1.name} vs ${data.match.player2.name}` };
}

/**
 * How long this page's render waits on the vendor poll for a stuck job. Long
 * enough for a healthy poll (one small GET) to land in what this read shows,
 * short enough that a slow vendor costs the page at most this much.
 */
const RECONCILE_BUDGET_MS = 1500;

/** The summary card's Update summary (each action checks who may). */
const UPDATE_SUMMARY = {
  write: updateMatchSummary,
  isWriting: readSummaryWriting,
};

export default async function MatchDetailPage({
  params,
  searchParams,
}: PageProps) {
  const [{ matchId }, query] = await Promise.all([params, searchParams]);
  // The layout says why; a page renders beside its layout, so both check.
  if (!isUuid(matchId)) notFound();
  // The job read only needs `matchId`, so it rides along with the other two
  // rather than waiting for a page's worth of stats to come back first.
  // `video` joins the same wave rather than following it: it reads different
  // tables and nothing above depends on it, so awaiting it separately would add
  // a round trip in front of a page that is otherwise ready. It resolves to
  // null for every imported match and every video job with no playable file
  // left (neither our upload nor an older vendor copy), which is most of them.
  // `getWorkspaceContext()` is `cache()`-wrapped and the layout above this
  // page already called it once to gate sign-in, so this rides the same
  // request-scoped result rather than a second query.
  // `shareState` rides the same wave: one RLS-scoped row and one permission
  // check, and nothing else here depends on them. No link for every match
  // with sharing off; `canShare` false for a viewer who may see the match
  // but not publish it.
  // Started once and shared: the Share popover's locked views read what
  // players may open off this same report (`getMatchShareState`).
  const detailRead = getMatchDetailData(matchId);
  const [data, jobs, video, workspace, preferences, shareState] =
    await Promise.all([
      detailRead,
      createClient().then(async (supabase) => {
        // Jobs that look stuck are asked about BEFORE the read, so what the
        // poll learns is what this page renders. Never fatal.
        //
        // Gated on an RLS-scoped existence check first. reconcileBeforePageRead
        // runs on the ADMIN client, which enforces no ownership of its own —
        // without this check, this branch races getMatchDetailData's own RLS
        // read rather than waiting for it, so a signed-in user who merely
        // knows or guesses a matchId belonging to another account could force
        // a vendor poll, a status write, and even an auto-resubmission —
        // spending someone else's quota — before the page's 404 ever fires.
        // This SELECT uses the same request-scoped, cookie-authenticated
        // client as everything else here, so it answers exactly what the
        // viewer's own RLS policy would: nothing, if they cannot see this row.
        // Asked only when there is a catch-up to gate.
        const readable = () =>
          supabase
            .from("matches")
            .select("id")
            .eq("id", matchId)
            .maybeSingle()
            .then(({ data }) => data != null);
        // Bounded: a slow vendor must not hold the page's first byte. Past
        // the budget this read shows the stored status and the poll finishes
        // after the response — see `reconcileWithinBudget`. And skipped
        // altogether when no job of this match is in flight, which is nearly
        // every visit (`loadCurrentMatchAnalysis`).
        return loadCurrentMatchAnalysis(supabase, [matchId], "match-detail", {
          reap: true,
          budgetMs: RECONCILE_BUDGET_MS,
          readable,
        });
      }),
      getMatchVideo(matchId),
      getWorkspaceContext(),
      getPreferences(),
      getMatchShareState(matchId, detailRead),
    ]);
  const unit = preferences.unit;

  if (!data) notFound();

  // The layout above this route already redirects a signed-out visitor to
  // /login before this page ever renders, so `workspace` is only null here
  // if the session expired between the two — treated as a personal-workspace
  // reader with no saved views rather than a 404, since the rest of the page
  // still has everything it needs from `data`.
  const activeWorkspace = workspace?.active ?? null;
  // The least-privileged role, not "owner": this only falls back on a lost
  // session between the layout's own check and here, and `workspaceRole`
  // feeds `canManage(view)` — an authorization input should never default
  // permissively.
  const workspaceRole = activeWorkspace?.role ?? "player";
  // Same fallback shape as `workspaceRole` above — the same lost-session
  // race, and `save-view-dialog.tsx`'s "Share with team" row keys off both:
  // it only renders in a team workspace, so a "personal" default keeps it
  // hidden rather than showing a row that names an empty workspace.
  const workspaceKind = activeWorkspace?.kind ?? "personal";
  const workspaceName = activeWorkspace?.name ?? "";
  // Fix round 1: fed from `activeWorkspace?.kind` directly, NOT the
  // already-defaulted `workspaceKind` above — that default exists so
  // OTHER UI (the "Share with team" row) reads as a quiet personal
  // workspace on a lost session, but feeding it here would make a lost
  // session look like a personal owner and show an ENABLED bands editor
  // whose Save then always fails RLS. `canEditBandsFor` itself reads a
  // missing/unrecognised `kind` as "cannot edit" — restrictive, the same
  // direction `workspaceRole`'s own `?? "player"` fallback already takes.
  const canEditBands = canEditBandsFor(activeWorkspace?.kind, workspaceRole);

  const { match, statsResult, insights, kpiHistory } = data;

  // Check match belongs to two people, and the actions behind it refuse
  // anyone else (`requireMatchChecker`): an admin on any match, and the
  // player who filed a personal match on that match. An admin also gets the
  // compare with the analyst's labels, and may open a verified match to read.
  const checkAsAdmin =
    workspace?.viewer.isInternal === true && (await checkAdmin()).ok;
  const checkAsOwner =
    !checkAsAdmin &&
    ownsPersonalMatch(workspace?.viewer.id, {
      createdBy: match.createdBy,
      programId: match.programId,
      scouting: match.isScouting,
    }) &&
    // The owner never opens a match Advantage has checked or is checking.
    !match.verification &&
    match.verificationPending !== true;
  const mayClean = checkAsAdmin || checkAsOwner;

  // The single attribution point (guardrails §4): every you/opp decision on
  // this page routes through `getMatchSides`, keyed on `match.isUserPlayer1`.
  const sides = getMatchSides(match, statsResult);

  const userInsights = sides.pick(insights?.player1, insights?.player2);
  // Synthesized prose insight (home-quality), generated once at upload. It
  // reaches the report as `meta.summary` and is drawn by the Statistics view's
  // insight card and nowhere else; a match with no stored insight gets no
  // card, never a stand-in paragraph (spec › Decisions 4).
  //
  // Spoken to the player only when the viewer IS the player. A coach, staff
  // or a third teammate reading a roster player's match gets the same
  // summary written about them, by name (`insight-voice.ts`); a match
  // summarised before that wording existed keeps the old one.
  const summary = insightSummaryFor(
    userInsights,
    match.viewerIsYou ? "player" : "observer",
    { you: sides.you.name, opp: sides.opp.name },
  );

  // What this reader gets of Statistics and Visualizations
  // (`insightAccessForViewer`, decided in the loader against the MATCH's
  // team, its per-match overrides and the viewer's role on that team). The
  // loader has already left Statistics' data out of `data` when it is not
  // open; here the report offers only the open views, and the rail draws a
  // lock on a view hidden on this match alone. Staff, and every personal
  // match, get both open.
  const { insightAccess, playerViewSettings } = data;
  const views = memberReportViews(insightAccess);
  const statisticsOpen = insightAccess.statistics === "open";
  const visualizationsOpen = insightAccess.visualizations === "open";
  // Staff of the match's team get the quiet per-match eye (board 4); a
  // player a locked row (board 7). Nobody else is told anything.
  const playerViews = railPlayerViewsFor({
    matchId,
    access: insightAccess,
    settings: playerViewSettings,
    onChange: setMatchPlayerView,
  });

  // A match whose video hasn't finished analysing has no stats to show. Every
  // section below would render zeroes, and an empty serve chart reads as "you
  // hit no serves" rather than "we're still working" — so the page stops at the
  // identity the player entered plus the pipeline state. Failures take the same
  // path: the reason it stopped is more use than a page of zeroes.
  const jobAnalysis = analysisFor(jobs, {
    id: matchId,
    sourceProvider: match.sourceProvider,
  });

  // Derivation produces two things of very different trustworthiness, and the
  // page has to be able to say so. The point timeline is folded from the
  // vendor's score stream and refused unless it reproduces the score the player
  // entered, so every point on it is checkable. The aggregates are not — several
  // families are contaminated by the vendor recording points that ended on the
  // serve as rallies, and aces cannot be told from service winners at all. When
  // the derivation ran but no statistics were published, this resolves to
  // `timeline` and the sections below split accordingly.
  // The loader's own reading of `match_stats`, not `statsResult`: that is
  // null for a reader kept from Statistics, and a published match must not
  // read as "timeline" (or fall back to the steps) because of who opened it.
  const { statsPublished } = data;
  // A video-derived match publishes what it can measure and withholds what it
  // cannot, per statistic rather than per card. Winners and errors are marked
  // approximate because identifying the stroke that ended a point is a model
  // output; aces are absent entirely because an ace cannot be told from a
  // service winner. See suppress_derived_match_stats().
  const isDerived = match.sourceProvider === "splitstep";
  const analysis = {
    ...jobAnalysis,
    status: withStatsPublished(jobAnalysis.status, statsPublished),
  };
  // The one failure that does NOT stop the page — a `derivation_failed` our
  // derivation deterministically refused (`stats_unavailable`) — and the gate
  // itself are decided by `match-analysis.ts`'s shared predicates, not here, so
  // the route's skeleton (via `match-page-hint-server.ts`) and this page answer
  // from one function (guardrails §3.2/§3.3). Fed this page's own
  // post-reconcile `analysis`: the hint is a skeleton's guess, never this gate's
  // input. The layout's hint is read before this page's reap/reconcile, so a
  // stale hint can change only which skeleton flashes, never what the page
  // renders. A stats-unavailable match renders like any other and the Statistics
  // view says, once, that no statistics were saved (`meta.statsUnavailable`).
  const statsUnavailable = isStatsUnavailable(analysis);
  const isAwaitingAnalysis = matchPageKind(analysis) === "steps";

  // A failed points read is "no answer", not a match with no points: rendering
  // on would draw a zero-point report that looks like a real one. Thrown here,
  // not in the loader or the layout, because `error.tsx` does not wrap this
  // segment's own layout — this is the throw that reaches its retry surface.
  // A match still analysing renders no points, so that branch never throws.
  if (data.points === null && !isAwaitingAnalysis) {
    throw new Error(`Failed to load points for match ${matchId}`);
  }

  // The first-report tour's cheap facts (design §8): a team workspace, a lost
  // session, a match somebody else filed, a team match or one with no
  // published statistics (`stats_unavailable` passes the gate but has no
  // report to tour) never spends a query. The decision itself is
  // `firstReportTourEligible`'s, below, from the same facts.
  const viewerId = workspace?.viewer.id ?? null;
  const isCreator = viewerId !== null && match.createdBy === viewerId;
  // Edit and delete, on the viewer's role on the match's own team: the match
  // can be open from another workspace.
  const canManage = mayManageMatch(
    viewerId,
    {
      createdBy: match.createdBy,
      programId: match.programId,
      scouting: match.isScouting,
    },
    workspace?.available.find((w) => w.id === match.programId)?.role,
  );
  const firstReportTourCandidate =
    activeWorkspace?.kind === "personal" &&
    viewerId !== null &&
    isCreator &&
    match.programId == null &&
    statsPublished;

  // Fetched only once there's a view switcher to show it in — the
  // awaiting-analysis branch below never renders `ShotsTab`, so a match still
  // analysing skips both queries entirely. Run together: neither depends on
  // the other's result.
  //
  // Saved views are the Visualizations view's alone, so a reader who is not
  // offered it is not sent them. The bands stay: the Video view's filters
  // bucket by them.
  const [savedViews, bandSettings, flaggedPoints] =
    !isAwaitingAnalysis && activeWorkspace
      ? await Promise.all([
          visualizationsOpen ? getSavedViews(activeWorkspace.id) : [],
          getBandSettings(activeWorkspace.id),
          // Only a verified match has a flag on its points.
          match.verification && workspace
            ? getFlaggedPoints(matchId, workspace.viewer.email)
            : [],
        ])
      : [[], DEFAULT_BANDS, []];
  // On the request's workspace context already — no read of its own.
  const firstReportTourDoneAt = workspace?.viewer.firstReportTourDoneAt ?? null;
  // The sample-report line's audience: a player who has never seen a report
  // of any kind — the tray's own retirement rule. A lost session reads as
  // false, like `canAct` below.
  const neverSeenAReport = workspace
    ? !hasSeenAReport(workspace.viewer)
    : false;

  // The rail's foot on both variants: the share popover opening upward from
  // its full-width trigger (F1).
  const share = (
    <MatchReportRailFooter>
      {/* The COMPONENT, not `<ShareRailTrigger />`. This file is a Server
          Component, and an element handed across the RSC boundary into
          `PopoverTrigger asChild` is dropped without a word whenever React
          has not resolved it yet — see `ShareMatchButton`'s `trigger`. */}
      <ShareMatchButton
        trigger={ShareRailTrigger}
        side="top"
        align="start"
        share={shareState}
        hasVideo={Boolean(video)}
      />
    </MatchReportRailFooter>
  );

  if (isAwaitingAnalysis) {
    // Guardrails §3.3 — the short-circuit gate. The page is the upload
    // wizard's final screen: a centred, card-free column with the title, the
    // match line and the stepper, under the app chrome alone. No rail, no view
    // switcher — there are no views yet — no title row, and no stat section
    // that would draw zeroes (spec › Decisions 9). The report and its rail
    // return once the stats are ready.
    //
    // The match line is oriented by `sides` (guardrails §4), never by raw
    // player1/player2: the viewer's side first, sets already you-first, and the
    // result from the viewer's seat. `match.won` is what the scoreboard shows;
    // a score whose played sets are level decides nobody — a stopped or
    // unfinished match — and gets no result word, as the wizard's own line.
    // Scouting film reads from seat one like any other match: `sides` pins it
    // there, so the line reads "A vs B · Won 6-4, 6-3" in the stored order,
    // as Home, the Matches table and Search say it.
    const lineSets = playedSets(sides.sets);
    // Cancel and resend belong to whoever submitted the job: their routes
    // answer everyone else "Job not found", so no one else is offered them.
    // A lost session (no workspace) or a job with no creator reads as false.
    const canAct =
      analysis.createdBy !== undefined &&
      analysis.createdBy === workspace?.viewer.id;
    return (
      <AnalysisSteps
        analysis={analysis}
        canAct={canAct}
        canDelete={canManage}
        showSampleLink={workspaceKind === "personal" && neverSeenAReport}
        matchId={matchId}
        match={{
          player: sides.you.name,
          opponent: sides.opp.name,
          won: matchLineResult({ sets: lineSets, won: match.won }),
          sets: lineSets,
        }}
      />
    );
  }

  // The first-report tour (design §8): offered once, on the first report a
  // personal player can read of a match they filed themselves. Decided here,
  // below the short-circuit, because a match still analysing has no report
  // to tour and must not spend this read. The count is the one read, and
  // only a viewer whose column is still null pays it — once: a player with
  // more than one finished match can never be offered the tour, so the
  // column is settled for them right here and no later report counts again.
  // A failed count means no tour, never a failed page: the report is the
  // thing, the tour is a courtesy over it.
  let firstReportTour = false;
  if (firstReportTourCandidate && viewerId && activeWorkspace) {
    const finishedMatchCount =
      firstReportTourDoneAt === null
        ? await countFinishedMatchesFor(viewerId).catch((cause: unknown) => {
            console.error("[first-report tour] count read failed", cause);
            return null;
          })
        : null;
    if (
      firstReportTourDoneAt === null &&
      finishedMatchCount !== null &&
      finishedMatchCount > 1
    ) {
      // Never throws; a failed write only means the next report counts again.
      await markTourDone("first-report");
    }
    firstReportTour = firstReportTourEligible({
      workspaceKind: activeWorkspace.kind,
      isCreator,
      matchProgramId: match.programId ?? null,
      statsPublished,
      finishedMatchCount,
      doneAt: firstReportTourDoneAt,
    });
  }

  // The first-match feedback prompt's clock (`firstMatchFeedbackDue`): the
  // first time this player opens a published report of a personal match they
  // filed, stamped once, server-side. Decided from the same cheap facts as
  // the tour above, below the short-circuit for the same reason — a match
  // still analysing has no report to have read. A failed write only means
  // the next report stamps it.
  if (
    firstReportTourCandidate &&
    viewerId &&
    workspace?.viewer.firstReportSeenAt === null
  ) {
    await markFirstReportSeen();
  }

  return (
    <>
      <MarkReportSeen matchId={matchId} />
      {/* The applied match filters sit ABOVE the view switch
          (`MatchReportWhen` unmounts an inactive view), so they survive a
          trip to another view and back. Seeded from `?f=` as read here, on
          the server, so the first client render matches this one. */}
      <MatchFiltersProvider
        initialQuery={query[MATCH_FILTERS_PARAM]}
        bands={bandSettings}
        unit={unit}
      >
        <MatchReportProvider
          matchId={matchId}
          summary={summary}
          summaryState={summaryStateOf(insights)}
          // Where a save is refused, so is this (`updateMatchSummary`).
          updateSummary={
            mayClean && !match.verification && cleaningOffered(match)
              ? UPDATE_SUMMARY
              : undefined
          }
          // Compare is drawn only once a second analysed match exists to compare
          // against. `buildKpiHistory` already leaves this match out of the
          // baseline, so a non-empty one is exactly that; `kpiHistory !== null`
          // would be wrong on a first match, whose own stat row keeps the
          // history non-null.
          isDerived={isDerived}
          statsPublished={statsPublished}
          statsUnavailable={statsUnavailable}
          foldUnreconciled={data.foldUnreconciled}
          hasPlayableVideo={Boolean(video)}
          // "Match report opens at" (Settings › Preferences), clamped to an
          // available view: Video, for a reader offered nothing else.
          defaultView={resolveDefaultView(
            preferences.matchReportOpensAt,
            Boolean(video),
            views,
          )}
          views={views}
          savedViews={savedViews}
          workspaceRole={workspaceRole}
          workspaceKind={workspaceKind}
          workspaceName={workspaceName}
          bandSettings={bandSettings}
          canEditBands={canEditBands}
          canManage={canManage}
          // Check match: an admin or the personal match's owner (`mayClean`), on an
          // analysed match with a video, and never while the match waits on
          // Advantage's review (`cleaningOffered`).
          canClean={
            mayClean && isDerived && Boolean(video) && cleaningOffered(match)
          }
          // Forced or unforced: a team's owner, coaches and staff on the
          // team's match, the creator on a personal one. The role is the
          // active workspace's only when that workspace is the match's own.
          canTagErrors={canTagErrors({
            readOnly: false,
            teamMatch: Boolean(match.programId),
            role:
              activeWorkspace?.kind === "team" &&
              activeWorkspace.id === match.programId
                ? workspaceRole
                : null,
            isCreator,
          })}
          // "Get this match verified": its owner, on their own analysed match
          // that is neither verified nor waiting, once plans are on sale.
          // Checkout re-checks all of it and prices it off the job itself.
          verifyOffer={
            plansOnSale() &&
            isDerived &&
            analysis.reservedSeconds !== undefined &&
            ownsPersonalMatch(workspace?.viewer.id, {
              createdBy: match.createdBy,
              programId: match.programId,
              scouting: match.isScouting,
            }) &&
            !match.verification &&
            match.verificationPending !== true
              ? {
                  seconds: analysis.reservedSeconds,
                  plan: workspace?.viewer.plan ?? "free",
                }
              : null
          }
          // Compare mode reads analyst labels: admins only (the action checks).
          loadCleanCompare={checkAsAdmin ? loadCleanCompare : undefined}
          loadVendorCalls={mayClean ? loadVendorCalls : undefined}
          // Checking saves as it goes (the action checks who may).
          saveCleanMatch={mayClean ? saveCleanMatch : undefined}
          undoCleanMatch={mayClean ? undoCleanMatch : undefined}
          recordCheckMinute={mayClean ? recordCheckMinute : undefined}
          unit={unit}
        >
          {/* Flag a point: the Video view's flag opens the Verified
              fact's report dialog on that point. */}
          <PointReportProvider initialSent={flaggedPoints}>
            <MatchReportFrame>
              <MatchReportRail>
                <MatchReportScoreboard />
                <MatchReportViewSwitcher playerViews={playerViews} />
                <MatchReportSpacer />
                {share}
              </MatchReportRail>

              <MatchReportPane>
                {/* First check: one grey line above the title, on every view
                  but Video, for the owner who has never opened the Check
                  room. It draws nothing for anyone else. */}
                <CheckFirstNotice />
                <MatchReportTitleRow>
                  {/* `min-w-0` (F1): a long facts line shrinks its block rather
                  than pushing the actions out of the row. */}
                  <div className="min-w-0">
                    <MatchReportTitle />
                    <MatchReportFacts />
                    <RememberReportFacts />
                    {/* Redraws the report from the reviewed data if Advantage
                      verifies the match while it is open. Renders nothing. */}
                    <VerificationWatch />
                  </div>
                  <MatchReportTitleActions>
                    <MatchReportAskLink />
                    <MatchReportMoreMenu countLeft={countLeftToCheck} />
                  </MatchReportTitleActions>
                </MatchReportTitleRow>

                {/* Not mounted at all for a reader they are kept from (locked
                  or absent): Statistics' data is not on this page, nor are
                  Visualizations' saved views, and `?tab=` cannot open a view
                  outside `views` either. */}
                {statisticsOpen && (
                  <MatchReportWhen view="statistics">
                    <StatisticsView />
                  </MatchReportWhen>
                )}
                {visualizationsOpen && (
                  <MatchReportWhen view="shots">
                    <ShotsTab />
                  </MatchReportWhen>
                )}
                <MatchReportWhen view="film">
                  {/* `video` is the short-lived playback SAS, or null when there
                  is no file to serve. Points come from `MatchDataProvider`. */}
                  <FilmTab
                    video={video}
                    unit={unit}
                    pending={<FilmPaneLoading />}
                  />
                </MatchReportWhen>
              </MatchReportPane>
            </MatchReportFrame>
          </PointReportProvider>
          {/* After the frame, inside the provider: the runner reads
              `useMatchReport()` to switch views and finds the `[data-tour]`
              targets the report above has rendered. Mounted only when
              eligible, so every other render carries nothing of it. */}
          {firstReportTour && viewerId && (
            <TourRunner
              tour="first-report"
              viewerId={viewerId}
              start
              // The rail always draws Film and Visualizations; a report with
              // no playable video, or no shots, has nothing there to tour.
              withhold={[
                ...(video ? [] : (["film"] as const)),
                ...((data.points ?? []).some((p) => (p.shots?.length ?? 0) > 0)
                  ? []
                  : (["shots"] as const)),
              ]}
            />
          )}
          {/* What's new's tours, and the playlist hint. Neither opens by
              itself on someone's first report, which has a tour of its own;
              a "Show me" still does. */}
          {viewerId && (
            <FeatureTours
              viewerId={viewerId}
              team={workspaceKind === "team"}
              hintDue={
                !firstReportTour &&
                Boolean(video) &&
                (workspaceKind === "personal" ||
                  isProgramStaff({
                    kind: workspaceKind,
                    role: workspaceRole,
                  })) &&
                workspace?.viewer.playlistHintDoneAt === null
              }
              checkDue={
                !firstReportTour &&
                checkAsOwner &&
                workspace?.viewer.checkMatchTourDoneAt === null
              }
            />
          )}
        </MatchReportProvider>
      </MatchFiltersProvider>
    </>
  );
}
