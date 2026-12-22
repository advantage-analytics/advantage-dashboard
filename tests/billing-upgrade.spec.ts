import { expect, test } from "@playwright/test";

import { isUpgrade, quoteUpgrade, upgradeKind } from "@/lib/billing/upgrade";
import {
  UPGRADE_CREDIT_KIND,
  UPGRADE_REVERSAL_KIND,
  executeUpgrade,
  previewUpgrade,
  readUpgradeRequest,
  upgradeAttemptId,
  type UpgradeRequest,
} from "@/lib/services/billing/upgrade";
import {
  cardDeclined,
  connectionLost,
  fakeAdmin,
  fakeInvoice,
  fakeStripe,
  fakeSubscription,
  fakeUser,
  idempotencyInUse,
  MONTH,
  TEST_PRICES,
  UNKNOWN_PRODUCT,
} from "./fixtures/fake-billing";

/**
 * Player → Player Verified (decision 7 of docs/plans/2027-pricing.md).
 *
 * First the money, as a pure function: the credit is the old price times the
 * SMALLER of the share of time left (in whole days, a part day as one) and
 * the share of plan hours left, in whole cents, half-up, never negative and never above the old price.
 *
 * Then the execution against in-memory Stripe and Supabase clients: the
 * order of the calls, and what each failure leaves behind — never a credit
 * without an upgrade, never an upgrade without its credit.
 */

