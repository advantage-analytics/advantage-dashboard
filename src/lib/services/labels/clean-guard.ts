import { ownsPersonalMatch } from "@/lib/data/match-verification";
import { checkAdmin } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { UUID_RE } from "@/lib/admin/validation";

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

/** What the guard asks; specs pass fakes. */
export interface MatchCheckerDependencies {
  checkAdmin: typeof checkAdmin;
  createAdminClient: typeof createAdminClient;
}

/**
 * The signed-in caller, when they may check `matchId`; null otherwise. Reads
 * the match with the service role on purpose: the answer must not depend on
 * what RLS happens to show the caller, only on the two facts above.
 */
export async function requireMatchChecker(
  matchId: string,
  deps: MatchCheckerDependencies = { checkAdmin, createAdminClient },
): Promise<MatchChecker | null> {
  const admin = await deps.checkAdmin();
  if (admin.ok) return { id: admin.id, admin: true };
  // On a 403, `id` is the user the auth server just confirmed, so the session
  // is not verified a second time. Without one there is nobody to ask about.
  if (!admin.id || !UUID_RE.test(matchId)) return null;

  const { data: match, error } = await deps
    .createAdminClient()
    .from("matches")
    .select("created_by, program_id, scouting")
    .eq("id", matchId)
    .maybeSingle<{
      created_by: string | null;
      program_id: string | null;
      scouting: boolean | null;
    }>();
  if (error || !match) return null;
  return ownsPersonalMatch(admin.id, {
    createdBy: match.created_by,
    programId: match.program_id,
    scouting: match.scouting,
  })
    ? { id: admin.id, admin: false }
    : null;
}
