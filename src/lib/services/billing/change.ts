/**
 * A move to a smaller plan, or from yearly to monthly, at renewal: nothing is
 * charged today, the account keeps what it paid for until the period ends,
 * and the next period bills the new Price (`plan-change.ts` says which moves
 * these are). Server only.
 *
 * It is a Stripe subscription schedule with two phases: the current period as
 * it stands, then one period on the new Price, after which the schedule
 * releases itself and the subscription carries on (`end_behavior: release`).
 * Nothing is written to our own row here. When the second phase starts Stripe
 * sends `customer.subscription.updated` with the new Price, and the webhook
 * moves the plan as it does for any other change (`planForPrice()`).
 *
 * Only a schedule this file made is ever touched: it carries
 * `metadata.kind = PLAN_CHANGE_SCHEDULE`. One set in the Dashboard is
 * somebody's deliberate arrangement and is refused, as cancel and upgrade
 * refuse it.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  changeAtRenewalFor,
  samePlanAt,
  type PlanAt,
} from "@/lib/billing/plan-change";
import { expandableId } from "@/lib/services/credits/checkout";
import {
  planForPrice,
  priceIdFor,
  PAID_PLAN_IDS,
  PLAN_PERIODS,
} from "@/lib/stripe/prices";
import type { CheckoutUser } from "./checkout";
import {
  errorMessage,
  refuse,
  SIGN_IN_REFUSAL,
  type BillingResult,
} from "./http";
import {
  isMissingResource,
  readBillingUser,
  subscriptionPrice,
} from "./subscription";

/** `metadata.kind` on a schedule this file made. */
export const PLAN_CHANGE_SCHEDULE = "advantage_plan_change";

/** A change waiting for renewal, as the Plan page and the dialog read it. */
export interface PendingChange {
  to: PlanAt;
  /** The instant it takes effect: the end of the current period, ISO. */
  on: string;
}

export type ChangeRequest = { keep: true } | { keep: false; to: PlanAt };

/** `{ keep: true }` takes a change back; `{ plan, period }` asks for one. */
export function readChangeRequest(
  body: Record<string, unknown>,
): ChangeRequest | null {
  if (body.keep === true) return { keep: true };
  if (body.keep !== undefined) return null;
  const plan = PAID_PLAN_IDS.find((id) => id === body.plan);
  const period = PLAN_PERIODS.find((p) => p === body.period);
  return plan && period ? { keep: false, to: { plan, period } } : null;
}

type Schedule = Stripe.SubscriptionSchedule;

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/**
 * The change a schedule holds, when it is ours and has not happened yet.
 * Null for a Dashboard schedule, and for ours once its second phase has
 * begun: the schedule lingers for that one period before it releases, and by
 * then the "change" is simply the plan the account is on.
 */
export function pendingChangeOf(
  schedule: Schedule | string | null | undefined,
): PendingChange | null {
  if (!schedule || typeof schedule === "string") return null;
  if (schedule.metadata?.kind !== PLAN_CHANGE_SCHEDULE) return null;
  if (schedule.status !== "active" && schedule.status !== "not_started") {
    return null;
  }
  const now = schedule.current_phase;
  if (!now) return null;
  const later = schedule.phases.some((p) => p.start_date >= now.end_date);
  if (!later) return null;
  const plan = PAID_PLAN_IDS.find((id) => id === schedule.metadata?.to_plan);
  const period = PLAN_PERIODS.find((p) => p === schedule.metadata?.to_period);
  return plan && period
    ? { to: { plan, period }, on: iso(now.end_date) }
    : null;
}

/** Whether a subscription's schedule is one this file made. */
function isOurs(schedule: Schedule): boolean {
  return schedule.metadata?.kind === PLAN_CHANGE_SCHEDULE;
}

/** A phase's discounts, as the update call takes them back. */
function keptDiscounts(
  phase: Stripe.SubscriptionSchedule.Phase,
): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] {
  type Kept = Stripe.SubscriptionScheduleUpdateParams.Phase.Discount;
  return (phase.discounts ?? []).flatMap((d): Kept[] => {
    const discount = expandableId(d.discount as string | { id: string } | null);
    if (discount) return [{ discount }];
    const coupon = expandableId(d.coupon as string | { id: string } | null);
    if (coupon) return [{ coupon }];
    const promotion = expandableId(
      d.promotion_code as string | { id: string } | null,
    );
    return promotion ? [{ promotion_code: promotion }] : [];
  });
}

const unavailable = (keep: boolean) =>
  refuse(
    "checkout_unavailable",
    502,
    keep
      ? "The plan couldn't be kept. Try again in a moment."
      : "The change couldn't be scheduled. Try again in a moment.",
    "stripe_error",
  );

/**
 * Schedule the change, or (`keep`) take a scheduled one back. Answers the
 * change now waiting, or null when none is.
 */
