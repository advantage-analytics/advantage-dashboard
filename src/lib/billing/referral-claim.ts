/**
 * Save the referral a new account signed up with — server only, through the
 * service-role client (the referral columns have no grant to `authenticated`,
 * and are write-once: `users_referral_write_once`).
 *
 * Called on the sign-in that follows sign-up (`/confirm`, `/callback`) and
 * again when onboarding finishes, so a confirmation opened on another device
 * still attributes the account when it finishes onboarding in the browser
 * that clicked the link. Each call:
 *
 *  - writes only for an account that has not finished onboarding and has no
 *    referral yet, so an existing account that follows a link later is never
 *    attributed;
 *  - matches the code case-insensitively against ACTIVE affiliates;
 *  - drops an unknown code, an inactive affiliate and a self-referral (the
 *    affiliate's own account, or the same email) without an error;
 *  - never throws: a failed lookup or write is logged and the person carries
 *    on as an unreferred account.
 *
 * Returns the type of the affiliate the account is attributed to after the
 * call (a referral saved earlier counts), or null.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateType } from "@/lib/services/affiliates/types";
import type { Referral } from "./referral";

export interface ReferralAccount {
  id: string;
  email?: string | null;
}

interface UserRow {
  referred_by_affiliate_id: string | null;
  onboarded_at: string | null;
  email: string | null;
}

interface AffiliateMatch {
  id: string;
  type: AffiliateType;
  user_id: string | null;
  email: string | null;
}

/** `ilike` without wildcards: `_` is allowed in a code, `%` is not. */
function exactILike(code: string): string {
  return code.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function sameEmail(a: string | null | undefined, b: string | null | undefined) {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

export async function claimReferral(
  admin: SupabaseClient,
  account: ReferralAccount,
  referral: Referral | null,
  options: {
    /**
     * A code typed at checkout (`/api/billing/checkout/code`): the account
     * has finished onboarding by then, and the route has already checked it
     * has never paid, so the onboarding rule does not apply.
     */
    typedAtCheckout?: boolean;
  } = {},
): Promise<AffiliateType | null> {
  const typed = options.typedAtCheckout === true;
  try {
    const user = await admin
      .from("users")
      .select("referred_by_affiliate_id, onboarded_at, email")
      .eq("id", account.id)
      .maybeSingle<UserRow>();
    if (user.error || !user.data) {
      if (user.error) {
        console.error("[referral] user lookup failed", {
          message: user.error.message,
        });
      }
      return null;
    }

    if (user.data.referred_by_affiliate_id) {
      const saved = await admin
        .from("affiliates")
        .select("type")
        .eq("id", user.data.referred_by_affiliate_id)
        .maybeSingle<{ type: AffiliateType }>();
      return saved.data?.type ?? null;
    }

    if (!referral || (user.data.onboarded_at && !typed)) return null;

    const found = await admin
      .from("affiliates")
      .select("id, type, user_id, email")
      .ilike("code", exactILike(referral.code))
      .eq("active", true)
      .maybeSingle<AffiliateMatch>();
    if (found.error) {
      console.error("[referral] code lookup failed", {
        message: found.error.message,
      });
      return null;
    }
    const affiliate = found.data;
    if (!affiliate) return null;

    if (
      affiliate.user_id === account.id ||
      sameEmail(affiliate.email, account.email) ||
      sameEmail(affiliate.email, user.data.email)
    ) {
      return null;
    }

    const write = admin
      .from("users")
      .update({
        referred_by_affiliate_id: affiliate.id,
        referred_at: new Date().toISOString(),
      })
      .eq("id", account.id)
      .is("referred_by_affiliate_id", null);
    const guarded = typed ? write : write.is("onboarded_at", null);
    const written = await guarded.select("id");
    if (written.error) {
      console.error("[referral] could not save", {
        message: written.error.message,
      });
      return null;
    }
    return written.data && written.data.length > 0 ? affiliate.type : null;
  } catch (error) {
    console.error("[referral] claim failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