const realError = console.error;
test.beforeEach(() => {
  // The failure paths log on purpose; keep the run readable.
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

const H = 3600;
const APRIL = {
  periodStart: new Date("2027-04-01T00:00:00Z"),
  periodEnd: new Date("2027-05-01T00:00:00Z"),
};
const monthly = (now: string, usedSeconds: number) =>
  quoteUpgrade({
    from: "player",
    to: "player-pro",
    period: "monthly",
    ...APRIL,
    now: new Date(now),
    usedSeconds,
  });

test.describe("the credit", () => {
  test("15 days left and 6h24m of 10h left: $24.50 credit, pays $274.50", () => {
    const quote = monthly("2027-04-16T00:00:00Z", 10 * H - (6 * H + 24 * 60));
    expect(quote).toMatchObject({
      creditCents: 2450,
      payTodayCents: 27450,
      creditBasis: "days",
      daysLeft: 15,
      hoursLeftSeconds: 6 * H + 24 * 60,
      newPeriodPriceCents: 29900,
      oldPeriodPriceCents: 4900,
      nextBillingDay: "2027-05-16",
    });
  });

  test("half the month left and 23m of 10h left: $1.88 credit, pays $297.12", () => {
    const quote = monthly("2027-04-16T00:00:00Z", 10 * H - 23 * 60);
    expect(quote).toMatchObject({
      creditCents: 188,
      payTodayCents: 29712,
      creditBasis: "hours",
      daysLeft: 15,
      hoursLeftSeconds: 23 * 60,
    });
  });

  test("a discounted first month: paid $34.30, 15 days left → $17.15 credit, pays $281.85", () => {
    // More than half the hours left (6h24m of 10h), so the days set it.
    const quote = quoteUpgrade({
      from: "player",
      to: "player-pro",
      period: "monthly",
      ...APRIL,
      now: new Date("2027-04-16T00:00:00Z"),
      usedSeconds: 10 * H - (6 * H + 24 * 60),
      paidForPeriodCents: 3430,
    });
    expect(quote).toMatchObject({
      creditCents: 1715,
      payTodayCents: 28185,
      creditBasis: "days",
      // Both shares are of what was paid, so the dialog's two figures agree
      // with the credit: 15/30 and 6h24m/10h of $34.30.
      daysCreditCents: 1715,
      hoursCreditCents: 2195,
      creditBaseCents: 3430,
      // The list price is still the list price.
      oldPeriodPriceCents: 4900,
      newPeriodPriceCents: 29900,
    });
  });

  test("a discounted month with the hours nearly gone: the hours share of $34.30", () => {
    const quote = quoteUpgrade({
      from: "player",
      to: "player-pro",
      period: "monthly",
      ...APRIL,
      now: new Date("2027-04-16T00:00:00Z"),
      usedSeconds: 10 * H - 23 * 60,
      paidForPeriodCents: 3430,
    });
    expect(quote).toMatchObject({
      creditCents: 131,
      payTodayCents: 29769,
      creditBasis: "hours",
    });
  });

  test("what was paid is the basis only up to list price; unreadable is list price", () => {
    const at = (paidForPeriodCents: number | null | undefined) =>
      quoteUpgrade({
        from: "player",
        to: "player-pro",
        period: "monthly",
        ...APRIL,
        now: new Date("2027-04-16T00:00:00Z"),
        usedSeconds: 0,
        paidForPeriodCents,
      });
    // Paid full price: the plan's first worked example, unchanged.
    expect(at(4900)).toMatchObject({
      creditCents: 2450,
      payTodayCents: 27450,
    });
    // Never more than list, whatever an invoice says.
    expect(at(99999)).toMatchObject({
      creditCents: 2450,
      creditBaseCents: 4900,
    });
    for (const unreadable of [undefined, null, Number.NaN]) {
      expect(at(unreadable)).toMatchObject({
        creditCents: 2450,
        creditBaseCents: 4900,
      });
    }
    // Paid nothing (a free month): nothing to credit, never negative.
    for (const nothing of [0, -500]) {
      expect(at(nothing)).toMatchObject({
        creditCents: 0,
        payTodayCents: 29900,
        creditBaseCents: 0,
      });
    }
  });

  test("decision 7's own example: 24m of 10h left credits $1.96, not $24.50", () => {
    expect(monthly("2027-04-16T00:00:00Z", 10 * H - 24 * 60).creditCents).toBe(
      196,
    );
  });

  test("the first second of a period, nothing used: the whole old price", () => {
    const quote = monthly("2027-04-01T00:00:00Z", 0);
    expect(quote).toMatchObject({
      creditCents: 4900,
      payTodayCents: 25000,
      creditBasis: "days",
      daysLeft: 30,
      periodDays: 30,
    });
  });

  test("subscribed five minutes ago, nothing used: all 30 days, pays exactly the difference", () => {
    // To the second this was 29.9965 of 30 days: a $48.99 credit and "pay
    // $250.01" on a $49 month, under a line reading "your 30 days left".
    const quote = monthly("2027-04-01T00:05:00Z", 0);
    expect(quote).toMatchObject({
      daysLeft: 30,
      periodDays: 30,
      creditBasis: "days",
      daysCreditCents: 4900,
      creditCents: 4900,
      payTodayCents: 29900 - 4900,
    });
    // A discounted first month: the full $34.30 paid comes back, never a cent less.
    const discounted = quoteUpgrade({
      from: "player",
      to: "player-pro",
      period: "monthly",
      ...APRIL,
      now: new Date("2027-04-01T00:05:00Z"),
      usedSeconds: 0,
      paidForPeriodCents: 3430,
    });
    expect(discounted).toMatchObject({
      daysLeft: 30,
      creditCents: 3430,
      payTodayCents: 26470,
    });
  });

  test("the last second of a period: 1 of 30 days, the day the dialog prints", () => {
    const quote = monthly("2027-04-30T23:59:59Z", 0);
    expect(quote).toMatchObject({
      daysLeft: 1,
      periodDays: 30,
      creditBasis: "days",
      // $49 × 1 / 30 = $1.6333… → $1.63.
      creditCents: 163,
      payTodayCents: 29737,
    });
  });

  test("the day count printed is the day count credited, at any second", () => {
    for (const now of [
      "2027-04-01T00:00:00Z",
      "2027-04-01T00:05:00Z",
      "2027-04-09T13:27:41Z",
      "2027-04-16T00:00:00Z",
      "2027-04-16T00:00:01Z",
      "2027-04-30T23:59:59Z",
      "2027-05-01T00:00:00Z",
    ]) {
      const quote = monthly(now, 0);
      expect(quote.periodDays).toBe(30);
      expect(quote.daysCreditCents).toBe(
        Math.round((4900 * quote.daysLeft) / 30),
      );
    }
    // A part day counts as one: 15 days and a second left is 16.
    expect(monthly("2027-04-15T23:59:59Z", 0).daysLeft).toBe(16);
    expect(monthly("2027-04-16T00:00:00Z", 0).daysLeft).toBe(15);
    expect(monthly("2027-04-16T00:00:01Z", 0).daysLeft).toBe(15);
  });

  test("a 31-day and a 28-day period count their own days", () => {
    const over = (start: string, end: string, now: string) =>
      quoteUpgrade({
        from: "player",
        to: "player-pro",
        period: "monthly",
        periodStart: new Date(start),
        periodEnd: new Date(end),
        now: new Date(now),
        usedSeconds: 0,
      });

    // March: 31 days.
    const march = ["2027-03-01T00:00:00Z", "2027-04-01T00:00:00Z"] as const;
    expect(over(...march, "2027-03-01T00:05:00Z")).toMatchObject({
      daysLeft: 31,
      periodDays: 31,
      creditCents: 4900,
      payTodayCents: 25000,
    });
    // 15 of 31: $49 × 15 / 31 = $23.7096… → $23.71.
    expect(over(...march, "2027-03-17T00:00:00Z")).toMatchObject({
      daysLeft: 15,
      creditCents: 2371,
      payTodayCents: 27529,
    });
    expect(over(...march, "2027-03-31T23:59:59Z")).toMatchObject({
      daysLeft: 1,
      // $49 / 31 = $1.5806… → $1.58.
      creditCents: 158,
    });

    // February: 28 days.
    const feb = ["2027-02-01T00:00:00Z", "2027-03-01T00:00:00Z"] as const;
    expect(over(...feb, "2027-02-01T00:05:00Z")).toMatchObject({
      daysLeft: 28,
      periodDays: 28,
      creditCents: 4900,
      payTodayCents: 25000,
    });
    // 14 of 28 is half: $24.50 flat.
    expect(over(...feb, "2027-02-15T00:00:00Z")).toMatchObject({
      daysLeft: 14,
      creditCents: 2450,
      payTodayCents: 27450,
    });
    expect(over(...feb, "2027-02-28T23:59:59Z")).toMatchObject({
      daysLeft: 1,
      // $49 / 28 = $1.75 flat.
      creditCents: 175,
    });
  });

  test("a period a clock change stretched by an hour is still its whole days", () => {
    // Stripe anchors on a moment, so a period is not always a multiple of
    // 24 hours; the count is rounded, and days left never exceed it.
    const quote = quoteUpgrade({
      from: "player",
      to: "player-pro",
      period: "monthly",
      periodStart: new Date("2027-04-01T00:00:00Z"),
      periodEnd: new Date("2027-05-01T01:00:00Z"),
      now: new Date("2027-04-01T00:05:00Z"),
      usedSeconds: 0,
    });
    expect(quote).toMatchObject({
      daysLeft: 30,
      periodDays: 30,
      creditCents: 4900,
    });
  });

  test("at and after the period's end: nothing, never negative", () => {
    for (const now of ["2027-05-01T00:00:00Z", "2027-06-15T00:00:00Z"]) {
      expect(monthly(now, 0)).toMatchObject({
        creditCents: 0,
        payTodayCents: 29900,
        daysLeft: 0,
      });
    }
  });

  test("nothing used: the days set the credit", () => {
    const quote = monthly("2027-04-21T00:00:00Z", 0);
    // 10 of 30 days left: $49 × 10 / 30 = $16.3333… → $16.33.
    expect([quote.creditBasis, quote.creditCents]).toEqual(["days", 1633]);
  });

  test("everything used: no credit, whatever the days say", () => {
    for (const used of [10 * H, 10 * H + 1, 40 * H]) {
      expect(monthly("2027-04-02T00:00:00Z", used)).toMatchObject({
        creditCents: 0,
        payTodayCents: 29900,
        creditBasis: "hours",
        hoursLeftSeconds: 0,
      });
    }
  });

  test("the credit is never above the old price, whatever the inputs", () => {
    // Before the period started, and a negative or unreadable usage figure.
    for (const [now, used] of [
      ["2027-03-01T00:00:00Z", 0],
      ["2027-04-01T00:00:00Z", -9 * H],
      ["2027-04-01T00:00:00Z", Number.NaN],
    ] as const) {
      const quote = monthly(now, used);
      expect(quote.creditCents).toBe(4900);
      expect(quote.payTodayCents).toBe(25000);
      expect(quote.hoursLeftSeconds).toBe(10 * H);
    }
  });

  test("rounding is half-up to the cent, and exact", () => {
    // 180 s of 10 h left is 24.5 cents of $49 → 25; 179 s is 24.36 → 24;
    // 181 s is 24.64 → 25; 1 s is 0.14 → 0.
    const start = "2027-04-01T00:00:00Z";
    expect(monthly(start, 10 * H - 180).creditCents).toBe(25);
    expect(monthly(start, 10 * H - 179).creditCents).toBe(24);
    expect(monthly(start, 10 * H - 181).creditCents).toBe(25);
    expect(monthly(start, 10 * H - 1).creditCents).toBe(0);
    // 540 s is 73.5 cents → 74.
    expect(monthly(start, 10 * H - 540).creditCents).toBe(74);
    // Time is whole days: 3 of 30 is exactly $4.90, and so is a second less.
    expect(monthly("2027-04-28T00:00:00Z", 0).creditCents).toBe(490);
    expect(monthly("2027-04-28T00:00:01Z", 0).creditCents).toBe(490);
    // 6 of 30 days of $49 is $9.80 flat.
    expect(monthly("2027-04-25T00:00:00Z", 0).creditCents).toBe(980);
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.describe.skip("a yearly plan: twelve monthly slices", () => {
    const YEAR = {
      periodStart: new Date("2027-01-10T00:00:00Z"),
      periodEnd: new Date("2028-01-10T00:00:00Z"),
    };
    const yearly = (now: string, usedSeconds: number) =>
      quoteUpgrade({
        from: "player",
        to: "player-pro",
        period: "yearly",
        ...YEAR,
        now: new Date(now),
        usedSeconds,
      });

    test("mid-year, the slice untouched: six of twelve slices left is half", () => {
      // July 10 opens the seventh slice: it and five more are unused.
      const quote = yearly("2027-07-10T00:00:00Z", 0);
      expect(quote).toMatchObject({
        oldPeriodPriceCents: 165000,
        newPeriodPriceCents: 330000,
        // 184 of 365 days left is 50.4%; the hours, 50%, are the smaller.
        creditBasis: "hours",
        creditCents: 82500,
        payTodayCents: 247500,
        daysLeft: 184,
        hoursLeftSeconds: 5 * H,
        periodHoursLeftSeconds: 6 * 5 * H,
        periodHoursSeconds: 12 * 5 * H,
        nextBillingDay: "2028-07-10",
      });
    });

    test("the current slice counts by what is left of it", () => {
      // 2 h used this month: five whole slices and 3 h, of sixty hours.
      const quote = yearly("2027-07-10T00:00:00Z", 2 * H);
      expect(quote.periodHoursLeftSeconds).toBe(5 * 5 * H + 3 * H);
      expect([quote.creditBasis, quote.creditCents]).toEqual(["hours", 77000]);
      expect(quote.hoursLeftSeconds).toBe(3 * H);
    });

    test("past slices are gone whether or not they were used", () => {
      // The day before: still the sixth slice, fully used. Six future ones.
      const quote = yearly("2027-07-09T00:00:00Z", 5 * H);
      expect(quote.periodHoursLeftSeconds).toBe(6 * 5 * H);
      expect(quote.creditCents).toBe(82500);
    });

    test("later in the slice the days become the smaller share", () => {
      // July 30: 164 of 365 days (44.9%) against six slices (50%).
      const quote = yearly("2027-07-30T00:00:00Z", 0);
      expect(quote.creditBasis).toBe("days");
      // $1,650 × 164 / 365 = $741.3698… → $741.37.
      expect(quote.creditCents).toBe(74137);
      expect(quote.payTodayCents).toBe(330000 - 74137);
    });

    test("the first second credits the whole year; the last, one day of 365", () => {
      expect(yearly("2027-01-10T00:00:00Z", 0)).toMatchObject({
        creditCents: 165000,
        payTodayCents: 165000,
        daysLeft: 365,
        periodDays: 365,
        periodHoursLeftSeconds: 12 * 5 * H,
      });
      // Five minutes in is still all 365 days.
      expect(yearly("2027-01-10T00:05:00Z", 0)).toMatchObject({
        creditCents: 165000,
        daysLeft: 365,
      });
      const last = yearly("2028-01-09T23:59:59Z", 0);
      // Days for time, slices for hours: 1 of 365 against 1 of 12.
      expect(last).toMatchObject({
        daysLeft: 1,
        periodDays: 365,
        creditBasis: "days",
        // $1,650 / 365 = $4.5205… → $4.52.
        creditCents: 452,
        periodHoursLeftSeconds: 5 * H,
      });
    });
  });

  test("only Player → Player Verified is an upgrade", () => {
    expect(isUpgrade("player", "player-pro")).toBe(true);
    for (const [from, to] of [
      ["player-pro", "player"],
      ["player", "player"],
      ["free", "player"],
      ["free", "player-pro"],
      ["player-pro", "player-pro"],
    ] as const) {
      expect(isUpgrade(from, to)).toBe(false);
    }
  });
});

/* ---------- Execution ---------- */

const USER = { id: "u1", email: "coach@example.com" };
const NOW = new Date("2027-04-16T00:00:00Z");
const subscriber = (over = {}) =>
  fakeUser({
    id: "u1",
    plan: "player",
    plan_period: "monthly",
    plan_status: "active",
    plan_period_start: "2027-04-01T00:00:00.000Z",
    plan_period_end: "2027-05-01T00:00:00.000Z",
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_1",
    ...over,
  });
/** 1h48m used inside April's window, and rows that must not be counted. */
const USAGE = [
  usage("u1", "2027-04-03T10:00:00Z", { actual_seconds: 3600 }),
  usage("u1", "2027-04-10T10:00:00Z", { reserved_seconds: 2880 }),
  usage("u1", "2027-03-28T10:00:00Z", { actual_seconds: 9000 }),
  usage("u1", "2027-04-05T10:00:00Z", { actual_seconds: 9000, released: true }),
  usage("u2", "2027-04-05T10:00:00Z", { actual_seconds: 9000 }),
  {
    ...usage("u1", "2027-04-05T10:00:00Z", { actual_seconds: 9000 }),
    account_type: "program",
  },
];
function usage(
  account: string,
  createdAt: string,
  over: Record<string, unknown>,
) {
  return {
    account_id: account,
    account_type: "individual",
    released: false,
    created_at: new Date(createdAt).toISOString(),
    reserved_seconds: null,
    actual_seconds: null,
    ...over,
  };
}

function setup(
  over: {
    now?: Date;
    sub?: Parameters<typeof fakeSubscription>[0];
    invoices?: ReturnType<typeof fakeInvoice>[];
  } = {},
) {
  let now = over.now ?? NOW;
  const db = fakeAdmin({ users: [subscriber()], usage: USAGE });
  const api = fakeStripe({
    subscriptions: [fakeSubscription(over.sub ?? {})],
    invoices: over.invoices,
    now: () => now,
  });
  const run = (
    extra: {
      expectedPayTodayCents?: number;
      expectedTotalCents?: number;
      expectedBeforeTaxCents?: number;
      target?: UpgradeRequest;
    } = {},
  ) =>
    executeUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now,
      ...extra,
    });
  return {
    db,
    api,
    run,
    at: (next: string) => {
      now = new Date(next);
    },
  };
}

/** What a preview asks Stripe, all of it reads. */
const PREVIEW_READS = [
  "subscriptions.retrieve",
  "invoices.createPreview",
  "customers.listBalanceTransactions",
  "customers.retrieve",
];
/** What the charge is checked against before anything is written. */
const CHARGE_READS = PREVIEW_READS.slice(1, 3);

test.describe("what a preview adds to the quote", () => {
  test("the tax of the same change, and the card on the subscription", async () => {
    const { db, api } = setup();
    Object.assign(api.subscriptions.get("sub_1")!, {
      default_payment_method: "pm_1",
    });
    api.preview.tax = 2475;
    const preview = await previewUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
    });
    expect(preview.ok && preview.value).toMatchObject({
      taxCents: 2475,
      // The quote and its tax, with nothing else on the account.
      totalCents: 29925,
      card: { brand: "visa", last4: "4242" },
      // The quote itself is untouched: it is what the charge is checked by.
      payTodayCents: 27450,
    });
    expect(api.argsOf("invoices.createPreview")).toEqual([
      {
        customer: "cus_1",
        subscription: "sub_1",
        subscription_details: {
          items: [{ id: "si_1", price: "price_pro_m" }],
          proration_behavior: "none",
          billing_cycle_anchor: "now",
        },
      },
      // Tried once more: without it there is no exact total to state.
      { timeout: 4000, maxNetworkRetries: 1 },
    ]);
  });

  test("a scheduled end is cleared in the preview, as it is in the change", async () => {
    const { db, api } = setup({ sub: { cancel_at: "2027-04-20T00:00:00Z" } });
    await previewUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
    });
    expect(api.argsOf("invoices.createPreview")?.[0]).toMatchObject({
      subscription_details: { cancel_at: "" },
    });
  });

  test("our own move at renewal survives a preview; the upgrade itself releases it", async () => {
    const ours = () => {
      const world = setup({ sub: { schedule: "sub_sched_1" } });
      const released: string[] = [];
      Object.assign(world.api.stripe, {
        subscriptionSchedules: {
          retrieve: async (id: string) => ({
            id,
            status: "active",
            metadata: { kind: "advantage_plan_change" },
            phases: [],
            current_phase: null,
          }),
          release: async (id: string) => {
            released.push(id);
            return {};
          },
        },
      });
      return { ...world, released };
    };
    // Looking at the price changes nothing.
    const looked = ours();
    const preview = await previewUpgrade({
      stripe: looked.api.stripe,
      admin: looked.db.admin,
      user: USER,
      now: NOW,
    });
    expect(preview.ok).toBe(true);
    expect(looked.released).toEqual([]);
    // Upgrading does.
    const bought = ours();
    expect((await bought.run()).ok).toBe(true);
    expect(bought.released).toEqual(["sub_sched_1"]);
  });

  test("neither is worth refusing the preview over", async () => {
    const { db, api } = setup();
    api.fail["invoices.createPreview"] = () => connectionLost();
    api.fail["customers.retrieve"] = () => connectionLost();
    const realError = console.error;
    console.error = () => {};
    const preview = await previewUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
    });
    console.error = realError;
    expect(preview.ok && preview.value).toMatchObject({
      payTodayCents: 27450,
      taxCents: null,
      totalCents: null,
      card: null,
    });
  });

  const read = async (
    world: ReturnType<typeof setup>,
    change: (api: ReturnType<typeof setup>["api"]) => void,
  ) => {
    change(world.api);
    const shown = await previewUpgrade({
      stripe: world.api.stripe,
      admin: world.db.admin,
      user: USER,
      now: NOW,
    });
    if (!shown.ok) throw new Error(shown.error.detail);
    const { taxCents, totalCents, beforeTaxCents, card, payTodayCents } =
      shown.value;
    return { taxCents, totalCents, beforeTaxCents, card, payTodayCents };
  };

  test("what is already on the account moves the total, never the quote", async () => {
    // A balance in their favour, and one they owe.
    expect(
      await read(setup(), (api) => {
        api.balance.push(balanceRow(-2000));
      }),
    ).toMatchObject({ payTodayCents: 27450, totalCents: 25450 });
    expect(
      await read(setup(), (api) => {
        api.balance.push(balanceRow(2500));
      }),
    ).toMatchObject({ payTodayCents: 27450, totalCents: 29950 });
    // More than the change costs: nothing is charged, and never less.
    expect(
      await read(setup(), (api) => {
        api.balance.push(balanceRow(-90000));
      }),
    ).toMatchObject({ totalCents: 0 });
    // The figures of the test-mode upgrade this was checked against: 10% off,
    // a $15 pending item, $1.20 of tax, a $20 balance.
    expect(
      await read(setup(), (api) => {
        api.balance.push(balanceRow(-2000));
        api.preview.otherCents = 1500 - 3150;
        api.preview.tax = 120;
      }),
    ).toMatchObject({
      payTodayCents: 27450,
      taxCents: 120,
      totalCents: 23920,
    });
  });

  test("a credit an earlier attempt orphaned is left out: the sweep takes it back", async () => {
    const credit = (over: Record<string, string> = {}) => ({
      kind: UPGRADE_CREDIT_KIND,
      attempt: "upg_old",
      subscription: "sub_1",
      ...over,
    });
    const total = async (
      rows: ReturnType<typeof balanceRow>[],
      sub: Parameters<typeof setup>[0] = {},
    ) =>
      (await read(setup(sub), (api) => void api.balance.push(...rows)))
        .totalCents;

    expect(await total([balanceRow(-2450, credit())])).toBe(27450);
    // Already taken back: nothing is left to leave out.
    expect(
      await total([
        balanceRow(-2450, credit()),
        balanceRow(2450, {
          kind: UPGRADE_REVERSAL_KIND,
          attempt: "upg_old",
          subscription: "sub_1",
        }),
      ]),
    ).toBe(27450);
    // Used by an upgrade, so what is left of it is the customer's.
    expect(await total([balanceRow(-2450, credit({ applied: "1" }))])).toBe(
      25000,
    );
    expect(
      await total([balanceRow(-2450, credit())], {
        sub: { metadata: { upgrade_attempt: "upg_old" } },
      }),
    ).toBe(25000);
    // Another subscription's is not the sweep's to take back.
    expect(
      await total([balanceRow(-2450, credit({ subscription: "sub_9" }))]),
    ).toBe(25000);
  });

  test("tax Stripe could not work out is no total", async () => {
    const taxed = () => setup({ sub: { automaticTax: true } });
    expect(
      await read(taxed(), (api) => {
        api.preview.tax = 2475;
      }),
    ).toMatchObject({ taxCents: 2475, totalCents: 29925 });
    for (const status of ["requires_location_inputs", "failed"]) {
      expect(
        await read(taxed(), (api) => {
          api.preview.taxStatus = status;
        }),
        status,
      ).toMatchObject({
        taxCents: null,
        totalCents: null,
        beforeTaxCents: 27450,
      });
    }
    // What is on the account still moves the charge before tax.
    expect(
      await read(taxed(), (api) => {
        api.preview.taxStatus = "failed";
        api.balance.push(balanceRow(2500));
      }),
    ).toMatchObject({ totalCents: null, beforeTaxCents: 29950 });
    // Asked for on the subscription and missing from the preview.
    expect(
      await read(taxed(), (api) => {
        api.preview.over = { automatic_tax: { enabled: false, status: null } };
      }),
    ).toMatchObject({ taxCents: null, totalCents: null });
  });

  test("a preview that does not add up is no total", async () => {
    for (const over of [
      { amount_due: 0 },
      { starting_balance: undefined },
      { total: 29000, amount_due: 29000 },
    ]) {
      expect(
        await read(setup(), (api) => {
          api.preview.over = over;
        }),
      ).toMatchObject({
        taxCents: null,
        totalCents: null,
        beforeTaxCents: null,
      });
    }
    // Nor without the rows that tell an orphaned credit from a balance.
    expect(
      await read(setup(), (api) => {
        api.fail["customers.listBalanceTransactions"] = () => connectionLost();
      }),
    ).toMatchObject({ taxCents: null, totalCents: null });
  });

  test("a source on the subscription outranks the customer's card, so no card is named", async () => {
    const card = async (fields: Record<string, string>) => {
      const world = setup();
      (
        world.api.stripe.customers as unknown as {
          retrieve: () => Promise<unknown>;
        }
      ).retrieve = async () => ({
        id: "cus_1",
        invoice_settings: { default_payment_method: "pm_default" },
      });
      return (
        await read(world, (api) => {
          Object.assign(api.subscriptions.get("sub_1")!, fields);
        })
      ).card;
    };
    const visa = { brand: "visa", last4: "4242" };
    expect(await card({})).toEqual(visa);
    expect(await card({ default_source: "card_1" })).toBeNull();
    // The subscription's own payment method outranks its source.
    expect(
      await card({ default_source: "card_1", default_payment_method: "pm_1" }),
    ).toEqual(visa);
  });
});

