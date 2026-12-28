/**
 * Plan and extra-hours checkout — server only.
 *
 * The dialog draws the page itself around Stripe's own card and address fields
 * (`ui_mode: "elements"`) and never redirects: the upload wizard's picked
 * video is an in-memory `File`, and a redirect would lose it. Stripe Tax is
 * on, cards only (so nothing needs a return address), and the statement
 * descriptor is the account's own setting.
 *
 * Two kinds, one endpoint (`POST /api/billing/checkout`):
 *
 *   { kind: "plan", plan, period }   `mode: "subscription"` on that plan's
 *                                    Price. The code discount is added HERE
 *                                    and only here — see `firstMonthDiscount`.
 *   { kind: "hours", hours }         `mode: "payment"`, 1–50 whole hours of
 *                                    the plan's extra-hour Price: AI ($5) on
 *                                    Player, verified ($35) on Player
 *                                    Verified. Subscribers only.
 *
 * Nothing in the body names an account, a price, an amount or a discount:
 * the buyer is the signed-in user and every figure is the plan module's.
 *
 * Fulfilment has two callers that must agree — the webhook and
 * `/api/billing/confirm` — and do by sharing `fulfilHoursCheckout()` (one
 * `video_credits` row per Checkout Session, by its unique columns) and
 * `syncSubscription()` (a pure function of what Stripe holds). Whichever
 * arrives second changes nothing.
 *
 * `already_subscribed` below is checked when a session is created, which two
 * checkouts open at once both pass. The second one PAID is caught where the
 * row is written: `syncSubscription()` cancels and refunds it.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  EXTRA_HOUR_VALIDITY_MONTHS,
  personalPlan,
  plansOnSale,
  type PlanPeriod,
  billedPeriod,
  creditKindForPlan,
  verifiedMatchPriceCents,
  type CreditKind,
} from "@/lib/billing/plans";
import { ownsPersonalMatch } from "@/lib/data/match-verification";
import {
  addMonthsUtc,
  allowanceFor,
  type AllowanceWorkspace,
} from "@/lib/services/splitstep/allowance";
import {
  CHECK_CREDIT_KIND,
  scopeToAllowance,
  sumUsedSeconds,
  type UsageRow,
} from "@/lib/services/splitstep/quota";
import { secondsLeft } from "@/lib/data/usage-format";
import { expandableId } from "@/lib/services/credits/checkout";
import {
  autoAddToLabelTodo,
  notifyLabellersOfTodo,
} from "@/lib/services/labels/auto-todo";
import { PROVIDER_DISPLAY_NAME } from "@/lib/services/splitstep/config";
import { isMissingColumn } from "@/lib/supabase/missing-function";
import { referralGivesFirstMonth } from "@/lib/services/affiliates/referral";
import { checkCode } from "@/lib/services/affiliates/code-check";
import {
  databaseCodeAttemptLimiter,
  type CodeAttemptLimiter,
} from "@/lib/services/affiliates/code-attempts";
import type { AffiliateType } from "@/lib/services/affiliates/types";
import { parseReferralCode } from "@/lib/billing/referral";
import { codeEntryAllowed, codeRefusal } from "./checkout-code";
import {
  codeCouponId,
  extraHourLookupKey,
  extraHourPriceId,
  isPaidPlanId,
  isPlanPeriod,
  planLookupKey,
  priceIdFor,
  VERIFIED_MATCH_PRODUCT_ID,
  type PaidPlanId,
} from "@/lib/stripe/prices";
import { UUID_RE } from "@/lib/admin/validation";
import {
  billingRefusal,
  SIGN_IN_REFUSAL,
  errorMessage,
  refuse,
  type BillingRefusal,
  type BillingResult,
} from "./http";
import {
  isMissingResource,
  readBillingUser,
  refundLatestInvoice,
  subscriptionOccupies,
  syncSubscription,
  type BillingUser,
  type SyncOutcome,
} from "./subscription";

/** `metadata.kind` on our sessions — the webhook and confirm branch on it. */
export const PLAN_CHECKOUT_KIND = "plan";
export const HOURS_CHECKOUT_KIND = "hours";
/** `metadata.kind` of one verified match bought outright. */
export const MATCH_CHECKOUT_KIND = "match";
/** A person's check of a match that is already analysed (`matchId`). */
export const VERIFY_CHECKOUT_KIND = "verify";
/** The shortest and longest video one verified match is sold for. */
export const MIN_MATCH_SECONDS = 60;
export const MAX_MATCH_SECONDS = 6 * 3600;

/** Whole hours one purchase may hold. */
export const MIN_EXTRA_HOURS = 1;
export const MAX_EXTRA_HOURS = 50;

/**
 * The API version the session is created in, for that one call only. The
 * client pins an older one, which refuses `ui_mode: "elements"`; this is the
 * release the installed Stripe.js belongs to (`@stripe/stripe-js` loads the
 * `dahlia` script), so the two move together. Nothing else reads a shape from
 * it: confirm and the webhook read the session in their own versions.
 */
export const ELEMENTS_API_VERSION = "2026-03-25.dahlia";

/** The installed SDK's types predate `elements` and `wallet_options`. */
type ElementsParams = Omit<Stripe.Checkout.SessionCreateParams, "ui_mode"> & {
  ui_mode: "elements";
  wallet_options: { link: { display: "never" } };
};

/** What both kinds share: our own page, cards only, Stripe Tax. */
function elementsBase(customerId: string, userId: string) {
  return {
    ui_mode: "elements",
    payment_method_types: ["card"],
    wallet_options: { link: { display: "never" } },
    automatic_tax: { enabled: true },
    customer: customerId,
    // Stripe Tax needs an address on the Customer; the form collects it and
    // this lets it save what it collected.
    customer_update: { address: "auto", name: "auto" },
    client_reference_id: userId,
  } as const satisfies Partial<ElementsParams>;
}

function createSession(
  stripe: Stripe,
  params: ElementsParams,
): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create(
    params as unknown as Stripe.Checkout.SessionCreateParams,
    { apiVersion: ELEMENTS_API_VERSION },
  );
}

export type CheckoutUser = {
  id: string;
  email: string | null;
  /**
   * `auth.users.created_at`, which the user cannot write. Decides the beta
   * first-month offer (`betaFirstMonthOpen`); absent reads as not beta.
   */
  createdAt?: string | null;
};

export type CheckoutRequest =
  | { kind: "plan"; plan: PaidPlanId; period: PlanPeriod }
  | { kind: "hours"; hours: number }
  /**
   * One verified match of `seconds` of video, priced by its length.
   * `onPlanHours`: the check alone, the analysis coming off plan hours.
   */
  | { kind: "match"; seconds: number; onPlanHours?: true }
  /** A person's check of the buyer's own analysed match, priced by its length. */
  | { kind: "verify"; matchId: string };

