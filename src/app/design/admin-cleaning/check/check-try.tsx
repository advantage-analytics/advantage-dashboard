"use client";

import { useState } from "react";
import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { CleanRequestProvider } from "@/components/dashboard/matches/match-detail/film/clean/clean-request-context";
import { placementLabel } from "@/components/admin/labels/label-format";
import { FilmTab } from "@/components/dashboard/matches/match-detail/film/film-tab";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { MatchVideo } from "@/lib/data/match-video-server";
import type { Match } from "@/lib/data/types";
import type { WorkspaceContextValue } from "@/lib/workspace/types";
import { FILM_URL } from "../console/film";
import { FULL_NAMES, NET_HEIGHT, fixtureGame } from "../fixture";

export const MATCH: Match = {
  id: "check-try",
  tournamentName: "Made-up match",
  date: "2026-12-20",
  matchType: "Singles",
  round: "R1",
  player1: { name: FULL_NAMES.p1, school: "Riverside" },
  player2: { name: FULL_NAMES.p2, school: "Northgate" },
  score: {
    sets: [{ player1: 6, player2: 4 }],
    winner: "player1",
    finalScore: "6-4",
  },
  won: true,
  isUserPlayer1: true,
  verificationPending: false,
  adScoring: true,
};

export const VIDEO: MatchVideo = {
  url: FILM_URL,
  expiresAt: "2099-01-01T00:00:00Z",
  startTimeSeconds: 605,
  source: "upload",
  attachment: null,
};

export const WORKSPACE: WorkspaceContextValue = {
  active: {
    id: "viewer-1",
    kind: "personal",
    name: "Personal",
    team: null,
    orgType: null,
    timeZone: "UTC",
    role: "owner",
    mark: "MO",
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
    email: "player@example.com",
    name: FULL_NAMES.p1,
    firstName: "Maya",
    initials: "MO",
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

const STROKES: Record<string, string> = {
  first_serve: "First Serve",
  second_serve: "Second Serve",
  forehand: "Forehand",
  backhand: "Backhand",
};
const SCORES = ["0-0", "15-0", "30-0", "30-15", "40-15", "40-15"];

/** The made-up game as a match's stored points, which Check match reads. */
const GAME = fixtureGame();
export const POINTS: MatchPoint[] = GAME.map((p, i) => {
  const shots: MatchShot[] = p.shots.map((s, n) => ({
    id: s.id,
    shotNumber: n + 1,
    isPlayer1: s.hitter === "p1",
    shotType: STROKES[s.stroke ?? ""] ?? null,
    spinType: null,
    zone: placementLabel(s),
    result: s.result === "in" ? "In" : s.result === "net" ? "Net" : "Out",
    videoTime: s.videoTime,
    bounceVideoTime: null,
    contactX: s.contactX,
    contactY: s.contactY,
    landingX: s.landingX,
    landingY: s.landingY,
  }));
  const last = shots[shots.length - 1];
  const ending =
    p.ending === "ace"
      ? "Ace"
      : `${last.shotType} ${p.ending === "winner" ? "Winner" : "Unforced Error"}`;
  return {
    id: p.id,
    pointNumber: i + 1,
    setNumber: 1,
    gameNumber: 1,
    setScore: "0-0",
    gameScore: "0-0",
    gameScoreRaw: "0-0",
    pointScore: SCORES[i],
    pointScoreRaw: SCORES[i],
    resultType: ending,
    eventType: ending,
    description: "Rally",
    player: p.winner === "p1" ? "player1" : "player2",
    wonByPlayer1: p.winner === "p1",
    serverIsPlayer1: p.server === "p1",
    isBreakPoint: false,
    isSetPoint: false,
    isMatchPoint: false,
    rallyLength: shots.length,
    duration: (shots.length - 1) * 1.4 + 1,
    videoTime: shots[0].videoTime,
    saved: false,
    savedBy: [],
    shots,
    firstShotType: shots[0].shotType,
    lastShotType: last.shotType,
  };
});

/**
 * What the analysis measured: a rally's last ball it called out though the
 * point says in, so "Last ball out?" is asked, and how high each lone serve
 * crossed the net.
 */
export const loadCalls = async () => ({
  calls: Object.fromEntries(
    GAME.filter(
      (p) => p.shots.length > 2 && p.shots.at(-1)?.result === "in",
    ).map((p) => [p.shots.at(-1)!.id, "out" as const]),
  ),
  netHeights: Object.fromEntries(
    GAME.filter((p) => p.id in NET_HEIGHT).map((p) => [
      p.shots[0].id,
      NET_HEIGHT[p.id],
    ]),
  ),
});

export function CheckTry() {
  const [requested, setRequested] = useState(true);
  return (
    <WorkspaceProvider value={WORKSPACE}>
      <MatchDataProvider match={MATCH} statsResult={null} points={POINTS}>
        <CleanRequestProvider
          canClean
          loadCompare={null}
          loadCalls={loadCalls}
          save={null}
          undoSave={null}
          recordMinute={null}
          requested={requested}
          onClear={() => setRequested(false)}
          reportLeft={() => {}}
        >
          <main className="mx-auto max-w-[1280px] px-6 py-8">
            <button
              type="button"
              onClick={() => setRequested(true)}
              className="mb-4 text-[13px] text-[var(--blue)] outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)]"
            >
              Open Check match
            </button>
            <FilmTab video={VIDEO} unit="ft" />
          </main>
        </CleanRequestProvider>
      </MatchDataProvider>
    </WorkspaceProvider>
  );
}
