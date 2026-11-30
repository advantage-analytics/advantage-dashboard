import { expect, test } from "@playwright/test";

import { requestPlanEnding } from "@/lib/billing/cancel-client";
import {
  readCancelRequest,
  setPlanEnding,
} from "@/lib/services/billing/cancel";
import {
  fakeAdmin,
  fakeStripe,
  fakeSubscription,
  fakeUser,
} from "./fixtures/fake-billing";

/**
 * `POST /api/billing/cancel` behind its route: the plan ends at the end of
 * what is paid for, and Keep takes that back. Our row is never written, and
 * only the caller's own subscription is ever touched.
 */

const realError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

const USER = { id: "u1", email: "player@example.com" };
const SUBSCRIBER = fakeUser({
  id: "u1",
  plan: "player",
  plan_status: "active",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: "sub_1",
});
const END = "2027-05-01T00:00:00.000Z";

async function ask(
  keep: boolean,
  subscription: Parameters<typeof fakeSubscription>[0] | null = {},
  over: {
    user?: ReturnType<typeof fakeUser>;
    signedOut?: boolean;
    fail?: boolean;
  } = {},
) {
  const db = fakeAdmin({ users: [over.user ?? SUBSCRIBER] });
  const api = fakeStripe({
    subscriptions: subscription ? [fakeSubscription(subscription)] : [],
  });
  if (over.fail) api.fail["subscriptions.update"] = () => new Error("down");
  const result = await setPlanEnding({
    stripe: api.stripe,
    admin: db.admin,
    user: over.signedOut ? null : USER,
    keep,
  });
  return {
    api,
    value: result.ok ? result.value : null,
    refusal: result.ok
      ? null
      : [result.error.code, result.error.status, result.error.detail],
    message: result.ok ? null : result.error.message,
  };
}

test("cancel: at the end of the period, and nothing sooner", async () => {
  const { api, value } = await ask(false);
  expect(value).toEqual({ ends: true, on: END });
  expect(api.names()).toEqual([
    "subscriptions.retrieve",
    "subscriptions.update",
  ]);
  expect(api.argsOf("subscriptions.update")?.slice(0, 2)).toEqual([
    "sub_1",
    { cancel_at_period_end: true },
  ]);
  expect(api.subscriptions.get("sub_1")?.status).toBe("active");
});

test("cancel twice: the second changes nothing", async () => {
  const { api, value } = await ask(false, {
    cancel_at_period_end: true,
    cancel_at: END,
  });
  expect(value).toEqual({ ends: true, on: END });
  expect(api.names()).toEqual(["subscriptions.retrieve"]);
});

test("keep: whichever way it was set to end", async () => {
  const flagged = await ask(true, {
    cancel_at_period_end: true,
    cancel_at: END,
  });
  expect(flagged.value).toEqual({ ends: false, on: null });
  expect(flagged.api.argsOf("subscriptions.update")?.[1]).toEqual({
    cancel_at_period_end: false,
  });

  const dated = await ask(true, { cancel_at: END });
  expect(dated.value).toEqual({ ends: false, on: null });
  expect(dated.api.argsOf("subscriptions.update")?.[1]).toEqual({
    cancel_at: "",
  });

  const already = await ask(true);
  expect(already.value).toEqual({ ends: false, on: null });
  expect(already.api.names()).toEqual(["subscriptions.retrieve"]);
});

test("the period on the item, as later API versions send it", async () => {
  const { value } = await ask(false, {
    cancel_at_period_end: true,
    periodOnItem: true,
  });
  expect(value).toEqual({ ends: true, on: END });
});

