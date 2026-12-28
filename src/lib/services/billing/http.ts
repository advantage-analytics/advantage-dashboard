/**
 * Refusals the billing routes answer, in the `{ error, code?, detail? }`
 * shape every route here uses (`errorResponse()` in `match-video/http.ts`).
 * `code` is what a client branches on; `detail` names the cause for logs and
 * tests and is dropped in production.
 */

import {
  errorResponse,
  jsonResponse,
  type MatchVideoHttpError,
} from "@/lib/services/match-video/http";

/** A thrown value as the string the billing logs carry. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export type BillingRefusalCode =
  | "unauthenticated"
  | "invalid_request"
  /** Plans and hours are not being sold yet — `plansOnSale()`. */
  | "plans_not_on_sale"
  /**
   * A Stripe object this needs is not in the environment: a price, the
   * first-month coupon, or the portal configuration.
   */
  | "price_not_configured"
  /**
   * Already on a subscription: a change goes through upgrade, not checkout.
   * Also what confirm answers for a second subscription that was paid anyway
   * and has been cancelled and refunded (`detail: "duplicate_subscription"`).
   */
  | "already_subscribed"
  /** The match cannot be sent for verification (verified, sent, not analysed). */
  | "match_not_verifiable"
  /** No subscription to upgrade, open a portal for, or change. */
  | "no_subscription"
  /**
   * Not one of the two changes charged today (Player → Player Pro on the same
   * period, monthly → yearly on the same plan) on a healthy subscription.
   */
  | "not_an_upgrade"
  /** The last payment failed: the card is fixed before any plan change. */
  | "past_due"
  /** A change is already scheduled for renewal, so no other can be made. */
  | "has_schedule"
  /** Not a move that waits for renewal from the plan the account is on. */
  | "not_a_change"
  /** The plan is set to end: it is kept first, then changed. */
  | "plan_ending"
  /** The card on file was declined; nothing was changed. */
  | "payment_failed"
  /** The same upgrade is already being made, or was just tried. */
  | "upgrade_in_progress"
  /** This period's invoice is not paid yet, so there is no credit to work out. */
  | "invoice_pending"
  /** The amount the dialog showed is no longer the amount. */
  | "quote_changed"
  | "checkout_unavailable"
  | "not_found"
  | "not_paid"
  /** The checkout this one would replace was paid after all. */
  | "payment_found"
  /** The $14 / $60 packs are no longer sold. */
  | "packs_retired"
  /** A typed checkout code that is not an active affiliate's, or is the buyer's own. */
  | "invalid_code"
  /** The account already has a code, or has paid before: no code can be added. */
  | "code_not_allowed"
  /** Too many codes tried this hour (`CODE_ATTEMPTS_PER_HOUR`). */
  | "rate_limited";

export type BillingRefusal = Omit<MatchVideoHttpError, "code"> & {
  code: BillingRefusalCode;
  /** What a client branches on beyond the code; sent in production too. */
  clientDetail?: Readonly<Record<string, unknown>>;
};

export function billingRefusal(
  code: BillingRefusalCode,
  status: number,
  message: string,
  detail: string,
): BillingRefusal {
  return { code, status, message, detail };
}

/** A `BillingRefusal` as the type `errorResponse()` takes. */
export function asHttpError(refusal: BillingRefusal): MatchVideoHttpError {
  return refusal as unknown as MatchVideoHttpError;
}

export type BillingResult<T> =
  { ok: true; value: T } | { ok: false; error: BillingRefusal };

/** The route's answer for a service result: the value, or the refusal. */
export function billingResponse<T>(result: BillingResult<T>): Response {
  return result.ok
    ? jsonResponse(result.value)
    : errorResponse(asHttpError(result.error), result.error.clientDetail);
}

export function refuse(
  code: BillingRefusalCode,
  status: number,
  message: string,
  detail: string,
): { ok: false; error: BillingRefusal } {
  return { ok: false, error: billingRefusal(code, status, message, detail) };
}

export const SIGN_IN_REFUSAL = billingRefusal(
  "unauthenticated",
  401,
  "Sign in to continue.",
  "no_session",
);
