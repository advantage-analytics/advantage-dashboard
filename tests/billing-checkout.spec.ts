import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";

import { plansOnSale, verifiedMatchCents } from "@/lib/billing/plans";
import {
  ELEMENTS_API_VERSION,
  MAX_MATCH_SECONDS,
  MIN_MATCH_SECONDS,
  fulfilHoursCheckout,
  parseCheckoutBody,
  startCheckout,
} from "@/lib/services/billing/checkout";
import { openPortal } from "@/lib/services/billing/portal";
import {
  APP_LOOKUP_KEYS,
  LOOKUP_CACHE_MS,
  LOOKUP_MISS_CACHE_MS,
  AI_HOUR_LOOKUP_KEY,
  EXTRA_HOUR_LOOKUP_KEY,
  VERIFIED_MATCH_PRODUCT_ID,
  codeCouponId,
  extraHourPriceId,
  planForLookupKey,
  planForPrice,
  planLookupKey,
  portalConfigurationId,
  priceIdFor,
} from "@/lib/stripe/prices";
import {
  MONTH,
  TEST_COUPON,
  TEST_PORTAL_CONFIGURATION,
  TEST_PRICES,
  UNKNOWN_PRODUCT,
  YEAR,
  fakeAdmin,
  fakeStripe,
  fakeInvoice,
  fakeSubscription,
  fakeUser,
  withEnv,
  type FakePrice,
} from "./fixtures/fake-billing";

/**
 * `POST /api/billing/checkout` behind its route: which session is opened for
 * whom, against in-memory Stripe and Supabase clients.
 *
 * The only discount is a code's (10% off for 12 months): the server's alone,
 * for a customer who has never had a subscription or a paid invoice and has a
 * code on the account, monthly or yearly, decided from Stripe and our own row
 * and never from the request. Someone already subscribed is sent to upgrade.
 * Hours are 1–50 whole hours, for subscribers only: an AI hour ($5) on
 * Player, a verified hour ($35) on Player Verified. One verified match is
 * priced by its length. A price the account lacks (by lookup key), or one
 * whose key sits on another product's price, refuses that one checkout with
 * its own code.
 */

const realError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

// Made before January 1, 2027. The beta offer that once favoured such an
// account is gone: it is priced like any other.
const USER = {
  id: "u1",
  email: "player@example.com",
  createdAt: "2026-06-01T12:00:00Z",
};
const JANUARY = new Date("2027-01-15T12:00:00Z");

type Seed = Parameters<typeof fakeStripe>[0];

const COACH = {
  id: "aff-coach",
  code: "COACHRIVERA",
  name: "Coach Rivera",
  type: "coach",
  active: true,
  user_id: "coach",
  email: "rivera@example.com",
};

/** A Player subscriber, who may buy AI hours. */
const playerUser = (over = {}) =>
  fakeUser({
    id: "u1",
    plan: "player",
    plan_status: "active",
    stripe_customer_id: "cus_1",
    ...over,
  });
/** A Player Verified subscriber, who may buy verified hours. */
const verifiedUser = () => playerUser({ plan: "player-pro" });

async function checkout(
  body: unknown,
  over: {
    user?: ReturnType<typeof fakeUser>;
    stripe?: Seed;
    now?: Date;
    signedOut?: boolean;
    createdAt?: string | null;
    /** A coach's code saved on the account. */
    code?: boolean;
    credits?: Record<string, unknown>[];
  } = {},
) {
  const base = over.user ?? fakeUser({ id: "u1" });
  const db = fakeAdmin({
    users: [over.code ? { ...base, referred_by_affiliate_id: COACH.id } : base],
    affiliates: [{ ...COACH }],
    credits: over.credits,
  });
  const api = fakeStripe(over.stripe ?? {});
  const result = await startCheckout({
    stripe: api.stripe,
    admin: db.admin,
    user: over.signedOut
      ? null
      : over.createdAt === undefined
        ? USER
        : { ...USER, createdAt: over.createdAt },
    body,
    now: over.now ?? JANUARY,
  });
  const session = api.argsOf("checkout.sessions.create")?.[0] as
    (Stripe.Checkout.SessionCreateParams & Record<string, unknown>) | undefined;
  return {
    result,
    db,
    api,
    session,
    refusal: result.ok
      ? null
      : [result.error.code, result.error.status, result.error.detail],
  };
}

const returning = (over = {}) =>
  fakeUser({ id: "u1", stripe_customer_id: "cus_1", ...over });
const MONTHLY = { kind: "plan", plan: "player", period: "monthly" };
// Player Verified is monthly only, so the yearly checkout is Player's.
const YEARLY = { kind: "plan", plan: "player", period: "yearly" };

