import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Can the caller read this match under RLS? A team player cannot read a match
 * staff hold from players, even one they uploaded, so the video routes refuse
 * them. Pass the session client, never the service role.
 */
export async function callerReadsMatch(
  supabase: SupabaseClient,
  matchId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("matches")
    .select("id")
    .eq("id", matchId)
    .maybeSingle();
  return !error && data !== null;
}
