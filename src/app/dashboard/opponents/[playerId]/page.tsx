import { cache, Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { uploadEligibility } from "@/lib/workspace/upload-eligibility";
import { loginRedirectPath } from "@/lib/auth/request-path";
import {
  getScoutedMatchSides,
  getScoutedPlayer,
  getScoutedSeason,
  getScoutedSeasonCourts,
  scoutedOpponentCount,
} from "@/lib/data/scouted-player-server";
import {
  buildSeasonCards,
  buildSeasonLightbox,
  buildSeasonViewCards,
  parseSeasonVizState,
} from "@/lib/data/player-season-viz";
import { seasonErrorSplitJudged } from "@/lib/data/player-season";
import { getBandSettings } from "@/lib/data/viz-bands-server";
import { streamSeason } from "@/lib/data/season-viz-stream";
import { getPreferences } from "@/lib/data/preferences-server";
import { SCOUTING_UPLOAD_HREF } from "@/lib/matches/new-match-visit";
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
import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import { ProfileHeaderSlot } from "@/components/dashboard/team/player-profile/profile-header-slot";
import { ScoutedProfileRail } from "@/components/dashboard/team/player-profile/profile-rail";
import { ScoutedProfileActions } from "@/components/dashboard/team/player-profile/scouted-profile-actions";
import {
  ProfileTitle,
  ProfileViewWhen,
} from "@/components/dashboard/team/player-profile/profile-frame";
import { ProfileBodySlot } from "@/components/dashboard/team/player-profile/profile-body-deferred";
import { ProfileStatisticsView } from "@/components/dashboard/team/player-profile/profile-statistics-view";
import {
  PROFILE_VIEW_PARAM,
  parseProfileView,
} from "@/components/dashboard/team/player-profile/profile-view";
import { ProfileVisualizationsView } from "@/components/dashboard/team/player-profile/profile-visualizations-view";
import {
  AnalyzedCountPending,
  ProfileStatisticsPanePending,
  ProfileVisualizationsPanePending,
} from "@/components/dashboard/loading/player-profile-pending";
import { WidgetBoundary } from "@/components/dashboard/loading/widget-boundary";
import { ScoutingBadge } from "@/components/ui/scouting-badge";

/** `getPreferences` once per request. */
const requestPreferences = cache(getPreferences);

/** The trail's first crumb: a scouted player is reached from Opponents. */
const OPPONENTS_ROOT = { href: "/dashboard/opponents", label: "Opponents" };

/** A scouted player is in no squad, so the header has no walk to offer. */
const NO_PLAYERS: never[] = [];

/**
 * A scouted player's profile (plan step F2, design frame 2d): the roster
 * profile's frame — `ProfileHeaderSlot`, the rail, `ProfileTitle`, the two
 * tab bodies in their `ProfileBodySlot`s — about a player who is somebody
 * else's, folded from scouting film alone.
 *
 * ── Who may open it ─────────────────────────────────────────────────────────
 * The team's own `scouted_players` row is read only through
 * `scouted_player()` (`scouted-player-server.ts`), which answers owner, coach
 * or staff of the program that scouted the player. No row is `notFound()`. That is what a player on the
 * same program gets, and an id that names nobody, and a stranger; the page
 * does not say which. A row owned by another team the viewer is on staff at
 * is `notFound()` too (`scoutedPlayerIn`): the page is the active workspace's. The matches behind the figures are then read as the
 * viewer under RLS, for the active program.
 *
 * ── What differs from the roster profile ────────────────────────────────────
 * The data source and four pieces of chrome: the trail reads `Opponents ›
 * name` with no switcher, the title carries `ScoutingBadge`, the rail's facts
 * are the school, a dash for Record and a dated Lineup, and its foot is
 * "Upload scouting film". There is no Ask, Edit player or insight card: each
 * resolves a roster id, which a scouted player does not have. The title row's
 * ⋯ holds one row instead, Edit lineup (`ScoutedProfileActions`).
 *
 * One body per request, as on the roster profile (its `page.tsx` has the
 * whole argument): the Statistics body on the default URL, the Visualizations
 * body on `?tab=visualizations`, and each reads its own season loader so the
 * points are read once.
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
  // The active program's player or nobody's, as the page decides it: a name
  // in the tab title is the same disclosure as the page.
  const player = await getScoutedPlayer(workspace.active.id, playerId).catch(
    () => null,
  );
  return { title: player?.name ?? "Opponent" };
}

export default async function ScoutedPlayerPage({
  params,
  searchParams,
}: {
  params: Promise<{ playerId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ playerId }, query] = await Promise.all([params, searchParams]);

  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard"));

  // Scouting is a team product: a personal workspace has no scouting film
  // and no program to read it for.
  const { active } = workspace;
  if (active.kind !== "team") redirect("/dashboard");

  // The body's reads start now, beside the page's own, as on the roster
  // profile: each is `cache()`d, and `.catch` only marks the early promise
  // handled (the body still sees, and throws, any failure).
  for (const early of parseProfileView(query[PROFILE_VIEW_PARAM]) ===
  "visualizations"
    ? [
        getScoutedSeasonCourts(active.id, playerId),
        getBandSettings(active.id),
        requestPreferences(),
      ]
    : [getScoutedSeason(active.id, playerId)])
    early.catch(() => {});

  const [player, sides] = await Promise.all([
    getScoutedPlayer(active.id, playerId),
    getScoutedMatchSides(active.id, playerId),
  ]);

  // No row from `scouted_player()`, or a row another of the viewer's teams
  // owns (`scoutedPlayerIn`): nobody this workspace may see. The id comes
  // from a URL, so it is untrusted, and a 404 is the honest answer.
  if (!player) notFound();

  const matchesCount = sides.length;
  const opponentsCount = scoutedOpponentCount(sides);

  // The wizard's own question, asked for a scouting subject: absent rather
  // than disabled, so this never opens a door the next page closes.
  const canUploadScouting = uploadEligibility({
    workspace: active,
    viewerId: workspace.viewer.id,
    athlete: { kind: "scouting" },
    roster: null,
  }).ok;

  const courtsOnly =
    parseProfileView(query[PROFILE_VIEW_PARAM]) === "visualizations";

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <ProfileHeaderSlot
        name={player.name}
        playerId={player.playerId}
        players={NO_PLAYERS}
        root={OPPONENTS_ROOT}
      />

      <MatchReportFrame>
        <ScoutedProfileRail
          player={player}
          matchesCount={matchesCount}
          opponentsCount={opponentsCount}
          uploadHref={canUploadScouting ? SCOUTING_UPLOAD_HREF : null}
        />

        <MatchReportPane>
          <MatchReportTitleRow>
            <div className="min-w-0">
              <ProfileTitle badge={<ScoutingBadge />} />
              {/* `.text-micro` is unlayered and paints ink-500, so the
                  report facts line's ink-700 goes inline. */}
              <p
                className="text-micro tabular mt-[9px] flex min-h-[18px] items-center gap-1"
                style={{ color: "var(--ink-700)" }}
              >
                <span>
                  {matchesCount} scouting{" "}
                  {matchesCount === 1 ? "match" : "matches"}
                </span>
                <Suspense fallback={<AnalyzedCountPending />}>
                  <AnalyzedCount
                    programId={active.id}
                    playerId={player.playerId}
                    courtsOnly={courtsOnly}
                  />
                </Suspense>
              </p>
            </div>
            {/* ⋯ → Edit lineup, for staff. The component draws nothing when
                `canSetLineup` is false, and the slot then closes up. */}
            <MatchReportTitleActions>
              <ScoutedProfileActions
                playerId={player.playerId}
                playerName={player.name}
                lineupSpot={player.lineupSpot}
                canSetLineup={player.canSetLineup}
              />
            </MatchReportTitleActions>
          </MatchReportTitleRow>

          <WidgetBoundary label="Statistics">
            <ProfileBodySlot
              view="statistics"
              scope={active.id}
              insight={false}
              body={
                courtsOnly ? null : (
                  <Suspense
                    fallback={
                      <ProfileViewWhen view="statistics">
                        <ProfileStatisticsPanePending insight={false} />
                      </ProfileViewWhen>
                    }
                  >
                    <ScoutedStatisticsBody
                      programId={active.id}
                      playerId={player.playerId}
                      playerName={player.name}
                      firstName={player.firstName}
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
                    <ScoutedVisualizationsBody
                      programId={active.id}
                      playerId={player.playerId}
                      playerName={player.name}
                      firstName={player.firstName}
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

/**
 * The facts line's "· N analyzed", once the season has landed. A failed read
 * is the body's to report; here it drops the clause rather than print a count
 * nobody measured. Reads the loader this request's body reads.
 */
async function AnalyzedCount({
  programId,
  playerId,
  courtsOnly,
}: {
  programId: string;
  playerId: string;
  courtsOnly: boolean;
}) {
  const season = await (
    courtsOnly
      ? getScoutedSeasonCourts(programId, playerId)
      : getScoutedSeason(programId, playerId)
  ).catch(() => null);
  if (!season) return null;
  return (
    <>
      <span>· {season.analyzed} analyzed</span>
      {season.verified > 0 ? (
        <span className="inline-flex items-center gap-1">
          · <VerifiedMark />
          {season.verified} verified
        </span>
      ) : null}
    </>
  );
}

/**
 * The Statistics tab's body: the scouting season, folded from the player's
 * seat in each match, in the roster profile's own view. `insight={false}`:
 * the insight route resolves a roster id, which a scouted player has none of.
 */
async function ScoutedStatisticsBody({
  programId,
  playerId,
  playerName,
  firstName,
}: {
  programId: string;
  playerId: string;
  playerName: string;
  firstName: string;
}) {
  const season = await getScoutedSeason(programId, playerId);
  return (
    <ProfileViewWhen view="statistics">
      <ProfileStatisticsView
        playerId={playerId}
        playerName={playerName}
        firstName={firstName}
        analyzed={season.analyzed}
        groups={season.groups}
        tallies={season.tallies}
        evidence={null}
        insightSignature=""
        insight={false}
      />
    </ProfileViewWhen>
  );
}

/**
 * The Visualizations tab's body: the same wall and lightbox as the roster
 * profile's, computed here from the scouting season's points. No saved
 * views: a view is saved against a roster player's season, and this is not
 * one. The points follow in the stream (`streamSeason`).
 */
async function ScoutedVisualizationsBody({
  programId,
  playerId,
  playerName,
  firstName,
  query,
}: {
  programId: string;
  playerId: string;
  playerName: string;
  firstName: string;
  query: Record<string, string | string[] | undefined>;
}) {
  const [season, bandSettings, preferences] = await Promise.all([
    getScoutedSeasonCourts(programId, playerId),
    getBandSettings(programId),
    requestPreferences(),
  ]);
  const bands = { bands: bandSettings, unit: preferences.unit };
  const errorSplitJudged = seasonErrorSplitJudged(season.perMatch);
  const state = parseSeasonVizState(query, errorSplitJudged);
  const side = state.filters.player;
  // Never "You": nobody reading this page is the player it is about.
  const chipLabels = seasonPlayerChipLabels(playerName, false);
  // The season's points, streamed behind the page (the roster profile's
  // `ProfileVisualizationsBody` has the reasoning).
  const seasonPoints =
    season.perMatch.length > 0 ? streamSeason(season.perMatch) : undefined;
  return (
    <ProfileViewWhen view="visualizations">
      <ProfileVisualizationsView
        playerName={playerName}
        firstName={firstName}
        chipLabels={chipLabels}
        analyzed={season.analyzed}
        side={side}
        cards={buildSeasonCards(season.perMatch, side, bands)}
        savedCards={buildSeasonViewCards(season.perMatch, [], bands)}
        lightbox={buildSeasonLightbox(
          season.perMatch,
          state,
          bands,
          { you: playerName, opponent: "Opponents" },
          [],
          chipLabels,
        )}
        errorSplitJudged={errorSplitJudged}
        seasonPoints={seasonPoints}
        bands={bands}
      />
    </ProfileViewWhen>
  );
}