export async function setPlanChange(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser | null;
  request: ChangeRequest;
}): Promise<BillingResult<{ change: PendingChange | null }>> {
  const { stripe, admin, user, request } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };
  const keep = request.keep;
  const noSubscription = (detail: string) =>
    refuse("no_subscription", 409, "You don't have a plan to change.", detail);

  try {
    const row = await readBillingUser(admin, "id", user.id);
    if (!row?.stripe_subscription_id || !row.stripe_customer_id) {
      return noSubscription("no_subscription_on_row");
    }
    const subscription = await stripe.subscriptions.retrieve(
      row.stripe_subscription_id,
      { expand: ["schedule"] },
    );
    if (
      expandableId(subscription.customer as string | { id: string } | null) !==
      row.stripe_customer_id
    ) {
      return noSubscription("customer_mismatch");
    }
    if (subscription.status === "past_due") {
      return refuse(
        "past_due",
        409,
        "Your last payment failed. Update your card in Manage billing first.",
        "past_due",
      );
    }
    if (
      subscription.status !== "active" &&
      subscription.status !== "trialing"
    ) {
      return noSubscription(`status_${subscription.status}`);
    }

    const held =
      subscription.schedule && typeof subscription.schedule !== "string"
        ? subscription.schedule
        : null;
    if (subscription.schedule && (!held || !isOurs(held))) {
      return refuse(
        "has_schedule",
        409,
        "A change to your plan is already scheduled. Contact us to change it.",
        "has_schedule",
      );
    }

    if (keep) {
      // Nothing waiting (or it already happened): the plan is already kept.
      if (held && pendingChangeOf(held)) {
        await stripe.subscriptionSchedules.release(held.id);
      }
      return { ok: true, value: { change: null } };
    }

    // A plan set to end is kept first: a schedule and a cancellation cannot
    // both own how the period ends.
    if (subscription.cancel_at_period_end || subscription.cancel_at) {
      return refuse(
        "plan_ending",
        409,
        "Your plan is set to end. Keep it first, then change it.",
        "plan_ending",
      );
    }

    const current = planForPrice(subscriptionPrice(subscription));
    if (!current || !samePlanAt(changeAtRenewalFor(current), request.to)) {
      return refuse(
        "not_a_change",
        409,
        "That change isn't available on your plan.",
        current ? `${current.plan}_${current.period}` : "unknown_price",
      );
    }
    const already = pendingChangeOf(held);
    if (already && samePlanAt(already.to, request.to)) {
      return { ok: true, value: { change: already } };
    }
    const price = await priceIdFor(stripe, request.to.plan, request.to.period);
    if (!price) {
      return refuse(
        "price_not_configured",
        503,
        "That plan isn't available right now. Try again later.",
        `${request.to.plan}_${request.to.period}`,
      );
    }

    const schedule =
      held ??
      (await stripe.subscriptionSchedules.create({
        from_subscription: subscription.id,
      }));
    const now =
      schedule.phases.find(
        (p) => p.start_date === schedule.current_phase?.start_date,
      ) ?? schedule.phases[0];
    if (!now) return unavailable(false);
    const discounts = keptDiscounts(now);
    // Every phase to keep is passed back: Stripe unsets what is left out.
    const updated = await stripe.subscriptionSchedules
      .update(schedule.id, {
        end_behavior: "release",
        proration_behavior: "none",
        metadata: {
          kind: PLAN_CHANGE_SCHEDULE,
          to_plan: request.to.plan,
          to_period: request.to.period,
          user_id: user.id,
        },
        phases: [
          {
            items: now.items.map((item) => ({
              price: expandableId(item.price as string | { id: string })!,
              quantity: item.quantity ?? 1,
            })),
            start_date: now.start_date,
            end_date: now.end_date,
            ...(discounts.length > 0 ? { discounts } : {}),
          },
          {
            items: [{ price, quantity: 1 }],
            iterations: 1,
            proration_behavior: "none",
            ...(discounts.length > 0 ? { discounts } : {}),
          },
        ],
      })
      .catch(async (error: unknown) => {
        // A schedule made just now carries no mark of ours until this call
        // lands. Left behind, it reads as one set in the Dashboard and
        // refuses every change, cancellation and upgrade after it.
        if (!held) {
          await stripe.subscriptionSchedules
            .release(schedule.id)
            .catch((release: unknown) =>
              console.error(
                "[billing] could not release a half-made plan change",
                {
                  userId: user.id,
                  scheduleId: schedule.id,
                  error: errorMessage(release),
                },
              ),
            );
        }
        throw error;
      });
    return { ok: true, value: { change: pendingChangeOf(updated) } };
  } catch (error) {
    if (isMissingResource(error)) return noSubscription("missing_in_stripe");
    console.error("[billing] could not change the plan at renewal", {
      userId: user.id,
      keep,
      error: errorMessage(error),
    });
    return unavailable(keep);
  }
}

/** A subscription's schedule as an object, read when it came as an id. */
async function scheduleOf(
  stripe: Stripe,
  schedule: Schedule | string,
): Promise<Schedule> {
  return typeof schedule === "string"
    ? stripe.subscriptionSchedules.retrieve(schedule)
    : schedule;
}

/** Whether the subscription's schedule is one this file made. */
export async function ownScheduleHeld(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<boolean> {
  if (!subscription.schedule) return false;
  return isOurs(await scheduleOf(stripe, subscription.schedule));
}

/**
 * Takes this file's own schedule off a subscription, so a cancellation or an
 * upgrade can go ahead: either replaces what the account asked for before.
 * A Dashboard schedule is left alone (false). Never throws on "already gone".
 */
export async function releaseOwnSchedule(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<"none" | "released" | "foreign"> {
  if (!subscription.schedule) return "none";
  const id = expandableId(subscription.schedule as string | { id: string });
  if (!id) return "none";
  const schedule = await scheduleOf(stripe, subscription.schedule);
  if (!isOurs(schedule)) return "foreign";
  if (schedule.status === "active" || schedule.status === "not_started") {
    await stripe.subscriptionSchedules.release(id);
  }
  return "released";
}
