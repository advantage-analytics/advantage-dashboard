/**
 * Which Stripe object is which — found by NAME, never by an id in code or in
 * the environment. Test mode and live mode share no ids and need nothing set
 * per environment: `scripts/stripe/setup-plans-2027.ts` creates every object
 * under the names below, in whichever mode its key is for, and the app finds
 * them the same way in both.
 *
 *   recurring Prices    lookup key `planLookupKey(plan, period)`
 *                       (`advantage_player_monthly`, …)
 *   extra-hour Price    lookup key `EXTRA_HOUR_LOOKUP_KEY`
 *   first-month coupon  fixed id `firstMonthCouponId()`
 *   Customer Portal     the active configuration whose `metadata.key` is
 *                       `PORTAL_CONFIGURATION_KEY`
 *
 * Both directions use the one key builder: `priceIdFor()` resolves a lookup
 * key to a Price id to open a checkout, and `planForPrice()` reads a
 * subscription's Price `lookup_key` back into a plan (no Stripe call). A
 * Price whose lookup key is not ours maps to nothing — the webhook's "change
 * nothing and log" case.
 *
 * Resolving costs one `prices.list` for all five keys (and one
 * `billingPortal.configurations.list` for the portal), cached per Stripe
 * client in module memory: a found name for `LOOKUP_CACHE_MS`, a missing one
 * only for `LOOKUP_MISS_CACHE_MS`, so a setup run just now is picked up
 * within a minute. A missing name is not an error at boot: the page still
 * renders and only the checkout for THAT item is refused, with
 * `code: "price_not_configured"`.
 *
 * Server only in practice, but it imports nothing server-side (the Stripe
 * client is passed in), so the setup script and the specs import it directly.
 */

import type Stripe from "stripe";

import {
  FIRST_MONTH_DISCOUNT_PERCENT,
  type PersonalPlanId,
  type PlanPeriod,
} from "@/lib/billing/plans";

/** A plan that is sold: every `PersonalPlanId` but Free. */
export type PaidPlanId = Exclude<PersonalPlanId, "free">;

export const PAID_PLAN_IDS: readonly PaidPlanId[] = ["player", "player-pro"];
export const PLAN_PERIODS: readonly PlanPeriod[] = ["monthly", "yearly"];

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === "player" || value === "player-pro";
}

export function isPlanPeriod(value: unknown): value is PlanPeriod {
  return value === "monthly" || value === "yearly";
}

/* ---------- The names ---------- */

/** The Stripe Product id a plan is sold under: `advantage_player_pro`. */
export function planProductId(plan: PaidPlanId): string {
  return `advantage_${plan.replace("-", "_")}`;
}

/**
 * THE lookup key of a plan's recurring Price: `advantage_player_pro_yearly`.
 * The setup script creates Prices under it and the app finds them by it.
 */
export function planLookupKey(plan: PaidPlanId, period: PlanPeriod): string {
  return `${planProductId(plan)}_${period}`;
}

/** The lookup key of the one-time Price an extra hour is sold at. */
export const EXTRA_HOUR_LOOKUP_KEY = "advantage_extra_hour";

/** Every lookup key the app resolves, in one `prices.list`. */
export const APP_LOOKUP_KEYS: readonly string[] = [
  ...PAID_PLAN_IDS.flatMap((plan) =>
    PLAN_PERIODS.map((period) => planLookupKey(plan, period)),
  ),
  EXTRA_HOUR_LOOKUP_KEY,
];

/**
 * The first-month, `duration: once` coupon's fixed id. It carries the
 * percentage (`advantage-first-month-30-2027`), so a changed offer is a NEW
 * coupon rather than a refusal over the old one.
 */
export function firstMonthCouponId(
  percent: number = FIRST_MONTH_DISCOUNT_PERCENT,
): string {
  return `advantage-first-month-${percent}-2027`;
}

/** `metadata.key` of the Customer Portal configuration the app opens on. */
export const PORTAL_CONFIGURATION_KEY = "advantage-2027";

/* ---------- Price back to plan: no Stripe call ---------- */

/** The plan and period a lookup key names, or null for any other key. */
export function planForLookupKey(
  lookupKey: string | null | undefined,
): { plan: PaidPlanId; period: PlanPeriod } | null {
  if (!lookupKey) return null;
  for (const plan of PAID_PLAN_IDS) {
    for (const period of PLAN_PERIODS) {
      if (planLookupKey(plan, period) === lookupKey) return { plan, period };
    }
  }
  return null;
}

