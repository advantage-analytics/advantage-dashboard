"use client";

import { useRef, useState } from "react";
import { FileStepContent } from "@/components/dashboard/matches/new-match-wizard/FileStepContent";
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
 * The match, the trim and the camera answers are already saved, so the file is
 * the only question, and it has to be the same recording: the stored window is
 * in its seconds.
 */
export function ResumeUpload({
  matchId,
  player,
  opponent,
  sets,
  startSeconds,
  endSeconds,
}: {
  matchId: string;
  player: string;
  opponent: string;
  sets: ScoreLineSet[];
  startSeconds: number;
  endSeconds: number;
}) {
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [result, setResult] = useState<ValidationResult | null>(null);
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
    setResult(null);
    setError(null);
    setChecking(false);
  }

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
      if (duration !== undefined && !coversStoredWindow(duration, endSeconds)) {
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
    if (!video || starting) return;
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
      continueDisabled={!file || checking || starting}
    >
      <FileStepContent
        kind="processing"
        selectedProvider="splitstep"
        subjectFirstName={player.trim().split(/\s+/)[0] || null}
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
      />
    </WizardShell>
  );
}
