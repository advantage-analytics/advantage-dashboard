"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";

import { ActivityTray } from "@/components/dashboard/activity/activity-tray";
import { Header } from "@/app/dashboard/header";
import { LogoutProvider } from "@/components/dashboard/logout-dialog";
import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmTab } from "@/components/dashboard/matches/match-detail/film/film-tab";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportRail,
} from "@/components/dashboard/matches/match-detail/match-report";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import { MatchReportTitle } from "@/components/dashboard/matches/match-detail/report-title-row";
import { MatchReportViewSwitcher } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { PlaylistNotesProvider } from "@/components/dashboard/matches/playlist-notes-context";
import { MatchNewsProvider } from "@/components/dashboard/matches/match-news-context";
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import { FeatureTours } from "@/components/dashboard/onboarding/feature-tours";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { NO_NEWS, parseMatchNews } from "@/lib/data/match-news";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";

import {
  loadCalls,
  MATCH,
  POINTS,
  VIDEO,
  WORKSPACE,
} from "../admin-cleaning/check/check-try";

const PLAYLISTS: MatchPlaylist[] = [
  {
    id: "break-points",
    matchId: MATCH.id,
    name: "Break points",
    note: null,
    visibleToPlayers: false,
    createdBy: "viewer-1",
    createdAt: "2026-12-20T10:00:00Z",
    updatedAt: "2026-12-20T10:00:00Z",
    pointIds: POINTS.slice(0, 3).map((point) => point.id),
  },
];

const fromCoach = {
  match_id: MATCH.id,
  at: "2026-12-24T18:00:00Z",
  read: false,
  for_me: true,
  seat_two: false,
  player1_name: MATCH.player1.name,
  player2_name: MATCH.player2.name,
  actor_id: "coach-1",
  actor_name: "Dana Reid",
  actor_avatar_path: null,
};
const NEWS = parseMatchNews(
  {
    playlists: [
      {
        ...fromCoach,
        id: "break-points",
        name: "Break points",
        point_count: 3,
      },
    ],
    notes: [
      {
        ...fromCoach,
        id: "note-1",
        point_id: POINTS[1].id,
        body: "Step in on the second serve here.",
        replied: false,
        playlist_ids: [],
      },
    ],
  },
  (path) => path,
);

export function WhatsNewTry() {
  const params = useSearchParams();
  // `?as=coach` or `?as=player`: on a team. Without it, a personal match.
  const as = params.get("as");
  const role: "coach" | "player" | null =
    as === "coach" || as === "player" ? as : null;
  const coach = role === "coach";
  // `?idea=<words>`: the match's main idea, on All points' cover.
  const [mainIdea] = useState(() => {
    const body = params.get("idea");
    return body ? { body, writtenBy: "dana" } : null;
  });
  // `?news=1`: a playlist and a note nobody has opened yet.
  const [news] = useState(() => (params.get("news") ? NEWS : NO_NEWS));
  const workspace = role
    ? {
        ...WORKSPACE,
        active: {
          ...WORKSPACE.active,
          kind: "team" as const,
          name: "Riverside",
          role,
        },
      }
    : WORKSPACE;
  return (
    <WorkspaceProvider value={workspace}>
      <LogoutProvider>
        <MatchDataProvider match={MATCH} statsResult={null} points={POINTS}>
          <MatchPlaylistsProvider
            matchId={MATCH.id}
            playlists={PLAYLISTS}
            mainIdea={mainIdea}
          >
            <PlaylistNotesProvider matchId={MATCH.id}>
              <MatchNewsProvider news={news}>
                <MatchFiltersProvider bands={DEFAULT_BANDS}>
                  <MatchReportProvider
                    matchId={MATCH.id}
                    summary={null}
                    isDerived
                    statsPublished={false}
                    hasPlayableVideo
                    savedViews={[]}
                    workspaceRole={workspace.active.role}
                    workspaceKind={workspace.active.kind}
                    workspaceName={workspace.active.name}
                    bandSettings={DEFAULT_BANDS}
                    canEditBands
                    canClean={role === null}
                    loadVendorCalls={loadCalls}
                    unit="ft"
                    defaultView="film"
                    recordView={false}
                  >
                    <div className="flex h-screen flex-col bg-white">
                      <Header
                        activitySlot={
                          <ActivityTray
                            feed={{ items: [] }}
                            invites={[]}
                            approvedInviteIds={[]}
                            elsewhere={[]}
                            joins={[]}
                            news={news}
                          />
                        }
                      />
                      <div className="flex min-h-0 flex-1 flex-col">
                        <MatchReportFrame>
                          <MatchReportRail>
                            <MatchReportScoreboard />
                            <MatchReportViewSwitcher
                              playerViews={
                                coach
                                  ? {
                                      kind: "staff",
                                      matchId: MATCH.id,
                                      teamShows: true,
                                      overrides: {
                                        statistics: null,
                                        visualizations: null,
                                      },
                                      onChange: async () =>
                                        ({ ok: true }) as never,
                                    }
                                  : undefined
                              }
                            />
                          </MatchReportRail>
                          <MatchReportPane>
                            <MatchReportTitle />
                            <FilmTab video={VIDEO} unit="ft" />
                          </MatchReportPane>
                        </MatchReportFrame>
                      </div>
                    </div>
                    <FeatureTours
                      viewerId="viewer-1"
                      team={coach}
                      hintDue
                      checkDue={role === null}
                    />
                  </MatchReportProvider>
                </MatchFiltersProvider>
              </MatchNewsProvider>
            </PlaylistNotesProvider>
          </MatchPlaylistsProvider>
        </MatchDataProvider>
      </LogoutProvider>
    </WorkspaceProvider>
  );
}