/**
 * The plan and period a Price stands for, read from its `lookup_key` (Stripe
 * includes it on a subscription item's Price). Null for a Price with no
 * lookup key or one this deployment does not sell (another product, the
 * extra hour, a retired Price whose key was moved). Never guesses from an
 * id, an amount or a product name.
 */
export function planForPrice(
  price: Pick<Stripe.Price, "lookup_key"> | null | undefined,
): { plan: PaidPlanId; period: PlanPeriod } | null {
  return planForLookupKey(price?.lookup_key);
}

/* ---------- Name to id: cached lookups ---------- */

/** How long a name that WAS found is trusted. */
export const LOOKUP_CACHE_MS = 10 * 60_000;
/** How long a name that was NOT found is trusted: a fresh setup shows soon. */
export const LOOKUP_MISS_CACHE_MS = 60_000;

/**
 * One cached read per Stripe client (test and live keys are different
 * clients, and so is each spec's fake). Concurrent callers share one load; a
 * failed load is not kept, so the next caller asks again.
 */
function lookupCache<T>(load: (stripe: Stripe) => Promise<T>) {
  const held = new WeakMap<Stripe, { at: number; value: T }>();
  const loading = new WeakMap<Stripe, Promise<T>>();
  return async (
    stripe: Stripe,
    now: number,
    found: (value: T) => boolean,
  ): Promise<T> => {
    const snapshot = held.get(stripe);
    if (snapshot) {
      const ttl = found(snapshot.value)
        ? LOOKUP_CACHE_MS
        : LOOKUP_MISS_CACHE_MS;
      if (now - snapshot.at < ttl) return snapshot.value;
    }
    let pending = loading.get(stripe);
    if (!pending) {
      pending = load(stripe);
      loading.set(stripe, pending);
      void pending.then(
        (value) => {
          held.set(stripe, { at: now, value });
          loading.delete(stripe);
        },
        () => loading.delete(stripe),
      );
    }
    return pending;
  };
}

const priceIds = lookupCache(
  async (stripe): Promise<ReadonlyMap<string, string>> => {
    const listed = await stripe.prices.list({
      lookup_keys: [...APP_LOOKUP_KEYS],
      active: true,
      limit: 10,
    });
    const ids = new Map<string, string>();
    for (const price of listed.data) {
      if (price.active && price.lookup_key) ids.set(price.lookup_key, price.id);
    }
    return ids;
  },
);

/**
 * The active Price id under a lookup key, or null when the account has none.
 * Throws only when Stripe cannot be reached.
 */
export async function priceIdForLookupKey(
  stripe: Stripe,
  lookupKey: string,
  now: number = Date.now(),
): Promise<string | null> {
  const ids = await priceIds(stripe, now, (held) => held.has(lookupKey));
  return ids.get(lookupKey) ?? null;
}

/** The recurring Price for a plan and period, or null when there is none. */
export function priceIdFor(
  stripe: Stripe,
  plan: PaidPlanId,
  period: PlanPeriod,
  now?: number,
): Promise<string | null> {
  return priceIdForLookupKey(stripe, planLookupKey(plan, period), now);
}

/** The one-time $35 Price an extra hour is sold at, or null. */
export function extraHourPriceId(
  stripe: Stripe,
  now?: number,
): Promise<string | null> {
  return priceIdForLookupKey(stripe, EXTRA_HOUR_LOOKUP_KEY, now);
}

const portalIds = lookupCache(async (stripe): Promise<string | null> => {
  const listed = await stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  const ours = listed.data.find(
    (configuration) =>
      configuration.active &&
      configuration.metadata?.key === PORTAL_CONFIGURATION_KEY,
  );
  return ours?.id ?? null;
});

/**
 * The Customer Portal configuration (card, invoices, cancel at period end; no
 * plan switching), or null when the account has none. Required to open the
 * portal: `openPortal` refuses without it rather than fall back to the
 * account's default configuration, which may allow plan switching.
 */
export function portalConfigurationId(
  stripe: Stripe,
  now: number = Date.now(),
): Promise<string | null> {
  return portalIds(stripe, now, (held) => held !== null);
}
