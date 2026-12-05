import type { SupabaseClient } from "@supabase/supabase-js";

import {
  inviteCardView,
  type InviteCardView,
  type InviterGrant,
} from "@/lib/data/invite-view";
import { ensureInviteAffiliate } from "@/lib/services/affiliates/invite";
import { affiliateLink } from "@/lib/services/affiliates/link";
import type { AffiliateReferralRow } from "@/lib/services/affiliates/types";
import {
  readOwnAffiliateRow,
  readOwnReferralGrants,
} from "@/lib/data/own-rows-server";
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
  // Without injected clients, the row and the hours come from the reads
  // this request shares with the settings rail and the Activity tray.
  const shared = !params.admin && !params.client;
  const admin = params.admin ?? createAdminClient();
  const affiliate = await ensureInviteAffiliate({
    admin,
    userId: params.userId,
    name: params.name,
    firstName: params.firstName,
    existing: shared ? await readOwnAffiliateRow(params.userId) : undefined,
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
    shared
      ? readOwnReferralGrants(params.userId).then((rows) =>
          rows.flatMap((row): InviterGrant[] =>
            row.referral_grant_key?.endsWith(":inviter")
              ? [
                  {
                    referral_grant_key: row.referral_grant_key,
                    created_at: row.created_at,
                  },
                ]
              : [],
          ),
        )
      : readInviterGrants(client, params.userId),
  ]);
  if (referrals.error) {
    throw new Error(`invite referrals read: ${referrals.error.message}`);
  }

  return inviteCardView({
    link: affiliateLink(affiliate.code, params.base),
    code: affiliate.code,
    referrals: referrals.data ?? [],
    grants,
  });
}

async function readInviterGrants(
  client: SupabaseClient,
  userId: string,
): Promise<InviterGrant[]> {
  const { data, error } = await client
    .from("video_credits")
    .select("referral_grant_key, created_at")
    .eq("user_id", userId)
    .like("referral_grant_key", "ref:%:inviter")
    .returns<InviterGrant[]>();
  if (error) throw new Error(`invite hours read: ${error.message}`);
  return data ?? [];
}
