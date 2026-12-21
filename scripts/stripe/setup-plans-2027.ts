/**
 * Create the Stripe objects the 2027 plans are sold through. Every price and
 * hour count comes from `src/lib/billing/plans.ts`, and every NAME from
 * `src/lib/stripe/prices.ts` — the module the app finds them with. Nothing is
 * typed here.
 *
 * Nothing to paste afterwards: the app finds each object by name (Prices by
 * lookup key, the coupon by its fixed id, the portal configuration by its
 * metadata), so test mode and live mode share no ids and there is nothing to
 * configure per environment. Run this once per mode and both just work.
 *
 * What it makes (docs/plans/2027-pricing.md, stage C):
 *
 *   - Player (monthly and yearly) and Player Verified (monthly only), each a
 *     recurring Price under `planLookupKey(plan, period)`
 *     (`advantage_player_monthly`, …);
 *   - two one-time extra-hour Prices sold by quantity: verified ($35, Player
 *     Verified) under `EXTRA_HOUR_LOOKUP_KEY` and AI ($5, Player) under
 *     `AI_HOUR_LOOKUP_KEY`;
 *   - the "One verified match" Product, `VERIFIED_MATCH_PRODUCT_ID`, with no
 *     Price: checkout prices each match by its length (`price_data`);
 *   - the code coupon, `CODE_DISCOUNT_PERCENT` off, `duration: repeating` for
 *     `CODE_DISCOUNT_MONTHS` months, with the id `codeCouponId()`
 *     (`advantage-code-10-12mo-2027`). The id carries the figures, so a
 *     changed offer makes a NEW coupon. The first-month coupons earlier runs
 *     made (`advantage-first-month-*`) are no longer used;
 *   - six college products (Starter / Program / Elite × Spring / Full year),
 *     each with a one-time Price, so invoices sent from the Dashboard read
 *     the same. The app never checks these;
 *   - a Customer Portal configuration with `metadata.key` =
 *     `PORTAL_CONFIGURATION_KEY`: card, invoices, cancel at the end of the
 *     period — and NO plan switching (an upgrade goes through the app).
 *
 * An existing Product whose name or description no longer matches is updated
 * in place, and a Price for a period a plan no longer sells is archived.
 *
 * IDEMPOTENT. Products and the coupon have fixed ids, Prices are found by
 * `lookup_key`, the portal configuration by its metadata. A second run
 * creates nothing and prints what it found. A Price cannot be edited: if a
 * figure in the plan module changes, this refuses rather than silently keep
 * selling the old amount. Run it again with `--move-prices` to create the new
 * Price and move the lookup key onto it; existing subscribers stay on the
 * old Price.
 *
 * Run from the repo root, against a TEST key first:
 *   npx tsx scripts/stripe/setup-plans-2027.ts
 *   npx tsx scripts/stripe/setup-plans-2027.ts --live     # live mode, on purpose
 *   npx tsx scripts/stripe/setup-plans-2027.ts --move-prices   # new figures
 *
 * Reads STRIPE_SECRET_KEY from the shell or `.env.local`. It REFUSES a live
 * key (`sk_live_…` / `rk_live_…`) unless `--live` is passed.
 */
import Stripe from "stripe";

import { loadEnvLocal } from "../lib/env";
import {
  COLLEGE_PLANS,
  EXTRA_HOUR_VALIDITY_MONTHS,
  AI_EXTRA_HOUR_PRICE,
  CODE_DISCOUNT_MONTHS,
  CODE_DISCOUNT_PERCENT,
  PLAN_TERM_LABELS,
  VERIFIED_HOUR_PRICE,
  VERIFY_HOUR_PRICE,
  VERIFY_MIN_HOURS,
  codeOffer,
  planHeadline,
  personalPlan,
  seasonAllowance,
  type PlanPeriod,
  type PlanTerm,
} from "../../src/lib/billing/plans";
import {
  AI_HOUR_LOOKUP_KEY,
  AI_HOUR_PRODUCT_ID,
  EXTRA_HOUR_LOOKUP_KEY,
  EXTRA_HOUR_PRODUCT_ID,
  VERIFIED_MATCH_PRODUCT_ID,
  PAID_PLAN_IDS,
  PLAN_PERIODS,
  PORTAL_CONFIGURATION_KEY,
  codeCouponId,
  planLookupKey,
  planProductId,
} from "../../src/lib/stripe/prices";

