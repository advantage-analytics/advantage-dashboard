import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import type { WorkspaceContextValue } from "@/lib/workspace/types";
import { MatchesPageContent } from "@/components/dashboard/matches/matches-page-content";
import { MatchesTitleRow } from "@/components/dashboard/matches/matches-title-row";
import type { DisplayMatch } from "@/lib/data/matches-list-types";
import type { DraftRowData } from "@/components/dashboard/matches/draft-row";

/**
 * The Matches page's client half on fixed rows, laid out as the route lays it
 * out.
 *
 * - `m-scored` — a scored match with a video draft (`d-folded`) targeting it:
 *   the draft folds onto that row rather than listing a second one.
 * - `m-plain` — an older scored match, no draft.
 * - `d-new` — a draft that will create a match; it lists as its own row.
 *
 * `?scope=team` mounts the team table. `?job=1` gives `m-scored` a video job
 * (`analysis.jobId`), which makes `d-folded` stale: it shows nowhere.
 * `?manual=1` gives it a score-only analysis instead, which folds as usual.
 * `?queued=1` puts both matches in analysis, so none has a report yet, and
 * `?empty=1` drops them and the drafts, for the title row's subtitle.
 * `?draftsOnly=1` drops the matches and keeps two standalone drafts (`d-new`,
 * `d-other`): a workspace whose first match is still in flight.
 * `?uploaded=1` gives both an upload date, `m-plain` (played first) the later
 * one, both inside New's window; `?many=N` adds N older matches, every third
 * one scouting film, to turn pages over.
 * Everything else on the URL (`?q=`, `?lifecycle=`) reaches the page through
 * the navigation mock's `useSearchParams()`, as it would from Next.
 */

const params = new URLSearchParams(window.location.search);
const scope = params.get("scope") === "team" ? "team" : "personal";

const WORKSPACE: WorkspaceContextValue = {
  active: {
    id: scope === "team" ? "program-1" : "viewer-1",
    kind: scope,
    name: scope === "team" ? "Team" : "Personal",
    team: null,
    orgType: null,
    timeZone: "UTC",
    role: "owner",
    mark: "CG",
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
    email: "viewer@example.com",
    name: "Viewer",
    firstName: "Viewer",
    initials: "CG",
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

function match(
  id: string,
  opponent: string,
  date: string,
  winner: "player1" | "player2",
): DisplayMatch {
  return {
    id,
    canManage: true,
    tournamentName: "Fall Classic",
    date,
    matchType: "Singles",
    verificationPending: false,
    player1: { name: "Dana Brooks", id: "viewer-1", profileId: null },
    player2: { name: opponent },
    score: {
      sets: [
        { player1: 6, player2: 4 },
        { player1: 6, player2: 3 },
      ],
      winner,
    },
  };
}

const scored = match("m-scored", "Avery Stone", "2026-09-20", "player1");
if (params.get("job") === "1") {
  scored.analysis = {
    status: "queued",
    jobId: "job-1",
    providerId: "splitstep",
  };
} else if (params.get("manual") === "1") {
  scored.analysis = { status: "manual", providerId: null };
}

const plain = match("m-plain", "Riley Chen", "2026-09-10", "player2");
if (params.get("queued") === "1") {
  for (const queued of [scored, plain]) {
    queued.analysis = {
      status: "queued",
      jobId: `job-${queued.id}`,
      providerId: "splitstep",
    };
  }
}

if (params.get("uploaded") === "1") {
  for (const [uploaded, hoursAgo] of [
    [scored, 30],
    [plain, 2],
  ] as const) {
    uploaded.analysis = {
      status: "completed",
      jobId: `job-${uploaded.id}`,
      providerId: "splitstep",
      uploadedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    };
  }
}

const older = Array.from(
  { length: Number(params.get("many")) || 0 },
  (_, i) => ({
    ...match(`m-old-${i}`, `Older ${i}`, "2026-08-01", "player1"),
    ...(i % 3 === 0 ? { scouting: true as const } : {}),
  }),
);

const isEmpty = params.get("empty") === "1";
const isDraftsOnly = params.get("draftsOnly") === "1";
const MATCHES: DisplayMatch[] =
  isEmpty || isDraftsOnly ? [] : [scored, plain, ...older];

function draft(
  id: string,
  playerName: string,
  updatedAt: string,
  matchId: string | null,
  fields: Partial<DraftRowData> = {},
): DraftRowData {
  return {
    id,
    playerName,
    eventLabel: null,
    stepIndex: 2,
    stepCount: 4,
    fileName: "match.mp4",
    updatedAt,
    matchId,
    // A video draft stopped on its video check, the source picked, nothing
    // else answered unless `fields` says so.
    step: "trim",
    providerId: "splitstep",
    providerKind: "processing",
    opponentName: null,
    matchDate: null,
    courtType: null,
    score: [],
    ...fields,
  };
}

const standaloneDraft = draft(
  "d-new",
  "Jordan Park",
  "2026-09-22T10:00:00Z",
  null,
  {
    opponentName: "Sam Ortiz",
    matchDate: "2026-09-18",
    courtType: "hard",
    eventLabel: "Fall Classic · R16",
    score: [
      { player1: 6, player2: 4 },
      { player1: 3, player2: 6 },
    ],
  },
);

const DRAFTS: DraftRowData[] = isEmpty
  ? []
  : isDraftsOnly
    ? [
        standaloneDraft,
        draft("d-other", "Jordan Park", "2026-09-21T10:00:00Z", null, {
          opponentName: "Quinn Hale",
        }),
      ]
    : [
        standaloneDraft,
        draft("d-folded", "Avery Stone", "2026-09-21T10:00:00Z", "m-scored", {
          opponentName: "Avery Stone",
          matchDate: "2026-09-20",
        }),
      ];

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <WorkspaceProvider value={WORKSPACE}>
      <div className="flex w-full">
        <div className="flex min-w-0 flex-1 flex-col">
          <MatchesTitleRow
            scope={scope}
            readyMatches={MATCHES.map((m) => ({
              id: m.id,
              status: m.analysis?.status,
            }))}
          />
          <MatchesPageContent matches={MATCHES} drafts={DRAFTS} scope={scope} />
        </div>
      </div>
    </WorkspaceProvider>
  </TooltipProvider>,
);
document.documentElement.dataset.hydrated = "true";