/** The body as a request, or null when it is not one. Never throws. */
export function parseCheckoutBody(body: unknown): CheckoutRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.kind === PLAN_CHECKOUT_KIND) {
    // A period the plan is not sold on (yearly Player Verified) is no plan.
    return isPaidPlanId(b.plan) &&
      isPlanPeriod(b.period) &&
      billedPeriod(b.plan, b.period) === b.period
      ? { kind: "plan", plan: b.plan, period: b.period }
      : null;
  }
  if (b.kind === HOURS_CHECKOUT_KIND) {
    return typeof b.hours === "number" &&
      Number.isInteger(b.hours) &&
      b.hours >= MIN_EXTRA_HOURS &&
      b.hours <= MAX_EXTRA_HOURS
      ? { kind: "hours", hours: b.hours }
      : null;
  }
  if (b.kind === MATCH_CHECKOUT_KIND) {
    return typeof b.seconds === "number" &&
      Number.isInteger(b.seconds) &&
      b.seconds >= MIN_MATCH_SECONDS &&
      b.seconds <= MAX_MATCH_SECONDS
      ? {
          kind: "match",
          seconds: b.seconds,
          ...(b.onPlanHours === true ? { onPlanHours: true as const } : {}),
        }
      : null;
  }
  if (b.kind === VERIFY_CHECKOUT_KIND) {
    return typeof b.matchId === "string" && UUID_RE.test(b.matchId)
      ? { kind: "verify", matchId: b.matchId.toLowerCase() }
      : null;
  }
  return null;
}

const UNAVAILABLE = (detail: string) =>
  refuse(
    "checkout_unavailable",
    502,
    "Checkout couldn't open. Try again in a moment.",
    detail,
  );

/** Whether Stripe, in the mode this key is for, still has the customer. */
async function customerExists(
  stripe: Stripe,
  customerId: string,
): Promise<boolean> {
  try {
    return (await stripe.customers.retrieve(customerId)).deleted !== true;
  } catch (error) {
    if (isMissingResource(error)) return false;
    throw error;
  }
}

/**
 * The user's Stripe customer, created and stored if there is none.
 *
 * A stored id Stripe does not have — deleted, or made in the other mode (a
 * test-mode id on a live account) — would fail every checkout for good, so it
 * is checked, replaced, and the replacement counts as just created.
 *
 * Created with an idempotency key on the user id (and the id it replaces, so
 * Stripe never replays the customer that is gone), and stored only where the
 * column still holds what was read, then read back: two tabs opening checkout
 * at once end on ONE customer, whichever wrote first.
 */
export async function ensureCustomer(params: {
  admin: SupabaseClient;
  stripe: Stripe;
  user: CheckoutUser;
  row: BillingUser;
}): Promise<{ customerId: string; created: boolean }> {
  const { admin, stripe, user, row } = params;
  const stored = row.stripe_customer_id;
  if (stored && (await customerExists(stripe, stored))) {
    return { customerId: stored, created: false };
  }

  const customer = await stripe.customers.create(
    {
      ...(user.email ? { email: user.email } : {}),
      metadata: { user_id: user.id },
    },
    {
      idempotencyKey: stored
        ? `customer:${user.id}:replaces:${stored}`
        : `customer:${user.id}`,
    },
  );

  const mine = admin
    .from("users")
    .update({ stripe_customer_id: customer.id })
    .eq("id", user.id);
  const { error } = await (stored
    ? mine.eq("stripe_customer_id", stored)
    : mine.is("stripe_customer_id", null));
  if (error) {
    throw new Error(`Could not store the customer: ${error.message}`, {
      cause: error,
    });
  }
  const after = await readBillingUser(admin, "id", user.id);
  const customerId = after?.stripe_customer_id ?? customer.id;
  return { customerId, created: customerId === customer.id };
}

/**
 * Whether this customer gets the first-month discount, and whether they are
 * already subscribed — both from Stripe AND our own row, never from the
 * request.
 *
 * First-time means: our row has never held a subscription, Stripe has no
 * subscription for the customer in any status (canceled included) but the
 * two that were never paid for — `incomplete` and `incomplete_expired`, a
 * first payment declined or walked away from — and no paid invoice above zero.
 *
 * `unpaid` lists the `incomplete` ones. They do not count as subscribed: the
 * checkout cancels them and goes on, or a declined card would lock the buyer
 * out until Stripe expires it, about 23 hours later.
 */
async function customerHistory(params: {
  stripe: Stripe;
  customerId: string;
  /** Just created by this request: Stripe has no history to read. */
  created: boolean;
  row: BillingUser;
}): Promise<{ subscribed: boolean; firstTime: boolean; unpaid: string[] }> {
  const { stripe, customerId, created, row } = params;
  const everOurs =
    row.stripe_subscription_id !== null ||
    row.plan_status !== null ||
    isPaidPlanId(row.plan);
  const subscribedOurs =
    isPaidPlanId(row.plan) && row.plan_status !== "canceled";
  if (created) {
    return { subscribed: subscribedOurs, firstTime: !everOurs, unpaid: [] };
  }

  const [subscriptions, invoices] = await Promise.all([
    stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
    }),
    stripe.invoices.list({ customer: customerId, status: "paid", limit: 100 }),
  ]);
  const paidBefore = invoices.data.some(
    (invoice) => (invoice.amount_paid ?? 0) > 0,
  );
  const unpaid = subscriptions.data.filter((s) => s.status === "incomplete");
  const neverPaid = (s: Stripe.Subscription) =>
    s.status === "incomplete" || s.status === "incomplete_expired";
  return {
    subscribed:
      subscribedOurs ||
      subscriptions.data.some((s) => subscriptionOccupies(s) && !neverPaid(s)),
    firstTime: !everOurs && subscriptions.data.every(neverPaid) && !paidBefore,
    unpaid: unpaid.map((s) => s.id),
  };
}

/**
 * Cancel the first payments that never went through. False when one could
 * not be cancelled, for any reason but being gone already: it may still be
 * paid, so a second plan must not be sold beside it.
 *
 * One of them can be paid in another tab between the list and the cancel. It
 * is read again first, and left alone unless still `incomplete`; and a cancel
 * that ended a PAID one after all (Stripe answers `canceled`, where an unpaid
 * one answers `incomplete_expired`) gives that payment back. Both refuse.
 */
async function cancelUnpaid(
  stripe: Stripe,
  userId: string,
  subscriptionIds: string[],
): Promise<boolean> {
  for (const subscriptionId of subscriptionIds) {
    try {
      const now = await stripe.subscriptions.retrieve(subscriptionId);
      if (now.status === "incomplete_expired") continue;
      if (now.status !== "incomplete") return false;
      const ended = await stripe.subscriptions.cancel(subscriptionId);
      if (ended.status === "canceled") {
        const refund = await refundLatestInvoice(stripe, ended, null);
        if (refund !== "nothing_paid") {
          console.error(
            "[billing] a first payment settled as it was cancelled",
            {
              userId,
              subscriptionId,
              refund,
            },
          );
          return false;
        }
      }
    } catch (error) {
      if (isMissingResource(error)) continue;
      console.error("[billing] could not cancel an unpaid first payment", {
        userId,
        subscriptionId,
        error: errorMessage(error),
      });
      return false;
    }
  }
  return true;
}

export function planProductName(plan: PaidPlanId, period: PlanPeriod): string {
  return `Advantage ${personalPlan(plan).name}, ${period}`;
}

export function hoursProductName(hours: number): string {
  return `${PROVIDER_DISPLAY_NAME} — ${hours} video ${hours === 1 ? "hour" : "hours"}`;
}

export interface CheckoutStarted {
  clientSecret: string;
  sessionId: string;
  /** Whether the first-month discount is on this session. Plans only. */
  firstMonthDiscount: boolean;
  /**
   * The code this checkout counts, for the strip under the plans: the one
   * saved on the account (`saved`, no Remove), or the one typed this time.
   * Null with none. Plans only.
   */
  referral: CheckoutReferral | null;
}

