import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import { endBillingForDeletion } from "@/lib/services/billing/end-billing";
import { readPlanRenewal } from "@/lib/services/billing/renewal";
import {
  FakeStripeError,
  fakeAdmin,
  fakeStripe,
  fakeSubscription,
  fakeUser,
} from "./fixtures/fake-billing";

/**
 * What a subscription does that our row cannot say, against in-memory Stripe
 * and Supabase clients: ending it before an account is deleted, and whether
 * Settings › Plan may promise a renewal.
 */

const realError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

const subscriber = (over = {}) =>
  fakeUser({
    id: "u1",
    plan: "player",
    plan_status: "active",
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_1",
    ...over,
  });

const openSession = (id: string, over = {}) =>
  ({
    id,
    customer: "cus_1",
    status: "open",
    ...over,
  }) as Stripe.Checkout.Session;

test.describe("ending the billing of an account being deleted", () => {
  function world(
    user: ReturnType<typeof fakeUser> | null,
    seed: Parameters<typeof fakeStripe>[0] = {},
  ) {
    const db = fakeAdmin({ users: user ? [user] : [] });
    const api = fakeStripe(seed);
    let loaded = 0;
    return {
      db,
      api,
      loaded: () => loaded,
      run: () =>
        endBillingForDeletion(db.admin, "u1", async () => {
          loaded += 1;
          return api.stripe;
        }),
      cancelled: () =>
        api.calls
          .filter((call) => call.name === "subscriptions.cancel")
          .map((call) => call.args[0]),
    };
  }

  test("no customer: no Stripe call, and no Stripe needed", async () => {
    for (const user of [fakeUser({ id: "u1" }), null]) {
      const w = world(user);
      expect(await w.run()).toEqual({ ok: true, cancelled: 0 });
      expect(w.loaded()).toBe(0);
    }
    const unconfigured = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    expect(
      await endBillingForDeletion(unconfigured.admin, "u1", () => {
        throw new Error("STRIPE_SECRET_KEY is not defined");
      }),
    ).toEqual({ ok: true, cancelled: 0 });
  });

  test("every subscription that holds a slot is cancelled, and no other customer's", async () => {
    const statuses = [
      "active",
      "trialing",
      "past_due",
      "unpaid",
      "paused",
      "incomplete",
      "canceled",
      "incomplete_expired",
    ] as const;
    const w = world(subscriber({ stripe_subscription_id: "sub_active" }), {
      subscriptions: [
        ...statuses.map((status) =>
          fakeSubscription({ id: `sub_${status}`, status }),
        ),
        fakeSubscription({ id: "sub_other", customer: "cus_2" }),
      ],
    });
    expect(await w.run()).toEqual({ ok: true, cancelled: 6 });
    expect(w.cancelled()).toEqual([
      "sub_active",
      "sub_trialing",
      "sub_past_due",
      "sub_unpaid",
      "sub_paused",
      "sub_incomplete",
    ]);
    expect(w.api.argsOf("subscriptions.list")).toEqual([
      { customer: "cus_1", status: "all", limit: 100 },
    ]);
    // Now, with no invoice for what is left of the period.
    expect(w.api.argsOf("subscriptions.cancel")?.[1]).toEqual({
      invoice_now: false,
      prorate: false,
    });
    expect(w.api.subscriptions.get("sub_other")?.status).toBe("active");
  });

  test("the subscription on the row is cancelled even when the list does not hold it", async () => {
    const w = world(subscriber({ stripe_customer_id: null }), {
      subscriptions: [fakeSubscription({ customer: "cus_moved" })],
    });
    expect(await w.run()).toEqual({ ok: true, cancelled: 1 });
    expect(w.cancelled()).toEqual(["sub_1"]);
  });

  test("a customer or subscription Stripe does not have is nothing to cancel", async () => {
    const w = world(subscriber(), { missingCustomers: ["cus_1"] });
    expect(await w.run()).toEqual({ ok: true, cancelled: 0 });
  });

  test("open checkouts are expired before the list is read, best effort", async () => {
    const seed = {
      subscriptions: [fakeSubscription({})],
      sessions: [
        openSession("cs_open"),
        openSession("cs_done", { status: "complete" }),
        openSession("cs_other", { customer: "cus_2" }),
      ],
    };
    const w = world(subscriber(), seed);
    expect(await w.run()).toEqual({ ok: true, cancelled: 1 });
    expect(w.api.names()).toEqual([
      "checkout.sessions.list",
      "checkout.sessions.expire",
      "subscriptions.list",
      "subscriptions.cancel",
    ]);
    expect(w.api.argsOf("checkout.sessions.expire")).toEqual(["cs_open"]);

    for (const call of ["checkout.sessions.list", "checkout.sessions.expire"]) {
      const failing = world(subscriber(), seed);
      failing.api.fail[call] = () => new Error("stripe is down");
      expect(await failing.run(), call).toEqual({ ok: true, cancelled: 1 });
    }
  });

  test("anything else that fails says not to delete", async () => {
    for (const call of ["subscriptions.list", "subscriptions.cancel"]) {
      const w = world(subscriber(), { subscriptions: [fakeSubscription({})] });
      w.api.fail[call] = () =>
        new FakeStripeError("rate limited", "StripeRateLimitError", 429);
      expect(await w.run(), call).toEqual({ ok: false });
    }
    // A customer, and no Stripe to ask.
    const db = fakeAdmin({ users: [subscriber()] });
    expect(
      await endBillingForDeletion(db.admin, "u1", async () => {
        throw new Error("STRIPE_SECRET_KEY is not defined");
      }),
    ).toEqual({ ok: false });
    // A row that cannot be read might hold a customer.
    const unread = world(subscriber());
    unread.db.fail.read.users = { code: "57014", message: "timeout" };
    expect(await unread.run()).toEqual({ ok: false });
    // A database without the billing columns never sold a plan.
    unread.db.fail.read.users = { code: "42703", message: "no such column" };
    expect(await unread.run()).toEqual({ ok: true, cancelled: 0 });
  });
});

