/**
 * Ending a customer's billing before their account is deleted — server only,
 * service role. `deleteAccount()` is the one caller.
 *
 * Deleting the `users` row does not touch Stripe: a subscription left behind
 * goes on charging a card for an account that no longer exists, with no page
 * left to cancel it from. So every subscription of the customer that still
 * holds a slot is cancelled NOW, and the subscription id on our row with
 * them, before anything is deleted.
 *
 * Open Checkout Sessions are expired first, best effort: a payment page left
 * open in another tab must not start a new subscription after this, and one
 * paid just before it is in the list read next.
 *
 * An account with no customer and no subscription never calls Stripe and
 * needs no Stripe configuration — the client is loaded only past that point.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingColumn } from "@/lib/supabase/missing-function";
import { errorMessage } from "./http";
import {
  isMissingResource,
  readBillingUser,
  subscriptionOccupies,
  type BillingUser,
} from "./subscription";

const PAGE = 100;

/**
 * Only a Stripe that ANSWERED "no such customer" is an empty list: deleted,
 * or an id of the other mode, which this key has nothing to cancel for.
 */
async function customerSubscriptions(
  stripe: Stripe,
  customer: string,
): Promise<Pick<Stripe.Subscription, "id" | "status">[]> {
  const all: Pick<Stripe.Subscription, "id" | "status">[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    let page: Stripe.ApiList<Stripe.Subscription>;
    try {
      page = await stripe.subscriptions.list({
        customer,
        status: "all",
        limit: PAGE,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
    } catch (error) {
      if (isMissingResource(error)) return all;
      throw error;
    }
    all.push(...page.data);
    startingAfter = page.data.at(-1)?.id;
    if (!page.has_more || !startingAfter) return all;
  }
}

async function expireOpenCheckouts(
  stripe: Stripe,
  customer: string,
): Promise<void> {
  try {
    const { data } = await stripe.checkout.sessions.list({
      customer,
      status: "open",
      limit: PAGE,
    });
    await Promise.all(
      data.map(async (session) => {
        try {
          await stripe.checkout.sessions.expire(session.id);
        } catch (error) {
          console.error("[account delete] could not expire a checkout:", {
            sessionId: session.id,
            error: errorMessage(error),
          });
        }
      }),
    );
  } catch (error) {
    if (isMissingResource(error)) return;
    console.error("[account delete] could not list open checkouts:", {
      customer,
      error: errorMessage(error),
    });
  }
}

/**
 * `{ ok: true }` once nothing of this user's can be charged again, with how
 * many subscriptions that ended. `{ ok: false }` (logged) when that is not
 * certain: the caller must delete nothing. Never throws; safe to run again.
 */
export async function endBillingForDeletion(
  admin: SupabaseClient,
  userId: string,
  loadStripe: () => Promise<Stripe> = async () =>
    (await import("@/lib/stripe/client")).stripe,
): Promise<{ ok: true; cancelled: number } | { ok: false }> {
  try {
    let row: BillingUser | null;
    try {
      row = await readBillingUser(admin, "id", userId);
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause;
      // No billing columns on this database: nobody can have subscribed.
      if (cause && isMissingColumn(cause)) return { ok: true, cancelled: 0 };
      throw error;
    }
    const customer = row?.stripe_customer_id ?? null;
    const held = row?.stripe_subscription_id ?? null;
    if (!customer && !held) return { ok: true, cancelled: 0 };

    const stripe = await loadStripe();
    let listed: Awaited<ReturnType<typeof customerSubscriptions>> = [];
    if (customer) {
      await expireOpenCheckouts(stripe, customer);
      listed = await customerSubscriptions(stripe, customer);
    }
    const ids = listed.filter(subscriptionOccupies).map(({ id }) => id);
    // The one our row names, unless the list already said how it ended.
    if (held && !listed.some(({ id }) => id === held)) ids.push(held);

    let cancelled = 0;
    for (const id of ids) {
      try {
        await stripe.subscriptions.cancel(id, {
          invoice_now: false,
          prorate: false,
        });
        cancelled += 1;
      } catch (error) {
        // Already ended, or not in this mode: nothing to charge.
        if (!isMissingResource(error)) throw error;
      }
    }
    return { ok: true, cancelled };
  } catch (error) {
    console.error("[account delete] could not end the billing:", {
      userId,
      error: errorMessage(error),
    });
    return { ok: false };
  }
}