test("refusals, none of which changes anything", async () => {
  const cases: Array<[Awaited<ReturnType<typeof ask>>, unknown[]]> = [
    [
      await ask(false, {}, { signedOut: true }),
      ["unauthenticated", 401, "no_session"],
    ],
    [
      await ask(false, {}, { user: fakeUser({ id: "u1" }) }),
      ["no_subscription", 409, "no_subscription_on_row"],
    ],
    // Another customer's subscription on this row is never touched.
    [
      await ask(false, { customer: "cus_other" }),
      ["no_subscription", 409, "customer_mismatch"],
    ],
    [await ask(false, null), ["no_subscription", 409, "missing_in_stripe"]],
    [
      await ask(true, { status: "canceled" }),
      ["no_subscription", 409, "status_canceled"],
    ],
    // A schedule owns how it ends, whichever way it is asked.
    [
      await ask(false, { schedule: "sub_sched_1" }),
      ["has_schedule", 409, "has_schedule"],
    ],
    [
      await ask(true, { schedule: "sub_sched_1" }),
      ["has_schedule", 409, "has_schedule"],
    ],
    [
      await ask(false, {
        schedule: "sub_sched_1",
        cancel_at_period_end: true,
        cancel_at: END,
      }),
      ["has_schedule", 409, "has_schedule"],
    ],
    // Stripe is still retrying the charge: ending later would not stop it.
    [await ask(false, { status: "past_due" }), ["past_due", 409, "past_due"]],
  ];
  for (const [{ api, refusal }, expected] of cases) {
    expect(refusal).toEqual(expected);
    expect(api.names()).not.toContain("subscriptions.update");
  }
});

test("Stripe down: a sentence for each direction", async () => {
  const cancel = await ask(false, {}, { fail: true });
  expect(cancel.refusal).toEqual(["checkout_unavailable", 502, "stripe_error"]);
  expect(cancel.message).toBe(
    "The plan couldn't be canceled. Try again in a moment.",
  );
  const keep = await ask(
    true,
    { cancel_at_period_end: true, cancel_at: END },
    { fail: true },
  );
  expect(keep.message).toBe(
    "The plan couldn't be kept. Try again in a moment.",
  );
});

test("the body: nothing cancels, `keep: true` keeps, anything else is refused", () => {
  expect(readCancelRequest({})).toEqual({ keep: false });
  expect(readCancelRequest({ keep: false })).toEqual({ keep: false });
  expect(readCancelRequest({ keep: true })).toEqual({ keep: true });
  expect(readCancelRequest({ keep: "yes" })).toBeNull();
  expect(readCancelRequest({ keep: null })).toBeNull();
});

test.describe("the browser's call", () => {
  const realFetch = globalThis.fetch;
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const answering = (response: () => Response) => {
    const sent: Array<[string, unknown]> = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push([url, JSON.parse(String(init.body))]);
      return response();
    }) as typeof fetch;
    return sent;
  };

  test("sends which way, and shows the server's own sentence", async () => {
    const sent = answering(() => Response.json({ ends: true, on: END }));
    expect(await requestPlanEnding(false)).toEqual({
      ok: true,
      renewal: { kind: "ends", on: END },
    });
    expect(await requestPlanEnding(true)).toMatchObject({ ok: true });
    expect(sent).toEqual([
      ["/api/billing/cancel", {}],
      ["/api/billing/cancel", { keep: true }],
    ]);

    answering(() => Response.json({ ends: false, on: null }));
    expect(await requestPlanEnding(true)).toEqual({
      ok: true,
      renewal: { kind: "renews" },
    });

    answering(() => Response.json({ error: "Said so." }, { status: 409 }));
    expect(await requestPlanEnding(false)).toEqual({
      ok: false,
      message: "Said so.",
    });
    answering(() => new Response("<html>", { status: 500 }));
    expect(await requestPlanEnding(true)).toEqual({
      ok: false,
      message: "The plan couldn't be kept. Try again in a moment.",
    });
    answering(() => {
      throw new Error("offline");
    });
    expect(await requestPlanEnding(false)).toEqual({
      ok: false,
      message:
        "The plan couldn't be canceled. Check your connection and try again.",
    });
  });
});

test("a scheduled change: a sentence for each direction", async () => {
  const cancel = await ask(false, { schedule: "sub_sched_1" });
  expect(cancel.message).toBe(
    "A change to your plan is already scheduled. Contact us to cancel your plan.",
  );
  const keep = await ask(true, { schedule: "sub_sched_1" });
  expect(keep.message).toBe(
    "A change to your plan is already scheduled. Contact us to keep your plan.",
  );
});