/** A row of the customer's balance; older than any attempt still running. */
function balanceRow(amount: number, metadata: Record<string, string> = {}) {
  return {
    id: `cbtxn_seed_${amount}`,
    amount,
    created: Math.floor(Date.parse("2027-04-02T00:00:00Z") / 1000),
    metadata,
  };
}

test.describe("the total is checked before anything is written", () => {
  const refusal = (result: Awaited<ReturnType<typeof executeUpgrade>>) =>
    result.ok ? null : [result.error.code, result.error.detail];
  const untouched = (world: ReturnType<typeof setup>, before: number) => {
    expect(world.api.balance).toHaveLength(before);
    expect(world.api.names()).not.toContain("subscriptions.update");
    expect(world.db.writes).toEqual([]);
  };
  const shown = { expectedPayTodayCents: 27450, expectedTotalCents: 29925 };

  test("the same total: charged", async () => {
    const world = setup();
    world.api.preview.tax = 2475;
    expect((await world.run(shown)).ok).toBe(true);
  });

  test("the tax moved", async () => {
    const world = setup();
    world.api.preview.tax = 2600;
    expect(refusal(await world.run(shown))).toEqual([
      "quote_changed",
      "stale_total",
    ]);
    untouched(world, 0);
  });

  test("a balance, a discount or a pending item appeared", async () => {
    const balance = setup();
    balance.api.preview.tax = 2475;
    balance.api.balance.push(balanceRow(2500));
    expect(refusal(await balance.run(shown))).toEqual([
      "quote_changed",
      "stale_total",
    ]);
    untouched(balance, 1);

    const pending = setup();
    Object.assign(pending.api.preview, { tax: 2475, otherCents: 1500 });
    expect(refusal(await pending.run(shown))?.[0]).toBe("quote_changed");
    untouched(pending, 0);
  });

  test("an exact total that cannot be checked is not charged", async () => {
    const world = setup();
    world.api.fail["invoices.createPreview"] = () => connectionLost();
    expect(refusal(await world.run(shown))).toEqual([
      "checkout_unavailable",
      "total_unverified",
    ]);
    untouched(world, 0);
  });

  test("shown as plus tax: tax may be added, anything more is asked again", async () => {
    const taxed = setup();
    taxed.api.preview.tax = 2475;
    expect((await taxed.run({ expectedPayTodayCents: 27450 })).ok).toBe(true);

    const owed = setup();
    owed.api.balance.push(balanceRow(2500));
    expect(refusal(await owed.run({ expectedPayTodayCents: 27450 }))).toEqual([
      "quote_changed",
      "more_than_quote",
    ]);
    untouched(owed, 1);
  });

  test("shown as plus tax and the preview cannot be read at all: not charged", async () => {
    for (const call of [
      "invoices.createPreview",
      "customers.listBalanceTransactions",
    ]) {
      const world = setup();
      world.api.fail[call] = () => connectionLost();
      for (const over of [
        { expectedPayTodayCents: 27450 },
        { expectedPayTodayCents: 27450, expectedBeforeTaxCents: 27450 },
      ]) {
        expect(refusal(await world.run(over)), call).toEqual([
          "checkout_unavailable",
          "total_unverified",
        ]);
      }
      untouched(world, 0);
    }
  });

  test("only the tax unknown: the charge before it is held to what was shown", async () => {
    const world = (rows: ReturnType<typeof balanceRow>[] = []) => {
      const made = setup({ sub: { automaticTax: true } });
      made.api.preview.taxStatus = "failed";
      made.api.balance.push(...rows);
      return made;
    };
    const plusTax = {
      expectedPayTodayCents: 27450,
      expectedBeforeTaxCents: 27450,
    };
    expect((await world().run(plusTax)).ok).toBe(true);
    // The dialog could read nothing: the quote is what it showed.
    expect((await world().run({ expectedPayTodayCents: 27450 })).ok).toBe(true);

    const owed = world([balanceRow(2500)]);
    expect(refusal(await owed.run({ expectedPayTodayCents: 27450 }))).toEqual([
      "quote_changed",
      "more_than_quote",
    ]);
    expect(refusal(await owed.run(plusTax))).toEqual([
      "quote_changed",
      "stale_before_tax",
    ]);
    untouched(owed, 1);
    // Shown with the balance in it, it is what is charged: no loop.
    expect(
      (await owed.run({ ...plusTax, expectedBeforeTaxCents: 29950 })).ok,
    ).toBe(true);

    // An orphaned credit is not theirs to spend, and an exact total that was
    // shown cannot be checked without the tax.
    const orphan = world([
      balanceRow(-2450, {
        kind: UPGRADE_CREDIT_KIND,
        attempt: "upg_old",
        subscription: "sub_1",
      }),
    ]);
    expect((await orphan.run(plusTax)).ok).toBe(true);
    const exact = world();
    expect(refusal(await exact.run(shown))).toEqual([
      "checkout_unavailable",
      "total_unverified",
    ]);
    untouched(exact, 0);
  });

  test("an orphaned credit on the balance: the quote's total, and the sweep", async () => {
    const world = setup();
    world.api.preview.tax = 2475;
    world.api.balance.push(
      balanceRow(-2450, {
        kind: UPGRADE_CREDIT_KIND,
        attempt: "upg_old",
        subscription: "sub_1",
      }),
    );
    expect((await world.run(shown)).ok).toBe(true);
    // The orphan and its reversal, then this upgrade's own credit.
    expect(world.api.balance.map((t) => t.amount)).toEqual([
      -2450, 2450, -2450,
    ]);
  });

  test("the second of two clicks is not read as a changed total", async () => {
    const world = setup();
    world.api.preview.tax = 2475;
    const [first, second] = await Promise.all([
      world.run(shown),
      world.run(shown),
    ]);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(world.api.netBalance()).toBe(-2450);
  });
});

