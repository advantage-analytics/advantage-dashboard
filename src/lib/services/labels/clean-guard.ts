import "server-only";

import { ownsPersonalMatch } from "@/lib/data/match-verification";
import { checkAdmin } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Who may check a match ("Check match" in the film room): its points fixed by
 * hand, saved over the analysis.
 *
 * Two people, and nobody else:
 *  - an admin, on any match;
 *  - the player who filed a PERSONAL match, on that match. Free and Player
 *    sell this ("you check the points the AI flags yourself"), so it is not a
 *    plan check: a personal match that is neither verified nor waiting on
 *    Advantage is its owner's to fix. The save refuses those two states
 *    itself, for every caller.
 *
 * Never a team match (every college match is verified by a person, and a
 * coach flags a point instead) and never scouting film.
 *
 * The owner rule is `ownsPersonalMatch` (`match-verification.ts`), pure, so
 * the report page offers the mode to exactly the people the actions accept.
 */
export interface MatchChecker {
  id: string;
  /** An admin: may also compare with the analyst's labels. */
  admin: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The signed-in caller, when they may check `matchId`; null otherwise. Reads
 * the match with the service role on purpose: the answer must not depend on
 * what RLS happens to show the caller, only on the two facts above.
 */
export async function requireMatchChecker(
  matchId: string,
): Promise<MatchChecker | null> {
  const admin = await checkAdmin();
  if (admin.ok) return { id: admin.id, admin: true };
  if (admin.status === 401 || !UUID.test(matchId)) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: match, error } = await createAdminClient()
    .from("matches")
    .select("created_by, program_id, scouting")
    .eq("id", matchId)
    .maybeSingle<{
      created_by: string | null;
      program_id: string | null;
      scouting: boolean | null;
    }>();
  if (error || !match) return null;
  return ownsPersonalMatch(user.id, {
    createdBy: match.created_by,
    programId: match.program_id,
    scouting: match.scouting,
  })
    ? { id: user.id, admin: false }
    : null;
}
