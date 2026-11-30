/**
 * Shared contracts for match video: the error vocabulary every video route
 * answers in, and the renewable-playback shapes the sample match's player
 * speaks.
 *
 * This module is deliberately dependency-free: no Azure, no Supabase, no
 * Next.js. Route handlers, the player and the tests all speak these same
 * shapes, and a pure module is the only way that stays true.
 */

/* -------------------------------------------------------------------------
 * Errors
 * ---------------------------------------------------------------------- */

/**
 * Stable machine-readable failure codes.
 *
 * Clients branch on `code`; humans read `message`. `detail` is a short slug for
 * logs and tests and is never shown to a user.
 */
export type MatchVideoErrorCode =
  "unauthenticated" | "match_not_found" | "forbidden" | "storage_unavailable";

export interface MatchVideoError {
  code: MatchVideoErrorCode;
  /** HTTP status this code maps to. */
  status: number;
  /** User-facing copy. */
  message: string;
  /** Machine slug naming the specific cause. Never rendered. */
  detail: string;
}

const ERROR_SPECS: Record<
  MatchVideoErrorCode,
  { status: number; message: string }
> = {
  unauthenticated: {
    status: 401,
    message: "Sign in to continue.",
  },
  match_not_found: {
    status: 404,
    message: "This match is not available.",
  },
  forbidden: {
    status: 403,
    message: "Only the person who added this match can change its video.",
  },
  storage_unavailable: {
    status: 503,
    message: "Video storage is unavailable right now. Try again in a moment.",
  },
};

export function matchVideoError(
  code: MatchVideoErrorCode,
  detail: string,
): MatchVideoError {
  const spec = ERROR_SPECS[code];
  return { code, status: spec.status, message: spec.message, detail };
}

/* -------------------------------------------------------------------------
 * Result union
 * ---------------------------------------------------------------------- */

export type MatchVideoResult<T> =
  { ok: true; value: T } | { ok: false; error: MatchVideoError };

export function ok<T>(value: T): MatchVideoResult<T> {
  return { ok: true, value };
}

export function fail<T>(
  code: MatchVideoErrorCode,
  detail: string,
): MatchVideoResult<T> {
  return { ok: false, error: matchVideoError(code, detail) };
}

/* -------------------------------------------------------------------------
 * Renewable playback (the sample match)
 * ---------------------------------------------------------------------- */

/**
 * A renewable video as the player sees it. `id` and `version` are the refresh
 * contract: the same pair on a renewal means "same video, fresh URL".
 * `offsetSeconds` is the shift between the points' clock and the file.
 */
export interface ActiveAttachment {
  id: string;
  version: number;
  offsetSeconds: number;
  confirmedVideoTimeSeconds: number;
  /** Server-verified duration of the published file. */
  durationSeconds: number;
  contentType: string;
  filename: string;
}

/** `GET /api/sample-match/video` — the clip and a fresh read-only URL. */
export interface PlaybackMetadata extends ActiveAttachment {
  /** Short-lived read-only URL. Not a durable reference — refresh it. */
  playbackUrl: string;
  /** ISO 8601 expiry of `playbackUrl`. */
  playbackExpiresAt: string;
}

/** The `GET` body. `attachment: null` means there is no video to play. */
export interface PlaybackMetadataResult {
  attachment: PlaybackMetadata | null;
}
