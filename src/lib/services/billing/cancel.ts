/**
 * Cancel a plan at the end of what has been paid for, and take that back —
 * server only. The same change Stripe's portal makes, from Settings › Plan.
 *
 * Nothing is written here: the plan stays until the period ends, so the row
 * does not change, and `customer.subscription.deleted` clears it when it does
 * end. Settings › Plan reads the scheduled end from Stripe
 * (`readPlanRenewal()`). Both directions set a state rather than toggle one,
 * so a second press, or the other tab's, changes nothing.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import { expandableId } from "@/lib/services/credits/checkout";
import {
  SIGN_IN_REFUSAL,
  errorMessage,
  refuse,
  type BillingResult,
} from "./http";
import { ownScheduleHeld, releaseOwnSchedule } from "./change";
import type { CheckoutUser } from "./checkout";
import {
  isMissingResource,
  keepRenewing,
  readBillingUser,
  subscriptionPeriod,
} from "./subscription";

export interface PlanEnding {
  /** Whether the plan now ends instead of renewing. */
  ends: boolean;
  /** When it ends, an ISO instant. Null when it renews. */
  on: string | null;
}

/** `keep: true` takes a cancellation back; otherwise the plan is cancelled. */
export function readCancelRequest(
  body: Record<string, unknown>,
): { keep: boolean } | null {
  if (body.keep === undefined) return { keep: false };
  return typeof body.keep === "boolean" ? { keep: body.keep } : null;
}

/** Whether Stripe has the subscription ending, and when. */
function endingOf(subscription: Stripe.Subscription): PlanEnding {
  if (subscription.cancel_at) {
    return {
      ends: true,
      on: new Date(subscription.cancel_at * 1000).toISOString(),
    };
  }
  return subscription.cancel_at_period_end
    ? { ends: true, on: subscriptionPeriod(subscription).end }
    : { ends: false, on: null };
}

export async function setPlanEnding(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser | null;
  keep: boolean;
}): Promise<BillingResult<PlanEnding>> {
  const { stripe, admin, user, keep } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };

  const noSubscription = (detail: string) =>
    refuse(
      "no_subscription",
      409,
      keep
        ? "That plan has already ended. Choose a plan to start again."
        : "You don't have a plan to cancel.",
      detail,
    );

  try {
    const row = await readBillingUser(admin, "id", user.id);
    if (!row?.stripe_subscription_id || !row.stripe_customer_id) {
      return noSubscription("no_subscription_on_row");
    }
    const subscription = await stripe.subscriptions.retrieve(
      row.stripe_subscription_id,
    );
    if (
      expandableId(subscription.customer as string | { id: string } | null) !==
      row.stripe_customer_id
    ) {
      return noSubscription("customer_mismatch");
    }
    // An unpaid renewal is still being retried: ending at the period's end
    // would not stop that charge, so it is settled in Manage billing.
    if (subscription.status === "past_due") {
      return refuse(
        "past_due",
        409,
        "Your last payment failed. Use Manage billing to cancel.",
        "past_due",
      );
    }
    if (
      subscription.status !== "active" &&
      subscription.status !== "trialing"
    ) {
      return noSubscription(`status_${subscription.status}`);
    }

    // A schedule set in the Dashboard owns how the subscription ends; Stripe
    // refuses both directions under one, and our flags do not say its end.
    // Our own change-at-renewal schedule (`change.ts`) gives way to a
    // cancellation: ending the plan replaces moving to a smaller one.
    const scheduled = keep
      ? subscription.schedule
        ? "foreign"
        : "none"
      : await releaseOwnSchedule(stripe, subscription);
    if (keep && subscription.schedule) {
      // Nothing of a cancellation's to take back under a schedule; a change
      // waiting for renewal is taken back by the change endpoint.
      const held = await ownScheduleHeld(stripe, subscription);
      if (held) return { ok: true, value: endingOf(subscription) };
    }
    if (scheduled === "foreign") {
      return refuse(
        "has_schedule",
        409,
        keep
          ? "A change to your plan is already scheduled. Contact us to keep your plan."
          : "A change to your plan is already scheduled. Contact us to cancel your plan.",
        "has_schedule",
      );
    }

    const before = endingOf(subscription);
    if (before.ends === !keep) return { ok: true, value: before };

    const after = await stripe.subscriptions.update(
      subscription.id,
      keep ? keepRenewing(subscription) : { cancel_at_period_end: true },
    );
    return { ok: true, value: endingOf(after) };
  } catch (error) {
    if (isMissingResource(error)) return noSubscription("missing_in_stripe");
    console.error("[billing] could not change whether the plan ends", {
      userId: user.id,
      keep,
      error: errorMessage(error),
    });
    return refuse(
      "checkout_unavailable",
      502,
      keep
        ? "The plan couldn't be kept. Try again in a moment."
        : "The plan couldn't be canceled. Try again in a moment.",
      "stripe_error",
    );
  }
}
