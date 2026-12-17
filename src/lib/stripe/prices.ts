/**
 * Which Stripe object is which — found by NAME, never by an id in code or in
 * the environment. Test mode and live mode share no ids and need nothing set
 * per environment: `scripts/stripe/setup-plans-2027.ts` creates every object
 * under the names below, in whichever mode its key is for, and the app finds
 * them the same way in both.
 *
 *   recurring Prices    lookup key `planLookupKey(plan, period)`
 *                       (`advantage_player_monthly`, …)
 *   extra-hour Prices   lookup keys `EXTRA_HOUR_LOOKUP_KEY` (verified, $35,
 *                       Player Verified) and `AI_HOUR_LOOKUP_KEY` (AI, $5,
 *                       Player)
 *   code coupon         fixed id `codeCouponId()`
 *   Customer Portal     the active configuration whose `metadata.key` is
 *                       `PORTAL_CONFIGURATION_KEY`
 *
 * A lookup key FINDS a Price; it never on its own makes one a plan. Anyone
 * with write access to the account can move a key onto any Price, and the
 * owner moves it on purpose to change a plan's price (new Price, key moved,
 * existing subscribers left on the old Price, which no longer carries it).
 * So both directions rest on the Price's PRODUCT, a fixed id the setup
 * script creates (`planProductId()`, `EXTRA_HOUR_PRODUCT_ID`):
 *
 *   Price → plan        `planForPrice()`: the plan is the Price's product,
 *                       the period its recurring interval (month / year,
 *                       interval_count 1). The lookup key is not read, so a
 *                       subscriber on a retired Price still syncs. Anything
 *                       else is no plan — the webhook's "change nothing and
 *                       log" case. No Stripe call.
 *   name → Price id     `priceIdFor()` / `extraHourPriceId()`: found by
 *                       lookup key, then accepted only if its product (and,
 *                       for a plan, its interval) is the one that key names.
 *                       A key moved onto another product's Price is logged
 *                       and treated as not found (`price_not_configured`),
 *                       so it is never sold.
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
  CODE_DISCOUNT_MONTHS,
  CODE_DISCOUNT_PERCENT,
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

/**
 * The lookup key of the one-time Price a VERIFIED extra hour is sold at
 * (Player Verified, `VERIFIED_HOUR_PRICE`). The key predates hour kinds, when
 * every extra hour was this one.
 */
export const EXTRA_HOUR_LOOKUP_KEY = "advantage_extra_hour";

/** The Stripe Product id the verified extra hour is sold under. */
export const EXTRA_HOUR_PRODUCT_ID = "advantage_extra_hour";

/**
 * The Stripe Product one verified match is sold under. It has no Price: the
 * amount depends on the video's length (`verifiedMatchCents()`), so checkout
 * sends `price_data` against this product.
 */
export const VERIFIED_MATCH_PRODUCT_ID = "advantage_verified_match";

/** The lookup key of the one-time Price an AI extra hour is sold at (Player). */
export const AI_HOUR_LOOKUP_KEY = "advantage_extra_hour_ai";

/** The Stripe Product id the AI extra hour is sold under. */
export const AI_HOUR_PRODUCT_ID = "advantage_extra_hour_ai";

/** Every lookup key the app resolves, in one `prices.list`. */
export const APP_LOOKUP_KEYS: readonly string[] = [
  ...PAID_PLAN_IDS.flatMap((plan) =>
    PLAN_PERIODS.map((period) => planLookupKey(plan, period)),
  ),
  EXTRA_HOUR_LOOKUP_KEY,
  AI_HOUR_LOOKUP_KEY,
];

/**
 * The code coupon's fixed id: `duration: repeating` for
 * `CODE_DISCOUNT_MONTHS`, so a monthly plan gets twelve discounted invoices
 * and a yearly plan its first year. It carries the figures
 * (`advantage-code-10-12mo-2027`), so a changed offer is a NEW coupon rather
 * than a refusal over the old one.
 */
export function codeCouponId(
  percent: number = CODE_DISCOUNT_PERCENT,
  months: number = CODE_DISCOUNT_MONTHS,
): string {
  return `advantage-code-${percent}-${months}mo-2027`;
}

/** `metadata.key` of the Customer Portal configuration the app opens on. */
export const PORTAL_CONFIGURATION_KEY = "advantage-2027";

/* ---------- Price back to plan: no Stripe call ---------- */

