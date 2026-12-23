import "server-only";

import { loadVerificationPending } from "@/lib/data/match-verification-server";
import { countImported } from "@/lib/services/labels/apply-session";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { HAND_LABELLED_FLAG } from "@/lib/services/splitstep/derivation/flags";
import { createAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Whether the match's analysis is marked to be verified by a person
 * (`processing_jobs.verify`): a Player Verified upload, or a check its owner
 * paid for. The labellers' publish will replace every point, so nothing is
 * changed here from then on, even if the match has not reached their To do
 * yet (which is all `loadVerificationPending` can see).
 */
export async function sentToBeVerified(
  db: AdminClient,
  matchId: string,
): Promise<boolean> {
  const { data } = await db
    .from("processing_jobs")
    .select("verify")
    .eq("match_id", matchId)
    .eq("status", "completed")
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ verify: boolean | null }>();
  return data?.verify === true;
}

/** Points an analyst labelled by hand. A failed read counts as some. */
async function anyHandLabelled(db: AdminClient, matchId: string) {
  const { count, error } = await db
    .from("points")
    .select("id", { count: "exact", head: true })
    .eq("match_id", matchId)
    .contains("flags", [HAND_LABELLED_FLAG]);
  return error !== null || count !== 0;
}

/**
 * Whether Edit match offers Scoring on an analysed match: to whoever may
 * check it, on the terms Check match saves on. Only what the dialog draws;
 * the change itself (`changeMatchScoring`) is refused again by the save.
 * Never throws: a read that fails leaves the field out.
 */
export async function mayChangeScoring(matchId: string): Promise<boolean> {
  try {
    if (!(await requireMatchChecker(matchId))) return false;
    const db = createAdminClient();
    const [pending, sent, imported, labelled] = await Promise.all([
      loadVerificationPending(db, [matchId]),
      sentToBeVerified(db, matchId),
      countImported(db, matchId),
      anyHandLabelled(db, matchId),
    ]);
    return !pending.has(matchId) && !sent && imported === 0 && !labelled;
  } catch (error) {
    console.error("[labels:scoring] could not tell", { matchId, error });
    return false;
  }
}
