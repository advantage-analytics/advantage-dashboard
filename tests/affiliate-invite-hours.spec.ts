import { expect, test } from "@playwright/test";

import { extraHoursExpiry } from "@/lib/services/billing/checkout";
import { handleStripeEvent } from "@/lib/services/billing/webhook";

import {
  fakeAdmin,
  fakeStripe,
  fakeSubscription,
  fakeUser,
  stripeEvent,
} from "./fixtures/fake-billing";

/**
 * T6 of docs/plans/affiliate-program.md (board 4): a player's invite gives
 * an hour to each side when the friend's FIRST invoice is paid — once, and
 * never an affiliate commission.
 */

const real = { error: console.error, log: console.log };
test.beforeEach(() => {
  console.error = () => {};
  console.log = () => {};
});
test.afterEach(() => {
  Object.assign(console, real);
});

const JORDAN = {
  id: "aff-jordan",
  code: "JORDAN-K4R2",
  name: "Jordan L.",
  type: "player",
  active: true,
  user_id: "jordan",
  email: null,
  rate_bps: null,
  higher_rate_bps: null,
  higher_rate_threshold: null,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  pending_rate_change: null,
};

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const FIRST = "2027-02-01T12:00:00Z";
const SECOND = "2027-03-01T12:00:00Z";

function world(
  opts: {
    history?: string[];
    inviter?: string | null;
    credits?: Record<string, unknown>[];
  } = {},
) {
  const history = opts.history ?? [FIRST];
  const inviter = opts.inviter === undefined ? "jordan" : opts.inviter;
  const db = fakeAdmin({
    users: [
      fakeUser({
        id: "u1",
        stripe_customer_id: "cus_1",
        referred_by_affiliate_id: JORDAN.id,
      }),
      fakeUser({ id: "jordan" }),
    ],
    affiliates: [{ ...JORDAN, user_id: inviter }],
    ...(opts.credits ? { credits: opts.credits } : {}),
  });
  const api = fakeStripe({
    subscriptions: [fakeSubscription({})],
    paidInvoices: history.map((paidAt, i) => ({
      id: `in_${i + 1}`,
      customer: "cus_1",
      amount_paid: 15000,
      created: at(paidAt),
      status_transitions: { paid_at: at(paidAt) },
    })),
  });
  const send = (n: number) =>
    handleStripeEvent({
      event: stripeEvent("invoice.paid", {
        id: `in_${n}`,
        customer: "cus_1",
        subscription: "sub_1",
        amount_paid: 15000,
        total_excluding_tax: 15000,
        created: at(history[n - 1]),
        status_transitions: { paid_at: at(history[n - 1]) },
        billing_reason: n === 1 ? "subscription_create" : "subscription_cycle",
      }),
      stripe: api.stripe,
      admin: db.admin,
    });
  return {
    send,
    credits: () => db.tables.video_credits,
    commissions: () => db.tables.affiliate_commissions,
  };
}

test("the first paid invoice gives the inviter 2 verified hours, keyed by the friend; the friend gets none", async () => {
  const w = world();
  const answer = await w.send(1);
  expect(answer).toEqual({
    status: 200,
    body: { received: true, outcome: "synced", inviteHours: 1 },
  });
  const expires = extraHoursExpiry(new Date(FIRST)).toISOString();
  expect(w.credits()).toEqual([
    {
      user_id: "jordan",
      seconds: 7200,
      remaining_seconds: 7200,
      expires_at: expires,
      source: "grant",
      kind: "verified",
      pack: null,
      referral_grant_key: "ref:u1:inviter",
    },
  ]);
  // A player's invite earns no commission.
  expect(w.commissions()).toHaveLength(0);
});

test("a replay of the first invoice grants nothing more and still answers 200", async () => {
  const w = world();
  await w.send(1);
  const again = await w.send(1);
  expect(again).toEqual({
    status: 200,
    body: { received: true, outcome: "synced", inviteHours: 0 },
  });
  expect(w.credits()).toHaveLength(1);
});

test("the second paid invoice grants nothing", async () => {
  const w = world({ history: [FIRST, SECOND] });
  const answer = await w.send(2);
  expect(answer).toEqual({
    status: 200,
    body: { received: true, outcome: "synced" },
  });
  expect(w.credits()).toHaveLength(0);
  expect(w.commissions()).toHaveLength(0);
});

test("an invite whose inviter has no account any more grants nothing", async () => {
  const w = world({ inviter: null });
  await w.send(1);
  expect(w.credits()).toEqual([]);
});

test("an inviter already rewarded for 10 friends in the last 12 months gets nothing more", async () => {
  const earlier = (n: number) => ({
    user_id: "jordan",
    seconds: 7200,
    remaining_seconds: 7200,
    expires_at: "2028-01-01T00:00:00Z",
    source: "grant",
    kind: "verified",
    pack: null,
    referral_grant_key: `ref:friend-${n}:inviter`,
    created_at: "2026-12-01T00:00:00Z",
  });
  const full = world({
    credits: Array.from({ length: 10 }, (_, n) => earlier(n)),
  });
  await full.send(1);
  expect(full.credits()).toHaveLength(10);

  // A reward older than 12 months no longer counts toward the ten.
  const old = world({
    credits: Array.from({ length: 10 }, (_, n) => ({
      ...earlier(n),
      created_at: n === 0 ? "2025-12-01T00:00:00Z" : "2026-12-01T00:00:00Z",
    })),
  });
  await old.send(1);
  expect(old.credits()).toHaveLength(11);
});
