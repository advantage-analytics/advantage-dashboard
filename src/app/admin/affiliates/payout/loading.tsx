import { AffiliatePayoutSkeleton } from "@/components/admin/affiliates/affiliate-payout";

/**
 * The payout page reads every approved, unpaid commission with the service
 * role. This draws the page's frame.
 */
export default function AdminAffiliatePayoutLoading() {
  return <AffiliatePayoutSkeleton />;
}