test.describe("a plan checkout", () => {
  test("the session alone is made in the version Stripe.js expects", async () => {
    const { api } = await checkout(MONTHLY);
    expect(api.argsOf("checkout.sessions.create")?.[1]).toEqual({
      apiVersion: ELEMENTS_API_VERSION,
    });
    // The two move together: the script the package loads, and the version.
    const train = /RELEASE_TRAIN = '(\w+)'/.exec(
      readFileSync("node_modules/@stripe/stripe-js/dist/index.js", "utf8"),
    )?.[1];
    expect(ELEMENTS_API_VERSION.endsWith(`.${train}`)).toBe(true);
  });

  test("a first-time customer, monthly: our own page, taxed, and 10% off for 12 months with a saved code", async () => {
    const { result, session, db, api } = await checkout(MONTHLY, {
      code: true,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        clientSecret: "cs_secret",
        sessionId: "cs_test_created00000",
        firstMonthDiscount: true,
        referral: {
          affiliateType: "coach",
          ownerName: "Coach Rivera",
          saved: true,
        },
      },
    });
    expect(session).toEqual({
      mode: "subscription",
      // Our own page, never a redirect: the wizard's picked file is in memory.
      ui_mode: "elements",
      // Cards only (so nothing needs a return address), no Link, Stripe Tax
      // on, and no per-payment statement descriptor (the account's own).
      payment_method_types: ["card"],
      wallet_options: { link: { display: "never" } },
      automatic_tax: { enabled: true },
      customer: "cus_new",
      customer_update: { address: "auto", name: "auto" },
      client_reference_id: "u1",
      line_items: [{ price: "price_player_m", quantity: 1 }],
      metadata: {
        kind: "plan",
        plan: "player",
        period: "monthly",
        user_id: "u1",
        affiliate_id: COACH.id,
      },
      subscription_data: {
        metadata: { user_id: "u1", affiliate_id: COACH.id },
        description: "Advantage Player, monthly",
      },
      discounts: [{ coupon: TEST_COUPON }],
    });

    // The customer was made for this user and stored with the service role.
    expect(api.argsOf("customers.create")).toEqual([
      { email: "player@example.com", metadata: { user_id: "u1" } },
      { idempotencyKey: "customer:u1" },
    ]);
    expect(db.user("u1")?.stripe_customer_id).toBe("cus_new");
  });

  test("no code, no discount: monthly is the list price", async () => {
    const { result, session } = await checkout(MONTHLY);
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
    expect(result.ok && result.value.referral).toBeNull();
    expect(session?.line_items).toEqual([
      { price: "price_player_m", quantity: 1 },
    ]);
    expect(session).not.toHaveProperty("discounts");
  });

  test("the discount is a code's alone: the account's age and the date change nothing", async () => {
    // The beta offer is gone: no age of account earns a discount by itself.
    for (const createdAt of [
      "2026-06-01T12:00:00Z",
      "2027-01-01T07:30:00Z",
      "2027-01-02T00:00:00Z",
      null,
    ]) {
      const { result, session } = await checkout(MONTHLY, { createdAt });
      expect(
        result.ok && result.value.firstMonthDiscount,
        String(createdAt),
      ).toBe(false);
      expect(session).not.toHaveProperty("discounts");
    }
    // A code has no end date either, and never stacks a second coupon.
    for (const now of [
      JANUARY,
      new Date("2027-03-31T23:00:00Z"),
      new Date("2027-04-02T00:00:00Z"),
    ]) {
      const { result, session } = await checkout(MONTHLY, {
        code: true,
        now,
        createdAt: "2026-06-01T12:00:00Z",
      });
      expect(result.ok && result.value.firstMonthDiscount).toBe(true);
      expect(session?.discounts).toEqual([{ coupon: TEST_COUPON }]);
    }
  });

  test("yearly gets the code's discount too (its first year), and only with a code", async () => {
    const plain = await checkout(YEARLY);
    expect(plain.result.ok && plain.result.value.firstMonthDiscount).toBe(
      false,
    );
    expect(plain.session?.line_items).toEqual([
      { price: "price_player_y", quantity: 1 },
    ]);
    expect(plain.session).not.toHaveProperty("discounts");

    const coded = await checkout(YEARLY, { code: true });
    expect(coded.result.ok && coded.result.value.firstMonthDiscount).toBe(true);
    expect(coded.session?.line_items).toEqual([
      { price: "price_player_y", quantity: 1 },
    ]);
    expect(coded.session?.discounts).toEqual([{ coupon: TEST_COUPON }]);

    // A returning customer's code has stopped working, either way.
    const returned = await checkout(YEARLY, {
      user: returning({ plan_status: "canceled" }),
      code: true,
    });
    expect(returned.result.ok && returned.result.value.firstMonthDiscount).toBe(
      false,
    );
    expect(returned.session).not.toHaveProperty("discounts");
  });

  test("an existing customer with no history is still first-time", async () => {
    const { result, session, api } = await checkout(MONTHLY, {
      user: returning(),
      code: true,
    });
    expect(result.ok && result.value.firstMonthDiscount).toBe(true);
    expect(session?.customer).toBe("cus_1");
    // Reused, not created again; and Stripe was asked for the history.
    expect(api.names()).toEqual([
      "customers.retrieve",
      "subscriptions.list",
      "invoices.list",
      "checkout.sessions.create",
    ]);
    expect(api.argsOf("subscriptions.list")).toEqual([
      { customer: "cus_1", status: "all", limit: 100 },
    ]);
  });

  test("no discount for anyone who has subscribed or paid before", async () => {
    const cases: [string, ReturnType<typeof fakeUser>, Seed][] = [
      [
        "a canceled subscription in Stripe",
        returning(),
        {
          subscriptions: [
            fakeSubscription({ id: "sub_old", status: "canceled" }),
          ],
        },
      ],
      [
        "a paid invoice in Stripe",
        returning(),
        { paidInvoices: [{ customer: "cus_1", amount_paid: 15000 }] },
      ],
      [
        "our own row remembers a plan that ended",
        returning({ plan_status: "canceled" }),
        {},
      ],
      [
        "our own row still holds a subscription id",
        returning({ stripe_subscription_id: "sub_gone" }),
        {},
      ],
      [
        "our row remembers a plan, though the customer is new to Stripe",
        fakeUser({ id: "u1", plan_status: "canceled" }),
        {},
      ],
    ];
    for (const [name, user, stripe] of cases) {
      const { result, session } = await checkout(MONTHLY, {
        user,
        stripe,
        code: true,
      });
      expect(result.ok && result.value.firstMonthDiscount, name).toBe(false);
      expect(session, name).not.toHaveProperty("discounts");
      expect(session?.line_items, name).toEqual([
        { price: "price_player_m", quantity: 1 },
      ]);
    }
  });

  test("a $0 invoice is not a payment", async () => {
    const { result } = await checkout(MONTHLY, {
      user: returning(),
      code: true,
      stripe: { paidInvoices: [{ customer: "cus_1", amount_paid: 0 }] },
    });
    expect(result.ok && result.value.firstMonthDiscount).toBe(true);
  });

  test("the request cannot ask for the discount, a price or an account", async () => {
    const { result, session } = await checkout(
      {
        ...MONTHLY,
        firstMonthDiscount: true,
        discounts: [{ coupon: "coupon_first_month" }],
        coupon: "coupon_first_month",
        price: "price_cheap",
        user_id: "u2",
        customer: "cus_other",
      },
      {
        user: returning(),
        stripe: {
          subscriptions: [
            fakeSubscription({ id: "sub_old", status: "canceled" }),
          ],
        },
      },
    );
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
    expect(session).not.toHaveProperty("discounts");
    expect(session).toMatchObject({
      customer: "cus_1",
      client_reference_id: "u1",
      line_items: [{ price: "price_player_m", quantity: 1 }],
      metadata: { user_id: "u1" },
    });
  });

  test("already subscribed is refused: a change goes through upgrade", async () => {
    const cases: [string, ReturnType<typeof fakeUser>, Seed][] = [
      [
        "active in Stripe",
        returning(),
        { subscriptions: [fakeSubscription({})] },
      ],
      [
        "past due in Stripe",
        returning(),
        { subscriptions: [fakeSubscription({ status: "past_due" })] },
      ],
      [
        "unpaid in Stripe",
        returning(),
        { subscriptions: [fakeSubscription({ status: "unpaid" })] },
      ],
      [
        "paused in Stripe",
        returning(),
        { subscriptions: [fakeSubscription({ status: "paused" })] },
      ],
      [
        "active beside a first payment that never went through",
        returning(),
        {
          subscriptions: [
            fakeSubscription({}),
            fakeSubscription({ id: "sub_2", status: "incomplete" }),
          ],
        },
      ],
      [
        "our row says so, though Stripe lists nothing",
        returning({ plan: "player", plan_status: "active" }),
        {},
      ],
      [
        "our row says so, and the customer id was lost",
        fakeUser({ id: "u1", plan: "player-pro", plan_status: "past_due" }),
        {},
      ],
    ];
    for (const [name, user, stripe] of cases) {
      for (const body of [MONTHLY, YEARLY]) {
        const { refusal, api } = await checkout(body, { user, stripe });
        expect(refusal, name).toEqual([
          "already_subscribed",
          409,
          "has_subscription",
        ]);
        expect(api.names(), name).not.toContain("checkout.sessions.create");
        // Refused is refused: nothing of theirs is cancelled on the way.
        expect(api.names(), name).not.toContain("subscriptions.cancel");
      }
    }
  });

  test("a first payment that never went through: cancelled, and bought again at the code's price", async () => {
    const { result, session, api } = await checkout(MONTHLY, {
      user: returning(),
      code: true,
      stripe: {
        subscriptions: [
          fakeSubscription({ id: "sub_declined", status: "incomplete" }),
          fakeSubscription({ id: "sub_old", status: "incomplete_expired" }),
        ],
      },
    });
    expect(result.ok && result.value.firstMonthDiscount).toBe(true);
    expect(session?.discounts).toEqual([{ coupon: TEST_COUPON }]);
    expect(api.names()).toEqual([
      "customers.retrieve",
      "subscriptions.list",
      "invoices.list",
      "subscriptions.retrieve",
      "subscriptions.cancel",
      "checkout.sessions.create",
    ]);
    expect(api.argsOf("subscriptions.cancel")?.[0]).toBe("sub_declined");
    expect(api.subscriptions.get("sub_declined")?.status).toBe(
      "incomplete_expired",
    );
  });

  test("one paid in another tab meanwhile is never cancelled unrefunded", async () => {
    // Paid between the list and the read: left alone.
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({
      subscriptions: [fakeSubscription({ id: "sub_a", status: "incomplete" })],
    });
    const list = api.stripe.subscriptions.list.bind(api.stripe.subscriptions);
    api.stripe.subscriptions.list = ((...args: Parameters<typeof list>) => {
      const answer = list(...args);
      return Promise.resolve(answer).then((page) => {
        api.subscriptions.set(
          "sub_a",
          fakeSubscription({ id: "sub_a", status: "active" }),
        );
        return page;
      });
    }) as unknown as typeof list;
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : result.error.code).toBe("already_subscribed");
    expect(api.names()).not.toContain("subscriptions.cancel");
    expect(api.names()).not.toContain("checkout.sessions.create");
  });

  test("one that settles inside the cancel is refunded, and nothing is sold", async () => {
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({
      subscriptions: [fakeSubscription({ id: "sub_a", status: "incomplete" })],
      invoices: [fakeInvoice({ id: "in_a", subscription: "sub_a" })],
    });
    api.fail["subscriptions.cancel"] = () => {
      api.subscriptions.set(
        "sub_a",
        fakeSubscription({
          id: "sub_a",
          status: "active",
          latest_invoice: "in_a",
        }),
      );
      return null;
    };
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : result.error.code).toBe("already_subscribed");
    expect(api.names()).toContain("refunds.create");
    expect(api.names()).not.toContain("checkout.sessions.create");
  });

  test("one that cannot be cancelled refuses; one already gone does not", async () => {
    for (const [gone, code] of [
      [false, "already_subscribed"],
      [true, null],
    ] as const) {
      const db = fakeAdmin({ users: [returning()] });
      const api = fakeStripe({
        subscriptions: [fakeSubscription({ status: "incomplete" })],
      });
      api.fail["subscriptions.cancel"] = () =>
        gone
          ? Object.assign(new Error("No such subscription"), {
              code: "resource_missing",
            })
          : new Error("stripe is down");
      const result = await startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: USER,
        body: MONTHLY,
        now: JANUARY,
      });
      expect(result.ok ? null : result.error.code).toBe(code);
      expect(api.names().includes("checkout.sessions.create")).toBe(gone);
    }
  });

  test("a stored customer Stripe does not have is replaced, not refused for good", async () => {
    for (const stripe of [
      { missingCustomers: ["cus_1"] },
      { deletedCustomers: ["cus_1"] },
    ]) {
      for (const [body, user] of [
        [MONTHLY, returning()],
        [{ kind: "hours", hours: 1 }, playerUser()],
      ] as const) {
        const { result, session, db, api } = await checkout(body, {
          user,
          stripe,
        });
        expect(result.ok).toBe(true);
        expect(session?.customer).toBe("cus_new");
        expect(db.user("u1")?.stripe_customer_id).toBe("cus_new");
        // Its own key: Stripe must not replay the customer that is gone.
        expect(api.argsOf("customers.create")?.[1]).toEqual({
          idempotencyKey: "customer:u1:replaces:cus_1",
        });
        // Just created: there is no history to read.
        expect(api.names()).not.toContain("subscriptions.list");
      }
    }
  });

  test("two tabs replacing it at once end on the one that was stored", async () => {
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({ missingCustomers: ["cus_1"] });
    api.fail["customers.create"] = () => {
      db.user("u1")!.stripe_customer_id = "cus_other_tab";
      return null;
    };
    await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(db.user("u1")?.stripe_customer_id).toBe("cus_other_tab");
    expect(api.argsOf("checkout.sessions.create")?.[0]).toMatchObject({
      customer: "cus_other_tab",
    });
  });

  test("Stripe not answering about the customer replaces nothing", async () => {
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({});
    api.fail["customers.retrieve"] = () => new Error("stripe is down");
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : result.error.detail).toBe("stripe_error");
    expect(api.names()).toEqual(["customers.retrieve"]);
    expect(db.writes).toEqual([]);
  });

  test("a plan that ended can be bought again, at full price", async () => {
    const { result, session } = await checkout(MONTHLY, {
      user: returning({ plan_status: "canceled" }),
      stripe: {
        subscriptions: [
          fakeSubscription({ id: "sub_old", status: "canceled" }),
        ],
      },
    });
    expect(result.ok).toBe(true);
    expect(session).not.toHaveProperty("discounts");
  });

  test("a body that is not a plan request", async () => {
    for (const body of [
      null,
      {},
      "plan",
      { kind: "plan" },
      { kind: "plan", plan: "free", period: "monthly" },
      { kind: "plan", plan: "pro", period: "monthly" },
      { kind: "plan", plan: "elite", period: "monthly" },
      { kind: "plan", plan: "player", period: "weekly" },
      { kind: "credits", pack: "5h" },
    ]) {
      const { refusal, api } = await checkout(body);
      expect(refusal).toEqual(["invalid_request", 400, "bad_body"]);
      expect(api.calls).toEqual([]);
    }
  });
});

