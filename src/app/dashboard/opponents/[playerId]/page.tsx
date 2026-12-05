import { cache, Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { isProgramStaff, type ProgramRole } from "@/lib/workspace/types";
import { uploadEligibility } from "@/lib/workspace/upload-eligibility";
import { loginRedirectPath } from "@/lib/auth/request-path";
import {
  opponentProfileHref,
  opponentProfileId,
  opponentProfileMatchesHref,
  OPPONENTS_PATH,
} from "@/lib/data/opponent-profile";
import {
  getOpponentProfile,
  getOpponentRows,
  getOpponentSeason,
  getOpponentSeasonCourts,
} from "@/lib/data/opponent-profile-server";
import { scopePlayerSeason } from "@/lib/data/player-season-server";
import {
  buildSeasonEvidence,
  seasonInsightSignature,
} from "@/lib/data/player-insight";
import {
  buildSeasonCards,
  buildSeasonLightbox,
  buildSeasonViewCards,
  parseSeasonMatchScope,
  parseSeasonVizState,
  scopeSeasonMatches,
} from "@/lib/data/player-season-viz";
import { seasonErrorSplitJudged } from "@/lib/data/player-season";
import { getSavedViews } from "@/lib/data/saved-views-server";
import { getBandSettings } from "@/lib/data/viz-bands-server";
import { streamSeason } from "@/lib/data/season-viz-stream";
import { getPreferences } from "@/lib/data/preferences-server";
import { SCOUTING_UPLOAD_HREF } from "@/lib/matches/new-match-visit";
import { askEntryHref } from "@/lib/services/ask/entry";
// The report frame's parts by their named exports: this is a Server
// Component, and dotting into a `"use client"` module's object throws on the
// server — see `match-report.tsx`.
import {
  MatchReportFrame,
  MatchReportPane,
} from "@/components/dashboard/matches/match-detail/match-report";
import {
  MatchReportTitleActions,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import { seasonPlayerChipLabels } from "@/components/dashboard/matches/match-detail/shots/player-chip-labels";
import type { SeasonFilters } from "@/components/dashboard/matches/match-detail/shots/viz-url";
import { ProfileHeaderSlot } from "@/components/dashboard/team/player-profile/profile-header-slot";
import { OpponentProfileRail } from "@/components/dashboard/team/player-profile/profile-rail";
import { OpponentProfileActions } from "@/components/dashboard/team/player-profile/opponent-profile-actions";
import {
  ProfileTitle,
  ProfileViewWhen,
} from "@/components/dashboard/team/player-profile/profile-frame";
import { ProfileBodySlot } from "@/components/dashboard/team/player-profile/profile-body-deferred";
import {
  MatchesPlayed,
  SeasonFacts,
  SeasonMatchScope,
} from "@/components/dashboard/team/player-profile/profile-season-facts";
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
import { ScoutingBadge } from "@/components/ui/scouting-badge";

/** `getPreferences` once per request. */
const requestPreferences = cache(getPreferences);

/** The trail's first crumb: an opponent is reached from Opponents. */
const OPPONENTS_ROOT = { href: OPPONENTS_PATH, label: "Opponents" };

/**
 * An opponent's profile: the roster profile's layout, part for part — the
 * header's walk, the rail, the match picker, the insight card, the two tab
 * bodies in their `ProfileBodySlot`s — about a player who is somebody else's.
 *
 * ── Who it is, and who may open it ──────────────────────────────────────────
 * The Opponents row the address names (`opponent-profile-server.ts`), read as
 * the viewer, for the ACTIVE program. Any member may open somebody the team
 * has met. Scouting film is staff's: a player on the team reads none, so for
 * them the same page is the meetings alone and a player seen only on film is
 * nobody, `notFound()`, as a stranger's id is. The page does not say which.
 *
 * ── Whose figures ───────────────────────────────────────────────────────────
 * The opponent's own, from their seat in every match: the Record is theirs
 * (2-3 where the Opponents table prints the team's 3-2), and "Opponents" in a
 * card's legend is whoever was across the net from them, the team included.
 *
 * ── What differs from the roster profile ────────────────────────────────────
 * The data, and four pieces of chrome: the trail reads `Opponents › name`, the
 * Lineup is dated, the rail's foot is "Upload scouting film", and a player the
 * team has only on film wears `ScoutingBadge`.
 *
 * One body per request, as on the roster profile (its `page.tsx` has the whole
 * argument): the Statistics body on the default URL, the Visualizations body
 * on `?tab=visualizations`, each over its own season loader so the points are
 * read once. The match scope (`?sres=` / `?sopp=` / `?ssurf=` / `?sm=`) drives
 * both, also as there.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ playerId: string }>;
}): Promise<Metadata> {
  const { playerId } = await params;
  const workspace = await getWorkspaceContext();
  if (!workspace || workspace.active.kind !== "team")
    return { title: "Opponent" };
  // The active program's opponent or nobody's, as the page decides it: a name
  // in the tab title is the same disclosure as the page.
  const profile = await getOpponentProfile(
    workspace.active.id,
    workspace.viewer.id,
    playerId,
  ).catch(() => null);
  return { title: profile?.name ?? "Opponent" };
}

export default async function OpponentProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ playerId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ playerId }, query] = await Promise.all([params, searchParams]);

  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard"));

  const { active, viewer } = workspace;
  // A personal opponent has no page: their row opens the drawer.
  if (active.kind !== "team") redirect(OPPONENTS_PATH);

  const courtsOnly =
    parseProfileView(query[PROFILE_VIEW_PARAM]) === "visualizations";

  // The body's reads start now, beside the page's own, as on the roster
  // profile: each is `cache()`d, and `.catch` only marks the early promise
  // handled (the body still sees, and throws, any failure).
  for (const early of courtsOnly
    ? [
        getOpponentSeasonCourts(active.id, viewer.id, playerId),
        getBandSettings(active.id),
        requestPreferences(),
        getSavedViews(active.id),
      ]
    : [getOpponentSeason(active.id, viewer.id, playerId)])
    early.catch(() => {});

  const [profile, { opponents }] = await Promise.all([
    getOpponentProfile(active.id, viewer.id, playerId),
    // The header's walk: the list this page was reached from (`cache()`d, the
    // same read the profile starts from).
    getOpponentRows(active.id, viewer.id),
  ]);

  // Nobody this workspace may see. The id comes from a URL, so it is
  // untrusted, and a 404 is the honest answer.
  if (!profile) notFound();

  // The Opponents page's resting order: faced, then film alone.
  const walk = [
    ...opponents.filter((o) => !o.scoutingOnly),
    ...opponents.filter((o) => o.scoutingOnly),
  ].map((o) => ({
    id: opponentProfileId(o),
    name: o.name,
    lineupSpot: null,
    href: opponentProfileHref(o),
  }));

  // The wizard's own question, asked for a scouting subject: absent rather
  // than disabled, so this never opens a door the next page closes.
  const canUploadScouting = uploadEligibility({
    workspace: active,
    viewerId: viewer.id,
    athlete: { kind: "scouting" },
    roster: null,
  }).ok;

  const matchScope = parseSeasonMatchScope(query);
  const matchesPlayed = profile.sides.length;
  const bodyProps = {
    programId: active.id,
    viewerId: viewer.id,
    profileId: playerId,
    matchScope,
  };

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <ProfileHeaderSlot
        name={profile.name}
        playerId={
          profile.opponent
            ? opponentProfileId(profile.opponent)
            : profile.profileId
        }
        players={walk}
        root={OPPONENTS_ROOT}
      />

      <MatchReportFrame>
        <OpponentProfileRail
          profile={profile}
          matchesHref={opponentProfileMatchesHref(playerId)}
          uploadHref={
            isProgramStaff(active) && canUploadScouting
              ? SCOUTING_UPLOAD_HREF
              : null
          }
        />

        <MatchReportPane>
          <MatchReportTitleRow>
            <div className="min-w-0">
              <ProfileTitle
                badge={profile.scoutingOnly ? <ScoutingBadge /> : null}
              />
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
                    {...bodyProps}
                    courtsOnly={courtsOnly}
                    matchesPlayed={matchesPlayed}
                  />
                </Suspense>
              </p>
            </div>
            <MatchReportTitleActions>
              <OpponentProfileActions
                name={profile.name}
                firstName={profile.firstName}
                askHref={askEntryHref(
                  {
                    kind: "team",
                    programId: active.id,
                    programName: active.name,
                  },
                  { kind: "opponent", name: profile.name },
                )}
                matchScope={
                  <Suspense fallback={<MatchScopePickerPending />}>
                    <MatchScopePicker {...bodyProps} courtsOnly={courtsOnly} />
                  </Suspense>
                }
                team={
                  profile.opponent && {
                    program: profile.opponent.program,
                    school: profile.opponent.school,
                    unattached: profile.opponent.unattached,
                    matchIds: profile.opponent.matchIds,
                    editableMatchIds: profile.opponent.editableMatchIds,
                  }
                }
                scouted={
                  profile.scouted && {
                    playerId: profile.scouted.playerId,
                    lineupSpot: profile.scouted.lineupSpot,
                    canSetLineup: profile.scouted.canSetLineup,
                  }
                }
              />
            </MatchReportTitleActions>
          </MatchReportTitleRow>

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
                    <OpponentStatisticsBody
                      {...bodyProps}
                      playerName={profile.name}
                      firstName={profile.firstName}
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
                    <OpponentVisualizationsBody
                      {...bodyProps}
                      playerName={profile.name}
                      firstName={profile.firstName}
                      workspaceName={active.name}
                      workspaceRole={active.role}
                      query={query}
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

interface BodyProps {
  programId: string;
  viewerId: string;
  profileId: string;
  /** The page's match scope; undefined is the whole season. */
  matchScope: SeasonFilters | undefined;
}

/** The season this request's body reads, so the facts line and the picker
 *  share its one read; null when the read fails — the body reports that. */
function requestSeason(
  { programId, viewerId, profileId }: BodyProps,
  courtsOnly: boolean,
) {
  return (
    courtsOnly
      ? getOpponentSeasonCourts(programId, viewerId, profileId)
      : getOpponentSeason(programId, viewerId, profileId)
  ).catch(() => null);
}

/** The facts line's "· N analyzed", once the season has landed. */
async function AnalyzedCount({
  courtsOnly,
  matchesPlayed,
  ...props
}: BodyProps & { courtsOnly: boolean; matchesPlayed: number }) {
  return (
    <SeasonFacts
      season={await requestSeason(props, courtsOnly)}
      matchScope={props.matchScope}
      matchesPlayed={matchesPlayed}
    />
  );
}

/** The title row's "N of M matches" picker, once the season has landed. */
async function MatchScopePicker({
  courtsOnly,
  ...props
}: BodyProps & { courtsOnly: boolean }) {
  return (
    <SeasonMatchScope
      season={await requestSeason(props, courtsOnly)}
      matchScope={props.matchScope}
    />
  );
}

/**
 * The Statistics tab's body. The insight card is the whole season's, as on the
 * roster profile, and its claim is `/api/player-insight`'s, asked by this
 * page's own id.
 */
async function OpponentStatisticsBody({
  programId,
  viewerId,
  profileId,
  matchScope,
  playerName,
  firstName,
}: BodyProps & { playerName: string; firstName: string }) {
  const whole = await getOpponentSeason(programId, viewerId, profileId);
  if (!whole) return null;
  const season = scopePlayerSeason(whole, matchScope);
  return (
    <ProfileViewWhen view="statistics">
      <ProfileStatisticsView
        playerId={profileId}
        insightSubject="opponent"
        playerName={playerName}
        firstName={firstName}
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
 * The Visualizations tab's body: the roster profile's wall and lightbox over
 * the opponent's courts season, with the workspace's saved views. The points
 * follow in the stream (`streamSeason`); the viewer reads them under RLS
 * already, as on any of these match reports.
 */
async function OpponentVisualizationsBody({
  programId,
  viewerId,
  profileId,
  matchScope,
  playerName,
  firstName,
  workspaceName,
  workspaceRole,
  query,
}: BodyProps & {
  playerName: string;
  firstName: string;
  workspaceName: string;
  workspaceRole: ProgramRole;
  query: Record<string, string | string[] | undefined>;
}) {
  const [season, bandSettings, preferences, savedViews] = await Promise.all([
    getOpponentSeasonCourts(programId, viewerId, profileId),
    getBandSettings(programId),
    requestPreferences(),
    getSavedViews(programId),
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
  // Never "You": nobody reading this page is the player it is about.
  const chipLabels = seasonPlayerChipLabels(playerName, false);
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
