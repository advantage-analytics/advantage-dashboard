/** Which referral codes carry the code discount. */

import type { AffiliateType } from "./types";

/**
 * Every code carries the discount (`CODE_DISCOUNT_PERCENT` off for 12 months):
 * a coach's, a creator's, and a friend's invite. The name predates that.
 */
export function referralGivesFirstMonth(
  type: AffiliateType | null | undefined,
): boolean {
  return type === "coach" || type === "creator" || type === "player";
}