test.describe("a checkout that takes another's place", () => {
  const OLD = "cs_test_replaced0000";
  const old = (over: Partial<Stripe.Checkout.Session> = {}) =>
    ({
      id: OLD,
      status: "open",
      payment_status: "unpaid",
      metadata: { kind: "hours", hours: "1", user_id: "u1" },
      client_reference_id: "u1",
      ...over,
    }) as Stripe.Checkout.Session;
  const HOURS = { kind: "hours", hours: 1, replaces: OLD };

  test("open: closed first, then the new one is made", async () => {
    for (const [body, user] of [
      [HOURS, playerUser()],
      [{ ...MONTHLY, replaces: OLD }, undefined],
    ] as const) {
      const { result, api } = await checkout(body, {
        user,
        stripe: { sessions: [old()] },
      });
      expect(result.ok).toBe(true);
      expect(api.sessions.get(OLD)?.status).toBe("expired");
      const names = api.names();
      expect(names.indexOf("checkout.sessions.expire")).toBeLessThan(
        names.indexOf("checkout.sessions.create"),
      );
    }
  });

  test("already expired, another account's, or one Stripe does not have: nothing to close", async () => {
    for (const sessions of [
      [old({ status: "expired" })],
      [old({ metadata: { user_id: "u2" }, client_reference_id: "u2" })],
      [],
    ]) {
      const { result, api } = await checkout(HOURS, {
        user: playerUser(),
        stripe: { sessions },
      });
      expect(result.ok).toBe(true);
      expect(api.names()).not.toContain("checkout.sessions.expire");
    }
  });

  test("paid, or being paid: refused, and nothing is sold", async () => {
    for (const payment_status of ["paid", "unpaid"] as const) {
      const { refusal, session } = await checkout(HOURS, {
        stripe: { sessions: [old({ status: "complete", payment_status })] },
      });
      expect(refusal).toEqual([
        "payment_found",
        409,
        "replaced_session_complete",
      ]);
      expect(session).toBeUndefined();
    }
  });

  async function racing(after: Partial<Stripe.Checkout.Session> | null) {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const api = fakeStripe({ sessions: [old()] });
    api.fail["checkout.sessions.expire"] = () => {
      if (after) api.sessions.set(OLD, old(after));
      return new Error("not expirable");
    };
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: HOURS,
      now: JANUARY,
    });
    return { api, code: result.ok ? "sold" : result.error.code };
  }

  test("it completes as it is being closed: the payment is found", async () => {
    const { api, code } = await racing({
      status: "complete",
      payment_status: "paid",
    });
    expect(code).toBe("payment_found");
    expect(api.names()).not.toContain("checkout.sessions.create");
  });

  test("it cannot be closed, or Stripe cannot say: nothing is sold", async () => {
    const stuck = await racing(null);
    expect(stuck.code).toBe("checkout_unavailable");
    expect(stuck.api.names()).not.toContain("checkout.sessions.create");

    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const api = fakeStripe({ sessions: [old()] });
    api.fail["checkout.sessions.retrieve"] = () => new Error("down");
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: HOURS,
      now: JANUARY,
    });
    expect(result.ok ? null : result.error.detail).toBe("replace_failed");
    expect(api.names()).not.toContain("checkout.sessions.create");
  });

  test("not a session id is refused", async () => {
    for (const replaces of ["nope", 42, null]) {
      const { refusal, session } = await checkout({ ...HOURS, replaces });
      expect(refusal).toEqual(["invalid_request", 400, "bad_replaces"]);
      expect(session).toBeUndefined();
    }
  });
});

