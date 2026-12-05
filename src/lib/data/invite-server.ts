import type { SupabaseClient } from "@supabase/supabase-js";

import {
  inviteCardView,
  type InviteCardView,
  type InviterGrant,
} from "@/lib/data/invite-view";
import { ensureInviteAffiliate } from "@/lib/services/affiliates/invite";
import { affiliateLink } from "@/lib/services/affiliates/link";
import type { AffiliateReferralRow } from "@/lib/services/affiliates/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The invite card's data for the signed-in player. The row behind the link
 * is made with the service-role client (users can't write `affiliates`); the
 * friends and the hours are read with the viewer's own session:
 * `affiliate_referrals` (first name and last initial) and their own
 * inviter-side `video_credits` rows. A coach or creator affiliate gets no
 * card: Settings › Affiliate is theirs.
 */
export async function readInviteCard(params: {
  userId: string;
  name: string;
  firstName: string | null;
  admin?: SupabaseClient;
  client?: SupabaseClient;
  base?: string;
}): Promise<InviteCardView | null> {
  const admin = params.admin ?? createAdminClient();
  const affiliate = await ensureInviteAffiliate({
    admin,
    userId: params.userId,
    name: params.name,
    firstName: params.firstName,
  });
  // An invite an admin ended grants nothing, so it is not offered to share.
  if (affiliate.type !== "player" || !affiliate.active) return null;

  const client = params.client ?? (await createClient());
  const [referrals, grants] = await Promise.all([
    client
      .from("affiliate_referrals")
      .select("user_id, display_name, referred_at, plan")
      .eq("affiliate_id", affiliate.id)
      .returns<
        Pick<
          AffiliateReferralRow,
          "user_id" | "display_name" | "referred_at" | "plan"
        >[]
      >(),
    client
      .from("video_credits")
      .select("referral_grant_key, created_at")
      .eq("user_id", params.userId)
      .like("referral_grant_key", "ref:%:inviter")
      .returns<InviterGrant[]>(),
  ]);
  if (referrals.error) {
    throw new Error(`invite referrals read: ${referrals.error.message}`);
  }
  if (grants.error) {
    throw new Error(`invite hours read: ${grants.error.message}`);
  }

  return inviteCardView({
    link: affiliateLink(affiliate.code, params.base),
    code: affiliate.code,
    referrals: referrals.data ?? [],
    grants: grants.data ?? [],
  });
}