/**
 * The plan and period a lookup key NAMES, or null for any other key. Only
 * what the key says: it is never grounds on its own to treat a Price as a
 * plan (`planForPrice()` reads the product).
 */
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

/** A Price's product id, whether Stripe sent the id or the expanded object. */
export function priceProductId(
  product: Stripe.Price["product"] | null | undefined,
): string | null {
  if (!product) return null;
  if (typeof product === "string") return product;
  return typeof product.id === "string" ? product.id : null;
}

/** The fields of a Price the plan is read from. */
export interface PlanPrice {
  product: Stripe.Price["product"] | null;
  recurring: Pick<Stripe.Price.Recurring, "interval" | "interval_count"> | null;
}

const PERIOD_OF_INTERVAL: Partial<Record<string, PlanPeriod>> = {
  month: "monthly",
  year: "yearly",
};

/**
 * The plan and period a Price stands for: the plan from its PRODUCT
 * (`planProductId()`), the period from its recurring interval (`month` →
 * monthly, `year` → yearly, `interval_count` 1). Its lookup key is not read,
 * so a subscriber left on a Price the key has moved off still maps to their
 * plan, and a key moved onto another product's Price grants nothing. Null
 * for anything else: another product (the extra hour included), a one-time
 * Price, another interval. Never guesses from an id, an amount or a name.
 */
export function planForPrice(
  price: PlanPrice | null | undefined,
): { plan: PaidPlanId; period: PlanPeriod } | null {
  if (!price) return null;
  const productId = priceProductId(price.product);
  const plan = PAID_PLAN_IDS.find((paid) => planProductId(paid) === productId);
  if (!plan) return null;
  const recurring = price.recurring;
  if (!recurring || recurring.interval_count !== 1) return null;
  const period = PERIOD_OF_INTERVAL[recurring.interval];
  return period ? { plan, period } : null;
}

/**
 * Whether a Price listed under `lookupKey` is the one that key is for: a
 * plan key's Price must map (`planForPrice()`) to exactly the plan and
 * period the key names; the extra hour's must be on its product.
 */
function priceFitsLookupKey(price: PlanPrice, lookupKey: string): boolean {
  const named = planForLookupKey(lookupKey);
  if (named) {
    const sold = planForPrice(price);
    return sold?.plan === named.plan && sold.period === named.period;
  }
  if (lookupKey === EXTRA_HOUR_LOOKUP_KEY) {
    return priceProductId(price.product) === EXTRA_HOUR_PRODUCT_ID;
  }
  if (lookupKey === AI_HOUR_LOOKUP_KEY) {
    return priceProductId(price.product) === AI_HOUR_PRODUCT_ID;
  }
  return false;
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
      if (!price.active || !price.lookup_key) continue;
      if (!priceFitsLookupKey(price, price.lookup_key)) {
        // Someone moved one of our keys onto a Price it is not for. Selling
        // it would charge (and grant) the wrong thing: treat the key as
        // missing, so that checkout refuses with `price_not_configured`.
        console.error(
          "[billing] REFUSED a Stripe price: its lookup key names a different product or interval",
          {
            priceId: price.id,
            lookupKey: price.lookup_key,
            product: priceProductId(price.product),
            interval: price.recurring?.interval ?? null,
            intervalCount: price.recurring?.interval_count ?? null,
          },
        );
        continue;
      }
      ids.set(price.lookup_key, price.id);
    }
    return ids;
  },
);

/**
 * The active Price id under a lookup key, or null when the account has none
 * or the Price under it is on the wrong product / interval (logged). Throws
 * only when Stripe cannot be reached.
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

/**
 * The one-time Price an extra hour of `kind` is sold at, or null: verified
 * ($35, Player Verified) or AI ($5, Player).
 */
export function extraHourPriceId(
  stripe: Stripe,
  now?: number,
  kind: "ai" | "verified" = "verified",
): Promise<string | null> {
  return priceIdForLookupKey(
    stripe,
    kind === "ai" ? AI_HOUR_LOOKUP_KEY : EXTRA_HOUR_LOOKUP_KEY,
    now,
  );
}

/** The lookup key an extra hour of `kind` is sold under. */
export function extraHourLookupKey(kind: "ai" | "verified"): string {
  return kind === "ai" ? AI_HOUR_LOOKUP_KEY : EXTRA_HOUR_LOOKUP_KEY;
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
