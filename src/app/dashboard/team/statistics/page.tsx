import { cache, Suspense } from "react";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import type { ProgramRole } from "@/lib/workspace/types";
import {
  getTeamSeason,
  getTeamSeasonCourts,
  getTeamSeasonSummary,
} from "@/lib/data/team-season-server";
import { scopePlayerSeason } from "@/lib/data/player-season-server";
import {
  buildSeasonEvidence,
  seasonInsightSignature,
} from "@/lib/data/player-insight";
import { TEAM_CHIP_LABELS } from "@/components/dashboard/matches/match-detail/shots/player-chip-labels";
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
import { TeamProfileRail } from "@/components/dashboard/team/player-profile/profile-rail";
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
import { askBasePath } from "@/lib/services/ask/scope";
import type { SeasonFilters } from "@/components/dashboard/matches/match-detail/shots/viz-url";

export const metadata = { title: "Statistics" };

/** `getPreferences` once per request, so the early start below and the
 *  Visualizations body share one read. */
const requestPreferences = cache(getPreferences);

/**
 * The cards' subject. `SeasonHeadToHeadCard` and its siblings print the
 * surname of the name they are handed, and a one-word name is its own
 * surname, so every column and row the player profile heads with a surname
 * reads "Team" here, beside "Opponents".
 */
const TEAM_SUBJECT = "Team";

/**
 * Where a subject's given name goes in a sentence ("None of {name}'s
 * analyzed matches fits this scope"). The insight card does not read it for
 * a team (it speaks of "the team" itself, `/api/player-insight`).
 */
const TEAM_SENTENCE_NAME = "the team";

/**
 * The PROGRAM's season in a team workspace (board FullTeam): the roster
 * player profile's page (`team/roster/[playerId]/page.tsx`) with the team as
 * its subject, over every counted match the program played. That page's doc
 * comment is the spec for everything this one shares — the streaming, the
 * match scope and one body per request — and this one follows it part for
 * part, as the personal Statistics page does. What differs is whose season
 * and the chrome a program has:
 *
 *   - the season is T4's team loaders (`team-season-server.ts`): `program_id
 *     = <program>`, seat one on every match, teammate-v-teammate, practice,
 *     scouting and doubles left out. "You" is the Team and "opp" the
 *     Opponents, so the Head to head and every card are handed "Team" as the
 *     subject, and the Visualizations switch reads Team / Opponents
 *     (`TEAM_CHIP_LABELS`), never "You";
 *   - the rail is `TeamProfileRail`: the crest, the name and the squad line,
 *     the individual-match Record and the roster's size, the view switcher,
 *     Matches · Players · Opponents out to the workspace's own lists, and New
 *     match only for a viewer who may upload for the program;
 *   - the insight card asks about the `team` (`{ team: true }`), keyed in
 *     its session cache by the program's id;
 *   - Ask opens the team's Ask page with nothing tagged, and there is no
 *     player picker: the page is about the whole program, and a player's
 *     own season is their roster profile.
 *
 * ── What waits for the season ───────────────────────────────────────────────
 * The rail and the title row render from the summary
 * (`getTeamSeasonSummary` — the matches and roster reads, `cache()`d), so
 * nothing above the pane body awaits the season. The facts line's "N
 * analyzed", the "N of M matches" picker and the body each stream in their
 * own `<Suspense>`.
 *
 * ── The match scope ─────────────────────────────────────────────────────────
 * `?sres=` / `?sopp=` / `?ssurf=` / `?sm=` (`parseSeasonMatchScope`) name
 * which matches the page is about, and one scope drives both bodies, exactly
 * as on the roster profile.
 *
 * ── One body per request ────────────────────────────────────────────────────
 * `?tab=visualizations` renders the Visualizations body over
 * `getTeamSeasonCourts` (no lob file, no fold); any other request renders the
 * Statistics body over `getTeamSeason`. A request calls exactly one of the
 * two, and the other view's slot holds its stand-in
 * (`profile-body-deferred.tsx`; this route's `layout.tsx` keeps the bodies).
 *
 * ── Who reaches it ──────────────────────────────────────────────────────────
 * `team/layout.tsx` alone: signed out goes to the login page, a personal
 * workspace to `/dashboard`. Every member of the program reads the same page
 * — its figures are the program's, and RLS (`visible_match_ids()`) decides
 * which of its matches each reader's season is folded from. The page adds no
 * guard of its own.
 */