test("the portal on a customer Stripe does not have: nothing to manage, nothing made", async () => {
  const open = async (fail?: Error) => {
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe(fail ? {} : { missingCustomers: ["cus_1"] });
    if (fail) api.fail["billingPortal.sessions.create"] = () => fail;
    const result = await openPortal({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      origin: "https://example.test",
    });
    expect(api.names()).toEqual(["billingPortal.sessions.create"]);
    expect(db.writes).toEqual([]);
    return result.ok ? null : [result.error.code, result.error.detail];
  };
  expect(await open()).toEqual(["no_subscription", "customer_missing"]);
  // A configuration that went missing is ours to fix, not "no billing yet".
  expect(
    await open(
      Object.assign(new Error("No such configuration: 'bpc_ours'"), {
        code: "resource_missing",
        param: "configuration",
      }),
    ),
  ).toEqual(["checkout_unavailable", "stripe_error"]);
});

test.describe("an hours checkout", () => {
  test("whole hours from 1 to 50, as a quantity of the plan's one price", async () => {
    for (const hours of [1, 3, 50]) {
      const { result, session } = await checkout(
        { kind: "hours", hours },
        { user: playerUser({ stripe_customer_id: null }) },
      );
      expect(result.ok && result.value.firstMonthDiscount).toBe(false);
      expect(session).toMatchObject({
        mode: "payment",
        ui_mode: "elements",
        automatic_tax: { enabled: true },
        payment_method_types: ["card"],
        customer: "cus_new",
        client_reference_id: "u1",
        line_items: [{ price: "price_hour_ai", quantity: hours }],
        metadata: {
          kind: "hours",
          hours: String(hours),
          user_id: "u1",
          hour_kind: "ai",
        },
        payment_intent_data: {
          metadata: { kind: "hours", hours: String(hours), user_id: "u1" },
          receipt_email: "player@example.com",
        },
      });
      expect(session).not.toHaveProperty("discounts");
      expect(session).not.toHaveProperty("subscription_data");
    }
  });

  test("out of bounds, fractional or not a number", async () => {
    for (const hours of [0, -1, 51, 500, 2.5, "3", null, Number.NaN, [3]]) {
      const { refusal, api } = await checkout({ kind: "hours", hours });
      expect(refusal).toEqual(["invalid_request", 400, "bad_hours"]);
      expect(api.calls).toEqual([]);
    }
    expect(parseCheckoutBody({ kind: "hours" })).toBeNull();
    // Player Verified is sold monthly only: a yearly request is no plan.
    expect(
      parseCheckoutBody({ kind: "plan", plan: "player-pro", period: "yearly" }),
    ).toBeNull();
    expect(
      parseCheckoutBody({
        kind: "plan",
        plan: "player-pro",
        period: "monthly",
      }),
    ).toEqual({ kind: "plan", plan: "player-pro", period: "monthly" });
    expect(
      parseCheckoutBody({ kind: "plan", plan: "player", period: "yearly" }),
    ).toEqual({ kind: "plan", plan: "player", period: "yearly" });
  });

  test("a Free account is refused: extra hours come with a plan", async () => {
    for (const user of [
      fakeUser({ id: "u1" }),
      returning({ plan: "player", plan_status: "canceled" }),
    ]) {
      const { refusal, api, db } = await checkout(
        { kind: "hours", hours: 2 },
        { user },
      );
      expect(refusal).toEqual(["hours_need_plan", 409, "no_paid_plan"]);
      // Nothing is opened, made or stored for a purchase that cannot happen.
      expect(api.names()).not.toContain("checkout.sessions.create");
      expect(api.names()).not.toContain("customers.create");
      expect(db.writes).toEqual([]);
    }
  });

  test("a Player buys the AI hour ($5), a Player Verified the verified hour ($35)", async () => {
    for (const [user, price, kind, key] of [
      [playerUser(), "price_hour_ai", "ai", "advantage_extra_hour_ai"],
      [verifiedUser(), "price_hour", "verified", "advantage_extra_hour"],
    ] as const) {
      const { result, session, api } = await checkout(
        { kind: "hours", hours: 2 },
        { user, stripe: { subscriptions: [fakeSubscription({})] } },
      );
      expect(result.ok, kind).toBe(true);
      expect(session?.line_items, kind).toEqual([{ price, quantity: 2 }]);
      expect(session?.metadata, kind).toMatchObject({ hour_kind: kind });
      // The price found is the one the plan's kind is sold at.
      const listed = api.prices.find((candidate) => candidate.id === price);
      expect(listed?.lookup_key).toBe(key);
      expect(listed?.unit_amount).toBe(kind === "ai" ? 500 : 3500);
      // No history is read: hours have no discount and no "one at a time".
      expect(api.names(), kind).not.toContain("subscriptions.list");
    }
  });

  test("a saved code never touches the hours", async () => {
    const { result, session } = await checkout(
      { kind: "hours", hours: 2 },
      { user: playerUser(), code: true },
    );
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
    expect(session).not.toHaveProperty("discounts");
  });

  test("webhook and confirm at the same instant: the loser's conflict is the recorded purchase", async () => {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const session = {
      id: "cs_test_hours000000",
      mode: "payment",
      payment_status: "paid",
      created: Date.UTC(2027, 1, 10) / 1000,
      payment_intent: "pi_hours",
      amount_total: 3500,
      currency: "usd",
      metadata: { kind: "hours", hours: "1", user_id: "u1" },
    } as unknown as Stripe.Checkout.Session;

    const both = await Promise.all([
      fulfilHoursCheckout({ admin: db.admin, session, eventId: "evt_1" }),
      fulfilHoursCheckout({ admin: db.admin, session, expectedUserId: "u1" }),
    ]);
    expect(both.map((r) => r.ok && r.created).sort()).toEqual([false, true]);
    expect(both.every((r) => r.ok && r.seconds === 3600)).toBe(true);
    expect(db.tables.video_credits).toHaveLength(1);
  });
});

