/** Which referral codes carry the first-month discount. */

import type { AffiliateType } from "./types";

/** Coach and creator codes carry the first-month 30%; a player's does not. */
export function referralGivesFirstMonth(
  type: AffiliateType | null | undefined,
): boolean {
  return type === "coach" || type === "creator";
}