loadEnvLocal();

/** "General — electronically supplied services", as the pack checkout uses. */
const TAX_CODE = "txcd_10000000";
const COUPON_ID = codeCouponId();
/**
 * `--move-prices`: where a lookup key sits on a Price whose amount the plan
 * module no longer says, create the new Price and MOVE the key onto it
 * (`transfer_lookup_key`). Existing subscribers stay on the old Price, which
 * no longer carries the key. Without the flag the run refuses, as before.
 */
const MOVE_PRICES = process.argv.includes("--move-prices");
const TERMS: readonly PlanTerm[] = ["spring", "full_year"];

async function ensureProduct(
  stripe: Stripe,
  id: string,
  name: string,
  description: string,
): Promise<string> {
  try {
    const existing = await stripe.products.retrieve(id);
    // A product's name and description are what a receipt and the Customer
    // Portal print, so a renamed plan or a changed offer is written through.
    if (
      existing.name !== name ||
      (existing.description ?? "") !== description
    ) {
      await stripe.products.update(id, { name, description });
      console.log(`  product  ${id}  updated (name or description)`);
    } else {
      console.log(`  product  ${id}  (exists)`);
    }
    return existing.id;
  } catch (error) {
    if ((error as { code?: string }).code !== "resource_missing") throw error;
  }
  const created = await stripe.products.create({
    id,
    name,
    description,
    tax_code: TAX_CODE,
  });
  console.log(`  product  ${id}  created`);
  return created.id;
}

async function ensurePrice(
  stripe: Stripe,
  params: {
    lookupKey: string;
    product: string;
    dollars: number;
    interval?: "month" | "year";
    nickname: string;
  },
): Promise<string> {
  const { lookupKey, product, dollars, interval, nickname } = params;
  const unitAmount = dollars * 100;
  const found = await stripe.prices.list({
    lookup_keys: [lookupKey],
    active: true,
    limit: 1,
  });
  const existing = found.data[0];
  if (existing) {
    const existingProduct =
      typeof existing.product === "string"
        ? existing.product
        : existing.product.id;
    const same =
      existingProduct === product &&
      existing.unit_amount === unitAmount &&
      existing.currency === "usd" &&
      (existing.recurring?.interval ?? null) === (interval ?? null);
    if (same) {
      console.log(`  price    ${lookupKey}  (exists)  ${existing.id}`);
      return existing.id;
    }
    if (!MOVE_PRICES) {
      throw new Error(
        `Price ${existing.id} (lookup key ${lookupKey}) is ${existing.unit_amount} ` +
          `${existing.currency} ${existing.recurring?.interval ?? "one-time"} on ${existingProduct}, but the plan ` +
          `module says ${unitAmount} usd ${interval ?? "one-time"} on ${product}. ` +
          `Run again with --move-prices to create the new Price and move the key onto it.`,
      );
    }
  }
  const created = await stripe.prices.create({
    ...(existing ? { transfer_lookup_key: true } : {}),
    product,
    currency: "usd",
    unit_amount: unitAmount,
    tax_behavior: "exclusive",
    lookup_key: lookupKey,
    nickname,
    ...(interval ? { recurring: { interval } } : {}),
  });
  console.log(
    `  price    ${lookupKey}  ${existing ? `moved from ${existing.id} to` : "created  "} ${created.id}`,
  );
  return created.id;
}

/**
 * A period the plan no longer sells (Player Verified, yearly): the Price
 * still under its lookup key is archived, so nothing new can be sold on it.
 * Subscribers already on it keep it; archiving only stops new sales.
 */