export default async function TeamStatisticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;

  // `team/layout.tsx` has already sent anyone without a team workspace
  // away; this read is its `cache()`d answer, for the program's id.
  const workspace = await getWorkspaceContext();
  if (!workspace || workspace.active.kind !== "team") return null;
  const { active } = workspace;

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
        getTeamSeasonCourts(active.id, active.role),
        getBandSettings(active.id),
        requestPreferences(),
        getSavedViews(active.id),
      ]
    : [getTeamSeason(active.id, active.role)])
    early.catch(() => {});

  // Throws on a failed read (`team-season-server.ts` fails closed): the
  // route's `error.tsx` answers it.
  const summary = await getTeamSeasonSummary(active.id);
  const { matchesPlayed } = summary;

  // Which matches both bodies are about (see "The match scope"); undefined
  // is the whole season.
  const matchScope = parseSeasonMatchScope(query);

  return (
    // The match detail layout's box: a fixed height from the viewport, so
    // the rail and the pane scroll on their own (`match-report.tsx`'s note).
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <MatchReportFrame>
        <TeamProfileRail workspace={active} summary={summary} />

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
                    programId={active.id}
                    role={active.role}
                    courtsOnly={courtsOnly}
                    matchScope={matchScope}
                    matchesPlayed={matchesPlayed}
                  />
                </Suspense>
              </p>
            </div>
            <MatchReportTitleActions>
              <ProfileActions
                mode="team"
                member={null}
                roster={[]}
                // The team's Ask page with nothing tagged: the page is about
                // the whole program, and Ask's own scope already is.
                askHref={askBasePath({
                  kind: "team",
                  programId: active.id,
                  programName: active.name,
                })}
                matchScope={
                  <Suspense fallback={<MatchScopePickerPending />}>
                    <MatchScopePicker
                      programId={active.id}
                      role={active.role}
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
                    <TeamStatisticsBody
                      programId={active.id}
                      role={active.role}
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
                    <TeamVisualizationsBody
                      programId={active.id}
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
function requestSeason(
  programId: string,
  role: ProgramRole,
  courtsOnly: boolean,
) {
  return (
    courtsOnly
      ? getTeamSeasonCourts(programId, role)
      : getTeamSeason(programId, role)
  ).catch(() => null);
}

/** The facts line's "· N analyzed" (`SeasonFacts`), once the season has landed. */
async function AnalyzedCount({
  programId,
  role,
  courtsOnly,
  matchScope,
  matchesPlayed,
}: {
  programId: string;
  /** The viewer's role: a player's season leaves out what staff withhold. */
  role: ProgramRole;
  courtsOnly: boolean;
  matchScope: SeasonFilters | undefined;
  matchesPlayed: number;
}) {
  return (
    <SeasonFacts
      season={await requestSeason(programId, role, courtsOnly)}
      matchScope={matchScope}
      matchesPlayed={matchesPlayed}
    />
  );
}

/** The title row's "N of M matches" picker, once the season has landed. */
async function MatchScopePicker({
  programId,
  role,
  courtsOnly,
  matchScope,
}: {
  programId: string;
  /** The viewer's role: a player's season leaves out what staff withhold. */
  role: ProgramRole;
  courtsOnly: boolean;
  matchScope: SeasonFilters | undefined;
}) {
  return (
    <SeasonMatchScope
      season={await requestSeason(programId, role, courtsOnly)}
      matchScope={matchScope}
    />
  );
}

/**
 * The Statistics tab's body: the team's season, then `ProfileStatisticsView`
 * with "Team" as the cards' subject and the insight card asked about the
 * `team`. As on the roster profile, the cards are the scoped fold and the
 * insight card stays the whole season's, with its scope note under a scope.
 * `programId` is only the card's session-cache key: a team request carries
 * no player id.
 */
async function TeamStatisticsBody({
  programId,
  role,
  matchScope,
}: {
  programId: string;
  /** The viewer's role: a player's season leaves out what staff withhold. */
  role: ProgramRole;
  matchScope: SeasonFilters | undefined;
}) {
  const whole = await getTeamSeason(programId, role);
  const season = scopePlayerSeason(whole, matchScope);
  return (
    <ProfileViewWhen view="statistics">
      <ProfileStatisticsView
        playerId={programId}
        playerName={TEAM_SUBJECT}
        firstName={TEAM_SENTENCE_NAME}
        insightSubject="team"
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
 * the courts' team season, the program's bands and saved views (the
 * viewer's private ones and the program's shared ones, as on the roster
 * profile) and the viewer's unit, then the wall's cards and the opened card
 * for the URL's state — the roster profile's `ProfileVisualizationsBody`,
 * with Team / Opponents on the side switch.
 */
async function TeamVisualizationsBody({
  programId,
  workspaceName,
  workspaceRole,
  query,
  matchScope,
}: {
  programId: string;
  /** The program's name, for the Save dialog's "Share with team" row. */
  workspaceName: string;
  /** The viewer's role in the program: who may rename or delete a view. */
  workspaceRole: ProgramRole;
  query: Record<string, string | string[] | undefined>;
  matchScope: SeasonFilters | undefined;
}) {
  const [season, bandSettings, preferences, savedViews] = await Promise.all([
    getTeamSeasonCourts(programId, workspaceRole),
    getBandSettings(programId),
    requestPreferences(),
    getSavedViews(programId),
  ]);
  const bands = { bands: bandSettings, unit: preferences.unit };
  const errorSplitJudged = seasonErrorSplitJudged(season.perMatch);
  const state = parseSeasonVizState(query, errorSplitJudged);
  const side = state.filters.player;
  const scopeEmpty =
    matchScope !== undefined &&
    season.analyzed > 0 &&
    scopeSeasonMatches(season.perMatch, matchScope).length === 0;
  const seasonPoints =
    season.perMatch.length > 0 ? streamSeason(season.perMatch) : undefined;
  return (
    <ProfileViewWhen view="visualizations">
      <ProfileVisualizationsView
        playerName={TEAM_SUBJECT}
        firstName={TEAM_SENTENCE_NAME}
        chipLabels={TEAM_CHIP_LABELS}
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
          { you: TEAM_SUBJECT, opponent: "Opponents" },
          savedViews,
          TEAM_CHIP_LABELS,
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
