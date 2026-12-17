import { expect, test } from "@playwright/test";

import {
  buildPaymentSummary,
  type CheckoutTotals,
  type PaidAction,
} from "@/lib/billing/payment-summary";

/**
 * The payment step's order and Pay button: what each purchase says before
 * Stripe's totals arrive, and that every amount is Stripe's once they do.
 */

const MONTHLY: PaidAction = {
  kind: "plan",
  plan: "player",
  period: "monthly",
  amountCents: 3430,
};
const YEARLY: PaidAction = {
  kind: "plan",
  plan: "player",
  period: "yearly",
  amountCents: 49000,
};
const HOURS: PaidAction = { kind: "hours", hours: 2, amountCents: 7000 };

const totals = (over: Partial<CheckoutTotals> = {}): CheckoutTotals => ({
  subtotalCents: 4900,
  discountCents: 1470,
  taxCents: null,
  totalCents: 3430,
  ...over,
});

test("a first month, before Stripe has answered", () => {
  expect(
    buildPaymentSummary({ action: MONTHLY, firstMonth: true, totals: null }),
  ).toEqual({
    name: "Player, monthly",
    amount: "$34.30",
    after: "Today, then $49 a month",
    lines: [
      {
        label: "Player",
        detail: "10 hours of match video a month",
        amount: "$49.00",
      },
      { label: "30% off your first month", amount: "−$14.70" },
    ],
    tax: "Added with your address",
    due: "$34.30",
    pay: "Pay $34.30 and subscribe",
    terms:
      "You authorize Advantage to charge this card each month until you cancel. Payments by Stripe.",
    note: "Cancel any time in Settings › Plan.",
    back: "Change plan",
  });
});

test("no discount, no discount line", () => {
  const summary = buildPaymentSummary({
    action: MONTHLY,
    firstMonth: false,
    totals: null,
  });
  expect(summary.lines.map((line) => line.label)).toEqual(["Player"]);
  expect(summary.due).toBe("$49.00");
});

test("a year: the yearly price, and what is agreed to is a year", () => {
  const summary = buildPaymentSummary({
    action: YEARLY,
    // Yearly never has it, whatever the account could get.
    firstMonth: true,
    totals: null,
  });
  expect(summary).toMatchObject({
    name: "Player, yearly",
    amount: "$490",
    after: "Today, then $490 a year",
    lines: [{ label: "Player", amount: "$490.00" }],
    pay: "Pay $490.00 and subscribe",
  });
  expect(summary.terms).toContain("each year until you cancel");
});

test("extra hours: once, with nothing to cancel", () => {
  expect(
    buildPaymentSummary({ action: HOURS, firstMonth: true, totals: null }),
  ).toEqual({
    name: "2 extra hours",
    amount: "$70",
    after: "Once · Lasts 12 months",
    lines: [{ label: "2 extra hours", amount: "$70.00" }],
    tax: "Added with your address",
    due: "$70.00",
    pay: "Pay $70.00",
    terms:
      "You authorize Advantage to charge this card once. Payments by Stripe.",
    note: "All sales final, except where required by law.",
    back: "Change hours",
  });
});

test("Stripe's totals replace every figure, tax included", () => {
  const taxed = buildPaymentSummary({
    action: MONTHLY,
    firstMonth: true,
    totals: totals({ taxCents: 260, totalCents: 3690 }),
  });
  expect(taxed).toMatchObject({
    amount: "$36.90",
    after: "Today, then $49 a month plus tax",
    tax: "$2.60",
    due: "$36.90",
    pay: "Pay $36.90 and subscribe",
  });
  // An address with no tax is $0.00, not "Added with your address".
  const untaxed = buildPaymentSummary({
    action: MONTHLY,
    firstMonth: true,
    totals: totals({ taxCents: 0 }),
  });
  expect([untaxed.tax, untaxed.after]).toEqual([
    "$0.00",
    "Today, then $49 a month",
  ]);
  // The server found no discount: Stripe's word, not the account's guess.
  const full = buildPaymentSummary({
    action: MONTHLY,
    firstMonth: true,
    totals: totals({ discountCents: 0, totalCents: 4900 }),
  });
  expect(full.lines).toHaveLength(1);
  expect(full.pay).toBe("Pay $49.00 and subscribe");
});

test("from the wizard: paying sends, and the video stays put", () => {
  const summary = buildPaymentSummary({
    action: HOURS,
    firstMonth: false,
    totals: null,
    sendsAfterPay: true,
    keepsVideo: true,
  });
  expect(summary.pay).toBe("Pay $70.00 and send");
  expect(summary.note).toBe(
    "All sales final, except where required by law. Your trim and video stay put while you pay.",
  );
});
