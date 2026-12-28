import { cache, Suspense } from "react";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import type { ProgramRole } from "@/lib/workspace/types";
import {
  getPersonalSeason,
  getPersonalSeasonCourts,
  getPersonalSeasonSummary,
} from "@/lib/data/personal-season-server";
import { scopePlayerSeason } from "@/lib/data/player-season-server";
import {
  buildSeasonEvidence,
  seasonInsightSignature,
} from "@/lib/data/player-insight";
import { seasonPlayerChipLabels } from "@/components/dashboard/matches/match-detail/shots/player-chip-labels";
// The report frame's parts by their named exports: this is a Server
// Component, and dotting into a `"use client"` module's object (`MatchReport.
// Frame`) throws on the server — see `match-report.tsx`.
import {
  MatchReportFrame,
  MatchReportPane,
} from "@/components/dashboard/matches/match-detail/match-report";
import {
  MatchReportTitleActions,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import { PersonalProfileRail } from "@/components/dashboard/team/player-profile/profile-rail";
import {
  ProfileTitle,
  ProfileViewWhen,
} from "@/components/dashboard/team/player-profile/profile-frame";
import { ProfileActions } from "@/components/dashboard/team/player-profile/profile-actions";
import {
  MatchesPlayed,
  SeasonFacts,
  SeasonMatchScope,
} from "@/components/dashboard/team/player-profile/profile-season-facts";
import { ProfileBodySlot } from "@/components/dashboard/team/player-profile/profile-body-deferred";
import { ProfileStatisticsView } from "@/components/dashboard/team/player-profile/profile-statistics-view";
import {
  PROFILE_VIEW_PARAM,
  parseProfileView,
} from "@/components/dashboard/team/player-profile/profile-view";
import { ProfileVisualizationsView } from "@/components/dashboard/team/player-profile/profile-visualizations-view";
import {
  AnalyzedCountPending,
  MatchScopePickerPending,
  ProfileStatisticsPanePending,
  ProfileVisualizationsPanePending,
} from "@/components/dashboard/loading/player-profile-pending";
import { WidgetBoundary } from "@/components/dashboard/loading/widget-boundary";
import {
  buildSeasonCards,
  buildSeasonLightbox,
  buildSeasonViewCards,
  parseSeasonMatchScope,
  parseSeasonVizState,
  scopeSeasonMatches,
} from "@/lib/data/player-season-viz";
import { getSavedViews } from "@/lib/data/saved-views-server";
import { seasonErrorSplitJudged } from "@/lib/data/player-season";
import { getBandSettings } from "@/lib/data/viz-bands-server";
import { streamSeason } from "@/lib/data/season-viz-stream";
import { getPreferences } from "@/lib/data/preferences-server";
import { loginRedirectPath } from "@/lib/auth/request-path";
import type { SeasonFilters } from "@/components/dashboard/matches/match-detail/shots/viz-url";

export const metadata = { title: "Statistics" };

/** `getPreferences` once per request, so the early start below and the
 *  Visualizations body share one read. */
const requestPreferences = cache(getPreferences);

/**
 * The viewer's own season in their PERSONAL workspace (board FullPersonal):
 * the roster player profile's page (`team/roster/[playerId]/page.tsx`) about
 * the reader, over their personal matches. That page's doc comment is the
 * spec for everything this one shares — the streaming, the match scope and
 * one body per request — and this one follows it part for part. What differs
 * is whose matches and the chrome a personal workspace has:
 *
 *   - the season is T1's personal loaders (`personal-season-server.ts`):
 *     `created_by = me AND program_id IS NULL`, the viewer's seat in each by
 *     `viewerSide()`. No roster RPC and no program id is read: nothing here
 *     goes through a roster. The workspace's own id keys the saved views and
 *     the bands, as on a personal match report;
 *   - the rail is `PersonalProfileRail`: the viewer's avatar and name, the
 *     view switcher, Matches and Opponents out to the workspace's own lists,
 *     New match at the foot;
 *   - the insight card asks about `self` (`/api/player-insight` with no id)
 *     and speaks to the reader as "you";
 *   - there is no header trail: `Roster › name` belongs to a roster, and
 *     this page is a top-level destination of the personal rail.
 *
 * ── What waits for the season ───────────────────────────────────────────────
 * The rail and the title row render from the summary
 * (`getPersonalSeasonSummary`, the one matches read, `cache()`d), so nothing
 * above the pane body awaits the season. The facts line's "N analyzed", the
 * "N of M matches" picker and the body each stream in their own `<Suspense>`.
 *
 * ── The match scope ─────────────────────────────────────────────────────────
 * `?sres=` / `?sopp=` / `?ssurf=` / `?sm=` (`parseSeasonMatchScope`) name
 * which matches the page is about, and one scope drives both bodies, exactly
 * as on the roster profile.
 *
 * ── One body per request ────────────────────────────────────────────────────
 * `?tab=visualizations` renders the Visualizations body over
 * `getPersonalSeasonCourts` (no lob file, no fold); any other request renders
 * the Statistics body over `getPersonalSeason`. A request calls exactly one of
 * the two, and the other view's slot holds its stand-in
 * (`profile-body-deferred.tsx`; this route's `layout.tsx` keeps the bodies).
 *
 * ── Who reaches it ──────────────────────────────────────────────────────────
 * Signed out → the login page, back here after. A team workspace has its own
 * Statistics (`/dashboard/team/statistics`, `TEAM_NAV`), so a request made in
 * one is sent there: this page is the personal workspace's.
 */
export default async function StatisticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;

  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard/statistics"));

  const { active, viewer } = workspace;
  if (active.kind === "team") redirect("/dashboard/team/statistics");

  // Which body this request is for (see "One body per request"): the courts
  // on `?tab=visualizations`, the Statistics otherwise.
  const courtsOnly =
    parseProfileView(query[PROFILE_VIEW_PARAM]) === "visualizations";

  // The body's reads start now, alongside the summary's, instead of after
  // it: every one is `cache()`d, so the body below awaits these same
  // promises. `.catch` only marks the early promise handled; the body still
  // sees, and throws, any failure.
  for (const early of courtsOnly
    ? [
        getPersonalSeasonCourts(),
        getBandSettings(active.id),
        requestPreferences(),
        getSavedViews(active.id),
      ]
    : [getPersonalSeason()])
    early.catch(() => {});

  const summary = await getPersonalSeasonSummary();
  // The workspace context saw a session; a summary that sees none means it
  // ended in between, and a sign-in is the honest answer.
  if (!summary) redirect(await loginRedirectPath("/dashboard/statistics"));

  const { matchesPlayed, opponentsCount } = summary;
  const firstName = viewer.firstName ?? viewer.name;

  // Which matches both bodies are about (see "The match scope"); undefined
  // is the whole season.
  const matchScope = parseSeasonMatchScope(query);

  return (
    // The match detail layout's box: a fixed height from the viewport, so
    // the rail and the pane scroll on their own (`match-report.tsx`'s note).
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <MatchReportFrame>
        <PersonalProfileRail
          name={viewer.name}
          photoUrl={viewer.avatarUrl}
          // `users.school_name` exists but nothing writes it and Settings ›
          // Profile does not show it, so there is no school to print.
          school={null}
          matchesCount={matchesPlayed}
          opponentsCount={opponentsCount}
        />

        <MatchReportPane>
          <MatchReportTitleRow>
            <div className="min-w-0">
              <ProfileTitle />
              {/* `.text-micro` is unlayered and paints ink-500, so the
                  report facts line's ink-700 goes inline. */}
              <p
                className="text-micro tabular mt-[9px] flex min-h-[18px] items-center gap-1"
                style={{ color: "var(--ink-700)" }}
              >
                {matchScope === undefined && (
                  <MatchesPlayed count={matchesPlayed} />
                )}
                <Suspense
                  fallback={
                    <>
                      {matchScope !== undefined && (
                        <MatchesPlayed count={matchesPlayed} />
                      )}
                      <AnalyzedCountPending />
                    </>
                  }
                >
                  <AnalyzedCount
                    courtsOnly={courtsOnly}
                    matchScope={matchScope}
                    matchesPlayed={matchesPlayed}
                  />
                </Suspense>
              </p>
            </div>
            <MatchReportTitleActions>
              <ProfileActions
                mode="self"
                member={null}
                roster={[]}
                // `askEntryHref` tags a player only inside a team; the
                // personal Ask page is already about the viewer.
                askHref="/dashboard/ask"
                matchScope={
                  <Suspense fallback={<MatchScopePickerPending />}>
                    <MatchScopePicker
                      courtsOnly={courtsOnly}
                      matchScope={matchScope}
                    />
                  </Suspense>
                }
              />
            </MatchReportTitleActions>
          </MatchReportTitleRow>

          {/* The pane body. `WidgetBoundary` outside the `Suspense`, so a
              season read that throws draws the retry in the body while the
              rail and title stay. */}
          <WidgetBoundary label="Statistics">
            <ProfileBodySlot
              view="statistics"
              scope={active.id}
              body={
                courtsOnly ? null : (
                  <Suspense
                    fallback={
                      <ProfileViewWhen view="statistics">
                        <ProfileStatisticsPanePending />
                      </ProfileViewWhen>
                    }
                  >
                    <PersonalStatisticsBody
                      viewerId={viewer.id}
                      playerName={viewer.name}
                      firstName={firstName}
                      matchScope={matchScope}
                    />
                  </Suspense>
                )
              }
            />
          </WidgetBoundary>
          <WidgetBoundary label="Visualizations">
            <ProfileBodySlot
              view="visualizations"
              scope={active.id}
              body={
                courtsOnly ? (
                  <Suspense
                    fallback={
                      <ProfileViewWhen view="visualizations">
                        <ProfileVisualizationsPanePending />
                      </ProfileViewWhen>
                    }
                  >
                    <PersonalVisualizationsBody
                      workspaceId={active.id}
                      playerName={viewer.name}
                      firstName={firstName}
                      workspaceName={active.name}
                      workspaceRole={active.role}
                      query={query}
                      matchScope={matchScope}
                    />
                  </Suspense>
                ) : null
              }
            />
          </WidgetBoundary>
        </MatchReportPane>
      </MatchReportFrame>
    </div>
  );
}