export interface CheckoutReferral {
  affiliateType: AffiliateType;
  /** "Coach Rivera": the strip names the person, not the code. */
  ownerName: string;
  saved: boolean;
}

/**
 * Close the checkout a new one takes the place of: one whose payment's answer
 * was lost, so it may still be paid. Stripe will not expire a session that
 * completed, so after this it can never be paid as well as the new one.
 */
async function retireSession(
  stripe: Stripe,
  user: CheckoutUser,
  sessionId: unknown,
): Promise<{ ok: false; error: BillingRefusal } | null> {
  if (!isSessionId(sessionId)) {
    return refuse(
      "invalid_request",
      400,
      "Checkout couldn't open. Try again in a moment.",
      "bad_replaces",
    );
  }
  const read = () => stripe.checkout.sessions.retrieve(sessionId);
  try {
    let session = await read();
    const owner = session.metadata?.user_id || session.client_reference_id;
    // Another account's, left in this browser: nothing of this buyer's to close.
    if (owner !== user.id) return null;
    if (session.status === "open") {
      try {
        await stripe.checkout.sessions.expire(sessionId);
        return null;
      } catch {
        // It completed or expired meanwhile: its state says which.
        session = await read();
      }
    }
    if (session.status === "expired") return null;
    if (session.status === "complete") {
      return refuse(
        "payment_found",
        409,
        "Your last payment went through.",
        "replaced_session_complete",
      );
    }
    return UNAVAILABLE("replaced_session_open");
  } catch (error) {
    // One Stripe does not have (the other mode's) can never be paid.
    if (isMissingResource(error)) return null;
    console.error("[billing] could not close the checkout being replaced", {
      userId: user.id,
      sessionId,
      error: errorMessage(error),
    });
    return UNAVAILABLE("replace_failed");
  }
}

/** A Checkout Session id. */
function isSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(value)
  );
}

/**
 * Open a checkout for `user`. Every refusal is a `BillingRefusal` with its
 * own `code`; a Stripe or database failure is `checkout_unavailable`.
 */
export async function startCheckout(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser | null;
  body: unknown;
  now?: Date;
  /** The typed-code limit "Apply" uses; the database one by default. */
  limiter?: CodeAttemptLimiter;
}): Promise<BillingResult<CheckoutStarted>> {
  const { stripe, admin, user, now = new Date() } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };

  const request = parseCheckoutBody(params.body);
  if (!request) {
    const hours =
      (params.body as { kind?: unknown } | null)?.kind === HOURS_CHECKOUT_KIND;
    return refuse(
      "invalid_request",
      400,
      hours
        ? `Pick ${MIN_EXTRA_HOURS} to ${MAX_EXTRA_HOURS} hours.`
        : "Pick a plan to continue.",
      hours ? "bad_hours" : "bad_body",
    );
  }

  if (!plansOnSale(now)) {
    return refuse(
      "plans_not_on_sale",
      409,
      "Plans open on January 1.",
      "before_plans_on_sale",
    );
  }

  const replaces = (params.body as { replaces?: unknown }).replaces;
  if (replaces !== undefined) {
    const refusal = await retireSession(stripe, user, replaces);
    if (refusal) return refusal;
  }

  let row: BillingUser | null;
  try {
    row = await readBillingUser(admin, "id", user.id);
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    console.error("[billing] could not read the buyer", {
      userId: user.id,
      error: errorMessage(error),
    });
    // The plan-model migration is not on this database yet.
    return UNAVAILABLE(
      cause && isMissingColumn(cause) ? "plan_model_missing" : "user_read",
    );
  }
  if (!row) return UNAVAILABLE("no_user_row");

  // Extra hours are sold at the account's kind and price: AI ($5) on Free
  // and Player, verified ($35) on Player Verified.
  const hourKind = extraHourKind(row.plan);

  // One verified match has no Price to find: it is priced by its length.
  if (request.kind === "match") {
    return startMatchCheckout({ ...params, stripe, admin, user, row, request });
  }
  if (request.kind === "verify") {
    return startVerifyCheckout({
      ...params,
      stripe,
      admin,
      user,
      row,
      request,
    });
  }

  // Found by lookup key (one cached `prices.list`), before anything is
  // created: a key the account lacks, or one sitting on another product's
  // price, refuses rather than charge another price.
  let priceId: string | null;
  try {
    priceId =
      request.kind === "plan"
        ? await priceIdFor(stripe, request.plan, request.period, now.getTime())
        : await extraHourPriceId(stripe, now.getTime(), hourKind);
  } catch (error) {
    console.error("[billing] could not look up the price", {
      userId: user.id,
      kind: request.kind,
      error: errorMessage(error),
    });
    return UNAVAILABLE("price_lookup");
  }
  if (!priceId) {
    return refuse(
      "price_not_configured",
      503,
      "Checkout isn't available yet. Try again later.",
      request.kind === "plan"
        ? planLookupKey(request.plan, request.period)
        : extraHourLookupKey(hourKind),
    );
  }

  try {
    const { customerId, created } = await ensureCustomer({
      admin,
      stripe,
      user,
      row,
    });
    const base = elementsBase(customerId, user.id);

    if (request.kind === "hours") {
      const metadata = {
        kind: HOURS_CHECKOUT_KIND,
        hours: String(request.hours),
        user_id: user.id,
        // Extra hours are the plan's kind: verified on Player Verified, AI
        // otherwise. Fixed at checkout, so a later plan change can't turn
        // bought hours into the other kind.
        hour_kind: hourKind,
      };
      const sessionParams: ElementsParams = {
        ...base,
        mode: "payment",
        line_items: [{ price: priceId, quantity: request.hours }],
        metadata,
        payment_intent_data: {
          metadata,
          description: hoursProductName(request.hours),
          ...(user.email ? { receipt_email: user.email } : {}),
        },
      };
      return started(await createSession(stripe, sessionParams), false, null);
    }

    const history = await customerHistory({ stripe, customerId, created, row });
    if (
      history.subscribed ||
      !(await cancelUnpaid(stripe, user.id, history.unpaid))
    ) {
      return refuse(
        "already_subscribed",
        409,
        "You already have a plan. Change it from Settings.",
        "has_subscription",
      );
    }

    // The first-month 30%: one decision, `firstMonthDiscount()`. The flag
    // the dialog shows is `coupon !== null` from this same call, so the two
    // cannot disagree. The coupon's id is fixed, so it is not looked up: a
    // Stripe account without it answers the session below with "no such
    // coupon".
    // The code this checkout counts: the account's saved one, else one typed
    // at checkout ("Have a code?"), checked again here. A typed code is for a
    // first plan only, and is saved when the first invoice is paid.
    const referral = await readReferral(
      admin,
      user,
      params.body,
      history.firstTime,
      params.limiter ?? databaseCodeAttemptLimiter(admin),
    );
    if (!referral.ok) return referral;

    const discounted = firstMonthDiscount({
      firstTime: history.firstTime,
      referral: referral.value?.affiliateType ?? null,
    });
    const coupon = discounted ? codeCouponId() : null;

    // The webhook saves a typed code, and credits the affiliate, from these.
    const affiliateMetadata = referral.value
      ? {
          affiliate_id: referral.value.affiliateId,
          ...(referral.value.saved ? {} : { affiliate_typed: "1" }),
        }
      : {};
    const metadata = {
      kind: PLAN_CHECKOUT_KIND,
      plan: request.plan,
      period: request.period,
      user_id: user.id,
      ...affiliateMetadata,
    };
    const sessionParams: ElementsParams = {
      ...base,
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      subscription_data: {
        metadata: {
          user_id: user.id,
          ...affiliateMetadata,
        },
        description: planProductName(request.plan, request.period),
      },
      ...(coupon ? { discounts: [{ coupon }] } : {}),
    };
    let session: Stripe.Checkout.Session;
    try {
      session = await createSession(stripe, sessionParams);
    } catch (error) {
      if (!coupon || !isMissingCoupon(error)) throw error;
      // The paywall promised the discount; never charge full price instead.
      console.error("[billing] the first-month coupon is not on this account", {
        userId: user.id,
        coupon,
      });
      return refuse(
        "price_not_configured",
        503,
        "Checkout isn't available yet. Try again later.",
        coupon,
      );
    }
    return started(
      session,
      coupon !== null,
      referral.value && {
        affiliateType: referral.value.affiliateType,
        ownerName: referral.value.ownerName,
        saved: referral.value.saved,
      },
    );
  } catch (error) {
    console.error("[billing] could not create checkout session", {
      userId: user.id,
      kind: request.kind,
      error: errorMessage(error),
    });
    return UNAVAILABLE("stripe_error");
  }
}

