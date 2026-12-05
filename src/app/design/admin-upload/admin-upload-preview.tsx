"use client";

import type { ReactNode } from "react";
import { AdminUploadActions } from "@/components/admin/uploads/admin-upload-actions";
import { ResumeUpload } from "@/components/admin/uploads/resume-upload";
import { AnalysisSteps } from "@/components/dashboard/matches/match-detail/analysis-steps-column";
import { UploadMatchSuccess } from "@/components/dashboard/matches/new-match-wizard/UploadMatchSuccess";
import { FileStepContent } from "@/components/dashboard/matches/new-match-wizard/FileStepContent";
import { WizardShell } from "@/components/dashboard/matches/new-match-wizard/WizardShell";
import {
  DEFAULT_FORM_DATA,
  STEP_CONFIG_PROCESSING,
} from "@/components/dashboard/matches/new-match-wizard/types";
import type {
  CreatedMatch,
  UploadState,
} from "@/components/dashboard/matches/new-match-wizard/upload-progress";
import { splitStepStrategy } from "@/lib/services/upload/providers/splitstep";
import type { MatchAnalysis } from "@/lib/data/match-analysis";

const noop = () => {};
const ID = "00000000-0000-4000-8000-000000000001";
const NOW = Date.UTC(2026, 10, 30, 20, 0);
const SETS = [
  { player1: 3, player2: 6 },
  { player1: 6, player2: 3 },
  { player1: 6, player2: 3 },
];
const MATCH: CreatedMatch = {
  matchId: ID,
  playerName: "Maya Chen",
  opponentName: "Sofia Alvarez",
  sets: SETS,
  won: true,
  follows: "video",
};
const LINE = {
  player: MATCH.playerName,
  opponent: MATCH.opponentName,
  won: true,
  sets: SETS,
};

const upload = (
  phase: UploadState["phase"],
  extra: Partial<UploadState> = {},
): UploadState => ({
  matchId: ID,
  jobId: ID,
  phase,
  progress: {
    stage: "uploading",
    pct: 0.3,
    bytesUploaded: 16_777_216,
    bytesTotal: 6_100_000_000,
    speed: 500_000,
    etaSeconds: 12_100,
  },
  ...extra,
});

function Success({ state, admin }: { state: UploadState; admin: boolean }) {
  return (
    <UploadMatchSuccess
      match={MATCH}
      upload={state}
      removedError={null}
      onUploadAnother={noop}
      onResubmitted={noop}
      exitHref="/dashboard/matches"
      preset={null}
      {...(admin
        ? {
            matchHref: `/admin/matches/${ID}`,
            doneLink: { href: "/admin/matches", label: "Back to matches" },
            reuploadHref: `/admin/uploads/${ID}/resume`,
            uploadAnotherHref: "/admin/uploads/new",
          }
        : {})}
    />
  );
}

/** The card a team's console upload ended on until this screen replaced it. */
function FormerCard({ text }: { text: string }) {
  return (
    <div className="mx-auto max-w-[640px] px-6 py-10">
      <h1 className="text-display">Video submission</h1>
      <p className="mt-6">{text}</p>
      <span className="mt-6 inline-block text-[var(--blue)]">
        Return to uploads
      </span>
    </div>
  );
}

function Steps({
  analysis,
  mode,
}: {
  analysis: MatchAnalysis;
  mode: "user" | "former" | "admin";
}) {
  return (
    <AnalysisSteps
      analysis={analysis}
      matchId={ID}
      match={LINE}
      snapshotAt={NOW}
      canAct={mode === "user"}
      {...(mode === "admin"
        ? {
            ownsUpload: true,
            uploadActions: (
              <AdminUploadActions
                matchId={ID}
                recovery={{
                  operationId: ID,
                  itemId: ID,
                  startSeconds: 14,
                  endSeconds: 8834,
                  player1Name: MATCH.playerName,
                  initialTopPlayerIsPlayer1: false,
                  createsMatch: true,
                  retryRefusal: null,
                }}
              />
            ),
          }
        : {})}
    />
  );
}

const PAUSED: MatchAnalysis = {
  providerId: "splitstep",
  status: "uploading",
  uploadPercent: 0,
  jobId: ID,
  updatedAt: new Date(NOW - 40 * 60_000).toISOString(),
};
const STOPPED: MatchAnalysis = {
  providerId: "splitstep",
  status: "failed",
  jobId: ID,
  recovery: "upload_again",
};

