import type { SupabaseClient } from "@supabase/supabase-js";

import { affiliateLink } from "@/lib/services/affiliates/link";
import {
  affiliateSettingsView,
  type AffiliateSettingsView,
  type OwnCommission,
} from "@/lib/data/affiliate-settings-view";
import type { AffiliatePay } from "@/lib/data/admin-affiliates-view";
import type {
  AffiliateReferralRow,
  AffiliateRow,
} from "@/lib/services/affiliates/types";
import { readOwnAffiliateRow } from "@/lib/data/own-rows-server";
import { getAuthUser } from "@/lib/supabase/auth-user-server";
import { createClient } from "@/lib/supabase/server";

/**
 * Settings › Affiliate's reads, all with the viewer's own session (cookie
 * auth, `src/lib/supabase/server.ts`), never the service-role client: RLS
 * gives an affiliate their own `affiliates` row and commissions, and
 * `affiliate_referrals` gives their referred players as first name and last
 * initial. Only an active coach or creator row counts; a player's invite row
 * never shows the page.
 */

const COLUMNS =
  "id, code, type, rate_bps, higher_rate_bps, higher_rate_threshold, bounty_player_cents, bounty_player_pro_cents, pending_rate_change";

type OwnAffiliate = Pick<
  AffiliateRow,
  | "id"
  | "code"
  | "rate_bps"
  | "higher_rate_bps"
  | "higher_rate_threshold"
  | "bounty_player_cents"
  | "bounty_player_pro_cents"
  | "pending_rate_change"
> & { type: AffiliatePay["type"] };

interface Deps {
  client?: SupabaseClient;
  userId?: string | null;
}

async function resolve(deps: Deps) {
  const userId =
    deps.userId !== undefined
      ? deps.userId
      : ((await getAuthUser())?.id ?? null);
  return { userId, client: deps.client ?? (await createClient()) };
}

/** The viewer's own active coach or creator row, or null. */
export async function readOwnAffiliate(
  deps: Deps = {},
): Promise<OwnAffiliate | null> {
  const { userId, client } = await resolve(deps);
  if (!userId) return null;
  // `user_id` is filtered explicitly: an admin's session can read every row.
  const { data, error } = await client
    .from("affiliates")
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("active", true)
    .in("type", ["coach", "creator"])
    .limit(1)
    .maybeSingle<OwnAffiliate>();
  if (error) throw new Error(`affiliate read: ${error.message}`);
  return data;
}

/** Whether the settings rail shows Affiliate. A failed read hides it. */
export async function isSettingsAffiliate(deps: Deps = {}): Promise<boolean> {
  try {
    if (!deps.client) {
      // The row Settings › Plan's invite card reads too, once per request.
      const userId =
        deps.userId !== undefined
          ? deps.userId
          : ((await getAuthUser())?.id ?? null);
      if (!userId) return false;
      const row = await readOwnAffiliateRow(userId);
      return (
        row !== null &&
        row.active &&
        (row.type === "coach" || row.type === "creator")
      );
    }
    return (await readOwnAffiliate(deps)) !== null;
  } catch {
    return false;
  }
}

/** The page's view, or null when the viewer is not a coach or creator affiliate. */
export async function readAffiliateSettings(
  deps: Deps & { now?: Date; base?: string } = {},
): Promise<AffiliateSettingsView | null> {
  const { userId, client } = await resolve(deps);
  const affiliate = await readOwnAffiliate({ client, userId });
  if (!affiliate) return null;

  const [commissions, referrals] = await Promise.all([
    client
      .from("affiliate_commissions")
      .select(
        "referred_user_id, plan, commission_cents, status, paid_at, created_at",
      )
      .eq("affiliate_id", affiliate.id)
      .returns<OwnCommission[]>(),
    client
      .from("affiliate_referrals")
      .select("user_id, display_name, plan, paying")
      .eq("affiliate_id", affiliate.id)
      .returns<
        Pick<
          AffiliateReferralRow,
          "user_id" | "display_name" | "plan" | "paying"
        >[]
      >(),
  ]);
  if (commissions.error) {
    throw new Error(`commissions read: ${commissions.error.message}`);
  }
  if (referrals.error) {
    throw new Error(`referrals read: ${referrals.error.message}`);
  }

  return affiliateSettingsView(
    {
      code: affiliate.code,
      link: affiliateLink(affiliate.code, deps.base),
      pay: affiliate,
      pending: affiliate.pending_rate_change,
      commissions: commissions.data ?? [],
      referrals: referrals.data ?? [],
    },
    deps.now ?? new Date(),
  );
}
