"use server";

/**
 * The rail's per-match control (board 4): staff hide or show Statistics or
 * Visualizations from the team's players on one match.
 *
 * The write is `set_match_player_settings`, which checks `is_program_staff`
 * on the match's own program. The role is ALSO asked here, before the RPC,
 * as `setPlayersSeeInsights` does for the team setting: the value decides
 * what players are shown, so a player is turned away by this action itself
 * and never reaches the write. The role is the caller's own `program_members`
 * row on the MATCH's program, as `getWorkspaceContext()` resolved it for
 * this request, whichever workspace the switcher shows; the SQL check stays
 * the one that actually stops it.
 *
 * The function stores all three of the match's values at once (null for a
 * `players_see_*` is "follow the team"), so the row is read first and the
 * two values this call does not change are sent back as they were.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
  playersSeeInsightsRefusal,
  type PlayerInsightView,
} from "@/lib/workspace/players-see-insights";

export type PlayerViewActionResult =
  { ok: true } | { ok: false; error: string };

// The route group stays in the pattern — see `saved-views-actions.ts`.
const MATCH_REPORT_PATH_PATTERN = "/dashboard/matches/(detail)/[matchId]";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILED = "That could not be changed. Try again.";

/**
 * Set one view's override on one match: `true` shows it to players, `false`
 * hides it, `null` follows the team (`overrideFor` picks null when the team
 * already does what was asked).
 */
export async function setMatchPlayerView(
  matchId: string,
  view: PlayerInsightView,
  value: boolean | null,
): Promise<PlayerViewActionResult> {
  if (
    !UUID.test(matchId) ||
    (view !== "statistics" && view !== "visualizations") ||
    (value !== null && typeof value !== "boolean")
  ) {
    return { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };
  }

  const context = await getWorkspaceContext();
  if (!context) return { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };

  const supabase = await createClient();
  // The match's team, through the caller's own row security: a match they
  // cannot read has no team to ask about.
  const { data: match } = await supabase
    .from("matches")
    .select("program_id")
    .eq("id", matchId)
    .maybeSingle();
  const programId = (match?.program_id as string | null | undefined) ?? null;
  if (!programId) return { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };

  const role = context.available.find(
    (workspace) => workspace.kind === "team" && workspace.id === programId,
  )?.role;
  const refusal = playersSeeInsightsRefusal(role);
  if (refusal) return { ok: false, error: refusal };

  const { data: current, error: readError } = await supabase
    .from("match_player_settings")
    .select(
      "players_see_statistics, players_see_visualizations, held_from_players",
    )
    .eq("match_id", matchId)
    .maybeSingle();
  if (readError) return { ok: false, error: FAILED };

  const statistics =
    view === "statistics"
      ? value
      : ((current?.players_see_statistics as boolean | null | undefined) ??
        null);
  const visualizations =
    view === "visualizations"
      ? value
      : ((current?.players_see_visualizations as boolean | null | undefined) ??
        null);

  const { error } = await supabase.rpc("set_match_player_settings", {
    p_match_id: matchId,
    p_players_see_statistics: statistics,
    p_players_see_visualizations: visualizations,
    p_held_from_players: current?.held_from_players === true,
  });
  if (error) {
    return {
      ok: false,
      error: error.code === "42501" ? PLAYERS_SEE_INSIGHTS_STAFF_ONLY : FAILED,
    };
  }

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return { ok: true };
}