/** The season this request's body reads (`courtsOnly`), so the facts line and
 *  the picker share its one read; null when the read fails — the body reports
 *  that, with its retry. */
function requestSeason(courtsOnly: boolean) {
  return (courtsOnly ? getPersonalSeasonCourts() : getPersonalSeason()).catch(
    () => null,
  );
}

/** The facts line's "· N analyzed" (`SeasonFacts`), once the season has landed. */
async function AnalyzedCount({
  courtsOnly,
  matchScope,
  matchesPlayed,
}: {
  courtsOnly: boolean;
  matchScope: SeasonFilters | undefined;
  matchesPlayed: number;
}) {
  return (
    <SeasonFacts
      season={await requestSeason(courtsOnly)}
      matchScope={matchScope}
      matchesPlayed={matchesPlayed}
    />
  );
}

/** The title row's "N of M matches" picker, once the season has landed. */
async function MatchScopePicker({
  courtsOnly,
  matchScope,
}: {
  courtsOnly: boolean;
  matchScope: SeasonFilters | undefined;
}) {
  return (
    <SeasonMatchScope
      season={await requestSeason(courtsOnly)}
      matchScope={matchScope}
    />
  );
}

/**
 * The Statistics tab's body: the viewer's personal season, then
 * `ProfileStatisticsView` with the insight card asked about `self`. As on the
 * roster profile, the cards are the scoped fold and the insight card stays
 * the whole season's, with its scope note under a scope. `viewerId` is only
 * the card's session-cache key: a `self` request carries no id.
 */
