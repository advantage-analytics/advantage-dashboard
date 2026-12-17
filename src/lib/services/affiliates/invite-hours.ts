/**
 * A player's invite — server only. When the invited friend's FIRST
 * subscription invoice is paid, the inviter gets `INVITE_REWARD_SECONDS` of
 * VERIFIED hours: a `video_credits` grant (`kind = 'verified'`) that lasts 12
 * months, like extra hours. The friend gets no hours (their thanks is the code
 * discount at checkout). At most `INVITE_REWARDS_PER_YEAR` rewarded friends
 * per inviter in any 12 months. No toast.
 *
 * Keyed by the friend's account (`ref:<user_id>:inviter`, unique), so a
 * replay or a later invoice grants nothing more and fails nothing. Grants made
 * before January 2027 also wrote an `invitee` row; `inviteGrantKey` keeps
 * naming it so those rows still read back.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  INVITE_REWARD_HOURS,
  INVITE_REWARDS_PER_YEAR,
} from "@/lib/billing/plans";
import { extraHoursExpiry } from "@/lib/services/billing/checkout";

/** The inviter's reward per friend who subscribes, in seconds. */
export const INVITE_REWARD_SECONDS = INVITE_REWARD_HOURS * 3600;

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function inviteGrantKey(
  invitedUserId: string,
  side: "invitee" | "inviter",
): string {
  return `ref:${invitedUserId}:${side}`;
}

/**
 * Grant the inviter's reward. Null `inviterUserId` (an invite row with no
 * account behind it any more), a self-invite, or an inviter already rewarded
 * for `INVITE_REWARDS_PER_YEAR` friends in the 12 months before `paidAt`
 * grants nothing. Returns how many rows were new (0 or 1). Throws on a failed
 * write other than a replay.
 */
export async function grantInviteHours(params: {
  admin: SupabaseClient;
  invitedUserId: string;
  inviterUserId: string | null;
  /** When the first invoice was paid: the 12 months run from it. */
  paidAt: Date;
}): Promise<number> {
  const { admin, invitedUserId, inviterUserId, paidAt } = params;
  if (!inviterUserId || inviterUserId === invitedUserId) return 0;

  const since = paidAt.getTime() - YEAR_MS;
  const { data: grants, error: readError } = await admin
    .from("video_credits")
    .select("referral_grant_key, created_at")
    .eq("user_id", inviterUserId);
  if (readError) throw new Error(`invite reward count: ${readError.message}`);
  const rewarded = (
    (grants ?? []) as {
      referral_grant_key: string | null;
      created_at: string;
    }[]
  ).filter(
    (row) =>
      row.referral_grant_key?.endsWith(":inviter") &&
      Date.parse(row.created_at) >= since,
  ).length;
  if (rewarded >= INVITE_REWARDS_PER_YEAR) return 0;

  const { error } = await admin.from("video_credits").insert({
    user_id: inviterUserId,
    seconds: INVITE_REWARD_SECONDS,
    remaining_seconds: INVITE_REWARD_SECONDS,
    expires_at: extraHoursExpiry(paidAt).toISOString(),
    source: "grant",
    kind: "verified",
    pack: null,
    referral_grant_key: inviteGrantKey(invitedUserId, "inviter"),
  });
  if (error?.code === "23505") return 0;
  // The inviter's account is gone: there is no one to reward.
  if (error?.code === "23503") return 0;
  if (error) throw new Error(`invite reward: ${error.message}`);
  return 1;
}