async function retirePrice(stripe: Stripe, lookupKey: string): Promise<void> {
  const found = await stripe.prices.list({
    lookup_keys: [lookupKey],
    active: true,
    limit: 1,
  });
  const existing = found.data[0];
  if (!existing) return;
  await stripe.prices.update(existing.id, { active: false });
  console.log(`  price    ${lookupKey}  archived  ${existing.id}`);
}

async function ensureCoupon(stripe: Stripe): Promise<string> {
  try {
    const existing = await stripe.coupons.retrieve(COUPON_ID);
    if (
      existing.percent_off !== CODE_DISCOUNT_PERCENT ||
      existing.duration !== "repeating" ||
      existing.duration_in_months !== CODE_DISCOUNT_MONTHS
    ) {
      throw new Error(
        `Coupon ${COUPON_ID} is ${existing.percent_off}% ${existing.duration}, but the plan ` +
          `module says ${CODE_DISCOUNT_PERCENT}% for ${CODE_DISCOUNT_MONTHS} months. Delete it and run again.`,
      );
    }
    console.log(`  coupon   ${COUPON_ID}  (exists)`);
    return existing.id;
  } catch (error) {
    if ((error as { code?: string }).code !== "resource_missing") throw error;
  }
  const created = await stripe.coupons.create({
    id: COUPON_ID,
    name: codeOffer(),
    percent_off: CODE_DISCOUNT_PERCENT,
    duration: "repeating",
    duration_in_months: CODE_DISCOUNT_MONTHS,
  });
  console.log(`  coupon   ${COUPON_ID}  created`);
  return created.id;
}

async function ensurePortal(stripe: Stripe): Promise<string> {
  // The same query the app finds it with (`portalConfigurationId()`).
  const listed = await stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  const existing = listed.data.find(
    (configuration) =>
      configuration.active &&
      configuration.metadata?.key === PORTAL_CONFIGURATION_KEY,
  );
  if (existing) {
    console.log(
      `  portal   ${PORTAL_CONFIGURATION_KEY}  (exists)  ${existing.id}`,
    );
    return existing.id;
  }
  const created = await stripe.billingPortal.configurations.create({
    metadata: { key: PORTAL_CONFIGURATION_KEY },
    business_profile: { headline: "Advantage: billing" },
    features: {
      customer_update: {
        enabled: true,
        allowed_updates: ["address", "tax_id"],
      },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      // Cancelling takes effect at renewal, never at once (decision 7).
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      // Plan changes go through the app's own Upgrade, which works out the
      // credit; the portal must never switch a price.
      subscription_update: { enabled: false },
    },
  });
  console.log(
    `  portal   ${PORTAL_CONFIGURATION_KEY}  created   ${created.id}`,
  );
  return created.id;
}

