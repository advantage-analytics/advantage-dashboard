/**
 * Whether a subscriber's plan renews or ends, for Settings › Plan — server
 * only, service role for the one row's subscription id.
 *
 * A scheduled cancellation is not on our row (the plan stays until the period
 * ends), so it is read from Stripe when the page loads: one call, two
 * seconds, no retry. A page that cannot tell says neither.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { PlanRenewal } from "@/lib/billing/plan-page-view";
import { isPaidPlanId } from "@/lib/stripe/prices";
import { errorMessage } from "./http";
import { pendingChangeOf } from "./change";
import { readBillingUser } from "./subscription";

const TIMEOUT_MS = 2000;

const UNKNOWN: PlanRenewal = { kind: "unknown" };

/**
 * What the next renewal charges before tax, in cents: the subscription's own
 * Price times its quantity, less a percent-off code that still runs when the
 * period ends. Founding prices are locked to the subscription, so this is the
 * figure to print, never the plan's list price. Null when the subscription
 * does not say (no item, a metered or tiered Price, an amount-off coupon),
 * and the page falls back to the list price.
 */
export function renewalAmountCents(
  subscription: Pick<
    Stripe.Subscription,
    "items" | "discount" | "current_period_end"
  >,
): number | null {
  const items = subscription.items?.data ?? [];
  if (items.length !== 1) return null;
  const unit = items[0].price?.unit_amount;
  if (typeof unit !== "number") return null;
  const base = unit * (items[0].quantity ?? 1);

  const discount = subscription.discount;
  if (!discount) return base;
  // A code that has run out by the renewal takes nothing off it.
  if (
    typeof discount.end === "number" &&
    discount.end <= subscription.current_period_end
  ) {
    return base;
  }
  const percent = discount.coupon?.percent_off;
  if (typeof percent !== "number") return null;
  return Math.round(base * (1 - percent / 100));
}

/** Never throws: anything it cannot read is `unknown`. */
export async function readPlanRenewal(
  admin: SupabaseClient,
  userId: string,
  loadStripe: () => Promise<Stripe> = async () =>
    (await import("@/lib/stripe/client")).stripe,
): Promise<PlanRenewal> {
  try {
    const row = await readBillingUser(admin, "id", userId);
    if (!row?.stripe_subscription_id || !isPaidPlanId(row.plan)) return UNKNOWN;

    const stripe = await loadStripe();
    const subscription = await stripe.subscriptions.retrieve(
      row.stripe_subscription_id,
      // The schedule too: a move to a smaller plan waiting for renewal.
      { expand: ["schedule"] },
      { timeout: TIMEOUT_MS, maxNetworkRetries: 0 },
    );
    // `cancel_at` is filled for a cancel at period end too.
    if (subscription.cancel_at_period_end || subscription.cancel_at) {
      return {
        kind: "ends",
        on: subscription.cancel_at
          ? new Date(subscription.cancel_at * 1000).toISOString()
          : null,
      };
    }
    if (subscription.status !== "active" && subscription.status !== "trialing")
      return UNKNOWN;
    const amountCents = renewalAmountCents(subscription);
    const pending = pendingChangeOf(subscription.schedule);
    return {
      kind: "renews",
      ...(amountCents === null ? {} : { amountCents }),
      ...(pending
        ? { change: { to: pending.to, effectiveOn: pending.on.slice(0, 10) } }
        : {}),
    };
  } catch (error) {
    console.error("[billing] could not read whether the plan renews", {
      userId,
      error: errorMessage(error),
    });
    return UNKNOWN;
  }
}
