"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { UploadMatchSuccess } from "@/components/dashboard/matches/new-match-wizard/UploadMatchSuccess";
import {
  CheckedFileRow,
  VideoFileLead,
} from "@/components/dashboard/matches/new-match-wizard/CheckedFileRow";
import {
  applyVideoUploadEvent,
  type UploadState,
} from "@/components/dashboard/matches/new-match-wizard/upload-progress";
import {
  formatFileSize,
  formatTimecode,
} from "@/components/dashboard/matches/new-match-wizard/utils";
import {
  MatchLine,
  PAGE_STEPPER_TITLE,
} from "@/components/dashboard/matches/match-line";
import {
  adminResumeUploadHref,
  coversStoredWindow,
} from "@/lib/admin/uploads/recovery";
import { uploadAndSubmitVideo } from "@/lib/services/splitstep/submit-match-video";
import { splitStepStrategy } from "@/lib/services/upload/providers/splitstep";
import { createClient } from "@/lib/supabase/client";
import type { ScoreLineSet } from "@/lib/ui/score-format";
import { advButton } from "@/lib/ui/adv-button";

interface Picked {
  file: File;
  durationSeconds: number | null;
}

/**
 * "Pick the video again" for a console match whose upload stopped, then the
 * wizard's own success screen while it runs.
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
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [uploads, setUploads] = useState<Map<string, UploadState>>(
    () => new Map(),
  );
  // Only the newest pick may answer: a slow check must not replace it.
  const pickId = useRef(0);

  async function pick(file: File | null) {
    if (!file) return;
    const id = ++pickId.current;
    setError(null);
    setPicked(null);
    setChecking(true);
    try {
      const result = await splitStepStrategy.validateFile(file);
      if (id !== pickId.current) return;
      if (!result.success) {
        setError(result.error || "This video can’t be analyzed.");
        return;
      }
      const duration = result.details?.video?.durationSeconds ?? null;
      if (duration !== null && !coversStoredWindow(duration, endSeconds)) {
        setError(
          `This video is ${formatTimecode(duration)} long, and the saved trim ends at ${formatTimecode(endSeconds)}. Pick the original recording.`,
        );
        return;
      }
      setPicked({ file, durationSeconds: duration });
    } catch {
      if (id === pickId.current)
        setError(
          "We couldn’t open this video. It may be damaged or still downloading. Download it again and add the new copy.",
        );
    } finally {
      if (id === pickId.current) setChecking(false);
    }
  }

  async function startUpload() {
    if (!picked || starting) return;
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
        file: picked.file,
        trim: { startSeconds: job.startSeconds, endSeconds: job.endSeconds },
        answers: {
          initialTopPlayerIsPlayer1: job.initialTopPlayerIsPlayer1,
          adScoring: job.adScoring,
          fixedCamera: job.fixedCamera,
        },
        onEvent: (event) =>
          setUploads((prev) => applyVideoUploadEvent(prev, event)),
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
          won: null,
          follows: "video",
        }}
        upload={uploads.get(matchId) ?? null}
        removedError={null}
        exitHref="/admin/matches"
        preset={null}
        matchHref={`/admin/matches/${matchId}`}
        doneLink={{ href: "/admin/matches", label: "Back to matches" }}
        canResubmit={false}
        reuploadHref={adminResumeUploadHref(matchId)}
        uploadAnotherHref="/admin/uploads/new"
        onUploadAnother={() => {}}
        onResubmitted={() => {}}
      />
    );

  return (
    <div className="mx-auto w-full max-w-[488px] px-6 pt-[clamp(64px,18vh,176px)] pb-24">
      <div className="flex flex-col gap-2">
        <h1 className={PAGE_STEPPER_TITLE}>Upload the video again</h1>
        <MatchLine player={player} opponent={opponent} won={null} sets={sets} />
      </div>
      <p className="mt-6 text-[13px] leading-[1.55] text-[var(--ink-600)]">
        The match details, score and camera answers are saved. Pick the same
        recording: it’s cut to the saved trim, {formatTimecode(startSeconds)} to{" "}
        {formatTimecode(endSeconds)}, and sent for analysis.
      </p>
      <input
        ref={input}
        type="file"
        aria-label="Match video"
        accept={splitStepStrategy.getAcceptString()}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          void pick(event.target.files?.[0] ?? null);
          // The same file picked twice still asks.
          event.target.value = "";
        }}
      />
      {picked && (
        <div className="mt-6">
          <CheckedFileRow
            lead={
              <VideoFileLead
                file={picked.file}
                durationSeconds={picked.durationSeconds ?? 0}
              />
            }
            name={picked.file.name}
            facts={[
              picked.durationSeconds === null
                ? null
                : formatTimecode(picked.durationSeconds),
              formatFileSize(picked.file.size),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <button
              type="button"
              disabled={starting}
              onClick={() => input.current?.click()}
              className="cursor-pointer text-[12px] font-medium text-[var(--ink-700)] hover:text-[var(--ink-900)]"
            >
              Replace
            </button>
          </CheckedFileRow>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="mt-4 text-[13px] leading-[1.55] text-[var(--danger)]"
        >
          {error}
        </p>
      )}
      <div className="mt-8 flex items-center gap-6">
        {picked ? (
          <button
            type="button"
            disabled={starting}
            onClick={() => void startUpload()}
            className={advButton("primary", "md")}
          >
            {starting ? "Starting…" : "Start upload"}
          </button>
        ) : (
          <button
            type="button"
            disabled={checking}
            onClick={() => input.current?.click()}
            className={advButton("primary", "md")}
          >
            {checking ? "Checking the video…" : "Choose video"}
          </button>
        )}
        {!starting && (
          <Link
            href={`/admin/matches/${matchId}`}
            className="text-[13px] text-[var(--ink-700)] transition-colors duration-200 hover:text-[var(--ink-900)]"
          >
            Back to the match
          </Link>
        )}
      </div>
    </div>
  );
}
