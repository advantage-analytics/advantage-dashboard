import type { SupabaseClient } from "@supabase/supabase-js";

import type { PlayerMatchSide } from "@/lib/data/player-profile-server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  playersSee,
  teamShows,
  type PlayerInsightView,
} from "@/lib/workspace/players-see-insights";
import type { ProgramRole } from "@/lib/workspace/types";

/**
 * The signed-in viewer's role in `programId`, from the request's workspace
 * context (the server's, never a client's word). Null for a non-member.
 */
export async function viewerRoleIn(
  programId: string,
): Promise<ProgramRole | null> {
  const context = await getWorkspaceContext();
  return (
    context?.available.find(
      (workspace) => workspace.kind === "team" && workspace.id === programId,
    )?.role ?? null
  );
}

/**
 * `sides` without the matches whose `view` staff keep from players, for a
 * viewer who IS a player; everyone else gets `sides` back and nothing is
 * read. "Players see Statistics and Visualizations" (the team's default,
 * `programs.players_see_insights`) and a match's own override
 * (`match_player_settings`) decide a match report's views; a season page
 * built from the same matches must not show a player what those reports
 * withhold. The Record in the rail is not narrowed: who won is on the
 * Matches list for every member.
 *
 * Fails closed: a setting that cannot be read hides the match.
 */
export async function sidesPlayersMaySee(
  supabase: SupabaseClient,
  programId: string,
  role: ProgramRole | null | undefined,
  view: PlayerInsightView,
  sides: readonly PlayerMatchSide[],
): Promise<PlayerMatchSide[]> {
  if (role !== "player" || sides.length === 0) return [...sides];
  const column =
    view === "statistics"
      ? "players_see_statistics"
      : "players_see_visualizations";
  const [program, settings] = await Promise.all([
    supabase
      .from("programs")
      .select("players_see_insights")
      .eq("id", programId)
      .maybeSingle<{ players_see_insights: boolean | null }>(),
    // By program, not by a list of match ids: a long season's ids would
    // not fit one request, and a refused read hides every match.
    supabase
      .from("match_player_settings")
      .select(`match_id, ${column}, matches!inner(program_id)`)
      .eq("matches.program_id", programId)
      .returns<Record<string, unknown>[]>(),
  ]);
  if (program.error || settings.error) return [];
  const team = teamShows(program.data?.players_see_insights);
  const override = new Map(
    (settings.data ?? []).map((row) => [
      row.match_id as string,
      (row[column] as boolean | null) ?? null,
    ]),
  );
  return sides.filter(({ match }) =>
    playersSee(team, override.get(match.id) ?? null),
  );
}