async function PersonalStatisticsBody({
  viewerId,
  playerName,
  firstName,
  matchScope,
}: {
  viewerId: string;
  playerName: string;
  firstName: string;
  matchScope: SeasonFilters | undefined;
}) {
  const whole = await getPersonalSeason();
  if (!whole) return null;
  const season = scopePlayerSeason(whole, matchScope);
  return (
    <ProfileViewWhen view="statistics">
      <ProfileStatisticsView
        playerId={viewerId}
        playerName={playerName}
        firstName={firstName}
        insightSubject="self"
        analyzed={season.analyzed}
        groups={season.groups}
        tallies={season.tallies}
        evidence={buildSeasonEvidence(whole)}
        insightSignature={seasonInsightSignature(whole)}
        seasonAnalyzed={whole.analyzed}
        scopeEmpty={
          matchScope !== undefined &&
          season.analyzed === 0 &&
          whole.analyzed > 0
        }
      />
    </ProfileViewWhen>
  );
}

/**
 * The Visualizations tab's body, rendered on a Visualizations request alone:
 * the courts' personal season, the workspace's bands and saved views and the
 * viewer's unit, then the wall's cards and the opened card for the URL's
 * state — the roster profile's `ProfileVisualizationsBody`, with "You" on
 * the player switch.
 */
