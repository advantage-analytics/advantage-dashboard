import { createAdminClient } from "@/lib/supabase/admin";
import { allowanceFor } from "@/lib/services/splitstep/allowance";
import type { Workspace } from "@/lib/workspace/types";

/**
 * Whether a Free account's one free match is unused: plans have begun, the
 * account has no hours of its own, and there is no live `free_match` row on
 * its ledger. The same rule `peekQuota()` answers `freeMatchSeconds` by, so
 * Home, Settings and the header pill agree. Anyone else costs no request.
 *
 * Service role, so `personal` must be the signed-in viewer's own workspace:
 * the table's policy shows a user only rows they created, and a match
 * uploaded for them from the admin console was not. A failed read says used,
 * so nothing is promised.
 */
export async function readFreeMatchOpen(
  personal: Workspace,
  now: Date = new Date(),
): Promise<boolean> {
  if (personal.kind !== "personal") return false;
  const allowance = allowanceFor(personal, now);
  if (!allowance.windowed || allowance.kind !== "none") return false;
  const { count, error } = await createAdminClient()
    .from("processing_usage")
    .select("id", { count: "exact", head: true })
    .eq("account_id", personal.id)
    .eq("paid_basis", "free_match")
    .eq("released", false);
  return !error && (count ?? 0) === 0;
}
