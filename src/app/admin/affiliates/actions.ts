"use server";

import { revalidatePath } from "next/cache";

import {
  createAffiliate,
  type CreateAffiliateResult,
  type NewAffiliateInput,
} from "@/lib/services/affiliates/create";
import {
  updateAffiliatePay,
  type PayInput,
  type PayUpdateResult,
} from "@/lib/services/affiliates/pay-terms";
import {
  payApprovedCommissions,
  type PayoutRunResult,
} from "@/lib/services/affiliates/payout";
import { requireAdmin } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Server actions for `/admin/affiliates`. Every action re-checks `is_admin`
 * itself: the layout guard protects the page, not the write.
 */

/** Edit pay (board 5d): raises apply now, cuts wait 30 days. */
export async function saveAffiliatePay(
  affiliateId: string,
  input: PayInput,
): Promise<PayUpdateResult> {
  const result = await updateAffiliatePay({
    isAdmin: async () => (await requireAdmin()) !== null,
    // Built only once the caller is known to be an admin.
    get admin() {
      return createAdminClient();
    },
    affiliateId,
    input,
  });
  if (result.ok) revalidatePath(`/admin/affiliates/${affiliateId}`);
  return result;
}

/** New affiliate (board 5a): a coach or creator row; their code works at once. */
export async function addAffiliate(
  input: NewAffiliateInput,
): Promise<CreateAffiliateResult> {
  const result = await createAffiliate({
    isAdmin: async () => (await requireAdmin()) !== null,
    // Built only once the caller is known to be an admin.
    get admin() {
      return createAdminClient();
    },
    input,
  });
  if (result.ok) revalidatePath("/admin/affiliates");
  return result;
}

/**
 * Payout (board 5c): one Stripe transfer per set-up affiliate for their
 * approved, unpaid commissions, which then turn paid.
 */
export async function payAffiliates(): Promise<PayoutRunResult> {
  // Loaded on use: the other actions here (and the pages that import them)
  // need no Stripe key.
  const { stripe } = await import("@/lib/stripe/client");
  const result = await payApprovedCommissions({
    isAdmin: async () => (await requireAdmin()) !== null,
    // Built only once the caller is known to be an admin.
    get admin() {
      return createAdminClient();
    },
    stripe,
  });
  if (result.ok) {
    revalidatePath("/admin/affiliates/payout");
    revalidatePath("/admin/affiliates");
  }
  return result;
}