test.describe("making the upgrade", () => {
  test("the preview is the worked example, from the ledger's own rows", async () => {
    const { db, api } = setup();
    const preview = await previewUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
    });
    expect(preview.ok && preview.value).toMatchObject({
      from: "player",
      to: "player-pro",
      period: "monthly",
      payTodayCents: 27450,
      creditCents: 2450,
      creditBasis: "days",
      daysLeft: 15,
      hoursLeftSeconds: 8 * H + 12 * 60,
      newPeriodPriceCents: 29900,
      nextBillingDay: "2027-05-16",
    });
    expect(preview.ok && preview.value).toMatchObject({
      startsOn: "2027-04-16",
      taxCents: 0,
      // No card on the subscription, and the customer's default has none.
      card: null,
    });
    // A preview reads; it writes nothing anywhere.
    expect(api.names()).toEqual(PREVIEW_READS);
    expect(db.writes).toEqual([]);
  });

  test("a subscriber on a retired price with no lookup key can still upgrade", async () => {
    // Player's price was changed the Stripe way: the key moved to a new
    // Price and this subscriber stayed on the old one.
    const { api, run } = setup({
      sub: {
        price: "price_player_m_2026",
        product: "advantage_player",
        recurring: MONTH,
        lookupKey: null,
      },
    });
    const result = await run({ expectedPayTodayCents: 27450 });
    expect(result.ok && result.value).toMatchObject({
      plan: "player-pro",
      period: "monthly",
    });
    expect(api.argsOf("subscriptions.update")?.[1]).toMatchObject({
      items: [{ id: "si_1", price: "price_pro_m" }],
    });
  });

  test("the order: read, sweep, credit, update, then record", async () => {
    const { db, api, run } = setup();
    const result = await run({ expectedPayTodayCents: 27450 });

    expect(result).toEqual({
      ok: true,
      value: {
        plan: "player-pro",
        period: "monthly",
        payTodayCents: 27450,
        creditCents: 2450,
        nextBillingDay: "2027-05-16",
      },
    });
    expect(api.names()).toEqual([
      "subscriptions.retrieve",
      ...CHARGE_READS,
      "customers.listBalanceTransactions",
      "customers.createBalanceTransaction",
      "subscriptions.update",
      "customers.updateBalanceTransaction",
      // The sync: what it writes, and whether that is still what Stripe holds.
      "subscriptions.retrieve",
      "subscriptions.retrieve",
    ]);

    const attempt = upgradeAttemptId(fakeSubscription({}), NOW);
    expect(api.argsOf("customers.createBalanceTransaction")).toEqual([
      "cus_1",
      expect.objectContaining({
        amount: -2450,
        currency: "usd",
        metadata: {
          kind: UPGRADE_CREDIT_KIND,
          attempt,
          subscription: "sub_1",
          basis: "days",
        },
      }),
      { idempotencyKey: `${attempt}:credit` },
    ]);
    expect(api.argsOf("subscriptions.update")).toEqual([
      "sub_1",
      {
        items: [{ id: "si_1", price: "price_pro_m" }],
        proration_behavior: "none",
        billing_cycle_anchor: "now",
        payment_behavior: "error_if_incomplete",
        // What Stripe's portal prints beside the price: the plan it is now.
        description: "Advantage Player Verified, monthly",
        metadata: { upgrade_attempt: attempt },
      },
      { idempotencyKey: `${attempt}:update` },
    ]);

    // The new period starts now, which is what hands out the fresh hours.
    expect(db.user("u1")).toMatchObject({
      plan: "player-pro",
      plan_period: "monthly",
      plan_status: "active",
      plan_period_start: "2027-04-16T00:00:00.000Z",
      plan_period_end: "2027-05-16T00:00:00.000Z",
    });
    expect(api.balance[0].metadata.applied).toBe("1");
  });

  test("a scheduled cancellation is cleared in the same call: the dialog promises a renewal", async () => {
    for (const [sub, sent] of [
      // At period end also fills `cancel_at`, and Stripe takes only one.
      [
        { cancel_at_period_end: true, cancel_at: "2027-05-01T00:00:00Z" },
        { cancel_at_period_end: false },
      ],
      [{ cancel_at: "2027-04-25T00:00:00Z" }, { cancel_at: "" }],
      [{}, {}],
    ] as const) {
      for (const target of [undefined, { period: "yearly" } as const]) {
        const { api, run } = setup({ sub });
        expect((await run({ target })).ok).toBe(true);
        const params = api.argsOf("subscriptions.update")?.[1] as Record<
          string,
          unknown
        >;
        const { cancel_at_period_end, cancel_at } = params;
        expect(
          JSON.parse(JSON.stringify({ cancel_at_period_end, cancel_at })),
        ).toEqual(sent);
      }
    }
  });

  test("a declined card: nothing changes and the credit is taken back", async () => {
    const { db, api, run } = setup();
    api.fail["subscriptions.update"] = () => cardDeclined();

    const result = await run();
    expect(result.ok ? null : [result.error.code, result.error.status]).toEqual(
      ["payment_failed", 402],
    );
    expect(api.names()).toEqual([
      "subscriptions.retrieve",
      "customers.listBalanceTransactions",
      "customers.createBalanceTransaction",
      "subscriptions.update",
      "subscriptions.retrieve",
      "customers.createBalanceTransaction",
    ]);
    expect(api.balance.map((t) => [t.amount, t.metadata.kind])).toEqual([
      [-2450, UPGRADE_CREDIT_KIND],
      [2450, UPGRADE_REVERSAL_KIND],
    ]);
    expect(api.netBalance()).toBe(0);
    expect(db.user("u1")?.plan).toBe("player");
    expect(db.writes).toEqual([]);
  });

  test("a retry in the minute it was declined is told to wait, and adds nothing", async () => {
    const { api, run, at } = setup();
    api.fail["subscriptions.update"] = () => cardDeclined();
    await run();
    api.fail["subscriptions.update"] = undefined;

    const again = await run();
    expect(again.ok ? null : again.error.detail).toBe("attempt_spent");
    expect(
      api.names().filter((n) => n === "subscriptions.update"),
    ).toHaveLength(1);
    expect(api.netBalance()).toBe(0);

    // The next minute is a new attempt, with its own credit.
    at("2027-04-16T00:01:00Z");
    expect((await run()).ok).toBe(true);
    expect(api.netBalance()).toBe(-2450);
  });

  test("a lost response: the subscription says it happened, so it did", async () => {
    const { db, api, run } = setup();
    api.fail["subscriptions.update"] = (id, params) => {
      api.applyUpdate(id as string, params as never);
      return connectionLost();
    };

    const result = await run();
    expect(result.ok).toBe(true);
    // No reversal: the credit was consumed by the upgrade that did happen.
    expect(api.balance.map((t) => t.amount)).toEqual([-2450]);
    expect(db.user("u1")?.plan).toBe("player-pro");
  });

  test("an unknown outcome is left alone, and the next attempt settles it", async () => {
    const { db, api, run, at } = setup();
    api.fail["subscriptions.update"] = () => connectionLost();
    let reads = 0;
    api.fail["subscriptions.retrieve"] = () =>
      (reads += 1) === 2 ? connectionLost() : null;

    const result = await run();
    expect(result.ok ? null : result.error.detail).toBe("outcome_unknown");
    // Not reversed: nobody knows yet whether the upgrade went through.
    expect(api.balance.map((t) => t.amount)).toEqual([-2450]);

    api.fail["subscriptions.update"] = undefined;
    api.fail["subscriptions.retrieve"] = undefined;

    // Too soon, it could still be running: refused rather than raced.
    at("2027-04-16T00:05:00Z");
    const soon = await run();
    expect(soon.ok ? null : [soon.error.code, soon.error.detail]).toEqual([
      "upgrade_in_progress",
      "unsettled_credit",
    ]);
    expect(api.balance).toHaveLength(1);

    // Later: the subscription does not name that attempt, so its credit is
    // an orphan. It is reversed, and the upgrade then runs with a fresh one.
    at("2027-04-16T00:11:00Z");
    expect((await run()).ok).toBe(true);
    expect(api.balance.map((t) => [t.amount, t.metadata.kind])).toEqual([
      [-2450, UPGRADE_CREDIT_KIND],
      [2450, UPGRADE_REVERSAL_KIND],
      // Eleven minutes on it is still 15 of 30 days: the same $24.50.
      [-2450, UPGRADE_CREDIT_KIND],
    ]);
    expect(api.netBalance()).toBe(-2450);
    expect(db.user("u1")?.plan).toBe("player-pro");
  });

  test("a credit the subscription names was used: it is never reversed", async () => {
    // Upgraded once, back on Player since (a renewal-time downgrade), and the
    // "applied" label never got written. The subscription still names it.
    const { api, run } = setup({
      sub: { metadata: { upgrade_attempt: "upg_old" } },
    });
    api.balance.push({
      id: "cbtxn_old",
      amount: -4000,
      created: Math.floor(Date.parse("2027-01-05T00:00:00Z") / 1000),
      metadata: {
        kind: UPGRADE_CREDIT_KIND,
        attempt: "upg_old",
        subscription: "sub_1",
      },
    });

    expect((await run()).ok).toBe(true);
    expect(
      api.balance.find((t) => t.id === "cbtxn_old")?.metadata.applied,
    ).toBe("1");
    expect(
      api.balance.filter((t) => t.metadata.kind === UPGRADE_REVERSAL_KIND),
    ).toEqual([]);
  });

  test("another subscription's credit is not this one's to judge", async () => {
    const { api, run } = setup();
    api.balance.push({
      id: "cbtxn_other",
      amount: -4000,
      created: Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000),
      metadata: {
        kind: UPGRADE_CREDIT_KIND,
        attempt: "upg_other",
        subscription: "sub_0",
      },
    });
    expect((await run()).ok).toBe(true);
    expect(api.balance.map((t) => t.amount)).toEqual([-4000, -2450]);
  });

  test("the credit cannot be created: nothing else is attempted", async () => {
    const { db, api, run } = setup();
    api.fail["customers.createBalanceTransaction"] = () => connectionLost();

    const result = await run();
    expect(result.ok ? null : result.error.detail).toBe("credit_failed");
    expect(api.names()).not.toContain("subscriptions.update");
    expect(api.balance).toEqual([]);
    expect(db.user("u1")?.plan).toBe("player");
  });

  test("a twin request in flight: left to the twin, nothing reversed", async () => {
    const { api, run } = setup();
    api.fail["subscriptions.update"] = () => idempotencyInUse();

    const result = await run();
    expect(result.ok ? null : result.error.code).toBe("upgrade_in_progress");
    expect(api.balance.map((t) => t.amount)).toEqual([-2450]);
    expect(api.names().at(-1)).toBe("subscriptions.update");
  });

  test("two clicks in the same minute share one credit", async () => {
    const { api, run } = setup();
    const [first, second] = await Promise.all([run(), run()]);
    // Both report the upgrade; Stripe saw one credit (the idempotency key).
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(api.balance.map((t) => t.amount)).toEqual([-2450]);
    const keys = api.calls
      .filter((entry) => entry.name === "subscriptions.update")
      .map(
        (entry) => (entry.args[2] as { idempotencyKey: string }).idempotencyKey,
      );
    expect(new Set(keys).size).toBe(1);
  });

  test("everything used: no credit is created, the upgrade still happens", async () => {
    const { db, api } = setup();
    db.tables.processing_usage.push(
      usage("u1", "2027-04-12T00:00:00Z", { actual_seconds: 10 * H }),
    );
    const result = await executeUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
    });
    expect(result.ok && result.value).toMatchObject({
      creditCents: 0,
      payTodayCents: 29900,
    });
    expect(api.names()).not.toContain("customers.createBalanceTransaction");
    expect(api.names()).toContain("subscriptions.update");
  });

  test("a quote that moved since the dialog showed it is not charged", async () => {
    const { db, api, run } = setup();
    const result = await run({ expectedPayTodayCents: 27449 });
    expect(result.ok ? null : [result.error.code, result.error.status]).toEqual(
      ["quote_changed", 409],
    );
    expect(api.names()).toEqual(["subscriptions.retrieve"]);
    expect(db.writes).toEqual([]);
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.skip("a yearly Player upgrades to yearly Player Verified", async () => {
    const { db, api, run } = setup({
      now: new Date("2027-07-10T00:00:00Z"),
      sub: {
        price: "price_player_y",
        start: "2027-01-10T00:00:00Z",
        end: "2028-01-10T00:00:00Z",
      },
    });
    const result = await run();
    expect(result.ok && result.value).toMatchObject({
      period: "yearly",
      creditCents: 82500,
      payTodayCents: 242450,
      nextBillingDay: "2028-07-10",
    });
    expect(api.argsOf("subscriptions.update")?.[1]).toMatchObject({
      items: [{ id: "si_1", price: "price_pro_y" }],
      description: "Advantage Player Verified, yearly",
    });
    expect(db.user("u1")).toMatchObject({
      plan: "player-pro",
      plan_period: "yearly",
      plan_period_end: "2028-07-10T00:00:00.000Z",
    });
  });
});

