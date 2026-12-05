import { expect, test } from "@playwright/test";

import {
  addMonths,
  coachRateBps,
  commissionCents,
  ratesOn,
} from "@/lib/services/affiliates/commissions";
import { planPayChange } from "@/lib/services/affiliates/pay-terms";
import { handleStripeEvent } from "@/lib/services/billing/webhook";
import { planProductId } from "@/lib/stripe/prices";

import {
  fakeAdmin,
  fakeInvoice,
  fakeStripe,
  fakeSubscription,
  fakeUser,
  stripeEvent,
} from "./fixtures/fake-billing";

/**
 * T5 of docs/plans/affiliate-program.md: affiliate commissions from Stripe's
 * webhook, driven through `handleStripeEvent` with in-memory clients.
 *
 *  - A coach earns `rate_bps` of each paid invoice before tax, for 12 months
 *    from the account's first payment, at the rate in effect on the
 *    invoice's date; `higher_rate_bps` from `higher_rate_threshold` paying
 *    referrals.
 *  - A creator earns a fixed fee by plan on the second paid invoice only.
 *  - A refund or a dispute voids it. Replaying any event changes nothing.
 *  - A code typed at checkout is saved when the first invoice is paid.
 */

const real = { error: console.error, log: console.log };
test.beforeEach(() => {
  console.error = () => {};
  console.log = () => {};
});
test.afterEach(() => {
  Object.assign(console, real);
});

const COACH = {
  id: "aff-coach",
  code: "COACHRIVERA",
  name: "Coach Rivera",
  type: "coach",
  active: true,
  user_id: null,
  email: null,
  rate_bps: 1000,
  higher_rate_bps: 1500,
  higher_rate_threshold: 5,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  pending_rate_change: null,
};
const CREATOR = {
  ...COACH,
  id: "aff-creator",
  code: "MAYA_T",
  name: "Maya Tennis",
  type: "creator",
  rate_bps: null,
  higher_rate_bps: null,
  higher_rate_threshold: null,
  bounty_player_cents: 2000,
  bounty_player_pro_cents: 4000,
};
const PLAYER = {
  ...COACH,
  id: "aff-player",
  code: "JORDAN-K4R2",
  name: "Jordan L.",
  type: "player",
};

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** The account's first payment. */
const FIRST = "2027-02-01T12:00:00Z";

type Paid = { id: string; paidAt: string; amount?: number };

/** Monthly invoices from `FIRST`: `in_1` is the first. */
function monthly(count: number, amount = 15000): Paid[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `in_${i + 1}`,
    paidAt: addMonths(new Date(FIRST), i).toISOString(),
    amount,
  }));
}

/**
 * A referred buyer (`u1`, customer `cus_1`) whose paid invoices so far are
 * `history`, and `others` more referred accounts of the same affiliate.
 */
function world(
  opts: {
    affiliate?: Record<string, unknown>;
    referred?: boolean;
    history?: Paid[];
    price?: string;
    others?: Array<{ plan: string; plan_status: string | null }>;
    hasMore?: boolean;
    paymentIntentInvoices?: Record<string, string>;
    commissions?: Record<string, unknown>[];
  } = {},
) {
  const affiliate = { ...(opts.affiliate ?? COACH) };
  const history = opts.history ?? monthly(1);
  const db = fakeAdmin({
    users: [
      fakeUser({
        id: "u1",
        stripe_customer_id: "cus_1",
        referred_by_affiliate_id:
          opts.referred === false ? null : (affiliate.id as string),
        referred_at: null,
      }),
      ...(opts.others ?? []).map((other, i) =>
        fakeUser({
          id: `other-${i}`,
          referred_by_affiliate_id: affiliate.id as string,
          plan: other.plan,
          plan_status: other.plan_status,
        }),
      ),
    ],
    affiliates: [affiliate],
    commissions: opts.commissions,
  });
  const api = fakeStripe({
    subscriptions: [fakeSubscription({ price: opts.price })],
    paidInvoices: history.map((row) => ({
      id: row.id,
      customer: "cus_1",
      amount_paid: row.amount ?? 15000,
      created: at(row.paidAt),
      status_transitions: { paid_at: at(row.paidAt) },
    })),
    paidInvoicesHasMore: opts.hasMore,
    paymentIntentInvoices: opts.paymentIntentInvoices,
  });
  const send = (type: string, object: unknown, id?: string) =>
    handleStripeEvent({
      event: stripeEvent(type, object, id),
      stripe: api.stripe,
      admin: db.admin,
    });
  return {
    db,
    api,
    send,
    rows: () => db.tables.affiliate_commissions,
    user: () => db.user("u1")!,
  };
}

