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
import { supabaseBallPathsBody } from "./ball-paths-access";
import type { BallPathsFile } from "./derivation/ball-paths";
import { measureShotHeights } from "./derivation/shot-heights";

export type ShotHeightsOutcome =
  | {
      status: "stored" | "measured";
      balls: number;
      newBallModel: boolean;
      /** The database's verdict; null on a dry run, which never asks it. */
      trusted: boolean | null;
    }
  | { status: "skipped"; reason: "no_file" }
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
    const measured = { balls: heights.length, newBallModel };
    if (dryRun) return { status: "measured", ...measured, trusted: null };

    const { data, error } = await supabase.rpc("replace_shot_heights", {
      p_match_id: matchId,
      p_new_ball_model: newBallModel,
      p_heights: heights,
    });
    if (error) return { status: "failed", error: error.message };
    return { status: "stored", ...measured, trusted: data === true };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