test.describe("one verified match", () => {
  const MATCH = { kind: "match", seconds: 9000 };

  test("the body: whole seconds from a minute to six hours", () => {
    expect(parseCheckoutBody(MATCH)).toEqual({
      kind: "match",
      seconds: 9000,
    });
    expect(
      parseCheckoutBody({ kind: "match", seconds: MIN_MATCH_SECONDS }),
    ).toEqual({ kind: "match", seconds: 60 });
    expect(
      parseCheckoutBody({ kind: "match", seconds: MAX_MATCH_SECONDS }),
    ).toEqual({ kind: "match", seconds: 21600 });
    for (const seconds of [
      30,
      59,
      30000,
      21601,
      0,
      -9000,
      90.5,
      "9000",
      null,
    ]) {
      expect(
        parseCheckoutBody({ kind: "match", seconds }),
        String(seconds),
      ).toBeNull();
    }
    expect(parseCheckoutBody({ kind: "match" })).toBeNull();
  });

  test("a body out of bounds opens nothing", async () => {
    for (const seconds of [30, 30000]) {
      const { refusal, api } = await checkout({ kind: "match", seconds });
      expect(refusal).toEqual(["invalid_request", 400, "bad_body"]);
      expect(api.calls).toEqual([]);
    }
  });

  test("anyone can buy, plan or not: one line of price_data, by the video's length", async () => {
    // 2h30m: $69 for the first two hours plus half an hour at $35.
    expect(verifiedMatchCents(9000)).toBe(8650);
    for (const user of [fakeUser({ id: "u1" }), playerUser(), verifiedUser()]) {
      const { result, session } = await checkout(MATCH, { user });
      expect(result.ok && result.value.firstMonthDiscount).toBe(false);
      expect(session).toMatchObject({
        mode: "payment",
        ui_mode: "elements",
        automatic_tax: { enabled: true },
        client_reference_id: "u1",
        line_items: [
          {
            price_data: {
              currency: "usd",
              product: "advantage_verified_match",
              unit_amount: 8650,
              tax_behavior: "exclusive",
            },
            quantity: 1,
          },
        ],
        metadata: { kind: "match", seconds: "9000", user_id: "u1" },
        payment_intent_data: {
          metadata: { kind: "match", seconds: "9000", user_id: "u1" },
          description: "One verified match",
        },
      });
      expect(session?.line_items?.[0]).not.toHaveProperty("price");
      expect(session).not.toHaveProperty("discounts");
    }
  });

  test("up to two hours is the one price", async () => {
    for (const [seconds, cents] of [
      [60, 6900],
      [7200, 6900],
      [10800, 10400],
    ] as const) {
      const { session } = await checkout({ kind: "match", seconds });
      expect(
        (
          session?.line_items as Array<{ price_data: { unit_amount: number } }>
        )[0].price_data.unit_amount,
        String(seconds),
      ).toBe(cents);
    }
  });

  test("a saved code takes 10% off the first match, not the next", async () => {
    const first = await checkout(MATCH, { code: true });
    expect(first.result.ok && first.result.value.firstMonthDiscount).toBe(true);
    expect(
      (
        first.session?.line_items as Array<{
          price_data: { unit_amount: number };
        }>
      )[0].price_data.unit_amount,
    ).toBe(7785);
    // A coupon is not how a match is discounted: the amount itself is.
    expect(first.session).not.toHaveProperty("discounts");

    const next = await checkout(MATCH, {
      code: true,
      credits: [
        {
          id: "c1",
          user_id: "u1",
          source: "purchase",
          kind: "verified",
          pack: "match",
        },
      ],
    });
    expect(next.result.ok && next.result.value.firstMonthDiscount).toBe(false);
    expect(
      (
        next.session?.line_items as Array<{
          price_data: { unit_amount: number };
        }>
      )[0].price_data.unit_amount,
    ).toBe(8650);

    // No code, no discount, however first the match.
    const plain = await checkout(MATCH);
    expect(plain.result.ok && plain.result.value.firstMonthDiscount).toBe(
      false,
    );
  });

  test("a paid match is one verified credit of the video's length, once", async () => {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const session = {
      id: "cs_test_match000000",
      mode: "payment",
      payment_status: "paid",
      created: Date.UTC(2027, 1, 10) / 1000,
      payment_intent: "pi_match",
      amount_total: 8650,
      currency: "usd",
      metadata: { kind: "match", seconds: "9000", user_id: "u1" },
    } as unknown as Stripe.Checkout.Session;

    const first = await fulfilHoursCheckout({
      admin: db.admin,
      session,
      eventId: "evt_1",
    });
    expect(first.ok && [first.created, first.seconds]).toEqual([true, 9000]);
    // The webhook retried, or the confirm page beside it: still one credit.
    const again = await fulfilHoursCheckout({
      admin: db.admin,
      session,
      expectedUserId: "u1",
    });
    expect(again.ok && again.created).toBe(false);

    expect(db.tables.video_credits).toHaveLength(1);
    expect(db.tables.video_credits[0]).toMatchObject({
      user_id: "u1",
      seconds: 9000,
      remaining_seconds: 9000,
      kind: "verified",
      pack: "match",
      source: "purchase",
      amount_cents: 8650,
      stripe_checkout_session: "cs_test_match000000",
    });
  });

  test("a match with no length, or one beyond six hours, is no purchase", async () => {
    for (const seconds of ["0", "30", "30000", "x"]) {
      const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
      const result = await fulfilHoursCheckout({
        admin: db.admin,
        session: {
          id: "cs_test_bad",
          mode: "payment",
          payment_status: "paid",
          created: Date.UTC(2027, 1, 10) / 1000,
          metadata: { kind: "match", seconds, user_id: "u1" },
        } as unknown as Stripe.Checkout.Session,
      });
      expect(result.ok ? null : result.reason, seconds).toBe("bad_metadata");
      expect(db.tables.video_credits).toHaveLength(0);
    }
  });
});