/** An `invoice.paid` payload, acacia-shaped unless `clover`. */
function paidInvoice(
  row: Paid,
  over: {
    tax?: number;
    billingReason?: string;
    metadata?: Record<string, string>;
    clover?: boolean;
  } = {},
) {
  const net = row.amount ?? 15000;
  const tax = over.tax ?? 0;
  const metadata = over.metadata ?? {};
  return {
    id: row.id,
    customer: "cus_1",
    amount_paid: net + tax,
    total_excluding_tax: net,
    tax,
    created: at(row.paidAt),
    status_transitions: { paid_at: at(row.paidAt) },
    billing_reason:
      over.billingReason ??
      (row.id === "in_1" ? "subscription_create" : "subscription_cycle"),
    ...(over.clover
      ? {
          parent: {
            subscription_details: { subscription: "sub_1", metadata },
          },
        }
      : { subscription: "sub_1", subscription_details: { metadata } }),
  };
}

test.describe("a coach's commission", () => {
  test("invoice.paid writes one row by invoice id, at the rate on the invoice date, before tax", async () => {
    const w = world();
    const answer = await w.send(
      "invoice.paid",
      paidInvoice(monthly(1)[0], { tax: 1234 }),
    );
    expect(answer).toEqual({
      status: 200,
      body: { received: true, outcome: "synced", commission: "written" },
    });
    expect(w.rows()).toEqual([
      {
        affiliate_id: "aff-coach",
        referred_user_id: "u1",
        stripe_invoice_id: "in_1",
        plan: "player",
        invoice_amount_cents: 15000,
        rate_bps: 1000,
        commission_cents: 1500,
        status: "pending",
      },
    ]);
  });

  test("the newer payload shape credits the same", async () => {
    const w = world();
    await w.send("invoice.paid", paidInvoice(monthly(1)[0], { clover: true }));
    expect(w.rows()).toHaveLength(1);
    expect(w.rows()[0]).toMatchObject({ commission_cents: 1500 });
  });

  test("a discounted first month earns on what was paid", async () => {
    const w = world({ history: monthly(1, 10500) });
    await w.send("invoice.paid", paidInvoice(monthly(1, 10500)[0]));
    expect(w.rows()[0]).toMatchObject({
      invoice_amount_cents: 10500,
      commission_cents: 1050,
    });
  });

  test("the 12th month earns; the 13th, 12 months after the first payment, does not", async () => {
    const history = monthly(13);
    const twelfth = world({ history: history.slice(0, 12) });
    await twelfth.send("invoice.paid", paidInvoice(history[11]));
    expect(twelfth.rows()).toHaveLength(1);

    const thirteenth = world({ history });
    const answer = await thirteenth.send(
      "invoice.paid",
      paidInvoice(history[12]),
    );
    expect(answer.body).toEqual({ received: true, outcome: "synced" });
    expect(thirteenth.rows()).toHaveLength(0);

    // A second before the 12 months are up still earns.
    const edge: Paid = {
      id: "in_edge",
      paidAt: new Date(
        addMonths(new Date(FIRST), 12).getTime() - 1000,
      ).toISOString(),
    };
    const justIn = world({ history: [history[0], edge] });
    await justIn.send("invoice.paid", paidInvoice(edge));
    expect(justIn.rows()).toHaveLength(1);

    // More than one page of paid invoices: long past the window.
    const long = world({ history: history.slice(0, 2), hasMore: true });
    await long.send("invoice.paid", paidInvoice(history[1]));
    expect(long.rows()).toHaveLength(0);
  });

  test("the higher rate from the threshold of paying referrals, not one below", async () => {
    const paying = { plan: "player", plan_status: "active" };
    // The buyer is one of them once synced: 3 others + the buyer = 4.
    const below = world({
      others: [
        paying,
        paying,
        paying,
        { plan: "free", plan_status: "canceled" },
      ],
    });
    await below.send("invoice.paid", paidInvoice(monthly(1)[0]));
    expect(below.rows()[0]).toMatchObject({
      rate_bps: 1000,
      commission_cents: 1500,
    });

    // 4 others + the buyer = 5: the higher rate.
    const at5 = world({ others: [paying, paying, paying, paying] });
    await at5.send("invoice.paid", paidInvoice(monthly(1)[0]));
    expect(at5.rows()[0]).toMatchObject({
      rate_bps: 1500,
      commission_cents: 2250,
    });

    // Past due is not paying.
    const pastDue = world({
      others: [
        paying,
        paying,
        paying,
        { plan: "player", plan_status: "past_due" },
      ],
    });
    await pastDue.send("invoice.paid", paidInvoice(monthly(1)[0]));
    expect(pastDue.rows()[0]).toMatchObject({ rate_bps: 1000 });
  });

  test("a rate change counts from its start date, not before", async () => {
    const change = {
      pending_rate_change: {
        rate_bps: 800,
        starts_at: "2027-03-01T00:00:00Z",
      },
    };
    const history = monthly(2);
    const before = world({
      affiliate: { ...COACH, ...change },
      history: history.slice(0, 1),
    });
    await before.send("invoice.paid", paidInvoice(history[0]));
    expect(before.rows()[0]).toMatchObject({ rate_bps: 1000 });

    const after = world({ affiliate: { ...COACH, ...change }, history });
    await after.send("invoice.paid", paidInvoice(history[1]));
    expect(after.rows()[0]).toMatchObject({
      rate_bps: 800,
      commission_cents: 1200,
    });
  });
});

