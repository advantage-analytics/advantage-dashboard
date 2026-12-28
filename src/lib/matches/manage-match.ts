import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProgramRole } from "@/lib/workspace/types";

/** What decides whether a viewer may edit and delete a match. */
export interface ManageMatchFacts {
  createdBy: string | null | undefined;
  programId: string | null | undefined;
  scouting?: boolean | null;
}

/**
 * Who may edit and delete a match: the login that filed it, and the program's
 * owner for its scouting film, which outlives the coach who uploaded it. The
 * `matches` UPDATE and DELETE policies say the same
 * (`20261125190000_scouting_access.sql`) and decide again on every write.
 *
 * `role` is the viewer's role on the MATCH's program, never the workspace
 * they happen to be in; null when they hold none.
 */
export function mayManageMatch(
  viewerId: string | null | undefined,
  match: ManageMatchFacts,
  role: ProgramRole | null | undefined,
): boolean {
  if (!viewerId) return false;
  if (match.createdBy === viewerId) return true;
  return (
    match.scouting === true && Boolean(match.programId) && role === "owner"
  );
}

/**
 * One match the signed-in user may manage, or null data when there is none:
 * the same rule as `mayManageMatch`, for a server that starts from an id.
 * `isCreator` tells the two apart, because an analysis stays its submitter's.
 * The owner is asked of the database only for another person's film.
 */
export async function loadManagedMatch(
  supabase: SupabaseClient,
  matchId: string,
  userId: string,
  columns: string,
) {
  const { data, error } = await supabase
    .from("matches")
    .select(`${columns}, created_by`)
    .eq("id", matchId)
    .maybeSingle();
  if (error || !data) return { data: null, isCreator: false, error };
  const row = data as unknown as {
    created_by: string | null;
    program_id?: string | null;
    scouting?: boolean | null;
  };
  if (row.created_by === userId)
    return { data: row, isCreator: true, error: null };

  if (row.scouting !== true || !row.program_id) {
    return { data: null, isCreator: false, error: null };
  }
  const { data: owns, error: roleError } = await supabase.rpc(
    "is_program_owner",
    { p_program_id: row.program_id },
  );
  return {
    data: !roleError && owns === true ? row : null,
    isCreator: false,
    error: roleError,
  };
}