/**
 * Pay yearly: the same plan, monthly → yearly, charged today by the same rule
 * and the same machinery as the upgrade. Only the target price, the attempt
 * id and a few words differ.
 */
test.describe("pay yearly: the quote", () => {
  const toYearly = (
    now: string,
    usedSeconds: number,
    over: Partial<Parameters<typeof quoteUpgrade>[0]> = {},
  ) =>
    quoteUpgrade({
      from: "player",
      to: "player",
      period: "monthly",
      toPeriod: "yearly",
      ...APRIL,
      now: new Date(now),
      usedSeconds,
      ...over,
    });

  test("monthly Player mid-month: $24.50 credit for 15 days, pays $465.50", () => {
    const quote = toYearly("2027-04-16T00:00:00Z", 10 * H - (6 * H + 24 * 60));
    expect(quote).toMatchObject({
      creditCents: 2450,
      payTodayCents: 46550,
      creditBasis: "days",
      daysLeft: 15,
      daysCreditCents: 2450,
      hoursCreditCents: 3136,
      hoursLeftSeconds: 6 * H + 24 * 60,
      // The month being left, and the year being bought.
      oldPeriodPriceCents: 4900,
      newPeriodPriceCents: 49000,
      // The year's first renewal, not next month.
      nextBillingDay: "2028-04-16",
      // The hours share is of ONE month's hours: the plan is still monthly.
      periodHoursSeconds: 10 * H,
      periodHoursLeftSeconds: 6 * H + 24 * 60,
    });
  });

  test("the hours set it when they are the smaller share", () => {
    expect(toYearly("2027-04-16T00:00:00Z", 10 * H - 23 * 60)).toMatchObject({
      creditCents: 188,
      payTodayCents: 48812,
      creditBasis: "hours",
    });
  });

  test("a discounted first month: the credit is a share of the $34.30 paid", () => {
    expect(
      toYearly("2027-04-16T00:00:00Z", 0, { paidForPeriodCents: 3430 }),
    ).toMatchObject({
      creditCents: 1715,
      payTodayCents: 47285,
      creditBaseCents: 3430,
      oldPeriodPriceCents: 4900,
    });
  });

  test("nothing left: the full yearly price, and never a negative credit", () => {
    // The month's hours all used.
    expect(toYearly("2027-04-16T00:00:00Z", 10 * H)).toMatchObject({
      creditCents: 0,
      payTodayCents: 49000,
    });
    // The month's last instant, and after it.
    for (const now of ["2027-05-01T00:00:00Z", "2027-05-09T00:00:00Z"]) {
      expect(toYearly(now, 0)).toMatchObject({
        creditCents: 0,
        payTodayCents: 49000,
      });
    }
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.skip("Player Verified pays its own year, less its own month", () => {
    expect(
      toYearly("2027-04-16T00:00:00Z", 0, {
        from: "player-pro",
        to: "player-pro",
      }),
    ).toMatchObject({
      creditCents: 4900,
      payTodayCents: 34900,
      newPeriodPriceCents: 329900,
    });
  });

  test("exactly two changes are charged today", () => {
    const at = (
      plan: "player" | "player-pro" | "free",
      period: "monthly" | "yearly",
    ) => ({
      plan,
      period,
    });
    // A bigger plan on the same period.
    expect(
      upgradeKind(at("player", "monthly"), at("player-pro", "monthly")),
    ).toBe("plan");
    // Player Verified is monthly only: no yearly target exists.
    expect(
      upgradeKind(at("player", "yearly"), at("player-pro", "yearly")),
    ).toBeNull();
    // The same plan, monthly → yearly.
    expect(upgradeKind(at("player", "monthly"), at("player", "yearly"))).toBe(
      "period",
    );
    expect(
      upgradeKind(at("player-pro", "monthly"), at("player-pro", "yearly")),
    ).toBeNull();
    for (const [from, to] of [
      // Both at once.
      [at("player", "monthly"), at("player-pro", "yearly")],
      // Down, back to monthly, or nowhere.
      [at("player-pro", "monthly"), at("player", "monthly")],
      [at("player", "yearly"), at("player", "monthly")],
      [at("player-pro", "yearly"), at("player", "monthly")],
      [at("player", "monthly"), at("player", "monthly")],
      [at("player", "yearly"), at("player", "yearly")],
      // Free has no subscription to change.
      [at("free", "monthly"), at("free", "yearly")],
      [at("free", "monthly"), at("player", "monthly")],
    ] as const) {
      expect(upgradeKind(from, to)).toBeNull();
    }
  });
});

test.describe("pay yearly: making the switch", () => {
  const YEARLY = { target: { period: "yearly" } } as const;

  test("the preview prices the year, and writes nothing", async () => {
    const { db, api } = setup();
    const preview = await previewUpgrade({
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
      ...YEARLY,
    });
    expect(preview.ok && preview.value).toMatchObject({
      kind: "period",
      from: "player",
      to: "player",
      fromPeriod: "monthly",
      period: "yearly",
      payTodayCents: 46550,
      creditCents: 2450,
      creditBasis: "days",
      daysLeft: 15,
      newPeriodPriceCents: 49000,
      nextBillingDay: "2028-04-16",
    });
    expect(api.names()).toEqual(PREVIEW_READS);
    expect(db.writes).toEqual([]);
  });

  test("the same order as the upgrade: read, sweep, credit, update, record", async () => {
    const { db, api, run } = setup();
    const result = await run({ expectedPayTodayCents: 46550, ...YEARLY });

    expect(result).toEqual({
      ok: true,
      value: {
        plan: "player",
        period: "yearly",
        payTodayCents: 46550,
        creditCents: 2450,
        nextBillingDay: "2028-04-16",
      },
    });
    expect(api.names()).toEqual([
      "subscriptions.retrieve",
      ...CHARGE_READS,
      "customers.listBalanceTransactions",
      "customers.createBalanceTransaction",
      "subscriptions.update",
      "customers.updateBalanceTransaction",
      // The sync: what it writes, and whether that is still what Stripe holds.
      "subscriptions.retrieve",
      "subscriptions.retrieve",
    ]);

    // The attempt names the change: never the plan upgrade's key.
    const attempt = upgradeAttemptId(fakeSubscription({}), NOW, "period");
    expect(attempt).toBe(
      `${upgradeAttemptId(fakeSubscription({}), NOW)}_yearly`,
    );
    expect(api.argsOf("customers.createBalanceTransaction")).toEqual([
      "cus_1",
      expect.objectContaining({
        amount: -2450,
        currency: "usd",
        description: "Unused Player month, credited on the switch to yearly",
        metadata: {
          kind: UPGRADE_CREDIT_KIND,
          attempt,
          subscription: "sub_1",
          basis: "days",
        },
      }),
      { idempotencyKey: `${attempt}:credit` },
    ]);
    // The same plan's yearly price; everything else exactly the upgrade's.
    expect(api.argsOf("subscriptions.update")).toEqual([
      "sub_1",
      {
        items: [{ id: "si_1", price: "price_player_y" }],
        proration_behavior: "none",
        billing_cycle_anchor: "now",
        payment_behavior: "error_if_incomplete",
        // Not "Advantage Player, monthly", which checkout set and the portal
        // would go on printing beside the yearly price.
        description: "Advantage Player, yearly",
        metadata: { upgrade_attempt: attempt },
      },
      { idempotencyKey: `${attempt}:update` },
    ]);

    // Still Player; the year starts now, and so does a fresh month of hours.
    expect(db.user("u1")).toMatchObject({
      plan: "player",
      plan_period: "yearly",
      plan_status: "active",
      plan_period_start: "2027-04-16T00:00:00.000Z",
      plan_period_end: "2028-04-16T00:00:00.000Z",
    });
    expect(api.balance[0].metadata.applied).toBe("1");
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.skip("Player Verified switches to its own yearly price", async () => {
    const { db, api, run } = setup({ sub: { price: "price_pro_m" } });
    const result = await run(YEARLY);
    expect(result.ok && result.value).toMatchObject({
      plan: "player-pro",
      period: "yearly",
    });
    expect(api.argsOf("subscriptions.update")?.[1]).toMatchObject({
      items: [{ id: "si_1", price: "price_pro_y" }],
      description: "Advantage Player Verified, yearly",
    });
    expect(db.user("u1")).toMatchObject({
      plan: "player-pro",
      plan_period: "yearly",
    });
  });

  test("a declined card: nothing changes and the credit is taken back", async () => {
    const { db, api, run } = setup();
    api.fail["subscriptions.update"] = () => cardDeclined();

    const result = await run(YEARLY);
    expect(result.ok ? null : [result.error.code, result.error.status]).toEqual(
      ["payment_failed", 402],
    );
    expect(api.balance.map((t) => [t.amount, t.metadata.kind])).toEqual([
      [-2450, UPGRADE_CREDIT_KIND],
      [2450, UPGRADE_REVERSAL_KIND],
    ]);
    expect(api.netBalance()).toBe(0);
    expect(db.user("u1")).toMatchObject({
      plan: "player",
      plan_period: "monthly",
    });
    expect(db.writes).toEqual([]);
  });

  test("a retry in the minute it was declined is told to wait", async () => {
    const { api, run, at } = setup();
    api.fail["subscriptions.update"] = () => cardDeclined();
    await run(YEARLY);
    api.fail["subscriptions.update"] = undefined;

    const again = await run(YEARLY);
    expect(again.ok ? null : again.error.detail).toBe("attempt_spent");
    expect(
      api.names().filter((n) => n === "subscriptions.update"),
    ).toHaveLength(1);

    at("2027-04-16T00:01:00Z");
    expect((await run(YEARLY)).ok).toBe(true);
    expect(api.netBalance()).toBe(-2450);
  });

  test("a lost response: the subscription says it happened, so it did", async () => {
    const { db, api, run } = setup();
    api.fail["subscriptions.update"] = (id, params) => {
      api.applyUpdate(id as string, params as never);
      return connectionLost();
    };
    expect((await run(YEARLY)).ok).toBe(true);
    expect(api.balance.map((t) => t.amount)).toEqual([-2450]);
    expect(db.user("u1")?.plan_period).toBe("yearly");
  });

  test("an upgrade and a switch asked in one minute never share a key", async () => {
    const { api, run } = setup();
    // The upgrade's card fails and its credit is reversed…
    api.fail["subscriptions.update"] = () => cardDeclined();
    await run();
    api.fail["subscriptions.update"] = undefined;
    // …and the switch to yearly, in the same minute, is its own attempt.
    const switched = await run(YEARLY);
    expect(switched.ok && switched.value).toMatchObject({
      plan: "player",
      period: "yearly",
    });
    const attempts = api.balance.map((t) => [t.amount, t.metadata.attempt]);
    const plan = upgradeAttemptId(fakeSubscription({}), NOW);
    expect(attempts).toEqual([
      [-2450, plan],
      [2450, plan],
      [-2450, `${plan}_yearly`],
    ]);
  });

  test("a quote that moved since the dialog showed it is not charged", async () => {
    const { db, api, run } = setup();
    const result = await run({ expectedPayTodayCents: 46549, ...YEARLY });
    expect(result.ok ? null : result.error.code).toBe("quote_changed");
    expect(api.names()).toEqual(["subscriptions.retrieve"]);
    expect(db.writes).toEqual([]);
  });
});

test.describe("what the routes accept as a target", () => {
  test("nothing asked is today's Upgrade button", () => {
    expect(readUpgradeRequest({})).toBeUndefined();
    expect(readUpgradeRequest({ payTodayCents: 27450 })).toBeUndefined();
  });

  test("a period, a plan, both, or the same inside `target`", () => {
    expect(readUpgradeRequest({ period: "yearly" })).toEqual({
      period: "yearly",
    });
    expect(readUpgradeRequest({ plan: "player-pro" })).toEqual({
      plan: "player-pro",
    });
    expect(
      readUpgradeRequest({ target: { plan: "player", period: "yearly" } }),
    ).toEqual({ plan: "player", period: "yearly" });
  });

  test("anything that is not a plan or a period is refused, not guessed", () => {
    for (const body of [
      { period: "weekly" },
      { period: 12 },
      { plan: "free" },
      { plan: "elite" },
      { target: "yearly" },
      { target: null },
      { target: { period: "lifetime" } },
    ]) {
      expect(readUpgradeRequest(body)).toBeNull();
    }
  });
});

/**
 * The credit is a share of what the customer PAID for the current period
 * (the period's invoice, after discounts, before tax), never of list price:
 * a discounted first month ($34.30 of a $49 list price) upgraded mid-month
 * must not be credited from the $49 it did not cost.
 */
test.describe("the credit comes from what was paid", () => {
  const SUB = { latest_invoice: "in_1" };
  const preview = (world: ReturnType<typeof setup>) =>
    previewUpgrade({
      stripe: world.api.stripe,
      admin: world.db.admin,
      user: USER,
      now: NOW,
    });

  test("a discounted first month: the preview and the charge are both $17.15 / $281.85", async () => {
    // $34.30 after the coupon, plus tax that is no part of the basis.
    const world = setup({
      sub: SUB,
      invoices: [fakeInvoice({ paid: 3430, tax: 866 })],
    });

    const shown = await preview(world);
    expect(shown.ok && shown.value).toMatchObject({
      creditCents: 1715,
      payTodayCents: 28185,
      creditBasis: "days",
      daysCreditCents: 1715,
      hoursCreditCents: 2813,
      creditBaseCents: 3430,
      oldPeriodPriceCents: 4900,
    });
    expect(world.api.names()).toEqual([
      "subscriptions.retrieve",
      "invoices.retrieve",
      ...PREVIEW_READS.slice(1),
    ]);
    expect(world.api.argsOf("invoices.retrieve")?.[0]).toBe("in_1");

    // The dialog sends back what it showed; the charge is that number.
    const done = await world.run({ expectedPayTodayCents: 28185 });
    expect(done).toMatchObject({
      ok: true,
      value: { payTodayCents: 28185, creditCents: 1715 },
    });
    expect(world.api.balance.map((t) => t.amount)).toEqual([-1715]);

    // What list price would have charged is refused as a moved quote.
    const other = setup({
      sub: SUB,
      invoices: [fakeInvoice({ paid: 3430 })],
    });
    const stale = await other.run({ expectedPayTodayCents: 27450 });
    expect(stale.ok ? null : stale.error.code).toBe("quote_changed");
    expect(other.api.balance).toEqual([]);
  });

  test("a full-price month is the plan's worked example, read from its invoice", async () => {
    const world = setup({
      sub: SUB,
      invoices: [fakeInvoice({ paid: 4900, tax: 1238 })],
    });
    const shown = await preview(world);
    expect(shown.ok && shown.value).toMatchObject({
      creditCents: 2450,
      payTodayCents: 27450,
      creditBaseCents: 4900,
    });
  });

  test("an invoice above list price never credits more than list", async () => {
    const world = setup({
      sub: SUB,
      invoices: [fakeInvoice({ paid: 40000 })],
    });
    const shown = await preview(world);
    expect(shown.ok && shown.value).toMatchObject({
      creditCents: 2450,
      creditBaseCents: 4900,
    });
  });

  test("without `total_excluding_tax`, it is the total less its tax", async () => {
    const world = setup({
      sub: SUB,
      invoices: [
        fakeInvoice({ paid: 3430, tax: 866, noTotalExcludingTax: true }),
      ],
    });
    const shown = await preview(world);
    expect(shown.ok && shown.value).toMatchObject({ creditCents: 1715 });
  });

  test("this period's invoice still draft or open: refused, never credited at list price", async () => {
    for (const status of ["draft", "open"]) {
      const world = setup({
        sub: SUB,
        invoices: [fakeInvoice({ paid: 4900, status })],
      });
      for (const result of [
        await preview(world),
        await world.run({ expectedPayTodayCents: 27450 }),
        await world.run({ target: { period: "yearly" } }),
      ]) {
        expect(
          result.ok ? null : [result.error.code, result.error.status],
        ).toEqual(["invoice_pending", 409]);
        expect(result.ok ? "" : result.error.message).toContain("in an hour");
      }
      expect(world.api.names()).not.toContain("subscriptions.update");
      expect(world.api.balance).toEqual([]);
      expect(world.db.writes).toEqual([]);
    }
  });

  test("an invoice that cannot be read falls back to list price, and says so", async () => {
    const cases: Array<[string, Parameters<typeof setup>[0], boolean]> = [
      ["no_latest_invoice", {}, false],
      [
        "invoice_read_failed",
        { sub: SUB, invoices: [fakeInvoice({ paid: 3430 })] },
        true,
      ],
      [
        "invoice_void",
        { sub: SUB, invoices: [fakeInvoice({ paid: 3430, status: "void" })] },
        false,
      ],
      [
        "invoice_of_another_subscription",
        {
          sub: SUB,
          invoices: [fakeInvoice({ paid: 3430, subscription: "sub_9" })],
        },
        false,
      ],
      [
        "invoice_not_for_this_period",
        {
          sub: SUB,
          invoices: [
            fakeInvoice({
              paid: 3430,
              start: "2027-03-01T00:00:00Z",
              end: "2027-04-01T00:00:00Z",
            }),
          ],
        },
        false,
      ],
    ];
    for (const [reason, seed, failRead] of cases) {
      const lines: unknown[][] = [];
      console.error = (...args: unknown[]) => void lines.push(args);
      const world = setup(seed);
      if (failRead) {
        world.api.fail["invoices.retrieve"] = () => connectionLost();
      }

      const shown = await preview(world);
      expect(shown.ok && shown.value, reason).toMatchObject({
        creditCents: 2450,
        payTodayCents: 27450,
        creditBaseCents: 4900,
      });
      expect(lines, reason).toHaveLength(1);
      expect(String(lines[0][0]), reason).toContain("falls back to list price");
      expect(lines[0][1], reason).toMatchObject({
        userId: "u1",
        subscriptionId: "sub_1",
        reason,
      });
    }
  });
});

test.describe("who cannot upgrade", () => {
  const attempt = async (
    sub: Parameters<typeof fakeSubscription>[0] | null,
    user = subscriber(),
    target?: UpgradeRequest,
    prices = TEST_PRICES,
  ) => {
    const db = fakeAdmin({ users: [user] });
    const api = fakeStripe({
      subscriptions: sub ? [fakeSubscription(sub)] : [],
      prices,
    });
    const args = {
      stripe: api.stripe,
      admin: db.admin,
      user: USER,
      now: NOW,
      target,
    };
    const [preview, execute] = [
      await previewUpgrade(args),
      await executeUpgrade(args),
    ];
    // Both doors refuse the same way, and neither writes anything.
    expect(preview.ok ? null : preview.error.code).toBe(
      execute.ok ? null : execute.error.code,
    );
    expect(
      // Reads only: the subscription, and the schedule a refusal asks about.
      api
        .names()
        .every((name) =>
          ["subscriptions.retrieve", "subscriptionSchedules.retrieve"].includes(
            name,
          ),
        ),
    ).toBe(true);
    expect(db.writes).toEqual([]);
    return execute.ok ? null : [execute.error.code, execute.error.detail];
  };

  test("signed out", async () => {
    const db = fakeAdmin({ users: [subscriber()] });
    const api = fakeStripe({ subscriptions: [fakeSubscription({})] });
    for (const call of [previewUpgrade, executeUpgrade]) {
      const result = await call({
        stripe: api.stripe,
        admin: db.admin,
        user: null,
      });
      expect(
        result.ok ? null : [result.error.code, result.error.status],
      ).toEqual(["unauthenticated", 401]);
    }
    expect(api.calls).toEqual([]);
  });

  test("no subscription", async () => {
    expect(
      await attempt(null, fakeUser({ id: "u1", stripe_customer_id: "cus_1" })),
    ).toEqual(["no_subscription", "no_subscription_on_row"]);
  });

  test("someone else's subscription on the row", async () => {
    expect(await attempt({ customer: "cus_other" })).toEqual([
      "no_subscription",
      "customer_mismatch",
    ]);
  });

  test("already on Player Verified, or on a price that is no plan", async () => {
    expect(await attempt({ price: "price_pro_m" })).toEqual([
      "not_an_upgrade",
      "from_player-pro",
    ]);
    // Not on a plan's product (whatever its lookup key says), or not a
    // monthly / yearly price: the plan is unknown.
    for (const sub of [
      { price: "price_mystery" },
      {
        price: "price_moved",
        product: UNKNOWN_PRODUCT,
        lookupKey: "advantage_player_monthly",
      },
      {
        price: "price_moved",
        product: UNKNOWN_PRODUCT,
        lookupKey: "advantage_player_monthly",
        expandProduct: true,
      },
      { price: "price_player_m", recurring: null },
      {
        price: "price_player_m",
        recurring: { interval: "week", interval_count: 1 } as const,
      },
    ]) {
      expect(await attempt(sub), JSON.stringify(sub)).toEqual([
        "not_an_upgrade",
        "unknown_price",
      ]);
    }
    // The plan is read from the product and interval, never from the price
    // id or its lookup key.
    for (const expandProduct of [false, true]) {
      expect(
        await attempt({
          price: "price_other_mode",
          product: "advantage_player_pro",
          recurring: MONTH,
          lookupKey: null,
          expandProduct,
        }),
      ).toEqual(["not_an_upgrade", "from_player-pro"]);
    }
  });

  test("a failed payment is fixed first", async () => {
    expect(await attempt({ status: "past_due" })).toEqual([
      "past_due",
      "status_past_due",
    ]);
    // Whatever was asked, and whatever the plan: the card comes first.
    expect(await attempt({ status: "past_due", price: "price_pro_m" })).toEqual(
      ["past_due", "status_past_due"],
    );
    expect(
      await attempt({ status: "past_due" }, subscriber(), { period: "yearly" }),
    ).toEqual(["past_due", "status_past_due"]);
  });

  test("only the two changes: everything else asked for is refused", async () => {
    // Already yearly.
    expect(
      await attempt({ price: "price_player_y" }, subscriber(), {
        period: "yearly",
      }),
    ).toEqual(["not_an_upgrade", "from_player_yearly_to_player_yearly"]);
    // Back to monthly waits for renewal; it is not made here.
    expect(
      await attempt({ price: "price_player_y" }, subscriber(), {
        period: "monthly",
      }),
    ).toEqual(["not_an_upgrade", "from_player_yearly_to_player_monthly"]);
    // A smaller plan, the same.
    expect(
      await attempt({ price: "price_pro_m" }, subscriber(), { plan: "player" }),
    ).toEqual(["not_an_upgrade", "from_player-pro_monthly_to_player_monthly"]);
    // A bigger plan AND a year at once is two changes.
    expect(
      await attempt({}, subscriber(), { plan: "player-pro", period: "yearly" }),
    ).toEqual(["not_an_upgrade", "from_player_monthly_to_player-pro_yearly"]);
    // Asking for what is already held.
    expect(
      await attempt({}, subscriber(), { plan: "player", period: "monthly" }),
    ).toEqual(["not_an_upgrade", "from_player_monthly_to_player_monthly"]);
  });

  test("the yearly price is not on the account", async () => {
    const prices = TEST_PRICES.filter((price) => price.id !== "price_player_y");
    expect(
      await attempt({}, subscriber(), { period: "yearly" }, prices),
    ).toEqual(["price_not_configured", "advantage_player_yearly"]);
  });

  test("a change already scheduled for renewal", async () => {
    expect(await attempt({ schedule: "sub_sched_1" })).toEqual([
      "not_an_upgrade",
      "has_schedule",
    ]);
  });

  test("the Player Verified price is not on the account", async () => {
    const prices = TEST_PRICES.filter((price) => price.id !== "price_pro_m");
    expect(await attempt({}, subscriber(), undefined, prices)).toEqual([
      "price_not_configured",
      "advantage_player_pro_monthly",
    ]);
  });

  test("the Player Verified key moved onto another product's price: refused, never charged", async () => {
    for (const product of [UNKNOWN_PRODUCT, "advantage_player"]) {
      const prices = TEST_PRICES.map((price) =>
        price.id === "price_pro_m" ? { ...price, product } : price,
      );
      expect(
        await attempt({}, subscriber(), undefined, prices),
        product,
      ).toEqual(["price_not_configured", "advantage_player_pro_monthly"]);
    }
  });
});