/**
 * Whether a plan checkout gets the code discount (`CODE_DISCOUNT_PERCENT` off
 * for `CODE_DISCOUNT_MONTHS` months, `codeCouponId()`) — the only place this
 * is decided: a code on the account or typed at checkout (a coach's, a
 * creator's or a friend's) AND a first-time customer. Monthly or yearly: the
 * coupon repeats for 12 months, which on a yearly plan is its first year.
 * There is no other discount (the beta offer is gone). The name predates the
 * 12 months; the result field it fills is `firstMonthDiscount` too.
 */
export function firstMonthDiscount(input: {
  firstTime: boolean;
  referral: AffiliateType | null;
}): boolean {
  return input.firstTime && referralGivesFirstMonth(input.referral);
}

interface ReferralForCheckout {
  affiliateId: string;
  affiliateType: AffiliateType;
  ownerName: string;
  saved: boolean;
}

/**
 * The code a plan checkout counts. A saved one wins and counts only while its
 * affiliate is active; a typed one (`body.code`) is checked as "Apply"
 * checked it, and refused the same way, under the same refusal limit, so
 * this route is no way round it.
 */
async function readReferral(
  admin: SupabaseClient,
  user: CheckoutUser,
  body: unknown,
  firstTime: boolean,
  limiter: CodeAttemptLimiter,
): Promise<
  | { ok: true; value: ReferralForCheckout | null }
  | { ok: false; error: BillingRefusal }
> {
  const { data, error } = await admin
    .from("users")
    .select("referred_by_affiliate_id")
    .eq("id", user.id)
    .maybeSingle<{ referred_by_affiliate_id?: string | null }>();
  if (error) throw new Error(`referral read: ${error.message}`);

  const savedId = data?.referred_by_affiliate_id ?? null;
  if (savedId) {
    const saved = await admin
      .from("affiliates")
      .select("id, type, name, active")
      .eq("id", savedId)
      .maybeSingle<{
        id: string;
        type: AffiliateType;
        name: string;
        active: boolean;
      }>();
    if (saved.error) throw new Error(`referral read: ${saved.error.message}`);
    return {
      ok: true,
      value:
        saved.data && saved.data.active
          ? {
              affiliateId: saved.data.id,
              affiliateType: saved.data.type,
              ownerName: saved.data.name,
              saved: true,
            }
          : null,
    };
  }

  const typed = (body as { code?: unknown } | null)?.code;
  if (typed === undefined || typed === null || typed === "") {
    return { ok: true, value: null };
  }
  if (!firstTime) {
    return refuse(
      "code_not_allowed",
      409,
      "Codes are for your first plan.",
      "has_paid",
    );
  }
  if (!(await limiter.allowed(user.id))) {
    return refuse(
      "rate_limited",
      429,
      "Too many tries. Try again later.",
      "code_refusals",
    );
  }
  // The same rule Apply runs: Stripe's invoices miss an hour pack bought
  // outright, so an account that has paid for hours is no first-timer.
  const entry = await codeEntryAllowed(admin, user.id);
  if (entry === "has_paid" || entry === "has_code") {
    return refuse(
      "code_not_allowed",
      409,
      entry === "has_code"
        ? "Your account already has a code."
        : "Codes are for your first plan.",
      entry,
    );
  }
  const code = parseReferralCode(typed);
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
      affiliateId: checked.affiliate.id,
      affiliateType: checked.affiliate.type,
      ownerName: checked.affiliate.name,
      saved: false,
    },
  };
}

/**
 * Stripe's answer to a session naming a coupon the account does not have:
 * `resource_missing` on the `discounts[…][coupon]` parameter ("No such
 * coupon: '…'").
 */
export function isMissingCoupon(error: unknown): boolean {
  const e = error as { code?: unknown; param?: unknown; message?: unknown };
  if (e?.code !== "resource_missing") return false;
  return (
    (typeof e.param === "string" && e.param.includes("coupon")) ||
    (typeof e.message === "string" && /no such coupon/i.test(e.message))
  );
}

function started(
  session: Stripe.Checkout.Session,
  firstMonthDiscount: boolean,
  referral: CheckoutReferral | null,
): BillingResult<CheckoutStarted> {
  if (!session.client_secret) {
    throw new Error("Stripe returned no client secret for the session");
  }
  return {
    ok: true,
    value: {
      clientSecret: session.client_secret,
      sessionId: session.id,
      firstMonthDiscount,
      referral,
    },
  };
}

/* ---------- One verified match, priced by its length ---------- */