test.describe("whether the plan renews", () => {
  const read = async (
    sub: Parameters<typeof fakeSubscription>[0] | Error,
    user = subscriber(),
  ) => {
    const db = fakeAdmin({ users: [user] });
    const api = fakeStripe({
      subscriptions: sub instanceof Error ? [] : [fakeSubscription(sub)],
    });
    const asked: unknown[][] = [];
    const retrieve = api.stripe.subscriptions.retrieve;
    api.stripe.subscriptions.retrieve = ((...args: unknown[]) => {
      asked.push(args);
      if (sub instanceof Error) return Promise.reject(sub);
      return retrieve(args[0] as string);
    }) as typeof retrieve;
    const renewal = await readPlanRenewal(
      db.admin,
      "u1",
      async () => api.stripe,
    );
    return { renewal, asked };
  };

  test("renews, or ends on its day", async () => {
    expect((await read({})).renewal).toEqual({ kind: "renews" });
    expect(
      (
        await read({
          cancel_at_period_end: true,
          cancel_at: "2027-05-01T00:00:00Z",
        })
      ).renewal,
    ).toEqual({ kind: "ends", on: "2027-05-01T00:00:00.000Z" });
    expect((await read({ cancel_at_period_end: true })).renewal).toEqual({
      kind: "ends",
      on: null,
    });
    expect((await read({ cancel_at: "2027-04-20T00:00:00Z" })).renewal).toEqual(
      { kind: "ends", on: "2027-04-20T00:00:00.000Z" },
    );
  });

  test("one call, two seconds, no retry", async () => {
    expect((await read({})).asked).toEqual([
      // Still one call: the schedule (a change waiting for renewal) rides on it.
      [
        "sub_1",
        { expand: ["schedule"] },
        { timeout: 2000, maxNetworkRetries: 0 },
      ],
    ]);
  });

  test("unreadable is unknown, never thrown", async () => {
    expect((await read(new Error("timeout"))).renewal).toEqual({
      kind: "unknown",
    });
    expect((await read({ status: "canceled" })).renewal).toEqual({
      kind: "unknown",
    });
  });

  test("Stripe is asked only for a paid row with a subscription", async () => {
    for (const user of [
      subscriber({ plan: "free" }),
      subscriber({ stripe_subscription_id: null }),
    ]) {
      expect(await read({}, user)).toEqual({
        renewal: { kind: "unknown" },
        asked: [],
      });
    }
  });
});