test.describe("refused before anything is created", () => {
  test("a signed-out caller", async () => {
    for (const body of [MONTHLY, { kind: "hours", hours: 1 }, null]) {
      const { refusal, api, db } = await checkout(body, { signedOut: true });
      expect(refusal).toEqual(["unauthenticated", 401, "no_session"]);
      expect(api.calls).toEqual([]);
      expect(db.writes).toEqual([]);
    }
    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({});
    const portal = await openPortal({
      stripe: api.stripe,
      admin: db.admin,
      user: null,
      origin: "https://app.example",
    });
    expect(portal.ok ? null : portal.error.code).toBe("unauthenticated");
    expect(api.calls).toEqual([]);
  });

  test("a price the account lacks refuses that item only, naming its lookup key", async () => {
    const items: [
      unknown,
      string,
      string,
      ReturnType<typeof fakeUser> | undefined,
    ][] = [
      [MONTHLY, "advantage_player_monthly", "price_player_m", undefined],
      [
        { ...MONTHLY, period: "yearly" },
        "advantage_player_yearly",
        "price_player_y",
        undefined,
      ],
      [
        { kind: "plan", plan: "player-pro", period: "monthly" },
        "advantage_player_pro_monthly",
        "price_pro_m",
        undefined,
      ],
      // The hour a plan buys: Player's AI hour, Player Verified's verified one.
      [
        { kind: "hours", hours: 1 },
        "advantage_extra_hour_ai",
        "price_hour_ai",
        playerUser(),
      ],
      [
        { kind: "hours", hours: 1 },
        "advantage_extra_hour",
        "price_hour",
        verifiedUser(),
      ],
    ];
    for (const [body, key, id, user] of items) {
      // Missing, archived, or moved to another key: all "not found".
      const accounts = [
        TEST_PRICES.filter((price) => price.id !== id),
        TEST_PRICES.map((price) =>
          price.id === id ? { ...price, active: false } : price,
        ),
        TEST_PRICES.map((price) =>
          price.id === id ? { ...price, lookup_key: `${key}_old` } : price,
        ),
      ];
      for (const prices of accounts) {
        const { refusal, api, db } = await checkout(body, {
          user,
          stripe: { prices },
        });
        expect(refusal, key).toEqual(["price_not_configured", 503, key]);
        // Not even a customer is created for a checkout that cannot open.
        expect(api.names()).toEqual([]);
        expect(api.lookups().map((entry) => entry.name)).toEqual([
          "prices.list",
        ]);
        expect(db.writes).toEqual([]);
      }
    }
    // The others still open while one is missing.
    const prices = TEST_PRICES.filter((price) => price.id !== "price_player_m");
    expect((await checkout(YEARLY, { stripe: { prices } })).result.ok).toBe(
      true,
    );
    expect(
      (
        await checkout(
          { kind: "hours", hours: 1 },
          { user: playerUser(), stripe: { prices } },
        )
      ).result.ok,
    ).toBe(true);
  });

  test("a lookup key moved onto another product's price is refused, never sold", async () => {
    const items: [
      unknown,
      string,
      string,
      ReturnType<typeof fakeUser> | undefined,
    ][] = [
      [MONTHLY, "advantage_player_monthly", "price_player_m", undefined],
      [YEARLY, "advantage_player_yearly", "price_player_y", undefined],
      [
        { kind: "hours", hours: 1 },
        "advantage_extra_hour_ai",
        "price_hour_ai",
        playerUser(),
      ],
      [
        { kind: "hours", hours: 1 },
        "advantage_extra_hour",
        "price_hour",
        verifiedUser(),
      ],
    ];
    for (const [body, key, id, user] of items) {
      // The key now sits on a cheap Price of some other product.
      const prices = [
        ...TEST_PRICES.filter((price) => price.id !== id),
        {
          id: "price_cheap_elsewhere",
          lookup_key: key,
          active: true,
          product: UNKNOWN_PRODUCT,
          recurring: TEST_PRICES.find((price) => price.id === id)!.recurring,
        },
      ];
      const { refusal, api, db } = await checkout(body, {
        user,
        stripe: { prices },
      });
      expect(refusal, key).toEqual(["price_not_configured", 503, key]);
      expect(api.names()).toEqual([]);
      expect(db.writes).toEqual([]);
    }
  });

  test("Stripe cannot be asked for the price: unavailable, nothing created", async () => {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const api = fakeStripe({});
    api.fail["prices.list"] = () => new Error("stripe is down");
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : [result.error.code, result.error.detail]).toEqual(
      ["checkout_unavailable", "price_lookup"],
    );
    expect(api.names()).toEqual([]);
    expect(db.writes).toEqual([]);

    // A failed lookup is not cached: the next checkout asks again and opens.
    api.fail["prices.list"] = undefined;
    const again = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(again.ok).toBe(true);
    expect(api.lookups()).toHaveLength(2);
  });

  test("a coupon the account lacks refuses the discounted checkout rather than charge full price", async () => {
    const first = await checkout(MONTHLY, {
      code: true,
      stripe: { coupons: [] },
    });
    expect(first.refusal).toEqual(["price_not_configured", 503, TEST_COUPON]);
    expect(first.result.ok).toBe(false);
    // Stripe was asked for exactly our fixed id, and refused it.
    expect(first.session?.discounts).toEqual([{ coupon: TEST_COUPON }]);

    // A yearly plan with a code uses the same coupon, so it is refused too.
    const yearly = await checkout(YEARLY, {
      code: true,
      stripe: { coupons: [] },
    });
    expect(yearly.refusal).toEqual(["price_not_configured", 503, TEST_COUPON]);

    // Nobody else needs it: no code, and a customer who has paid before.
    expect(
      (await checkout(MONTHLY, { stripe: { coupons: [] } })).result.ok,
    ).toBe(true);
    expect(
      (await checkout(YEARLY, { stripe: { coupons: [] } })).result.ok,
    ).toBe(true);
    const again = await checkout(MONTHLY, {
      user: returning({ plan_status: "canceled" }),
      code: true,
      stripe: { coupons: [] },
    });
    expect(again.result.ok).toBe(true);
  });

  test("before January 1 nothing is sold, unless the owner opens the sale", async () => {
    const december = new Date("2026-12-20T12:00:00Z");
    await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: undefined }, async () => {
      for (const body of [
        MONTHLY,
        YEARLY,
        { kind: "hours", hours: 1 },
        { kind: "match", seconds: 7200 },
      ]) {
        const { refusal, api } = await checkout(body, { now: december });
        expect(refusal).toEqual([
          "plans_not_on_sale",
          409,
          "before_plans_on_sale",
        ]);
        expect(api.calls).toEqual([]);
      }
      expect(plansOnSale(december)).toBe(false);
      expect(plansOnSale(new Date("2026-12-31T23:59:59.999Z"))).toBe(false);
      expect(plansOnSale(new Date("2027-01-01T00:00:00Z"))).toBe(true);
    });

    await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, async () => {
      expect(plansOnSale(december)).toBe(true);
      for (const [body, user] of [
        [MONTHLY, undefined],
        [{ kind: "hours", hours: 1 }, playerUser()],
        [{ kind: "match", seconds: 7200 }, undefined],
      ] as const) {
        expect((await checkout(body, { user, now: december })).result.ok).toBe(
          true,
        );
      }
    });

    // Only "1" opens it.
    for (const value of ["0", "true", "yes", ""]) {
      await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: value }, () => {
        expect(plansOnSale(december)).toBe(false);
      });
    }
  });

  test("the plan-model migration is not on the database yet", async () => {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    db.fail.read.users = { code: "42703", message: "column does not exist" };
    const api = fakeStripe({});
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : [result.error.code, result.error.detail]).toEqual(
      ["checkout_unavailable", "plan_model_missing"],
    );
    // Only the price was looked up; nothing was created.
    expect(api.names()).toEqual([]);
  });

  test("Stripe is down: unavailable, and nothing half-written", async () => {
    const { refusal } = await checkout(MONTHLY, {
      user: returning(),
      stripe: {},
    });
    expect(refusal).toBeNull();

    const db = fakeAdmin({ users: [returning()] });
    const api = fakeStripe({});
    api.fail["checkout.sessions.create"] = () => new Error("stripe is down");
    const result = await startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      body: MONTHLY,
      now: JANUARY,
    });
    expect(result.ok ? null : [result.error.code, result.error.status]).toEqual(
      ["checkout_unavailable", 502],
    );
  });
});

