import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/admin/validation";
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
  if (!isUuid(matchId)) {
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
 * Apply `patch` to the match's settings: only the keys it carries change, and
 * the merge happens in the database under the row's lock
 * (`patch_match_player_settings`), so two staff changing different settings
 * at once both land. Call only with a client `staffClientForMatch` handed
 * back. 42501 from the function is `forbidden`; any other error is `failed`.
 */
export async function writeMatchPlayerSettings(
  supabase: SupabaseClient,
  matchId: string,
  patch: MatchPlayerSettingsPatch,
): Promise<{ ok: true } | { ok: false; error: PlayerSettingsRefusal }> {
  // A key left out keeps the stored value; `null` is a value (follow the
  // team) and is sent as one.
  const change: Record<string, boolean | null> = {};
  if (patch.statistics !== undefined) change.statistics = patch.statistics;
  if (patch.visualizations !== undefined) {
    change.visualizations = patch.visualizations;
  }
  if (patch.held !== undefined) change.held = patch.held === true;

  const { error } = await supabase.rpc("patch_match_player_settings", {
    p_match_id: matchId,
    p_patch: change,
  });
  if (error) {
    return {
      ok: false,
      error: error.code === "42501" ? "forbidden" : "failed",
    };
  }
  return { ok: true };
}
