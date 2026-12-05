/**
 * "Apply" on a code typed at checkout (board 2b) — server only.
 *
 * `POST /api/billing/checkout/code { code }` checks the code and says whose
 * it is; it saves nothing. The dialog then opens checkout with the code
 * (`startCheckout`'s `code`), which checks it once more and makes the one
 * `firstMonthDiscount()` decision; the code is saved on the account when the
 * first invoice is paid (the Stripe webhook), so "Remove" before paying
 * leaves no trace.
 *
 * In order:
 *  1. signed in, else 401;
 *  2. under `CODE_REFUSALS_PER_HOUR` refused codes this hour, else 429
 *     `rate_limited`;
 *  3. an account with no saved code that has never paid, else 409
 *     `code_not_allowed` (the entry is not shown to them; not counted);
 *  4. a well-formed code nobody else's rules refuse, else `invalid_code`
 *     with `clientDetail.reason`: `malformed` (400), `unknown` (404),
 *     `ended` (410), `own` (409). Each of these is one refusal.
 *
 * A player's invite code is accepted; it never changes the price
 * (`firstMonthGranted: false`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { parseReferralCode } from "@/lib/billing/referral";
import { isPaidPlanId } from "@/lib/stripe/prices";
import type { CodeAttemptLimiter } from "@/lib/services/affiliates/code-attempts";
import { checkCode } from "@/lib/services/affiliates/code-check";
import { referralGivesFirstMonth } from "@/lib/services/affiliates/referral";
import type { AffiliateType } from "@/lib/services/affiliates/types";
import type { CheckoutCodeAccount } from "@/lib/billing/checkout-code-view";

import type { CheckoutUser } from "./checkout";
import {
  SIGN_IN_REFUSAL,
  billingRefusal,
  errorMessage,
  refuse,
  type BillingResult,
} from "./http";

export interface CheckoutCodeAccepted {
  /** The kind of code. */
  affiliateType: AffiliateType;
  /** Whose code it is, as the strip names them: "Coach Rivera". */
  ownerName: string;
  /** Whether it can give the first month at 30% off (coach or creator). */
  firstMonthGranted: boolean;
}

export type CodeRefusalReason = "malformed" | "unknown" | "ended" | "own";

/** Board 2b's words for each refusal. */
export const CODE_REFUSAL_MESSAGES: Record<CodeRefusalReason, string> = {
  malformed: "We don't know that code. Check the spelling, or leave it blank.",
  unknown: "We don't know that code. Check the spelling, or leave it blank.",
  ended: "That code has ended.",
  own: "That's your own code. Share it from Settings › Plan instead.",
};

const STATUS: Record<CodeRefusalReason, number> = {
  malformed: 400,
  unknown: 404,
  ended: 410,
  own: 409,
};

export function codeRefusal(reason: CodeRefusalReason) {
  return {
    ok: false as const,
    error: {
      ...billingRefusal(
        "invalid_code",
        STATUS[reason],
        CODE_REFUSAL_MESSAGES[reason],
        reason,
      ),
      clientDetail: { reason },
    },
  };
}

const UNAVAILABLE = (detail: string) =>
  refuse(
    "checkout_unavailable",
    502,
    "That code couldn't be checked. Try again in a moment.",
    detail,
  );

interface BuyerRow {
  referred_by_affiliate_id?: string | null;
  plan: string | null;
  plan_status: string | null;
  stripe_subscription_id: string | null;
}

/**
 * The buyer's rows as read elsewhere in the same request
 * (own-rows-server.ts), so Settings › Plan reads them once.
 */
export interface BuyerReads {
  readRow: () => Promise<BuyerRow | null>;
  readPurchased: () => Promise<boolean>;
}

/** The buyer's row and whether they have ever paid. Throws on a failed read. */
async function readBuyer(
  admin: SupabaseClient,
  userId: string,
  reads?: BuyerReads,
): Promise<{ row: BuyerRow; paid: boolean } | null> {
  const row = reads ? await reads.readRow() : await readBuyerRow(admin, userId);
  if (!row) return null;
  if (
    row.stripe_subscription_id !== null ||
    row.plan_status !== null ||
    isPaidPlanId(row.plan)
  ) {
    return { row, paid: true };
  }
  if (reads) return { row, paid: await reads.readPurchased() };
  const credits = await admin
    .from("video_credits")
    .select("id")
    .eq("user_id", userId)
    .eq("source", "purchase");
  if (credits.error) throw new Error(`purchase read: ${credits.error.message}`);
  return { row, paid: (credits.data?.length ?? 0) > 0 };
}

