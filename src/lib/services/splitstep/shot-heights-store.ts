/**
 * Measure a match's ball heights and hand them to the database, which judges
 * and labels them (`replace_shot_heights`, 20261230201419_shot_labels.sql).
 *
 * Reads the file the match report reads (`supabaseBallPathsBody`: the newest
 * completed job's), so a re-submitted match is measured from the analysis it
 * shows. One function for both callers, the webhook and
 * scripts/shot-heights.ts.
 *
 * Never throws: it runs last in the webhook's after() block. `skipped` is a
 * normal outcome, since many matches have no ball-paths file.
 */

import type { createAdminClient } from "@/lib/supabase/admin";
import { newestCompletedJob, supabaseBallPathsBody } from "./ball-paths-access";
import type { BallPathsFile } from "./derivation/ball-paths";
import {
  measureShotHeights,
  type MatchHeights,
} from "./derivation/shot-heights";

export type ShotHeightsOutcome =
  | {
      status: "stored" | "measured";
      balls: number;
      newBallModel: boolean;
      /** The database's verdict; null on a dry run, which never asks it. */
      trusted: boolean | null;
    }
  | { status: "skipped"; reason: "no_file" | "newer_job" }
  | { status: "failed"; error: string };

export async function storeShotHeights(params: {
  supabase: ReturnType<typeof createAdminClient>;
  matchId: string;
  /** Measure and report, writing nothing. */
  dryRun?: boolean;
}): Promise<ShotHeightsOutcome> {
  const { supabase, matchId, dryRun = false } = params;

  try {
    const body = await supabaseBallPathsBody(supabase)(matchId);
    if (!body.ok) {
      return { status: "failed", error: "could not read the match's jobs" };
    }
    if (body.value === null) return { status: "skipped", reason: "no_file" };

    const { newBallModel, heights } = measureShotHeights(
      JSON.parse(body.value) as BallPathsFile,
    );
    if (dryRun) {
      return {
        status: "measured",
        balls: heights.length,
        newBallModel,
        trusted: null,
      };
    }
    return await replaceHeights(supabase, matchId, { newBallModel, heights });
  } catch (err) {
    return failed(err);
  }
}

/**
 * Forget a match's heights, for an analysis that came with no ball paths: the
 * ones an earlier analysis left would be matched to the new shots by time.
 *
 * The caller must KNOW `jobId` has no file. `storeShotHeights` cannot decide it,
 * since the reader answers a failed download the same way as a missing one. A
 * late delivery for an older job changes nothing: the match shows a newer one.
 */
export async function clearShotHeights(params: {
  supabase: ReturnType<typeof createAdminClient>;
  matchId: string;
  jobId: string;
}): Promise<ShotHeightsOutcome> {
  const { supabase, matchId, jobId } = params;
  try {
    const { data: newest, error } = await newestCompletedJob(supabase, matchId);
    if (error) return { status: "failed", error: error.message };
    if (newest && newest.id !== jobId) {
      return { status: "skipped", reason: "newer_job" };
    }
    return await replaceHeights(supabase, matchId, {
      newBallModel: false,
      heights: [],
    });
  } catch (err) {
    return failed(err);
  }
}

async function replaceHeights(
  supabase: ReturnType<typeof createAdminClient>,
  matchId: string,
  { newBallModel, heights }: MatchHeights,
): Promise<ShotHeightsOutcome> {
  const { data, error } = await supabase.rpc("replace_shot_heights", {
    p_match_id: matchId,
    p_new_ball_model: newBallModel,
    p_heights: heights,
  });
  if (error) return { status: "failed", error: error.message };
  return {
    status: "stored",
    balls: heights.length,
    newBallModel,
    trusted: data === true,
  };
}

function failed(err: unknown): ShotHeightsOutcome {
  return {
    status: "failed",
    error: err instanceof Error ? err.message : String(err),
  };
}
