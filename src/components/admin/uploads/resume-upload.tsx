"use client";

import { useRef, useState } from "react";
import { Info, VideoOff } from "lucide-react";
import { VideoStill } from "@/components/dashboard/matches/new-match-wizard/CheckedFileRow";
import { courtEndQuestion } from "@/components/dashboard/matches/new-match-wizard/court-end-question";
import { NoticeText } from "@/components/dashboard/matches/new-match-wizard/NoticeText";
import {
  errorStripCls,
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { Question } from "@/components/dashboard/matches/new-match-wizard/TrimStepContent";
import { FileStepContent } from "@/components/dashboard/matches/new-match-wizard/FileStepContent";
import { firstNameOf } from "@/components/dashboard/matches/new-match-wizard/style-save-offer";
import { UploadMatchSuccess } from "@/components/dashboard/matches/new-match-wizard/UploadMatchSuccess";
import { WizardShell } from "@/components/dashboard/matches/new-match-wizard/WizardShell";
import {
  DEFAULT_FORM_DATA,
  STEP_CONFIG_PROCESSING,
  type ParsingState,
  type UploadedFile,
} from "@/components/dashboard/matches/new-match-wizard/types";
import {
  announceUploadFailure,
  applyVideoUploadEvent,
  type UploadState,
} from "@/components/dashboard/matches/new-match-wizard/upload-progress";
import {
  formatFileSize,
  formatTimecode,
} from "@/components/dashboard/matches/new-match-wizard/utils";
import {
  adminResumeUploadHref,
  coversStoredWindow,
} from "@/lib/admin/uploads/recovery";
import { uploadAndSubmitVideo } from "@/lib/services/splitstep/submit-match-video";
import { splitStepStrategy } from "@/lib/services/upload/providers/splitstep";
import type { ValidationResult } from "@/lib/services/upload/types";
import { createClient } from "@/lib/supabase/client";
import { setsResult, type ScoreLineSet } from "@/lib/ui/score-format";

const NONE: string[] = [];
const STARTS_NOTE = (
  <div className={noteStripCls}>
    <Info className={noteIconCls} strokeWidth={1.5} aria-hidden="true" />
    <NoticeText>
      Nothing is uploading yet. It starts when you press Upload video.
    </NoticeText>
  </div>
);
const NOT_PARSING: ParsingState = {
  isParsing: false,
  parseError: null,
  parseWarnings: [],
  parseSuccess: false,
};

/**
 * "Upload the video again" for a console match whose upload stopped, on the
 * wizard's own file step, then its success screen while it runs.
 *
 * The match, the trim and the camera answers are already saved, and they
 * describe one recording: the stored window is in its seconds, and the
 * court-end answer is about that window's first frame. Another file would put
 * every statistic on the wrong player with nothing looking broken
 * (`docs/ui-revamp-guardrails.md` §4), so the end is asked again over the
 * picked file's own frame, and only the saved answer lets it upload.
 */
export function ResumeUpload({
  matchId,
  player,
  opponent,
  sets,
  player1Name,
  initialTopPlayerIsPlayer1,
  startSeconds,
  endSeconds,
}: {
  matchId: string;
  player: string;
  opponent: string;
  sets: ScoreLineSet[];
  /** Whom the stored court-end answer is about: player 1, not "you". */
  player1Name: string;
  initialTopPlayerIsPlayer1: boolean;
  startSeconds: number;
  endSeconds: number;
}) {
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [topPlayer, setTopPlayer] = useState<boolean>();
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [running, setRunning] = useState(false);
  const [uploads, setUploads] = useState<Map<string, UploadState>>(
    () => new Map(),
  );
  // Only the newest pick may answer: a slow check must not replace it.
  const pickId = useRef(0);

  function remove() {
    pickId.current++;
    setFile(null);
    setTopPlayer(undefined);
    setResult(null);
    setError(null);
    setChecking(false);
  }

  const courtEnd = courtEndQuestion({
    subjectFirstName: firstNameOf(player1Name) || "Player 1",
  });

  async function pick(picked: File | null) {
    if (!picked) return;
    remove();
    const id = pickId.current;
    setChecking(true);
    try {
      const checked = await splitStepStrategy.validateFile(picked);
      if (id !== pickId.current) return;
      if (!checked.success) {
        setError(checked.error || "This video can't be analyzed.");
        return;
      }
      const duration = checked.details?.video?.durationSeconds;
      // Never past an unknown length: it is half of what says this is the same
      // recording.
      if (duration === undefined) {
        setError(
          "We couldn't read how long this video is. Pick the original recording.",
        );
        return;
      }
      if (!coversStoredWindow(duration, endSeconds)) {
        setError(
          `This video is ${formatTimecode(duration)} long, and the saved trim ends at ${formatTimecode(endSeconds)}. Pick the original recording.`,
        );
        return;
      }
      setResult(checked);
      setFile({
        name: picked.name,
        size: formatFileSize(picked.size),
        status: "ready",
        file: picked,
        type: picked.type,
      });
    } catch {
      if (id === pickId.current)
        setError(
          "We couldn't open this video. It may be damaged or still downloading. Download it again and add the new copy.",
        );
    } finally {
      if (id === pickId.current) setChecking(false);
    }
  }

  async function startUpload() {
    const video = file?.file;
    if (!video || starting || topPlayer !== initialTopPlayerIsPlayer1) return;
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/uploads/video/restart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchId }),
      });
      const job = await response.json().catch(() => null);
      if (!response.ok || !job?.ok) {
        setError(
          job?.message ?? "Couldn’t start this upload again. Try again.",
        );
        return;
      }
      setRunning(true);
      void uploadAndSubmitVideo({
        supabase: createClient(),
        jobId: job.jobId,
        matchId,
        file: video,
        trim: { startSeconds: job.startSeconds, endSeconds: job.endSeconds },
        answers: {
          initialTopPlayerIsPlayer1: job.initialTopPlayerIsPlayer1,
          adScoring: job.adScoring,
          fixedCamera: job.fixedCamera,
        },
        onEvent: (event) =>
          setUploads((prev) => applyVideoUploadEvent(prev, event)),
        onTransferFailed: announceUploadFailure(matchId),
      });
    } catch {
      setError("Couldn’t reach the server. Check your connection.");
    } finally {
      setStarting(false);
    }
  }

  if (running)
    return (
      <UploadMatchSuccess
        match={{
          matchId,
          playerName: player,
          opponentName: opponent,
          sets,
          won: setsResult(sets),
          follows: "video",
        }}
        upload={uploads.get(matchId) ?? null}
        removedError={null}
        exitHref="/admin/matches"
        preset={null}
        matchHref={`/admin/matches/${matchId}`}
        doneLink={{ href: "/admin/matches", label: "Back to matches" }}
        reuploadHref={adminResumeUploadHref(matchId)}
        uploadAnotherHref="/admin/uploads/new"
        onUploadAnother={() => {}}
        onResubmitted={() =>
          setUploads((prev) =>
            applyVideoUploadEvent(prev, { matchId, kind: "submitted" }),
          )
        }
      />
    );

  return (
    <WizardShell
      stepIndex={0}
      stepCount={1}
      title={STEP_CONFIG_PROCESSING.file?.title ?? "The file."}
      description={`Pick the same recording of ${player} vs ${opponent}. The rest is saved, and it's cut to the saved trim, ${formatTimecode(startSeconds)} to ${formatTimecode(endSeconds)}.`}
      contentKey="file"
      contentClassName="mt-[52px]"
      cancelHref={`/admin/matches/${matchId}`}
      continueLabel={starting ? "Starting…" : "Upload video"}
      onContinue={() => void startUpload()}
      continueDisabled={
        !file || checking || starting || topPlayer !== initialTopPlayerIsPlayer1
      }
    >
      <FileStepContent
        kind="processing"
        selectedProvider="splitstep"
        subjectFirstName={firstNameOf(player) || null}
        uploadedFile={file}
        probe={result?.details?.video ?? null}
        warnings={result?.warnings ?? NONE}
        notes={result?.notes ?? NONE}
        notices={result?.notices ?? NONE}
        busy={checking}
        error={error}
        parsingState={NOT_PARSING}
        formData={DEFAULT_FORM_DATA}
        acceptString={splitStepStrategy.getAcceptString()}
        isOver={isOver}
        onDragOver={(event) => {
          event.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={() => setIsOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsOver(false);
          void pick(event.dataTransfer.files?.[0] ?? null);
        }}
        onFileChange={(event) => {
          void pick(event.target.files?.[0] ?? null);
          // The same file picked twice still asks.
          event.target.value = "";
        }}
        onRemove={remove}
        // In place of "trimming and details come first": here they are done.
        hoursNote={file ? STARTS_NOTE : null}
      />
      {file?.file && !checking && (
        <div className="mt-9 flex max-w-[480px] flex-col gap-4">
          <VideoStill
            file={file.file}
            durationSeconds={result?.details?.video?.durationSeconds ?? 0}
            atSeconds={startSeconds}
            className="aspect-video w-full rounded-[var(--radius-element)] bg-[var(--ink-900)] object-contain"
          />
          <Question
            subject={courtEnd.subject}
            label={courtEnd.label}
            hint="At the start of the saved trim. It has to match the answer saved with this match."
            value={topPlayer}
            options={courtEnd.options}
            onChange={setTopPlayer}
          />
          {topPlayer !== undefined &&
            topPlayer !== initialTopPlayerIsPlayer1 && (
              <div className={errorStripCls} role="alert">
                <VideoOff
                  className={noteIconCls}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <NoticeText>
                  That isn&apos;t the saved answer. Check that this is the same
                  recording before uploading it.
                </NoticeText>
              </div>
            )}
        </div>
      )}
    </WizardShell>
  );
}
