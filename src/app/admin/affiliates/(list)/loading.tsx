import { AffiliatesPageSkeleton } from "@/components/admin/affiliates/affiliates-page-content";
import { earnedHeading } from "@/lib/data/admin-affiliates-view";

/**
 * Admin › Affiliates reads every affiliate, their referrals and this month's
 * commissions with the service role. This draws the page's frame.
 */
export default function AdminAffiliatesLoading() {
  return <AffiliatesPageSkeleton earnedHeading={earnedHeading(new Date())} />;
}