async function readBuyerRow(
  admin: SupabaseClient,
  userId: string,
): Promise<BuyerRow | null> {
  const { data, error } = await admin
    .from("users")
    .select(
      "referred_by_affiliate_id, plan, plan_status, stripe_subscription_id",
    )
    .eq("id", userId)
    .maybeSingle<BuyerRow>();
  if (error) throw new Error(`buyer read: ${error.message}`);
  return data;
}

/**
 * Whether the account may add a code: none saved, never paid. Throws on a
 * failed read.
 */
export async function codeEntryAllowed(
  admin: SupabaseClient,
  userId: string,
): Promise<"ok" | "has_code" | "has_paid" | "no_user"> {
  const buyer = await readBuyer(admin, userId);
  if (!buyer) return "no_user";
  if (buyer.row.referred_by_affiliate_id) return "has_code";
  return buyer.paid ? "has_paid" : "ok";
}

/**
 * What the plan checkout dialog shows about codes (boards 2 and 2b): the
 * saved code of an account that has never paid, "Have a code?" for one with
 * none, and nothing for anyone else (a code that has ended included).
 * Never throws: a failed read shows nothing, and checkout decides anyway.
 */
export async function readCheckoutCode(
  admin: SupabaseClient,
  userId: string,
  reads?: BuyerReads,
): Promise<CheckoutCodeAccount | null> {
  try {
    const buyer = await readBuyer(admin, userId, reads);
    if (!buyer || buyer.paid) return null;
    const savedId = buyer.row.referred_by_affiliate_id;
    if (!savedId) return { kind: "entry" };
    const { data: affiliate, error: affiliateError } = await admin
      .from("affiliates")
      .select("code, name, type, active")
      .eq("id", savedId)
      .maybeSingle<{
        code: string;
        name: string;
        type: AffiliateType;
        active: boolean;
      }>();
    if (affiliateError)
      throw new Error(`affiliate read: ${affiliateError.message}`);
    if (!affiliate?.active) return null;
    return {
      kind: "saved",
      code: affiliate.code,
      ownerName: affiliate.name,
      affiliateType: affiliate.type,
    };
  } catch (error) {
    console.error("[billing] could not read the checkout code", {
      userId,
      error: errorMessage(error),
    });
    return null;
  }
}

export async function applyCheckoutCode(params: {
  admin: SupabaseClient;
  user: CheckoutUser | null;
  body: unknown;
  limiter: CodeAttemptLimiter;
}): Promise<BillingResult<CheckoutCodeAccepted>> {
  const { admin, user, limiter } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };

  try {
    if (!(await limiter.allowed(user.id))) {
      return refuse(
        "rate_limited",
        429,
        "Too many tries. Try again later.",
        "code_refusals",
      );
    }

    const entry = await codeEntryAllowed(admin, user.id);
    if (entry === "no_user") return UNAVAILABLE("no_user_row");
    if (entry !== "ok") {
      return refuse(
        "code_not_allowed",
        409,
        entry === "has_code"
          ? "Your account already has a code."
          : "Codes are for your first plan.",
        entry,
      );
    }

    const code = parseReferralCode(
      (params.body as { code?: unknown } | null)?.code,
    );
    const checked = code
      ? await checkCode(admin, user, code)
      : ({ ok: false, reason: "malformed" } as const);
    if (!checked.ok) {
      await limiter.refused(user.id);
      return codeRefusal(checked.reason);
    }
    return {
      ok: true,
      value: {
        affiliateType: checked.affiliate.type,
        ownerName: checked.affiliate.name,
        firstMonthGranted: referralGivesFirstMonth(checked.affiliate.type),
      },
    };
  } catch (error) {
    console.error("[billing] could not check a checkout code", {
      userId: user.id,
      error: errorMessage(error),
    });
    return UNAVAILABLE("code_check");
  }
}
