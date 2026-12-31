/**
 * Was this video filmed from an angle the analysis could not work with?
 *
 * The vendor finishes such a job normally: `job_completed`, a strokes file, and
 * no error. What comes back is a handful of points with nearly every stroke
 * credited to one player, and it used to publish as the match's statistics.
 *
 * The signal is the vendor's own `player_detection_score` (0 to 1), one of the
 * scores on every completion. Measured over the ~125 completions stored by
 * 2026-12-31: the one known bad angle scored 0.012 and the next lowest 0.437,
 * so the cutoff sits in an empty gap and catches only the obvious case. The
 * vendor has published no cutoff of its own.
 *
 * Deliberately NOT signals:
 *  - a null `homography_score` (court not found): two analyses that tracked
 *    their players normally carried one;
 *  - too few points for the entered score: a wrong trim or an edited-down clip
 *    does that too, and this message blames the camera;
 *  - our own `unusable_player_position` check: a match whose players scored
 *    0.936 failed it on 90% of its strokes.
 *
 * Pure: no I/O. `deriveAndPublish()` reads the rows and acts on the answer.
 */

/** Below this, the players were not followed well enough to count anything. */
export const MIN_PLAYER_DETECTION_SCORE = 0.2;

export interface CameraCheck {
  usable: boolean;
  /** Null when the completion carried no readable score; that never fails. */
  playerScore: number | null;
  courtScore: number | null;
}

/**
 * Judge a job by its signed deliveries, oldest first
 * (`splitstep_webhook_deliveries.parsed`, which no client can write).
 *
 * Only a `job_completed` entry is read, the latest one: the `queued` delivery
 * carries the same keys, all null. A missing or unreadable score is usable,
 * so a renamed field turns this check off instead of failing every match.
 */
export function checkCamera(deliveries: unknown): CameraCheck {
  const completed = (Array.isArray(deliveries) ? deliveries : [deliveries])
    .filter(
      (d): d is Record<string, unknown> =>
        d !== null &&
        typeof d === "object" &&
        (d as { status?: unknown }).status === "job_completed",
    )
    .at(-1);
  const playerScore = score(completed?.player_detection_score);
  return {
    usable: playerScore === null || playerScore >= MIN_PLAYER_DETECTION_SCORE,
    playerScore,
    courtScore: score(completed?.homography_score),
  };
}

function score(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
