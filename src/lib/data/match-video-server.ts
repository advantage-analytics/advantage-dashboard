import { cache } from "react";

import {
  authorizeMatchVisibility,
  matchVideoAccessDeps,
  type MatchVideoAccessDeps,
} from "@/lib/services/match-video/access";
import { resolveAzureStorageConfig } from "@/lib/services/splitstep/video-url/azure-sas";
import {
  mintStoredPlayback,
  storedObjectExists,
} from "@/lib/services/video-storage/stores";
import { type AdminClient, lazyAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import {
  PLAYBACK_JOB_COLUMNS,
  choosePlaybackFile,
  type PlaybackChoice,
  type PlaybackJobRow,
} from "./match-video-choice";

/**
 * The match video, if there is one and the viewer may watch it.
 *
 * ── Which file ──────────────────────────────────────────────────────────────
 * The Advantage Intelligence job's: our own upload when it still exists, the
 * vendor's re-encode otherwise. The rule and its clock live in
 * `match-video-choice.ts`. A SwingVision import has no job and so no video.
 *
 * It is the match video and nothing more: no dead time removed, no overlays,
 * no rally cut, so nothing may call it a highlight reel.
 *
 * ── Access ──────────────────────────────────────────────────────────────────
 * Visibility first, privilege second, and structurally so: the SELECT on
 * `matches` runs through the CALLER's client, so `visible_match_ids()` answers
 * it — creator, either player, or program membership under the roster-visible
 * rule. Only a caller who got past it reaches the service-role read of
 * `processing_jobs`, which no client role can read, and a signed URL is not
 * something to mint before the row above it has said yes.
 *
 * VISIBILITY, NOT OWNERSHIP: a teammate who can see a match may watch its
 * video.
 */

/* -------------------------------------------------------------------------
 * Shape
 * ---------------------------------------------------------------------- */

/**
 * Which file is playing. `"attachment"` is the sample match's clip alone
 * (`sampleMatchVideo()`), whose URL the player renews; the other two are
 * `match-video-choice.ts`'s job selection.
 */
export type MatchVideoSource = PlaybackChoice["source"] | "attachment";

/**
 * The renewable file being played — the sample match's. `id` and `version`
 * are the player's refresh contract (`use-attachment-playback.ts`): the same
 * pair on a renewal means "same video, fresh URL".
 */
export interface MatchVideoAttachment {
  id: string;
  version: number;
  /** Length of the file in seconds; `0` when unknown. */
  durationSeconds: number;
}

export interface MatchVideo {
  /** A short-lived, read-only URL straight to Azure. */
  url: string;
  expiresAt: string;
  /**
   * Seconds to SUBTRACT from `points.video_time` to seek in THIS file —
   * `filmTime = pointTime - startTimeSeconds`. `film-timeline.ts` is the one
   * place the conversion happens.
   *
   * 0 for our own upload (already on the analysis clock), or the job's
   * `start_time_seconds` for the vendor's re-encode.
   */
  startTimeSeconds: number;
  source: MatchVideoSource;
  /** Set for the sample match alone; `null` for every real match. */
  attachment: MatchVideoAttachment | null;
}

/* -------------------------------------------------------------------------
 * Seams
 * ---------------------------------------------------------------------- */

/** Every seam this loader may call, and neither can write. */
export interface MatchVideoDeps extends MatchVideoAccessDeps {
  loadProviderVideo(matchId: string): Promise<MatchVideo | null>;
}

const LOG = "[match-video]";

/**
 * Resolve one match's playable video.
 *
 * The order is the point. {@link authorizeMatchVisibility} runs first and the
 * job read runs under its `ok` branch, so a caller who cannot see the match
 * causes no privileged read and no signature.
 */
export async function resolveMatchVideo(
  matchId: string,
  deps: MatchVideoDeps,
): Promise<MatchVideo | null> {
  const access = await authorizeMatchVisibility(matchId, deps);
  if (!access.ok) {
    // Absent, invisible, malformed or unreadable all end the same way for a
    // player: no source. The refusal detail is the log's business.
    if (access.error.code === "storage_unavailable") {
      console.error(`${LOG} could not read the match`, {
        matchId,
        detail: access.error.detail,
      });
    }
    return null;
  }
  return deps.loadProviderVideo(access.value.match.id);
}

/** Newest few jobs are plenty: a match is resubmitted a handful of times at most. */
const JOBS_CONSIDERED = 5;

/**
 * The job's video: the newest job that still has a file, our own upload
 * preferred over the vendor's re-encode, and the offset — 0 for ours, the
 * job's `start_time_seconds` for theirs — carried through untouched.
 */
function supabaseProviderVideo(
  admin: AdminClient,
): MatchVideoDeps["loadProviderVideo"] {
  return async (matchId) => {
    const { data: jobs } = await admin
      .from("processing_jobs")
      .select(PLAYBACK_JOB_COLUMNS)
      .eq("match_id", matchId)
      // Any of the three files: a job can be left with its playback copy
      // alone, and a copied match's job names another match's copy.
      .or(
        "video_object_key.not.is.null,trimmed_object_key.not.is.null,playback_object_key.not.is.null",
      )
      .order("created_at", { ascending: false })
      .limit(JOBS_CONSIDERED)
      .returns<PlaybackJobRow[]>();

    try {
      const choice = await choosePlaybackFile(jobs ?? [], storedObjectExists);
      if (!choice) return null;

      const { playbackUrl, expiresAt } = mintStoredPlayback({
        key: choice.blobName,
        store: choice.store,
      });
      return {
        url: playbackUrl,
        expiresAt: expiresAt.toISOString(),
        startTimeSeconds: choice.startTimeSeconds,
        source: choice.source,
        attachment: null,
      };
    } catch (error) {
      // Signing throws only on a misconfigured account, which is an operator
      // problem rather than a viewer's. The page shows no video; the log says why.
      console.error(`${LOG} could not sign a playback url`, {
        matchId,
        message: (error as Error)?.message,
      });
      return null;
    }
  };
}

/* -------------------------------------------------------------------------
 * Production wiring
 * ---------------------------------------------------------------------- */

export const getMatchVideo = cache(async function getMatchVideo(
  matchId: string,
): Promise<MatchVideo | null> {
  // Without storage credentials there is nothing to sign, and this is a normal
  // state on a deployment that has never run a video job. Returning null keeps
  // the page rendering rather than throwing on a match that never had one.
  if (!resolveAzureStorageConfig().ok) return null;

  const supabase = await createClient();

  // Built lazily, so a visit the visibility check refuses never constructs a
  // service-role client at all.
  return resolveMatchVideo(matchId, {
    ...matchVideoAccessDeps({
      supabase,
    }),
    loadProviderVideo: supabaseProviderVideo(lazyAdminClient()),
  });
});

/**
 * The video behind a public share link (`/m/[token]`), for a match the caller
 * has already resolved FROM that link and whose link carries the video. The
 * gate is `match-share-server.ts`'s `SharedMatchData.videoShared` — never call
 * this with a match id that came from anywhere else.
 *
 * There is no session to ask, so there is no visibility check here: the token
 * is the authorisation, exactly as it is for the rest of the shared report.
 */
export async function getSharedMatchVideo(
  matchId: string,
): Promise<MatchVideo | null> {
  if (!resolveAzureStorageConfig().ok) return null;
  return supabaseProviderVideo(lazyAdminClient())(matchId);
}
