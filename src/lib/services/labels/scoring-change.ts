import "server-only";

import { loadVerificationPending } from "@/lib/data/match-verification-server";
import { countImported } from "@/lib/services/labels/apply-session";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { HAND_LABELLED_FLAG } from "@/lib/services/splitstep/derivation/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Whether the match's analysis is marked to be verified by a person
 * (`processing_jobs.verify`): a Player Verified upload, or a check its owner
 * paid for. The labellers' publish will replace every point, so nothing is
 * changed here from then on, even if the match has not reached their To do
 * yet (which is all `loadVerificationPending` can see).
 */
async function sentToBeVerified(
  db: AdminClient,
  matchId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("processing_jobs")
    .select("verify")
    .eq("match_id", matchId)
    .eq("status", "completed")
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ verify: boolean | null }>();
  // A failed read counts as sent: an edit must not land under an analyst.
  if (error) return true;
  return data?.verify === true;
}

/**
 * Whether a person at Advantage has the match, or is about to: it waits on an
 * analyst, or was sent to be verified. The first is asked as the caller: with
 * the service role it is never true (`match-verification-server.ts`).
 */
export async function withAnalysts(
  db: AdminClient,
  matchId: string,
): Promise<boolean> {
  const [pending, sent] = await Promise.all([
    createClient().then((own) => loadVerificationPending(own, [matchId])),
    sentToBeVerified(db, matchId),
  ]);
  return pending.has(matchId) || sent;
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
    const [reviewing, imported, labelled] = await Promise.all([
      withAnalysts(db, matchId),
      countImported(db, matchId),
      anyHandLabelled(db, matchId),
    ]);
    return !reviewing && imported === 0 && !labelled;
  } catch (error) {
    console.error("[labels:scoring] could not tell", { matchId, error });
    return false;
  }
}