async function PersonalVisualizationsBody({
  workspaceId,
  playerName,
  firstName,
  workspaceName,
  workspaceRole,
  query,
  matchScope,
}: {
  workspaceId: string;
  playerName: string;
  firstName: string;
  workspaceName: string;
  workspaceRole: ProgramRole;
  query: Record<string, string | string[] | undefined>;
  matchScope: SeasonFilters | undefined;
}) {
  const [season, bandSettings, preferences, savedViews] = await Promise.all([
    getPersonalSeasonCourts(),
    getBandSettings(workspaceId),
    requestPreferences(),
    getSavedViews(workspaceId),
  ]);
  if (!season) return null;
  const bands = { bands: bandSettings, unit: preferences.unit };
  const errorSplitJudged = seasonErrorSplitJudged(season.perMatch);
  const state = parseSeasonVizState(query, errorSplitJudged);
  const side = state.filters.player;
  const scopeEmpty =
    matchScope !== undefined &&
    season.analyzed > 0 &&
    scopeSeasonMatches(season.perMatch, matchScope).length === 0;
  // The viewer is this player: the switch reads "You".
  const chipLabels = seasonPlayerChipLabels(playerName, true);
  const seasonPoints =
    season.perMatch.length > 0 ? streamSeason(season.perMatch) : undefined;
  return (
    <ProfileViewWhen view="visualizations">
      <ProfileVisualizationsView
        playerName={playerName}
        firstName={firstName}
        chipLabels={chipLabels}
        analyzed={scopeEmpty ? 0 : season.analyzed}
        scopeEmpty={scopeEmpty}
        side={side}
        cards={buildSeasonCards(season.perMatch, side, bands, matchScope)}
        savedCards={buildSeasonViewCards(
          season.perMatch,
          savedViews,
          bands,
          matchScope,
        )}
        lightbox={buildSeasonLightbox(
          season.perMatch,
          state,
          bands,
          { you: playerName, opponent: "Opponents" },
          savedViews,
          chipLabels,
        )}
        errorSplitJudged={errorSplitJudged}
        saveView={{ savedViews, workspaceName, workspaceRole }}
        seasonPoints={seasonPoints}
        bands={bands}
        matchScope={matchScope}
      />
    </ProfileViewWhen>
  );
}
