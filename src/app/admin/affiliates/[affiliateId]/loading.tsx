import { AffiliateDetailSkeleton } from "@/components/admin/affiliates/affiliate-detail";

/**
 * One affiliate's page reads their referrals and every commission with the
 * service role. This draws the page's frame.
 */
export default function AdminAffiliateLoading() {
  return <AffiliateDetailSkeleton />;
}