test.describe("a lowered rate (Edit pay, 30 days)", () => {
  test("a lowered rate is not used on day 29 and is used from day 30", async () => {
    // The admin lowers 10% to 8% on Feb 10 (planPayChange, board 5d): the
    // field stays, and the cut waits in pending_rate_change for 30 days.
    const edited = new Date("2027-02-10T12:00:00Z");
    const terms = {
      rate_bps: COACH.rate_bps,
      higher_rate_bps: COACH.higher_rate_bps,
      higher_rate_threshold: COACH.higher_rate_threshold,
      bounty_player_cents: null,
      bounty_player_pro_cents: null,
    };
    const plan = planPayChange(terms, { ...terms, rate_bps: 800 }, edited);
    expect(plan.now).toEqual({});
    expect(plan.pending).toEqual({
      rate_bps: 800,
      starts_at: "2027-03-12T12:00:00.000Z",
    });
    const affiliate = { ...COACH, pending_rate_change: plan.pending };
    const day = (n: number) =>
      new Date(edited.getTime() + n * 24 * 60 * 60 * 1000).toISOString();

    for (const [n, rate, cents] of [
      [29, 1000, 1500],
      [30, 800, 1200],
    ] as const) {
      const history: Paid[] = [
        { id: "in_1", paidAt: FIRST },
        { id: `in_day_${n}`, paidAt: day(n) },
      ];
      const w = world({ affiliate, history });
      await w.send("invoice.paid", paidInvoice(history[1]));
      expect(w.rows(), `day ${n}`).toEqual([
        expect.objectContaining({
          stripe_invoice_id: `in_day_${n}`,
          rate_bps: rate,
          commission_cents: cents,
        }),
      ]);
    }
  });
});

