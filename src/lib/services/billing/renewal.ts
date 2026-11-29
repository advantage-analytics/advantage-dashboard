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
import { readBillingUser } from "./subscription";

const TIMEOUT_MS = 2000;

const UNKNOWN: PlanRenewal = { kind: "unknown" };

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
      {},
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
    return subscription.status === "active" ||
      subscription.status === "trialing"
      ? { kind: "renews" }
      : UNKNOWN;
  } catch (error) {
    console.error("[billing] could not read whether the plan renews", {
      userId,
      error: errorMessage(error),
    });
    return UNKNOWN;
  }
}
