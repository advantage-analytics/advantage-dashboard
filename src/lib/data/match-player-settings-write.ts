import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { playersSeeInsightsRefusal } from "@/lib/workspace/players-see-insights";

/**
 * The one way the app writes `match_player_settings`, shared by the rail's
 * per-match control (`player-view-actions.ts`) and the Share popover's hold
 * (`share-actions.ts`). Server-only: called from those two server actions,
 * never imported by a client component.
 *
 * Two steps, so a caller can do its own work between them (the hold turns the
 * public link off after the role check and before the write):
 *
 *  1. `staffClientForMatch` asks the caller's role on the MATCH's program, as
 *     `getWorkspaceContext()` resolved it for this request, whichever
 *     workspace the switcher shows, and turns away anyone who is not owner,
 *     coach or staff before anything is written. The SQL check inside
 *     `set_match_player_settings` (`is_program_staff`) stays the one that
 *     actually stops it.
 *  2. `writeMatchPlayerSettings` reads the match's row and sends the values
 *     this call does not change back as they were: the function stores all
 *     three at once (null for a `players_see_*` is "follow the team", null
 *     for the hold reads as false).
 */

export type PlayerSettingsRefusal = "forbidden" | "failed";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What one call changes; a key left out keeps the stored value. */
export interface MatchPlayerSettingsPatch {
  statistics?: boolean | null;
  visualizations?: boolean | null;
  held?: boolean;
}

/**
 * The cookie client, once the caller is known to be staff of the match's own
 * team. `forbidden` for a bad id, no session, a match the caller cannot read,
 * a personal match (no players to keep anything from), and any role but
 * owner, coach or staff.
 */
export async function staffClientForMatch(
  matchId: string,
): Promise<
  | { ok: true; supabase: SupabaseClient }
  | { ok: false; error: PlayerSettingsRefusal }
> {
  if (typeof matchId !== "string" || !UUID.test(matchId)) {
    return { ok: false, error: "forbidden" };
  }
  const context = await getWorkspaceContext();
  if (!context) return { ok: false, error: "forbidden" };

  const supabase = await createClient();
  // The match's team, through the caller's own row security: a match they
  // cannot read has no team to ask about.
  const { data: match } = await supabase
    .from("matches")
    .select("program_id")
    .eq("id", matchId)
    .maybeSingle();
  const programId = (match?.program_id as string | null | undefined) ?? null;
  if (!programId) return { ok: false, error: "forbidden" };

  const role = context.available.find(
    (workspace) => workspace.kind === "team" && workspace.id === programId,
  )?.role;
  if (playersSeeInsightsRefusal(role) !== null) {
    return { ok: false, error: "forbidden" };
  }
  return { ok: true, supabase };
}

/**
 * Store `patch` over the match's current settings. Call only with a client
 * `staffClientForMatch` handed back. 42501 from the function is `forbidden`;
 * a failed read or any other error is `failed`.
 */
export async function writeMatchPlayerSettings(
  supabase: SupabaseClient,
  matchId: string,
  patch: MatchPlayerSettingsPatch,
): Promise<{ ok: true } | { ok: false; error: PlayerSettingsRefusal }> {
  const { data: current, error: readError } = await supabase
    .from("match_player_settings")
    .select(
      "players_see_statistics, players_see_visualizations, held_from_players",
    )
    .eq("match_id", matchId)
    .maybeSingle();
  if (readError) return { ok: false, error: "failed" };

  const statistics =
    patch.statistics !== undefined
      ? patch.statistics
      : ((current?.players_see_statistics as boolean | null | undefined) ??
        null);
  const visualizations =
    patch.visualizations !== undefined
      ? patch.visualizations
      : ((current?.players_see_visualizations as boolean | null | undefined) ??
        null);
  const held =
    patch.held !== undefined
      ? patch.held === true
      : current?.held_from_players === true;

  const { error } = await supabase.rpc("set_match_player_settings", {
    p_match_id: matchId,
    p_players_see_statistics: statistics,
    p_players_see_visualizations: visualizations,
    p_held_from_players: held,
  });
  if (error) {
    return {
      ok: false,
      error: error.code === "42501" ? "forbidden" : "failed",
    };
  }
  return { ok: true };
}