test.describe("a creator's fixed fee", () => {
  test("on the second paid invoice only, by plan", async () => {
    const history = monthly(3);
    for (const [count, expected] of [
      [1, 0],
      [2, 1],
      [3, 0],
    ] as const) {
      const w = world({ affiliate: CREATOR, history: history.slice(0, count) });
      await w.send("invoice.paid", paidInvoice(history[count - 1]));
      expect(w.rows(), `invoice ${count}`).toHaveLength(expected);
    }
    const player = world({ affiliate: CREATOR, history: history.slice(0, 2) });
    await player.send("invoice.paid", paidInvoice(history[1]));
    expect(player.rows()[0]).toMatchObject({
      plan: "player",
      rate_bps: null,
      commission_cents: 2000,
    });

    const pro = world({
      affiliate: CREATOR,
      history: monthly(2, 30000),
      price: "price_pro_m",
    });
    await pro.send("invoice.paid", paidInvoice(monthly(2, 30000)[1]));
    expect(pro.rows()[0]).toMatchObject({
      plan: "player-pro",
      commission_cents: 4000,
    });
  });
});

test.describe("nothing for", () => {
  test("a player's invite, or an account nobody referred", async () => {
    const invite = world({ affiliate: PLAYER });
    await invite.send("invoice.paid", paidInvoice(monthly(1)[0]));
    expect(invite.rows()).toHaveLength(0);

    const none = world({ referred: false });
    await none.send("invoice.paid", paidInvoice(monthly(1)[0]));
    expect(none.rows()).toHaveLength(0);
  });
});

test.describe("a code typed at checkout", () => {
  const typed = {
    user_id: "u1",
    affiliate_id: "aff-coach",
    affiliate_typed: "1",
  };

  test("is saved when the first invoice is paid, and earns on it", async () => {
    const w = world({ referred: false });
    await w.send(
      "invoice.paid",
      paidInvoice(monthly(1)[0], { metadata: typed }),
    );
    expect(w.user()).toMatchObject({
      referred_by_affiliate_id: "aff-coach",
      referred_at: new Date(FIRST).toISOString(),
    });
    expect(w.rows()).toHaveLength(1);
  });

  test("a code ended between checkout and payment is not saved", async () => {
    const w = world({
      referred: false,
      affiliate: { ...COACH, active: false },
    });
    await w.send(
      "invoice.paid",
      paidInvoice(monthly(1)[0], { metadata: typed }),
    );
    expect(w.user().referred_by_affiliate_id).toBeNull();
    expect(w.rows()).toHaveLength(0);
  });

  test("never replaces a saved referral, and waits for the first invoice", async () => {
    const saved = world({ affiliate: CREATOR });
    await saved.send(
      "invoice.paid",
      paidInvoice(monthly(1)[0], { metadata: typed }),
    );
    expect(saved.user().referred_by_affiliate_id).toBe("aff-creator");

    const renewal = world({ referred: false, history: monthly(2) });
    await renewal.send(
      "invoice.paid",
      paidInvoice(monthly(2)[1], { metadata: typed }),
    );
    expect(renewal.user().referred_by_affiliate_id).toBeNull();
  });
});

test("an ended affiliate earns nothing more, nor grants invite hours", async () => {
  for (const affiliate of [COACH, CREATOR, PLAYER]) {
    const w = world({
      affiliate: { ...affiliate, active: false },
      history: monthly(2),
    });
    const answer = await w.send("invoice.paid", paidInvoice(monthly(2)[1]));
    expect(answer.status, affiliate.type).toBe(200);
    expect(w.rows(), affiliate.type).toHaveLength(0);
  }
  const first = world({ affiliate: { ...PLAYER, active: false } });
  const answer = await first.send("invoice.paid", paidInvoice(monthly(1)[0]));
  expect(answer.body).not.toHaveProperty("inviteHours");
});