/** Whether the account has bought a verified match before. */
async function boughtMatchBefore(
  admin: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("video_credits")
    .select("id")
    .eq("user_id", userId)
    .eq("pack", "match")
    .limit(1);
  if (error) throw new Error(`match history: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * A Player's plan hours left in the current window, in seconds; 0 for any
 * other plan, a failed payment, or an account with no window. The ledger as
 * the reservation sums it (`reserve_plan_personal_quota`): the vendor's
 * actual figure where one has landed, the reservation otherwise.
 */
export async function playerPlanHoursLeft(
  admin: SupabaseClient,
  row: BillingUser,
  now: Date = new Date(),
): Promise<number> {
  if (row.plan !== "player") return 0;
  const allowance = allowanceFor(
    {
      kind: "personal",
      plan: row.plan,
      planPeriod: row.plan_period,
      planPeriodStart: row.plan_period_start,
      planPeriodEnd: row.plan_period_end,
      planStatus: row.plan_status,
    } as AllowanceWorkspace,
    now,
  );
  if (allowance.kind !== "plan" || !allowance.windowed) return 0;
  const { data, error } = await scopeToAllowance(
    admin
      .from("processing_usage")
      .select("reserved_seconds, actual_seconds, paid_basis")
      .eq("account_id", row.id)
      .eq("account_type", "individual")
      .eq("released", false),
    allowance,
  );
  if (error) throw new Error(`plan hours: ${error.message}`);
  // The free first match is not plan hours, as the reservation counts it.
  const rows = (
    (data ?? []) as (Parameters<typeof sumUsedSeconds>[0][number] & {
      paid_basis?: string | null;
    })[]
  ).filter((usage) => usage.paid_basis !== "free_match");
  const used = sumUsedSeconds(rows);
  return secondsLeft(used, allowance.capSeconds);
}

/**
 * Checkout for one verified match: `mode: "payment"`, one line priced with
 * `price_data` against `VERIFIED_MATCH_PRODUCT_ID`. Anyone can buy, plan or
 * not. A code on the account takes `CODE_DISCOUNT_PERCENT` off the account's
 * first verified match. Paid, it becomes one verified credit of the video's
 * length (`fulfilHoursCheckout`), which the next upload spends as verified.
 */
async function startMatchCheckout(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser;
  row: BillingUser;
  request: { kind: "match"; seconds: number; onPlanHours?: true };
  body: unknown;
  limiter?: CodeAttemptLimiter;
  /** A Player's plan hours left, in seconds (`playerPlanHoursLeft`). */
  planHoursLeft?: (admin: SupabaseClient, row: BillingUser) => Promise<number>;
}): Promise<BillingResult<CheckoutStarted>> {
  const { stripe, admin, user, row, request } = params;
  try {
    const { customerId } = await ensureCustomer({ admin, stripe, user, row });
    const firstMatch = !(await boughtMatchBefore(admin, user.id));
    // Only a code already on the account: a match is no place to type one.
    const referral = await readReferral(
      admin,
      user,
      null,
      firstMatch,
      params.limiter ?? databaseCodeAttemptLimiter(admin),
    );
    if (!referral.ok) return referral;
    const discounted = firstMatch && referral.value !== null;
    // "On top of plan hours": the check alone, at the lower rate, for a
    // Player whose plan hours cover the video. Decided here, off the ledger,
    // never taken from the request: asked for without them it is refused, so
    // nobody pays for a check their hours cannot carry.
    if (request.onPlanHours) {
      const left = await (params.planHoursLeft ?? playerPlanHoursLeft)(
        admin,
        row,
      );
      if (left < request.seconds) {
        return refuse(
          "quote_changed",
          409,
          "Your plan hours no longer cover this video. Check the price and try again.",
          "plan_hours_short",
        );
      }
    }
    const onPlanHours = request.onPlanHours === true;
    const cents = verifiedMatchPriceCents(
      request.seconds,
      discounted,
      onPlanHours,
    );
    const metadata = {
      kind: MATCH_CHECKOUT_KIND,
      seconds: String(request.seconds),
      user_id: user.id,
      // What the purchase becomes: a check on top of plan hours, or a
      // verified match's own hours (`fulfilHoursCheckout`).
      ...(onPlanHours ? { on_plan_hours: "1" } : {}),
    };
    const sessionParams: ElementsParams = {
      ...elementsBase(customerId, user.id),
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: "usd",
            product: VERIFIED_MATCH_PRODUCT_ID,
            unit_amount: cents,
            tax_behavior: "exclusive",
          },
          quantity: 1,
        },
      ],
      metadata,
      payment_intent_data: {
        metadata,
        description: "One verified match",
        ...(user.email ? { receipt_email: user.email } : {}),
      },
    };
    return started(
      await createSession(stripe, sessionParams),
      discounted,
      null,
    );
  } catch (error) {
    console.error("[billing] could not create match checkout", {
      userId: user.id,
      error: errorMessage(error),
    });
    return UNAVAILABLE("stripe_error");
  }
}

/* ---------- A person's check of a match already analysed ---------- */

/** Why a match cannot be sent for verification, as the buyer is told. */
const NOT_VERIFIABLE = (detail: string, sentence: string) =>
  refuse("match_not_verifiable", 409, sentence, detail);

export interface VerifiableMatch {
  jobId: string;
  /** The video's billed length: what the check is priced by. */
  seconds: number;
}

/**
 * The buyer's own analysed match, when a person's check can still be bought
 * for it: a PERSONAL match they filed, analysed from video, that Advantage has
 * neither verified nor already been asked to verify. Refusals say which.
 *
 * Only a COMPLETED job: its `verify` was written by the reservation that paid
 * for the analysis. An unfinished job's `verify` may still be a client's own
 * answer from an attempt the reservation refused, and a later submit of that
 * job would write over any mark made here.
 */
export async function readVerifiableMatch(
  admin: SupabaseClient,
  userId: string,
  matchId: string,
): Promise<BillingResult<VerifiableMatch>> {
  const { data: match, error } = await admin
    .from("matches")
    .select("created_by, program_id, scouting, verified")
    .eq("id", matchId)
    .maybeSingle<{
      created_by: string | null;
      program_id: string | null;
      scouting: boolean | null;
      verified: boolean | null;
    }>();
  if (error) throw new Error(`verify match: ${error.message}`);
  // Somebody else's match reads exactly like one that does not exist.
  if (
    !match ||
    !ownsPersonalMatch(userId, {
      createdBy: match.created_by,
      programId: match.program_id,
      scouting: match.scouting,
    })
  ) {
    return refuse("not_found", 404, "That match wasn't found.", "not_owner");
  }
  if (match.verified) {
    return NOT_VERIFIABLE("verified", "This match is already verified.");
  }
  const { data: job, error: jobError } = await admin
    .from("processing_jobs")
    .select("id, billable_seconds, verify")
    .eq("match_id", matchId)
    .eq("status", "completed")
    // Only an analysis the server finished: `results_object_key` is
    // server-written, so a row a client made up is never the one priced.
    .not("results_object_key", "is", null)
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      billable_seconds: number | null;
      verify: boolean | null;
    }>();
  if (jobError) throw new Error(`verify match job: ${jobError.message}`);
  // The length the check is priced by: never less than what the analysis
  // reserved. `billable_seconds` alone is a column the job's owner can write.
  const seconds = job
    ? Math.max(job.billable_seconds ?? 0, await reservedSeconds(admin, job.id))
    : 0;
  if (!job || seconds <= 0) {
    return NOT_VERIFIABLE(
      "not_analysed",
      "Only a match analyzed from video can be verified.",
    );
  }
  // Marked to be verified, or already with the labellers by an admin's own
  // choice: either way a check is coming and there is nothing to sell.
  if (job.verify === true || (await waitsOnLabeller(admin, matchId, job.id))) {
    return NOT_VERIFIABLE(
      "already_sent",
      "This match is already waiting to be verified.",
    );
  }
  return { ok: true, value: { jobId: job.id, seconds } };
}

/**
 * What the job's analysis reserved, from the two ledgers only the server
 * writes: plan or free hours (`processing_usage`) plus credits spent
 * (`video_credit_spends`). 0 for a job that reserved nothing.
 */
async function reservedSeconds(
  admin: SupabaseClient,
  jobId: string,
): Promise<number> {
  const [usage, spends] = await Promise.all([
    admin
      .from("processing_usage")
      .select("reserved_seconds, actual_seconds")
      .eq("job_id", jobId)
      .eq("released", false),
    admin
      .from("video_credit_spends")
      .select("seconds")
      .eq("job_id", jobId)
      .eq("released", false),
  ]);
  const failed = usage.error ?? spends.error;
  if (failed) throw new Error(`verify match length: ${failed.message}`);
  const used = sumUsedSeconds((usage.data ?? []) as UsageRow[]);
  const spent = ((spends.data ?? []) as { seconds: number | null }[]).reduce(
    (sum, row) => sum + (row.seconds ?? 0),
    0,
  );
  return used + spent;
}

/**
 * Whether a labeller has the match, or it waits in their To do: the same two
 * facts as `match_label_states()`, which answers only for the signed-in
 * viewer's matches and so says nothing to the service role. To do is read by
 * job: an add on one that a later analysis replaced is on nobody's list. A
 * failed read throws: nothing is sold on a guess.
 */
async function waitsOnLabeller(
  admin: SupabaseClient,
  matchId: string,
  jobId: string,
): Promise<boolean> {
  const [held, waiting] = await Promise.all([
    admin
      .from("label_sessions")
      .select("id")
      .eq("match_id", matchId)
      .eq("kind", "analyst")
      .in("status", ["labelling", "submitted"])
      .not("assigned_to", "is", null)
      .limit(1),
    admin.from("label_todo").select("job_id").eq("job_id", jobId).limit(1),
  ]);
  const failed = held.error ?? waiting.error;
  if (failed) throw new Error(`verify match queue: ${failed.message}`);
  return (held.data ?? []).length > 0 || (waiting.data ?? []).length > 0;
}

/**
 * One checkout for a match's check at a time. A second tab (or a second
 * click after a slow first one) would otherwise open a second session for
 * the same match, and both could be paid: fulfilment is idempotent per
 * session, not per match. Every open one for this match is expired before a
 * new one is made, so only the newest can take a payment.
 *
 * Best effort and never throws: a listing that fails must not stop the buyer
 * paying at all, and `fulfilVerifyCheckout()` still says so loudly if a match
 * is ever paid for twice.
 */
export async function expireOpenVerifyCheckouts(
  stripe: Stripe,
  customerId: string,
  matchId: string,
): Promise<number> {
  try {
    const { data } = await stripe.checkout.sessions.list({
      customer: customerId,
      status: "open",
      limit: 100,
    });
    const theirs = data.filter(
      (session) =>
        session.metadata?.kind === VERIFY_CHECKOUT_KIND &&
        session.metadata?.match_id === matchId,
    );
    let expired = 0;
    for (const session of theirs) {
      try {
        await stripe.checkout.sessions.expire(session.id);
        expired += 1;
      } catch {
        // Completed or expired meanwhile: nothing of ours to close.
      }
    }
    return expired;
  } catch (error) {
    console.error("[billing] could not close earlier verify checkouts", {
      matchId,
      error: errorMessage(error),
    });
    return 0;
  }
}

/**
 * Checkout for a person's check of an analysed match: `mode: "payment"`, one
 * `price_data` line at `VERIFY_HOUR_PRICE` an hour of its video (the AI
 * analysis is already paid for), one hour minimum. The price is the server's,
 * off the job's own billed length. A code on the account takes
 * `CODE_DISCOUNT_PERCENT` off the account's first verified match.
 */
async function startVerifyCheckout(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser;
  row: BillingUser;
  request: { kind: "verify"; matchId: string };
  body: unknown;
  limiter?: CodeAttemptLimiter;
}): Promise<BillingResult<CheckoutStarted>> {
  const { stripe, admin, user, row, request } = params;
  try {
    const found = await readVerifiableMatch(admin, user.id, request.matchId);
    if (!found.ok) return found;
    const { jobId, seconds } = found.value;
    const { customerId } = await ensureCustomer({ admin, stripe, user, row });
    const firstMatch = !(await boughtMatchBefore(admin, user.id));
    const referral = await readReferral(
      admin,
      user,
      null,
      firstMatch,
      params.limiter ?? databaseCodeAttemptLimiter(admin),
    );
    if (!referral.ok) return referral;
    const discounted = firstMatch && referral.value !== null;
    // Only the checkout about to be made may be paid for this match.
    await expireOpenVerifyCheckouts(stripe, customerId, request.matchId);
    const cents = verifiedMatchPriceCents(seconds, discounted, true);
    const metadata = {
      kind: VERIFY_CHECKOUT_KIND,
      match_id: request.matchId,
      job_id: jobId,
      seconds: String(seconds),
      user_id: user.id,
    };
    const sessionParams: ElementsParams = {
      ...elementsBase(customerId, user.id),
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: "usd",
            product: VERIFIED_MATCH_PRODUCT_ID,
            unit_amount: cents,
            tax_behavior: "exclusive",
          },
          quantity: 1,
        },
      ],
      metadata,
      payment_intent_data: {
        metadata,
        description: "Verify one match",
        ...(user.email ? { receipt_email: user.email } : {}),
      },
    };
    return started(
      await createSession(stripe, sessionParams),
      discounted,
      null,
    );
  } catch (error) {
    console.error("[billing] could not create verify checkout", {
      userId: user.id,
      error: errorMessage(error),
    });
    return UNAVAILABLE("stripe_error");
  }
}

export type VerifyFulfilResult =
  | {
      ok: true;
      created: boolean;
      matchId: string;
      queued: boolean;
      /**
       * This payment bought nothing new: the match was already marked to be
       * verified (a second payment), or Advantage had verified it meanwhile.
       * Someone has to refund it; it is logged loudly.
       */
      duplicate?: boolean;
    }
  | {
      ok: false;
      reason:
        "not_verify" | "unpaid" | "bad_metadata" | "wrong_user" | "user_gone";
    };

export interface VerifyFulfilDependencies {
  /** Puts the job in the labellers' To do; true when it was added now. */
  queue?: (admin: SupabaseClient, jobId: string) => Promise<boolean>;
  /** Tells the labellers about a job just added. Never throws. */
  notify?: (admin: SupabaseClient, jobIds: string[]) => Promise<void>;
}

/**
 * A paid check of an analysed match: the purchase is recorded, the job is
 * marked to be verified (`processing_jobs.verify`, server-written) and it
 * joins the labellers' To do, which is what shows "Verification pending".
 *
 * The record is one `video_credits` row with nothing left to spend
 * (`remaining_seconds = 0`, `pack = 'match'`): the purchase history and the
 * "first verified match" discount read it, and no upload can draw on it.
 * Idempotent on the session, like `fulfilHoursCheckout()`; the mark and the
 * queue step run again on a repeat, since both are safe to repeat and a first
 * attempt may have stopped between them.
 */
export async function fulfilVerifyCheckout(params: {
  admin: SupabaseClient;
  session: Stripe.Checkout.Session;
  eventId?: string | null;
  expectedUserId?: string;
  deps?: VerifyFulfilDependencies;
}): Promise<VerifyFulfilResult> {
  const { admin, session, eventId, expectedUserId, deps = {} } = params;
  const metadata = session.metadata ?? {};
  if (metadata.kind !== VERIFY_CHECKOUT_KIND) {
    return { ok: false, reason: "not_verify" };
  }
  const seconds = Number(metadata.seconds);
  const userId = metadata.user_id;
  const matchId = metadata.match_id;
  const jobId = metadata.job_id;
  if (
    !userId ||
    !matchId ||
    !jobId ||
    !UUID_RE.test(matchId) ||
    !UUID_RE.test(jobId) ||
    session.mode !== "payment" ||
    !Number.isInteger(seconds) ||
    seconds <= 0
  ) {
    return { ok: false, reason: "bad_metadata" };
  }
  if (expectedUserId !== undefined && expectedUserId !== userId) {
    return { ok: false, reason: "wrong_user" };
  }
  if (session.payment_status !== "paid") {
    return { ok: false, reason: "unpaid" };
  }

  let created = false;
  const existing = await admin
    .from("video_credits")
    .select("id")
    .eq("stripe_checkout_session", session.id)
    .maybeSingle();
  if (existing.error) {
    throw new Error(`Could not read video credits: ${existing.error.message}`);
  }
  if (!existing.data) {
    const { error } = await admin.from("video_credits").insert({
      user_id: userId,
      seconds,
      remaining_seconds: 0,
      expires_at: extraHoursExpiry(
        new Date(session.created * 1000),
      ).toISOString(),
      source: "purchase",
      kind: "verified",
      pack: "match",
      stripe_checkout_session: session.id,
      stripe_payment_intent: expandableId(session.payment_intent),
      stripe_event_id: eventId ?? null,
      amount_cents: session.amount_total,
      currency: session.currency,
    });
    if (error?.code === "23503") return { ok: false, reason: "user_gone" };
    if (error && error.code !== "23505") {
      throw new Error(`Could not record the verification: ${error.message}`);
    }
    created = !error;
  }

  // Was there still something to buy? Checked on a payment seen for the
  // first time only: a repeat of the same session finds its own mark. The
  // eligibility was read when the checkout opened, and the match may have
  // been paid for through another session, or verified, since.
  let duplicate = false;
  if (created) {
    const [{ data: before }, { data: match }] = await Promise.all([
      admin
        .from("processing_jobs")
        .select("verify")
        .eq("id", jobId)
        .eq("match_id", matchId)
        .maybeSingle<{ verify: boolean | null }>(),
      admin
        .from("matches")
        .select("verified")
        .eq("id", matchId)
        .maybeSingle<{ verified: boolean | null }>(),
    ]);
    duplicate = before?.verify === true || match?.verified === true;
    if (duplicate) {
      // Loud on purpose: money was taken for a check that was already
      // coming or already done. Nothing here refunds it.
      console.error("[billing] verification paid for with nothing to buy", {
        matchId,
        jobId,
        sessionId: session.id,
        why: match?.verified === true ? "already_verified" : "already_paid",
      });
    }
  }

  // The job the price was taken from, and only while it is still this match's.
  const marked = await admin
    .from("processing_jobs")
    .update({ verify: true })
    .eq("id", jobId)
    .eq("match_id", matchId)
    .select("id");
  if (marked.error) {
    throw new Error(`Could not mark the match: ${marked.error.message}`);
  }
  if ((marked.data ?? []).length === 0) {
    // Paid, and the job the price came from is gone (the video was replaced
    // or the match deleted). Nothing a retry can fix: say so loudly, for
    // whoever refunds it or points the check at the match's new job.
    console.error("[billing] paid verification found no job to mark", {
      matchId,
      jobId,
      sessionId: session.id,
    });
    return { ok: true, created, matchId, queued: false, duplicate };
  }
  const queue = deps.queue ?? autoAddToLabelTodo;
  const queued = await queue(admin, jobId);
  if (queued) await (deps.notify ?? notifyLabellersOfTodo)(admin, [jobId]);
  if (!queued && created && !duplicate) {
    // Paid, and not newly in To do: already there, or not on offer to add.
    // Loud on purpose — a paid check nobody is asked to do must be seen.
    console.error("[billing] paid verification was not added to To do", {
      matchId,
      jobId,
    });
  }
  return { ok: true, created, matchId, queued, duplicate };
}

/* ---------- Extra hours: one `video_credits` row per session ---------- */

/** When hours bought at `from` expire. UTC calendar months. */
export function extraHoursExpiry(from: Date): Date {
  return addMonthsUtc(from, EXTRA_HOUR_VALIDITY_MONTHS);
}

export type HoursFulfilResult =
  | {
      ok: true;
      created: boolean;
      hours: number;
      seconds: number;
      expiresAt: string;
    }
  | {
      ok: false;
      /** `user_gone`: see `fulfilCreditCheckout()` — acknowledged, not retried. */
      reason:
        "not_hours" | "unpaid" | "bad_metadata" | "wrong_user" | "user_gone";
    };

export type ExtraHourKind = CreditKind;

/** The kind of extra hours a plan buys (a session made before kinds: AI). */
export const extraHourKind = creditKindForPlan;

/**
 * Turn a paid extra-hours session into a `video_credits` row, so the one
 * spend path (`reserve_personal_quota`, soonest-expiring first) covers old
 * credits and new hours alike.
 *
 * The row is `source = 'purchase'` with NO `pack`: a pack names one of the
 * two retired bundles, and by-the-hour purchases are told apart by its
 * absence. That also needs no change to the live `pack` check.
 *
 * Idempotent on the session: `stripe_checkout_session`,
 * `stripe_payment_intent` and `stripe_event_id` are each unique, so the
 * webhook racing `/api/billing/confirm` ends with one row and the loser's
 * unique violation (23505) reads as "already recorded". `expectedUserId` is
 * confirm's: a player cannot confirm someone else's session onto themselves.
 */
export async function fulfilHoursCheckout(params: {
  admin: SupabaseClient;
  session: Stripe.Checkout.Session;
  eventId?: string | null;
  expectedUserId?: string;
}): Promise<HoursFulfilResult> {
  const { admin, session, eventId, expectedUserId } = params;
  const metadata = session.metadata ?? {};

  // One verified match is recorded the same way: one verified credit of the
  // video's length, marked `pack = 'match'` so the next upload spends it as
  // verified (reserve_plan_personal_quota).
  const match = metadata.kind === MATCH_CHECKOUT_KIND;
  if (metadata.kind !== HOURS_CHECKOUT_KIND && !match) {
    return { ok: false, reason: "not_hours" };
  }
  const matchSeconds = Number(metadata.seconds);
  const hours = match ? matchSeconds / 3600 : Number(metadata.hours);
  const userId = metadata.user_id;
  const valid = match
    ? Number.isInteger(matchSeconds) &&
      matchSeconds >= MIN_MATCH_SECONDS &&
      matchSeconds <= MAX_MATCH_SECONDS
    : Number.isInteger(hours) &&
      hours >= MIN_EXTRA_HOURS &&
      hours <= MAX_EXTRA_HOURS;
  if (!userId || session.mode !== "payment" || !valid) {
    return { ok: false, reason: "bad_metadata" };
  }
  if (expectedUserId !== undefined && expectedUserId !== userId) {
    return { ok: false, reason: "wrong_user" };
  }
  if (session.payment_status !== "paid") {
    return { ok: false, reason: "unpaid" };
  }

  const seconds = match ? matchSeconds : hours * 3600;
  // A match bought on top of plan hours is a check, not hours: the
  // reservation draws the analysis from the plan and uses this once
  // (`reserve_plan_personal_quota`). No balance counts it.
  const kind: ExtraHourKind | typeof CHECK_CREDIT_KIND =
    match && metadata.on_plan_hours === "1"
      ? CHECK_CREDIT_KIND
      : match || metadata.hour_kind === "verified"
        ? "verified"
        : "ai";
  // From when Stripe created the session, not when this runs: a webhook
  // retried days later must not stretch the 12 months.
  const expiresAt = extraHoursExpiry(
    new Date(session.created * 1000),
  ).toISOString();
  const recorded = (created: boolean): HoursFulfilResult => ({
    ok: true,
    created,
    hours,
    seconds,
    expiresAt,
  });

  const existing = await admin
    .from("video_credits")
    .select("id")
    .eq("stripe_checkout_session", session.id)
    .maybeSingle();
  if (existing.error) {
    throw new Error(`Could not read video credits: ${existing.error.message}`);
  }
  if (existing.data) return recorded(false);

  const { error } = await admin.from("video_credits").insert({
    user_id: userId,
    seconds,
    remaining_seconds: seconds,
    expires_at: expiresAt,
    source: "purchase",
    kind,
    pack: match ? "match" : null,
    stripe_checkout_session: session.id,
    stripe_payment_intent: expandableId(session.payment_intent),
    stripe_event_id: eventId ?? null,
    amount_cents: session.amount_total,
    currency: session.currency,
  });

  if (error?.code === "23505") return recorded(false);
  if (error?.code === "23503") return { ok: false, reason: "user_gone" };
  if (error) {
    throw new Error(`Could not record video hours: ${error.message}`);
  }
  return recorded(true);
}

/* ---------- A completed plan session ---------- */

export type PlanFulfilResult =
  | { ok: true; sync: SyncOutcome }
  | {
      ok: false;
      reason: "not_plan" | "unpaid" | "bad_metadata" | "wrong_user";
    };

/**
 * Write the plan a completed subscription session bought, through
 * `syncSubscription()`. The session only says WHICH subscription and whose;
 * the plan, period and dates come from the subscription itself.
 */
export async function fulfilPlanCheckout(params: {
  admin: SupabaseClient;
  stripe: Stripe;
  session: Stripe.Checkout.Session;
  expectedUserId?: string;
}): Promise<PlanFulfilResult> {
  const { admin, stripe, session, expectedUserId } = params;
  const metadata = session.metadata ?? {};
  if (metadata.kind !== PLAN_CHECKOUT_KIND) {
    return { ok: false, reason: "not_plan" };
  }
  const userId = metadata.user_id || session.client_reference_id;
  if (!userId || session.mode !== "subscription") {
    return { ok: false, reason: "bad_metadata" };
  }
  if (expectedUserId !== undefined && expectedUserId !== userId) {
    return { ok: false, reason: "wrong_user" };
  }
  // Before the subscription is looked for: Stripe makes it only when the
  // session completes, so an open or expired one has none.
  if (session.status !== "complete" || session.payment_status === "unpaid") {
    return { ok: false, reason: "unpaid" };
  }
  const subscriptionId = expandableId(
    session.subscription as string | { id: string } | null,
  );
  if (!subscriptionId) return { ok: false, reason: "bad_metadata" };
  return {
    ok: true,
    sync: await syncSubscription({
      admin,
      stripe,
      subscriptionId,
      userIdHint: userId,
    }),
  };
}

/* ---------- `/api/billing/confirm` ---------- */

export type ConfirmValue =
  | { kind: "hours"; hours: number; seconds: number; expiresAt: string }
  | { kind: "verify"; matchId: string }
  | {
      kind: "plan";
      plan: string | null;
      period: string | null;
      status: string | null;
    };

const NOT_FOUND = (detail: string) =>
  refuse("not_found", 404, "That purchase wasn't found.", detail);

/**
 * Record a just-completed session for its own buyer, now rather than when
 * the webhook lands. The session is fetched from Stripe (the browser's word
 * is not proof of payment) and must be this user's.
 */
export async function confirmCheckout(params: {
  stripe: Stripe;
  admin: SupabaseClient;
  user: CheckoutUser | null;
  sessionId: unknown;
}): Promise<BillingResult<ConfirmValue>> {
  const { stripe, admin, user, sessionId } = params;
  if (!user) return { ok: false, error: SIGN_IN_REFUSAL };
  if (!isSessionId(sessionId)) {
    return NOT_FOUND("bad_session_id");
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch {
    return NOT_FOUND("stripe_lookup");
  }

  // The session's own state goes with it: the dialog may offer the same
  // session's Pay again only while Stripe has it open and unpaid.
  const pending = (what: string): { ok: false; error: BillingRefusal } => ({
    ok: false,
    error: {
      ...billingRefusal(
        "not_paid",
        409,
        `The payment hasn't gone through yet. Your ${what} will appear as soon as it does.`,
        "unpaid",
      ),
      clientDetail: {
        status: session.status,
        paymentStatus: session.payment_status,
      },
    },
  });
  // The payment stands; the webhook will record it. Say so rather than fail.
  const later = (what: string, error: unknown) => {
    console.error("[billing] confirm could not record the purchase", {
      userId: user.id,
      sessionId: session.id,
      error: errorMessage(error),
    });
    return refuse(
      "checkout_unavailable",
      503,
      `Your payment went through. Your ${what} will appear in a minute.`,
      "record_failed",
    );
  };

  const kind = session.metadata?.kind;
  if (kind === HOURS_CHECKOUT_KIND || kind === MATCH_CHECKOUT_KIND) {
    let result: HoursFulfilResult;
    try {
      result = await fulfilHoursCheckout({
        admin,
        session,
        expectedUserId: user.id,
      });
    } catch (error) {
      return later("hours", error);
    }
    if (result.ok) {
      return {
        ok: true,
        value: {
          kind: "hours",
          hours: result.hours,
          seconds: result.seconds,
          expiresAt: result.expiresAt,
          ...(kind === MATCH_CHECKOUT_KIND ? { verifiedMatch: true } : {}),
        },
      };
    }
    // `wrong_user` reads as not found: whose session it is is not ours to say.
    return result.reason === "unpaid"
      ? pending("hours")
      : NOT_FOUND(result.reason);
  }

  if (kind === VERIFY_CHECKOUT_KIND) {
    let result: VerifyFulfilResult;
    try {
      result = await fulfilVerifyCheckout({
        admin,
        session,
        expectedUserId: user.id,
      });
    } catch (error) {
      return later("verification", error);
    }
    if (result.ok) {
      return { ok: true, value: { kind: "verify", matchId: result.matchId } };
    }
    return result.reason === "unpaid"
      ? pending("verification")
      : NOT_FOUND(result.reason);
  }

  if (kind === PLAN_CHECKOUT_KIND) {
    let result: PlanFulfilResult;
    try {
      result = await fulfilPlanCheckout({
        admin,
        stripe,
        session,
        expectedUserId: user.id,
      });
    } catch (error) {
      return later("plan", error);
    }
    if (!result.ok) {
      return result.reason === "unpaid"
        ? pending("plan")
        : NOT_FOUND(result.reason);
    }
    const sync = result.sync;
    if (sync.outcome === "pending") return pending("plan");
    if (sync.outcome === "duplicate") {
      // A second plan paid for while the first is live: not written, and
      // cancelled and refunded by the sync (or about to be, by its retry).
      return refuse(
        "already_subscribed",
        409,
        sync.cancelled && sync.refunded
          ? "You already have a plan, so this second payment was refunded."
          : "You already have a plan. This second payment will be refunded.",
        "duplicate_subscription",
      );
    }
    if (sync.outcome !== "synced") return later("plan", sync.outcome);
    return {
      ok: true,
      value: {
        kind: "plan",
        plan: sync.plan,
        period: sync.period,
        status: sync.status,
      },
    };
  }

  return NOT_FOUND("not_ours");
}
