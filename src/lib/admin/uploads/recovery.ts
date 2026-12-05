/**
 * A console video upload that has not finished, and what can be done about it.
 * Pure and client-safe; `admin-upload-recovery-server.ts` reads the rows.
 */

export interface AdminUploadRecovery {
  operationId: string;
  itemId: string;
  /** The stored trim window, in seconds into the original file. */
  startSeconds: number;
  endSeconds: number;
  /** `matches.player1_name`, whom the stored court-end answer is about. */
  player1Name: string;
  /** The stored answer: was player 1 at the top of the window's first frame? */
  initialTopPlayerIsPlayer1: boolean;
  /** The console created this match, so cancelling deletes it. */
  createsMatch: boolean;
  /** Why this administrator can't pick the video again; null when they can. */
  retryRefusal: string | null;
}

export interface RecoveryJob {
  status: string | null;
  external_job_id: string | null;
  submitted_at: string | null;
  vendor_request: unknown;
  attempt_count: number | null;
}

/**
 * True while the job has no uploaded video: what `admin_restart_video_upload`
 * takes. A job that was submitted, or whose video is stored, is a resubmit.
 */
export function isUnfinishedUpload(job: RecoveryJob): boolean {
  return (
    (job.status === "pending" ||
      job.status === "uploading" ||
      job.status === "failed") &&
    job.external_job_id === null &&
    job.submitted_at === null &&
    job.vendor_request === null &&
    (job.attempt_count ?? 0) === 0
  );
}

export const OTHER_ADMIN_REFUSAL =
  "Only the administrator who started this upload can upload its video.";

export function adminResumeUploadHref(matchId: string): string {
  return `/admin/uploads/${encodeURIComponent(matchId)}/resume`;
}

/**
 * The picked file has to reach the end of the stored window: a shorter one is
 * another video, and would be cut somewhere the saved answers don't describe.
 * A second of slack for containers that report their length differently.
 */
export function coversStoredWindow(
  durationSeconds: number,
  endSeconds: number,
): boolean {
  return durationSeconds >= endSeconds - 1;
}