test.describe("refunds and disputes", () => {
  const charge = (over: Record<string, unknown> = {}) => ({
    id: "ch_1",
    payment_intent: "pi_1",
    amount: 15000,
    amount_refunded: 15000,
    ...over,
  });

  test("charge.refunded voids the invoice's commission, with its reason", async () => {
    const w = world({ paymentIntentInvoices: { pi_1: "in_1" } });
    await w.send("invoice.paid", paidInvoice(monthly(1)[0]));
    const answer = await w.send("charge.refunded", charge());
    expect(answer.status).toBe(200);
    expect(w.rows()[0]).toMatchObject({
      status: "void",
      voided_reason: "refunded",
    });
  });

  test("charge.dispute.created voids it too", async () => {
    const w = world({ paymentIntentInvoices: { pi_1: "in_1" } });
    await w.send("invoice.paid", paidInvoice(monthly(1)[0]));
    await w.send("charge.dispute.created", {
      id: "dp_1",
      charge: "ch_1",
      payment_intent: "pi_1",
      amount: 15000,
    });
    expect(w.rows()[0]).toMatchObject({
      status: "void",
      voided_reason: "disputed",
    });
  });

  test("a partial refund leaves the commission; the rest of it voids", async () => {
    const w = world({ paymentIntentInvoices: { pi_1: "in_1" } });
    await w.send("invoice.paid", paidInvoice(monthly(1)[0]));
    await w.send("charge.refunded", charge({ amount_refunded: 100 }));
    expect(w.rows()[0]).toMatchObject({ status: "pending" });
    await w.send("charge.refunded", charge({ amount_refunded: 15000 }));
    expect(w.rows()[0]).toMatchObject({ status: "void" });
  });

  test("a charge that names its invoice is read without asking Stripe", async () => {
    const w = world();
    await w.send("invoice.paid", paidInvoice(monthly(1)[0]));
    await w.send("charge.refunded", charge({ invoice: "in_1" }));
    expect(w.rows()[0]).toMatchObject({ status: "void" });
  });

  test("a commission already paid out is left as it is", async () => {
    const w = world({
      paymentIntentInvoices: { pi_1: "in_1" },
      commissions: [
        {
          affiliate_id: "aff-coach",
          stripe_invoice_id: "in_1",
          status: "paid",
          commission_cents: 1500,
        },
      ],
    });
    await w.send("charge.refunded", charge());
    expect(w.rows()[0]).toMatchObject({ status: "paid" });
  });

  test("a commission a payout has claimed is left too: its transfer may have gone", async () => {
    const w = world({
      paymentIntentInvoices: { pi_1: "in_1" },
      commissions: [
        {
          affiliate_id: "aff-coach",
          stripe_invoice_id: "in_1",
          status: "approved",
          stripe_transfer_id: "claim:run-1",
          commission_cents: 1500,
        },
      ],
    });
    await w.send("charge.refunded", charge());
    expect(w.rows()[0]).toMatchObject({
      status: "approved",
      stripe_transfer_id: "claim:run-1",
    });
  });
});

test.describe("replays change nothing", () => {
  test("each event twice: same rows, same values", async () => {
    const coach = world({ paymentIntentInvoices: { pi_1: "in_1" } });
    const paid = paidInvoice(monthly(1)[0]);
    await coach.send("invoice.paid", paid);
    const once = structuredClone(coach.rows());
    const again = await coach.send("invoice.paid", paid);
    expect(again.body).toMatchObject({ commission: "duplicate" });
    expect(coach.rows()).toEqual(once);

    const creator = world({ affiliate: CREATOR, history: monthly(2) });
    const second = paidInvoice(monthly(2)[1]);
    await creator.send("invoice.paid", second);
    await creator.send("invoice.paid", second);
    expect(creator.rows()).toHaveLength(1);

    for (const type of ["charge.refunded", "charge.dispute.created"]) {
      const w = world({ paymentIntentInvoices: { pi_1: "in_1" } });
      await w.send("invoice.paid", paid);
      const event = {
        id: "ch_1",
        payment_intent: "pi_1",
        amount: 15000,
        amount_refunded: 15000,
      };
      await w.send(type, event);
      const voided = structuredClone(w.rows());
      await w.send(type, event);
      expect(w.rows(), type).toEqual(voided);
      expect(w.rows()).toHaveLength(1);
    }

    const typed = world({ referred: false });
    const first = paidInvoice(monthly(1)[0], {
      metadata: { affiliate_id: "aff-coach", affiliate_typed: "1" },
    });
    await typed.send("invoice.paid", first);
    const user = { ...typed.user() };
    await typed.send("invoice.paid", first);
    expect(typed.user()).toEqual(user);
    expect(typed.rows()).toHaveLength(1);
  });
});