test.describe("the customer", () => {
  test("two tabs at once end on one stored customer", async () => {
    const db = fakeAdmin({
      users: [playerUser({ stripe_customer_id: null })],
    });
    const api = fakeStripe({});
    const open = () =>
      startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: USER,
        body: { kind: "hours", hours: 1 },
        now: JANUARY,
      });
    const [a, b] = await Promise.all([open(), open()]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(db.user("u1")?.stripe_customer_id).toBe("cus_new");
    // Both asked Stripe with the same idempotency key, so Stripe made one.
    const keys = api.calls
      .filter((entry) => entry.name === "customers.create")
      .map(
        (entry) => (entry.args[1] as { idempotencyKey: string }).idempotencyKey,
      );
    expect(new Set(keys)).toEqual(new Set(["customer:u1"]));
  });
});

test.describe("the portal", () => {
  const portal = async (
    user: ReturnType<typeof fakeUser>,
    stripe: Seed = {},
  ) => {
    const db = fakeAdmin({ users: [user] });
    const api = fakeStripe(stripe);
    const result = await openPortal({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      origin: "https://app.example",
    });
    return { result, api };
  };

  test("opens for the user's own customer, on our configuration, and returns to Settings › Plan", async () => {
    // Ours is found by its metadata among others the account holds.
    const { result, api } = await portal(returning(), {
      portalConfigurations: [
        { id: "bpc_default", active: true, metadata: {} },
        { id: "bpc_old", active: false, metadata: { key: "advantage-2027" } },
        TEST_PORTAL_CONFIGURATION,
      ],
    });
    expect(result).toEqual({
      ok: true,
      value: { url: "https://billing.stripe.test/session" },
    });
    expect(api.argsOf("billingPortal.configurations.list")).toEqual([
      { active: true, limit: 100 },
    ]);
    expect(api.argsOf("billingPortal.sessions.create")).toEqual([
      {
        customer: "cus_1",
        return_url: "https://app.example/dashboard/settings/plan",
        configuration: "bpc_ours",
      },
    ]);
  });

  test("no configuration of ours: refused, never the account's default portal", async () => {
    // The default configuration may have plan switching on, which would
    // change a plan without `/api/billing/upgrade`.
    for (const portalConfigurations of [
      [],
      [{ id: "bpc_default", active: true, metadata: {} }],
      [{ id: "bpc_other", active: true, metadata: { key: "advantage-2026" } }],
      [{ ...TEST_PORTAL_CONFIGURATION, active: false }],
    ]) {
      const { result, api } = await portal(returning(), {
        portalConfigurations,
      });
      expect(
        result.ok
          ? null
          : [result.error.code, result.error.status, result.error.detail],
      ).toEqual([
        "price_not_configured",
        503,
        "portal_configuration:advantage-2027",
      ]);
      expect(api.names()).not.toContain("billingPortal.sessions.create");
    }
  });

  test("the configuration is looked up once, then cached", async () => {
    const api = fakeStripe({});
    const now = Date.UTC(2027, 0, 15);
    expect(await portalConfigurationId(api.stripe, now)).toBe("bpc_ours");
    expect(await portalConfigurationId(api.stripe, now + 60_000)).toBe(
      "bpc_ours",
    );
    expect(api.lookups()).toHaveLength(1);
    expect(await portalConfigurationId(api.stripe, now + LOOKUP_CACHE_MS)).toBe(
      "bpc_ours",
    );
    expect(api.lookups()).toHaveLength(2);

    // None found is retried soon, so a fresh setup run is picked up.
    const empty = fakeStripe({ portalConfigurations: [] });
    expect(await portalConfigurationId(empty.stripe, now)).toBeNull();
    empty.portalConfigurations.push(TEST_PORTAL_CONFIGURATION);
    expect(await portalConfigurationId(empty.stripe, now + 1_000)).toBeNull();
    expect(
      await portalConfigurationId(empty.stripe, now + LOOKUP_MISS_CACHE_MS),
    ).toBe("bpc_ours");
  });

  test("nothing to manage for someone who never bought anything", async () => {
    const { result, api } = await portal(fakeUser({ id: "u1" }));
    expect(result.ok ? null : [result.error.code, result.error.detail]).toEqual(
      ["no_subscription", "no_customer"],
    );
    expect(api.calls).toEqual([]);
  });
});

