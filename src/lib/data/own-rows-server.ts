import { cache } from "react";

import type { InviteAffiliate } from "@/lib/services/affiliates/invite";
import type { AffiliateRow } from "@/lib/services/affiliates/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in viewer's own rows that several loaders of one render read
 * (the settings rail, Settings › Plan's code strip, invite card and success
 * line, the Activity tray), each read once per request through React
 * `cache()`. Every read is keyed by the viewer's own id, which callers take
 * from the session (`getWorkspaceContext()`), never from input.
 *
 * Measured by /pr-check's speed stage: Settings › Plan went from 26 to 34
 * database requests when each loader read these rows for itself.
 */

/** The viewer's `video_credits` rows. */
export interface OwnCreditRow {
  id: string;
  source: string | null;
  referral_grant_key: string | null;
  created_at: string;
  expires_at: string;
  remaining_seconds: number;
  /** `ai`, `verified`, or `check`: a paid check of one upload, not hours. */
  kind: "ai" | "verified" | "check";
  /** `match` for one paid verified match. */
  pack: string | null;
}

/**
 * One read for the referral-hour lines (`ref:` keys, viewer's session; the
 * Activity tray and the invite card), the code strip's "ever bought hours"
 * check (`source = purchase`) and the Video hours card's lots. Every row: a
 * player holds a handful.
 */
export const readOwnCreditRows = cache(
  async (userId: string): Promise<OwnCreditRow[]> => {
    const client = await createClient();
    const { data, error } = await client
      .from("video_credits")
      .select(
        "id, source, referral_grant_key, created_at, expires_at, remaining_seconds, kind, pack",
      )
      .eq("user_id", userId)
      .returns<OwnCreditRow[]>();
    if (error) throw new Error(`own credits read: ${error.message}`);
    return data ?? [];
  },
);

/** The rows whose key is a referral grant (`ref:<friend>:<side>`). */
export async function readOwnReferralGrants(
  userId: string,
): Promise<OwnCreditRow[]> {
  return (await readOwnCreditRows(userId)).filter((row) =>
    row.referral_grant_key?.startsWith("ref:"),
  );
}

/** The billing and referral columns of the viewer's `users` row. */
export interface OwnBillingRow {
  referred_by_affiliate_id: string | null;
  plan: string | null;
  plan_status: string | null;
  stripe_subscription_id: string | null;
}

/**
 * Service role: the referral columns are not granted to `authenticated`.
 * Shared by the code strip and the success line's inviter name.
 */
export const readOwnBillingRow = cache(
  async (userId: string): Promise<OwnBillingRow | null> => {
    const { data, error } = await createAdminClient()
      .from("users")
      .select(
        "referred_by_affiliate_id, plan, plan_status, stripe_subscription_id",
      )
      .eq("id", userId)
      .maybeSingle<OwnBillingRow>();
    if (error) throw new Error(`own billing read: ${error.message}`);
    return data;
  },
);

export type OwnAffiliateRow = InviteAffiliate &
  Pick<
    AffiliateRow,
    | "rate_bps"
    | "higher_rate_bps"
    | "higher_rate_threshold"
    | "bounty_player_cents"
    | "bounty_player_pro_cents"
    | "pending_rate_change"
  >;

/**
 * The viewer's `affiliates` row of any type, active or not, with the
 * viewer's own session (RLS: own row; `user_id` is filtered explicitly
 * because an admin's session can read every row). The settings rail keeps
 * an active coach or creator row; the invite card any row.
 */
export const readOwnAffiliateRow = cache(
  async (userId: string): Promise<OwnAffiliateRow | null> => {
    const client = await createClient();
    const { data, error } = await client
      .from("affiliates")
      .select(
        "id, code, type, active, rate_bps, higher_rate_bps, higher_rate_threshold, bounty_player_cents, bounty_player_pro_cents, pending_rate_change",
      )
      .eq("user_id", userId)
      .maybeSingle<OwnAffiliateRow>();
    if (error) throw new Error(`own affiliate read: ${error.message}`);
    return data;
  },
);