test.describe("the arithmetic", () => {
  test("basis points to the cent, calendar months, and rates by date", () => {
    expect(commissionCents(10500, 1000)).toBe(1050);
    expect(commissionCents(333, 1500)).toBe(50);
    expect(addMonths(new Date("2027-01-31T00:00:00Z"), 1).toISOString()).toBe(
      "2027-02-28T00:00:00.000Z",
    );
    const rates = {
      rate_bps: 1000,
      higher_rate_bps: 1500,
      higher_rate_threshold: 5,
      bounty_player_cents: null,
      bounty_player_pro_cents: null,
      pending_rate_change: {
        higher_rate_bps: 1200,
        starts_at: "2027-03-01T00:00:00Z",
      },
    };
    expect(
      ratesOn(rates, new Date("2027-02-28T23:59:59Z")).higher_rate_bps,
    ).toBe(1500);
    expect(ratesOn(rates, new Date("2027-03-01T00:00:00Z"))).toEqual({
      rate_bps: 1000,
      higher_rate_bps: 1200,
      higher_rate_threshold: 5,
      bounty_player_cents: null,
      bounty_player_pro_cents: null,
    });
    expect(coachRateBps(rates, 4)).toBe(1000);
    expect(coachRateBps(rates, 5)).toBe(1500);
    expect(coachRateBps({ ...rates, higher_rate_bps: null }, 9)).toBe(1000);
  });
});

test.describe("the invoice decides, not the subscription as it is now", () => {
  test("a creator's fee follows the plan on the invoice's own lines", async () => {
    const history = monthly(2, 30000);
    // The subscription has since moved to Player; the invoice charged Pro.
    const w = world({ affiliate: CREATOR, history });
    await w.send("invoice.paid", {
      ...paidInvoice(history[1]),
      lines: {
        data: [
          { amount: 30000, price: { product: planProductId("player-pro") } },
        ],
      },
    });
    expect(w.rows()[0]).toMatchObject({
      plan: "player-pro",
      commission_cents: 4000,
    });
  });

  test("the newer line shape is read too", async () => {
    const history = monthly(2, 30000);
    const w = world({ affiliate: CREATOR, history });
    await w.send("invoice.paid", {
      ...paidInvoice(history[1], { clover: true }),
      lines: {
        data: [
          {
            amount: 30000,
            pricing: {
              price_details: { product: planProductId("player-pro") },
            },
          },
        ],
      },
    });
    expect(w.rows()[0]).toMatchObject({ plan: "player-pro" });
  });

  for (const [label, charge] of [
    ["refunded in full", { refunded: true, amount_refunded: 15000 }],
    ["disputed", { refunded: false, disputed: true }],
  ] as const) {
    test(`an invoice.paid handled after its charge was ${label} writes nothing`, async () => {
      for (const affiliate of [COACH, PLAYER]) {
        const w = world({ affiliate });
        w.api.invoices.set("in_1", {
          ...fakeInvoice({ id: "in_1" }),
          charge: "ch_1",
        });
        w.api.charges.set("ch_1", {
          id: "ch_1",
          amount: 15000,
          payment_intent: null,
          ...charge,
        } as never);
        const answer = await w.send("invoice.paid", paidInvoice(monthly(1)[0]));
        expect(answer.status).toBe(200);
        expect(w.rows(), affiliate.type).toHaveLength(0);
        expect(w.db.tables.video_credits ?? [], affiliate.type).toHaveLength(0);
      }
    });
  }
});