const FILE = (
  <WizardShell
    stepIndex={1}
    stepCount={4}
    title={STEP_CONFIG_PROCESSING.file?.title}
    description={STEP_CONFIG_PROCESSING.file?.description}
    contentClassName="mt-[52px]"
    cancelHref="/dashboard/matches"
    continueLabel="Continue"
    onContinue={noop}
    continueDisabled
  >
    <FileStepContent
      kind="processing"
      selectedProvider="splitstep"
      subjectFirstName="Maya"
      uploadedFile={null}
      probe={null}
      warnings={[]}
      busy={false}
      error={null}
      parsingState={{
        isParsing: false,
        parseError: null,
        parseWarnings: [],
        parseSuccess: false,
      }}
      formData={DEFAULT_FORM_DATA}
      acceptString={splitStepStrategy.getAcceptString()}
      isOver={false}
      onDragOver={noop}
      onDragLeave={noop}
      onDrop={noop}
      onFileChange={noop}
      onRemove={noop}
    />
  </WizardShell>
);

function phaseRow(
  id: string,
  label: string,
  state: UploadState,
  former: string,
) {
  return {
    id,
    label,
    user: <Success state={state} admin={false} />,
    former: <FormerCard text={former} />,
    admin: <Success state={state} admin />,
  };
}

const ROWS: readonly {
  id: string;
  label: string;
  user: ReactNode;
  former: ReactNode;
  admin: ReactNode;
}[] = [
  phaseRow(
    "uploading",
    "After submit, uploading",
    upload("uploading", { cancel: noop }),
    "The reserved video is uploading. Keep this page open.",
  ),
  phaseRow(
    "sent",
    "Sent for analysis",
    upload("submitted"),
    "Video submitted. Analysis is pending.",
  ),
  phaseRow(
    "failed",
    "The transfer failed",
    upload("failed", { error: "The connection dropped." }),
    "The connection dropped.",
  ),
  phaseRow(
    "unsent",
    "Uploaded, but not sent",
    upload("submit_failed"),
    "Administrator review is required before another attempt.",
  ),
  {
    id: "paused",
    label: "Match page, upload paused",
    user: <Steps analysis={PAUSED} mode="user" />,
    former: <Steps analysis={PAUSED} mode="former" />,
    admin: <Steps analysis={PAUSED} mode="admin" />,
  },
  {
    id: "stopped",
    label: "Match page, upload stopped",
    user: <Steps analysis={STOPPED} mode="user" />,
    former: <Steps analysis={STOPPED} mode="former" />,
    admin: <Steps analysis={STOPPED} mode="admin" />,
  },
  {
    id: "again",
    label: "Uploading the video again",
    user: FILE,
    former: (
      <p className="p-10 text-[13px] text-[var(--ink-600)]">
        No screen: the match had to be deleted and entered again.
      </p>
    ),
    admin: (
      <ResumeUpload
        matchId={ID}
        player={MATCH.playerName}
        opponent={MATCH.opponentName}
        sets={SETS}
        player1Name={MATCH.playerName}
        initialTopPlayerIsPlayer1={false}
        startSeconds={14}
        endSeconds={8834}
      />
    ),
  },
];

export function AdminUploadPreview() {
  return (
    // Its own scroll box: the app hides the page's sideways overflow.
    <main className="h-dvh overflow-auto bg-[var(--surface-page)]">
      <div className="min-w-[1560px] px-10 py-10">
        <h1 className="text-[16px] font-medium text-[var(--ink-900)]">
          Uploading a match video: user and admin
        </h1>
        <div className="mt-8 flex flex-col gap-10">
          {ROWS.map((row) => (
            <section
              key={row.id}
              data-state={row.id}
              className="flex flex-col gap-3"
            >
              <h2 className="text-[13px] font-medium text-[var(--ink-900)]">
                {row.label}
              </h2>
              <div className="grid grid-cols-3 gap-5">
                {(
                  [
                    ["User", row.user],
                    ["Admin, before", row.former],
                    ["Admin, now", row.admin],
                  ] as const
                ).map(([name, screen]) => (
                  <div key={name} className="flex min-w-0 flex-col gap-2">
                    <span className="text-[12px] text-[var(--ink-600)]">
                      {name}
                    </span>
                    <div className="flex-1 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] [&>div]:!pt-10 [&>section]:!pt-10">
                      {screen}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