test.describe("Stripe objects are found by name, both ways", () => {
  const PAIRS = [
    ["player", "monthly", "advantage_player_monthly", "price_player_m"],
    ["player", "yearly", "advantage_player_yearly", "price_player_y"],
    ["player-pro", "monthly", "advantage_player_pro_monthly", "price_pro_m"],
    ["player-pro", "yearly", "advantage_player_pro_yearly", "price_pro_y"],
  ] as const;
  const NOW = Date.UTC(2027, 0, 15);

  test("the names: lookup keys, the coupon id", () => {
    for (const [plan, period, key] of PAIRS) {
      expect(planLookupKey(plan, period)).toBe(key);
    }
    expect(APP_LOOKUP_KEYS).toEqual([
      ...PAIRS.map(([, , key]) => key),
      "advantage_extra_hour",
      "advantage_extra_hour_ai",
    ]);
    expect(EXTRA_HOUR_LOOKUP_KEY).toBe("advantage_extra_hour");
    expect(AI_HOUR_LOOKUP_KEY).toBe("advantage_extra_hour_ai");
    expect(VERIFIED_MATCH_PRODUCT_ID).toBe("advantage_verified_match");
    expect(codeCouponId()).toBe("advantage-code-10-12mo-2027");
    expect(codeCouponId()).toBe(TEST_COUPON);
  });

  test("every price in ONE list call, by lookup key, cached for the next checkout", async () => {
    const api = fakeStripe({});
    for (const [plan, period, , id] of PAIRS) {
      expect(await priceIdFor(api.stripe, plan, period, NOW)).toBe(id);
    }
    expect(await extraHourPriceId(api.stripe, NOW)).toBe("price_hour");
    expect(await extraHourPriceId(api.stripe, NOW, "verified")).toBe(
      "price_hour",
    );
    expect(await extraHourPriceId(api.stripe, NOW, "ai")).toBe("price_hour_ai");
    expect(api.lookups()).toEqual([
      {
        name: "prices.list",
        args: [{ lookup_keys: [...APP_LOOKUP_KEYS], active: true, limit: 10 }],
      },
    ]);

    // A second checkout on the same client asks Stripe for no price.
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    for (const body of [MONTHLY, YEARLY]) {
      const result = await startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: USER,
        body,
        now: new Date(NOW + 60_000),
      });
      expect(result.ok).toBe(true);
    }
    expect(api.lookups()).toHaveLength(1);

    // Ten minutes on, the prices are asked for again.
    await priceIdFor(api.stripe, "player", "monthly", NOW + LOOKUP_CACHE_MS);
    expect(api.lookups()).toHaveLength(2);
  });

  test("concurrent first checkouts share one list call", async () => {
    const api = fakeStripe({});
    const ids = await Promise.all([
      priceIdFor(api.stripe, "player", "monthly", NOW),
      priceIdFor(api.stripe, "player-pro", "yearly", NOW),
      extraHourPriceId(api.stripe, NOW),
    ]);
    expect(ids).toEqual(["price_player_m", "price_pro_y", "price_hour"]);
    expect(api.lookups()).toHaveLength(1);
  });

  test("a missing lookup key is not cached for long, so a fresh setup is picked up", async () => {
    const api = fakeStripe({
      prices: TEST_PRICES.filter((price) => price.id !== "price_hour"),
    });
    expect(await extraHourPriceId(api.stripe, NOW)).toBeNull();
    api.prices.push({
      id: "price_hour_new",
      lookup_key: "advantage_extra_hour",
      active: true,
      product: "advantage_extra_hour",
      recurring: null,
    });
    expect(await extraHourPriceId(api.stripe, NOW + 1_000)).toBeNull();
    // A key that WAS found is still served from the same read meanwhile.
    expect(await priceIdFor(api.stripe, "player", "monthly", NOW + 1_000)).toBe(
      "price_player_m",
    );
    expect(api.lookups()).toHaveLength(1);
    expect(await extraHourPriceId(api.stripe, NOW + LOOKUP_MISS_CACHE_MS)).toBe(
      "price_hour_new",
    );
    expect(api.lookups()).toHaveLength(2);
  });

  test("a subscription's price back to its plan: its product and interval", () => {
    for (const [plan, period, key, id] of PAIRS) {
      expect(planForLookupKey(key)).toEqual({ plan, period });
      const subscription = fakeSubscription({ price: id });
      expect(planForPrice(subscription.items.data[0].price)).toEqual({
        plan,
        period,
      });
      // The product as an id or expanded: the same plan.
      const expanded = fakeSubscription({ price: id, expandProduct: true });
      expect(typeof expanded.items.data[0].price.product).toBe("object");
      expect(planForPrice(expanded.items.data[0].price)).toEqual({
        plan,
        period,
      });
    }
    // Neither the id nor the lookup key is read: a retired Price the key has
    // moved off (or an id from the other mode) is still the plan.
    for (const lookupKey of [null, "advantage_player_pro_monthly_2026"]) {
      expect(
        planForPrice(
          fakeSubscription({
            price: "price_retired",
            product: "advantage_player_pro",
            recurring: MONTH,
            lookupKey,
          }).items.data[0].price,
        ),
      ).toEqual({ plan: "player-pro", period: "monthly" });
    }
    expect(
      planForPrice({ product: "advantage_player", recurring: YEAR }),
    ).toEqual({ plan: "player", period: "yearly" });
  });

  test("a price on another product, one-time, or another interval maps to nothing", () => {
    // Our plan's lookup key on a Price of another product grants nothing.
    for (const product of [
      UNKNOWN_PRODUCT,
      "advantage_extra_hour",
      "advantage_coach",
      "advantage_college_elite_spring",
      "ADVANTAGE_PLAYER",
      " advantage_player",
      "",
    ]) {
      for (const expandProduct of [false, true]) {
        const price = fakeSubscription({
          price: "price_moved",
          product,
          lookupKey: "advantage_player_pro_monthly",
          expandProduct,
        }).items.data[0].price;
        expect(planForPrice(price), `${product} ${expandProduct}`).toBeNull();
      }
    }
    // On a plan's product, but not a monthly / yearly recurring Price.
    for (const recurring of [
      null,
      { interval: "week", interval_count: 1 },
      { interval: "day", interval_count: 1 },
      { interval: "month", interval_count: 3 },
      { interval: "year", interval_count: 2 },
    ] as const) {
      expect(
        planForPrice({ product: "advantage_player", recurring }),
        JSON.stringify(recurring),
      ).toBeNull();
    }
    expect(planForPrice({ product: null, recurring: MONTH })).toBeNull();
    expect(planForPrice(null)).toBeNull();
    expect(planForPrice(undefined)).toBeNull();
    for (const key of [
      undefined,
      null,
      "",
      "advantage_extra_hour",
      "advantage_extra_hour_ai",
      "advantage_player_weekly",
      "ADVANTAGE_PLAYER_MONTHLY",
    ]) {
      expect(planForLookupKey(key), String(key)).toBeNull();
    }
  });

  test("a listed price on the wrong product or interval is not found, and is logged loudly", async () => {
    const errors: unknown[][] = [];
    console.error = (...args: unknown[]) => errors.push(args);
    const moved = (
      id: string,
      change: Partial<Pick<FakePrice, "product" | "recurring">>,
    ) =>
      TEST_PRICES.map((price) =>
        price.id === id ? { ...price, ...change } : price,
      );
    const cases: [readonly FakePrice[], () => Promise<string | null>][] = [
      // A plan's key on another product's Price (even another plan's).
      [
        moved("price_pro_m", { product: UNKNOWN_PRODUCT }),
        () => priceIdFor(api().stripe, "player-pro", "monthly", NOW),
      ],
      [
        moved("price_pro_m", { product: "advantage_player" }),
        () => priceIdFor(api().stripe, "player-pro", "monthly", NOW),
      ],
      // The right product, the wrong interval, or one-time.
      [
        moved("price_player_y", { recurring: MONTH }),
        () => priceIdFor(api().stripe, "player", "yearly", NOW),
      ],
      [
        moved("price_player_m", {
          recurring: { interval: "month", interval_count: 3 },
        }),
        () => priceIdFor(api().stripe, "player", "monthly", NOW),
      ],
      [
        moved("price_player_m", { recurring: null }),
        () => priceIdFor(api().stripe, "player", "monthly", NOW),
      ],
      // The extra hour's key on a plan's Price.
      [
        moved("price_hour", { product: "advantage_player_pro" }),
        () => extraHourPriceId(api().stripe, NOW),
      ],
      // The AI hour's key on the verified hour's product.
      [
        moved("price_hour_ai", { product: "advantage_extra_hour" }),
        () => extraHourPriceId(api().stripe, NOW, "ai"),
      ],
    ];
    let current = fakeStripe({});
    const api = () => current;
    for (const [prices, find] of cases) {
      current = fakeStripe({ prices });
      errors.length = 0;
      expect(await find()).toBeNull();
      expect(
        errors.some(([line]) =>
          String(line).includes("REFUSED a Stripe price"),
        ),
      ).toBe(true);
    }
    // The others under the same read are still found.
    current = fakeStripe({
      prices: moved("price_pro_m", { product: UNKNOWN_PRODUCT }),
    });
    expect(await priceIdFor(current.stripe, "player", "monthly", NOW)).toBe(
      "price_player_m",
    );
    expect(await extraHourPriceId(current.stripe, NOW)).toBe("price_hour");
  });

  test("the setup script builds its names with the same functions", () => {
    const script = readFileSync("scripts/stripe/setup-plans-2027.ts", "utf8");
    expect(script).toMatch(
      /import \{[^}]*\bplanLookupKey\b[^}]*\} from "\.\.\/\.\.\/src\/lib\/stripe\/prices"/,
    );
    for (const name of [
      "EXTRA_HOUR_LOOKUP_KEY",
      "PORTAL_CONFIGURATION_KEY",
      "AI_HOUR_LOOKUP_KEY",
      "codeCouponId",
      "planProductId",
    ]) {
      expect(script, name).toContain(name);
    }
    expect(script).toContain("lookupKey = planLookupKey(planId, period)");
    expect(script).toContain("const COUPON_ID = codeCouponId();");
    // Nothing is typed there that the app would have to match by hand.
    expect(script).not.toMatch(/advantage_\$\{planId|advantage-code-\$\{/);
    expect(script).not.toMatch(/STRIPE_(PRICE|COUPON|PORTAL)_/);
    expect(script).toContain("Nothing to paste: the app finds these by name.");
  });
});
