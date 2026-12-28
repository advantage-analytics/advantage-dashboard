import { importedAnalysis } from "@/lib/data/match-analysis";
import type { DisplayMatch } from "@/lib/data/matches-list-types";
import { formatMatchDayLong } from "@/lib/data/match-day";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/** Invented people and events, at the size of the longest real list (18 + 41). */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const OURS = [
  "Miles Carver",
  "Theo Lindqvist",
  "Rafael Ortega",
  "Jonah Whitfield",
  "Andre Vasile",
];
const THEIRS = [
  "Lucas Brandt",
  "Mateo Ferreira",
  "Oscar Nyholm",
  "Daniel Achterberg",
  "Kenji Morita",
  "Pavel Sedlak",
  "Hugo Lemaire",
  "Sam Pritchard",
  "Nikolai Drago",
  "Elias Haddad",
  "Tomas Quiroga",
  "Ben Okafor",
  "Viktor Hanley",
];
const EVENTS: [string | null, string?][] = [
  ["Harbor City Challenger", "Round of 32"],
  ["ITA Regional", "Quarterfinal"],
  [null],
  ["Lakeside Open"],
  ["ITA Regional", "Round of 16"],
  ["Winter Invitational", "Final"],
];
const SCORES: [number, number][][] = [
  [
    [6, 3],
    [6, 4],
  ],
  [
    [4, 6],
    [6, 7],
  ],
  [
    [6, 0],
    [3, 6],
    [6, 2],
  ],
  [
    [2, 6],
    [1, 6],
  ],
  [
    [7, 5],
    [6, 3],
  ],
  [
    [6, 7],
    [6, 4],
    [3, 6],
  ],
];

export function buildMatches(now: number): DisplayMatch[] {
  return Array.from({ length: 59 }, (_, i) => {
    // 18 of ours among 41 scouting films.
    const scouting = i >= 3 && (i * 18) % 59 >= 18;
    const sets = SCORES[(i * 5) % SCORES.length]!;
    const won = sets.filter(([a, b]) => a > b).length * 2 > sets.length;
    const [event, round] = EVENTS[(i * 7) % EVENTS.length]!;
    // Film goes up in bursts, in an order unrelated to the day it was played.
    const uploadedAt =
      i === 7
        ? now - 0.4 * HOUR
        : i === 21
          ? now - 2 * HOUR
          : i === 1
            ? now - 26 * HOUR
            : now - (((i * 17) % 59) * 9 + 5) * HOUR;
    const inFlight = i === 7 || i === 21;
    // SwingVision imports: no video job, so only `addedAt` dates them.
    const imported = i < 2;
    const verified = !inFlight && !imported && i % 3 === 0;
    return {
      id: `match-${i}`,
      canManage: true,
      tournamentName: event,
      round,
      date: formatMatchDayLong(
        new Date(now - (8 + i * 1.7) * DAY).toISOString(),
      ),
      matchType: "Tournament",
      courtType: "Hard",
      verification: verified
        ? { verifiedAt: new Date(uploadedAt + DAY).toISOString() }
        : null,
      verificationPending: !inFlight && !imported && i % 4 === 1,
      sourceProvider: imported ? "swing-vision" : "splitstep",
      ...(imported ? { addedAt: new Date(uploadedAt).toISOString() } : {}),
      player1: {
        name: scouting
          ? THEIRS[(i * 3 + 5) % THEIRS.length]!
          : OURS[i % OURS.length]!,
        id: `p-${i}`,
        ...(scouting ? {} : { profileId: `roster-${i % OURS.length}` }),
      },
      player2: { name: THEIRS[(i * 3) % THEIRS.length]!, id: null },
      analysis: imported
        ? importedAnalysis("swing-vision")
        : {
            status:
              i === 7 ? "uploading" : i === 21 ? "processing" : "completed",
            uploadPercent: i === 7 ? 62 : undefined,
            progressPercent: i === 7 ? 62 : undefined,
            startedAt: new Date(uploadedAt).toISOString(),
            uploadedAt: new Date(uploadedAt).toISOString(),
            updatedAt: new Date(now).toISOString(),
            completedAt: inFlight
              ? undefined
              : new Date(uploadedAt + 3 * HOUR).toISOString(),
            jobId: `job-${i}`,
            providerId: "splitstep",
          },
      score: {
        sets: sets.map(([player1, player2]) => ({
          player1,
          player2,
          player1Tiebreak: player1 === 7 && player2 === 6 ? 7 : null,
          player2Tiebreak: player2 === 7 && player1 === 6 ? 7 : null,
        })),
        winner: won ? "player1" : "player2",
      },
      ...(scouting ? { scouting: true as const } : {}),
    } as DisplayMatch;
  });
}

export const WORKSPACE = {
  active: {
    id: "design-matches-list",
    kind: "team",
    name: "Northfield University",
    team: "mens",
    orgType: null,
    timeZone: "UTC",
    role: "coach",
    mark: "N",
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
    id: "design-viewer",
    email: "coach@example.com",
    name: "Coach",
    firstName: "Coach",
    initials: "C",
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
} as unknown as WorkspaceContextValue;
