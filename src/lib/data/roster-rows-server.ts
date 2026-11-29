import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

/**
 * `program_roster_full` for one program, once per request. A player profile
 * asks it twice (who this player is, and the squad the header walks through),
 * and the answer is the same rows.
 *
 * The raw `{ data, error }`: each reader shapes the rows and words the failure
 * itself.
 */
export const getRosterRows = cache(async function getRosterRows(
  programId: string,
): Promise<{ data: unknown; error: { message: string } | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("program_roster_full", {
    p_program_id: programId,
  });
  return { data, error };
});
