import { AffiliatesPageContent } from "@/components/admin/affiliates/affiliates-page-content";
import { listAdminAffiliates } from "@/lib/data/admin-affiliates-server";
import { earnedHeading } from "@/lib/data/admin-affiliates-view";

/**
 * Admin › Affiliates (board 5a) — every coach and creator, with their code,
 * rate, how many of their referrals pay, and what they earned this month.
 * `listAdminAffiliates()` re-runs the admin gate.
 */
export const dynamic = "force-dynamic";

export const metadata = { title: "Affiliates" };

export default async function AdminAffiliatesPage() {
  const now = new Date();
  const rows = await listAdminAffiliates(now);
  return (
    <AffiliatesPageContent rows={rows} earnedHeading={earnedHeading(now)} />
  );
}
