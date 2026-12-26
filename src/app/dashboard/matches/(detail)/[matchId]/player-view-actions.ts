"use server";

/**
 * The rail's per-match control (board 4): staff hide or show Statistics or
 * Visualizations from the team's players on one match.
 *
 * The write is `set_match_player_settings`, which checks `is_program_staff`
 * on the match's own program. The role is ALSO asked here, before the RPC
 * (`staffClientForMatch`, `match-player-settings-write.ts`),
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
import {
  staffClientForMatch,
  writeMatchPlayerSettings,
} from "@/lib/data/match-player-settings-write";
import {
  PLAYER_INSIGHT_VIEWS,
  PLAYERS_SEE_INSIGHTS_STAFF_ONLY,
  type PlayerInsightView,
} from "@/lib/workspace/players-see-insights";

export type PlayerViewActionResult =
  { ok: true } | { ok: false; error: string };

// The route group stays in the pattern — see `saved-views-actions.ts`.
const MATCH_REPORT_PATH_PATTERN = "/dashboard/matches/(detail)/[matchId]";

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
    !PLAYER_INSIGHT_VIEWS.includes(view) ||
    (value !== null && typeof value !== "boolean")
  ) {
    return { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };
  }

  const staff = await staffClientForMatch(matchId);
  if (!staff.ok) return { ok: false, error: PLAYERS_SEE_INSIGHTS_STAFF_ONLY };

  const result = await writeMatchPlayerSettings(staff.supabase, matchId, {
    [view]: value,
  });
  if (!result.ok) {
    return {
      ok: false,
      error:
        result.error === "forbidden" ? PLAYERS_SEE_INSIGHTS_STAFF_ONLY : FAILED,
    };
  }

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return { ok: true };
}
