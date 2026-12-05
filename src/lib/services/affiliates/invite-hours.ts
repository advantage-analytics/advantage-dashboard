/**
 * A player's invite (T6 of docs/plans/affiliate-program.md, board 4) — server
 * only. When the invited friend's FIRST invoice is paid, each side gets one
 * bonus hour: a `video_credits` grant that lasts 12 months, like extra hours.
 * No discount and no toast.
 *
 * Each side's hour is keyed by the friend's account
 * (`ref:<user_id>:invitee`, `ref:<user_id>:inviter`, unique), so a replay or
 * a later invoice grants nothing more and fails nothing.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { extraHoursExpiry } from "@/lib/services/billing/checkout";

export const INVITE_BONUS_SECONDS = 3600;

export function inviteGrantKey(
  invitedUserId: string,
  side: "invitee" | "inviter",
): string {
  return `ref:${invitedUserId}:${side}`;
}

/**
 * Grant both hours. `inviterUserId` null (an invite row with no account
 * behind it any more) grants the friend's side only. Returns how many rows
 * were new. Throws on a failed write other than a replay.
 */
export async function grantInviteHours(params: {
  admin: SupabaseClient;
  invitedUserId: string;
  inviterUserId: string | null;
  /** When the first invoice was paid: the 12 months run from it. */
  paidAt: Date;
}): Promise<number> {
  const { admin, invitedUserId, inviterUserId, paidAt } = params;
  const expiresAt = extraHoursExpiry(paidAt).toISOString();
  const sides: Array<["invitee" | "inviter", string]> = [
    ["invitee", invitedUserId],
  ];
  if (inviterUserId && inviterUserId !== invitedUserId) {
    sides.push(["inviter", inviterUserId]);
  }
  let granted = 0;
  for (const [side, userId] of sides) {
    const { error } = await admin.from("video_credits").insert({
      user_id: userId,
      seconds: INVITE_BONUS_SECONDS,
      remaining_seconds: INVITE_BONUS_SECONDS,
      expires_at: expiresAt,
      source: "grant",
      pack: null,
      referral_grant_key: inviteGrantKey(invitedUserId, side),
    });
    if (error?.code === "23505") continue;
    // The inviter's account is gone: their side has no one to go to.
    if (error?.code === "23503" && side === "inviter") continue;
    if (error) throw new Error(`invite hour (${side}): ${error.message}`);
    granted += 1;
  }
  return granted;
}
