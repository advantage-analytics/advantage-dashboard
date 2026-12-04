/**
 * A code typed at checkout ("Have a code?", board 2b) — server only.
 *
 * `POST /api/billing/checkout/code { code }`. The buyer is the signed-in
 * user; the answer says what the code is and nothing about price. The price
 * the dialog shows comes from the checkout answer (`startCheckout`), which
 * reads the saved referral through the one `firstMonthDiscount()` decision.
 *
 * In order:
 *  1. signed in, else 401;
 *  2. one attempt from `CODE_ATTEMPTS_PER_HOUR`, else 429 `rate_limited`;
 *  3. a well-formed code, else 400 `invalid_code`;
 *  4. an account with no saved code that has never paid, else 409
 *     `code_not_allowed`;
 *  5. saved through the same write-once path as a `?ref=` link
 *     (`claimReferral`); an unknown, inactive or own code is 404
 *     `invalid_code`.
 *
 * A player's invite code is accepted and saved too; it never changes the
 * price (`firstMonthGranted: false`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { parseReferralCode } from "@/lib/billing/referral";
import { claimReferral } from "@/lib/billing/referral-claim";
import { isPaidPlanId } from "@/lib/stripe/prices";
import type { CodeAttemptLimiter } from "@/lib/services/affiliates/code-attempts";
import { referralGivesFirstMonth } from "@/lib/services/affiliates/referral";
import type { AffiliateType } from "@/lib/services/affiliates/types";

import type { CheckoutUser } from "./checkout";
import {
  SIGN_IN_REFUSAL,
  errorMessage,
  refuse,
  type BillingResult,
} from "./http";

export interface CheckoutCodeAccepted {
  /** The kind of code saved on the account. */
  affiliateType: AffiliateType;
  /** Whether this code can give a first month at 30% off (coach or creator). */
  firstMonthGranted: boolean;
}

const UNAVAILABLE = (detail: string) =>
  refuse(
    "checkout_unavailable",
    502,
    "That code couldn't be checked. Try again in a moment.",
    detail,
  );

export async function applyCheckoutCode(params: {
  admin: SupabaseClient;
  user: CheckoutUser | null;
  body: unknown;
  limiter: CodeAttemptLimiter;
}): Promise<BillingResult<CheckoutCodeAccepted>> {
  const { admin, user, limiter } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };

  try {
    if (!(await limiter(user.id))) {
      return refuse(
        "rate_limited",
        429,
        "Too many codes tried. Try again in an hour.",
        "code_attempts",
      );
    }
  } catch (error) {
    console.error("[billing] code attempt limit failed", {
      userId: user.id,
      error: errorMessage(error),
    });
    return UNAVAILABLE("limit_failed");
  }

  const code = parseReferralCode(
    (params.body as { code?: unknown } | null)?.code,
  );
  if (!code) {
    return refuse("invalid_code", 400, "That code isn't valid.", "bad_code");
  }

  const { data: row, error } = await admin
    .from("users")
    .select(
      "referred_by_affiliate_id, plan, plan_status, stripe_subscription_id",
    )
    .eq("id", user.id)
    .maybeSingle<{
      referred_by_affiliate_id?: string | null;
      plan: string | null;
      plan_status: string | null;
      stripe_subscription_id: string | null;
    }>();
  if (error || !row) {
    if (error) {
      console.error("[billing] could not read the buyer for a code", {
        userId: user.id,
        error: error.message,
      });
    }
    return UNAVAILABLE(error ? "user_read" : "no_user_row");
  }
  if (row.referred_by_affiliate_id) {
    return refuse(
      "code_not_allowed",
      409,
      "Your account already has a code.",
      "has_code",
    );
  }
  if (
    row.stripe_subscription_id !== null ||
    row.plan_status !== null ||
    isPaidPlanId(row.plan) ||
    (await hasPaidForHours(admin, user.id))
  ) {
    return refuse(
      "code_not_allowed",
      409,
      "Codes are for your first plan.",
      "has_paid",
    );
  }

  const type = await claimReferral(
    admin,
    { id: user.id, email: user.email },
    { code, plan: null },
    { typedAtCheckout: true },
  );
  if (!type) {
    return refuse("invalid_code", 404, "That code isn't valid.", "no_match");
  }
  return {
    ok: true,
    value: {
      affiliateType: type,
      firstMonthGranted: referralGivesFirstMonth(type),
    },
  };
}

/** Bought extra hours: a payment, so a code can no longer be added. */
async function hasPaidForHours(
  admin: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("video_credits")
    .select("id")
    .eq("user_id", userId)
    .eq("source", "purchase");
  if (error) throw new Error(`purchase read: ${error.message}`);
  return (data?.length ?? 0) > 0;
}