async function main(): Promise<void> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    console.error("Missing STRIPE_SECRET_KEY (shell or .env.local).");
    process.exit(1);
  }
  const live = /^(sk|rk)_live_/.test(key);
  if (live && !process.argv.includes("--live")) {
    console.error(
      "STRIPE_SECRET_KEY is a LIVE key. Nothing was created.\n" +
        "Run against a test key first; pass --live to create these in live mode on purpose.",
    );
    process.exit(1);
  }
  if (!live && !/^(sk|rk)_test_/.test(key)) {
    console.error("STRIPE_SECRET_KEY is neither a test nor a live secret key.");
    process.exit(1);
  }

  const stripe = new Stripe(key, { apiVersion: "2025-02-24.acacia" });
  console.log(`Stripe ${live ? "LIVE" : "test"} mode\n`);

  /** What the app will find, by name, once this run is done. */
  const found: [string, string][] = [];
  const INTERVAL: Record<PlanPeriod, "month" | "year"> = {
    monthly: "month",
    yearly: "year",
  };

  console.log("Plans");
  for (const planId of PAID_PLAN_IDS) {
    const plan = personalPlan(planId);
    const product = await ensureProduct(
      stripe,
      planProductId(planId),
      `Advantage ${plan.name}`,
      `${planHeadline(planId)}: ${plan.hours} hours of match video a month${plan.verified ? ", every match checked by a person" : ", AI analysis"}. Hours do not carry over.`,
    );
    for (const period of PLAN_PERIODS) {
      // Player Verified is monthly only: no yearly Price to sell.
      const dollars = plan[period];
      const lookupKey = planLookupKey(planId, period);
      if (dollars === null) {
        await retirePrice(stripe, lookupKey);
        continue;
      }
      found.push([
        `price    ${lookupKey}`,
        await ensurePrice(stripe, {
          lookupKey,
          product,
          dollars,
          interval: INTERVAL[period],
          nickname: `${plan.name}, ${period}`,
        }),
      ]);
    }
  }

  console.log("\nExtra hours");
  // The verified hour keeps the original product and key (Player Verified).
  const hourProduct = await ensureProduct(
    stripe,
    EXTRA_HOUR_PRODUCT_ID,
    "Verified extra hour",
    `One hour of match video, checked by a person. Expires ${EXTRA_HOUR_VALIDITY_MONTHS} months after purchase. All sales final, except where required by law.`,
  );
  found.push([
    `price    ${EXTRA_HOUR_LOOKUP_KEY}`,
    await ensurePrice(stripe, {
      lookupKey: EXTRA_HOUR_LOOKUP_KEY,
      product: hourProduct,
      dollars: VERIFIED_HOUR_PRICE,
      nickname: "Verified extra hour",
    }),
  ]);
  const aiHourProduct = await ensureProduct(
    stripe,
    AI_HOUR_PRODUCT_ID,
    "Extra video hour",
    `One hour of match video, AI analysis. Expires ${EXTRA_HOUR_VALIDITY_MONTHS} months after purchase. All sales final, except where required by law.`,
  );
  found.push([
    `price    ${AI_HOUR_LOOKUP_KEY}`,
    await ensurePrice(stripe, {
      lookupKey: AI_HOUR_LOOKUP_KEY,
      product: aiHourProduct,
      dollars: AI_EXTRA_HOUR_PRICE,
      nickname: "Extra video hour",
    }),
  ]);

  console.log(
    "\nOne verified match (priced at checkout by the video's length)",
  );
  found.push([
    `product  ${VERIFIED_MATCH_PRODUCT_ID}`,
    await ensureProduct(
      stripe,
      VERIFIED_MATCH_PRODUCT_ID,
      "One verified match",
      `One match, checked by a person: $${VERIFIED_HOUR_PRICE} an hour of video, or $${VERIFY_HOUR_PRICE} an hour on top of hours you already have, ${VERIFY_MIN_HOURS} hour minimum. All sales final, except where required by law.`,
    ),
  ]);

  console.log("\nCode discount");
  found.push(["coupon   (fixed id)", await ensureCoupon(stripe)]);

  console.log("\nCollege invoice products (the app never reads these)");
  for (const plan of COLLEGE_PLANS) {
    for (const term of TERMS) {
      const allowance = seasonAllowance(plan.id, term);
      const id = `advantage_college_${plan.id}_${term}`;
      const label = `${plan.name}, ${PLAN_TERM_LABELS[term]}`;
      const product = await ensureProduct(
        stripe,
        id,
        `Advantage ${label}`,
        `${allowance.hours} hours of match video analysed over the season, about ${allowance.matches} singles matches.`,
      );
      await ensurePrice(stripe, {
        lookupKey: id,
        product,
        dollars: allowance.price,
        nickname: label,
      });
    }
  }

  console.log("\nCustomer Portal");
  found.push([
    `portal   metadata.key=${PORTAL_CONFIGURATION_KEY}`,
    await ensurePortal(stripe),
  ]);

  console.log(`\nCreated or found (${live ? "LIVE" : "test"} mode):\n`);
  for (const [name, id] of found) console.log(`  ${name}  ${id}`);
  console.log("\nNothing to paste: the app finds these by name.");
  console.log(
    "\nThen subscribe the webhook endpoint to: checkout.session.completed, " +
      "checkout.session.async_payment_succeeded, customer.subscription.created, " +
      "customer.subscription.updated, customer.subscription.deleted, invoice.paid, " +
      "invoice.payment_failed, charge.refunded, charge.dispute.created.",
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
