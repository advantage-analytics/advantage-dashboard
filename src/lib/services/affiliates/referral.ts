/**
 * Which kind of affiliate an account was referred by — server only, through
 * the service-role client. A deactivated affiliate counts as no referral for
 * pricing: the saved column stays (it is write-once), the discount does not.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateType } from "./types";

export async function referralAffiliateType(
  admin: SupabaseClient,
  referredByAffiliateId: string | null | undefined,
): Promise<AffiliateType | null> {
  if (!referredByAffiliateId) return null;
  const { data, error } = await admin
    .from("affiliates")
    .select("type, active")
    .eq("id", referredByAffiliateId)
    .maybeSingle<{ type: AffiliateType; active: boolean }>();
  if (error) throw new Error(`referral lookup: ${error.message}`);
  return data && data.active ? data.type : null;
}

/** Coach and creator codes carry the first-month 30%; a player's does not. */
export function referralGivesFirstMonth(
  type: AffiliateType | null | undefined,
): boolean {
  return type === "coach" || type === "creator";
}
