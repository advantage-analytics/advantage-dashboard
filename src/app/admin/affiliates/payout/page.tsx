import { AffiliatePayout } from "@/components/admin/affiliates/affiliate-payout";
import { readPayoutQueue } from "@/lib/services/affiliates/payout";
import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Admin › Affiliates › Payout (board 5c). Re-runs the admin gate rather than
 * trusting the layout, then reads every approved, unpaid commission with the
 * service role. Paying re-checks admin in its own action.
 */
export const dynamic = "force-dynamic";

export const metadata = { title: "Payout" };

export default async function AdminAffiliatePayoutPage() {
  await requireAdminOrNotFound();
  const rows = await readPayoutQueue(createAdminClient());
  return <AffiliatePayout rows={rows} />;
}
