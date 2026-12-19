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
  amountCents: 4410,
};
const YEARLY: PaidAction = {
  kind: "plan",
  plan: "player",
  period: "yearly",
  amountCents: 49000,
};
const YEARLY_CODED: PaidAction = { ...YEARLY, amountCents: 44100 };
const HOURS: PaidAction = { kind: "hours", hours: 2, amountCents: 7000 };

const totals = (over: Partial<CheckoutTotals> = {}): CheckoutTotals => ({
  subtotalCents: 4900,
  discountCents: 490,
  taxCents: null,
  totalCents: 4410,
  ...over,
});

test("a code, before Stripe has answered: 10% off for 12 months", () => {
  expect(
    buildPaymentSummary({ action: MONTHLY, firstMonth: true, totals: null }),
  ).toEqual({
    name: "Player, monthly",
    amount: "$44.10",
    after: "A month for 12 months, then $49 a month",
    lines: [
      {
        label: "Player",
        detail: "10 hours of match video a month",
        amount: "$49.00",
      },
      { label: "10% off for 12 months", amount: "−$4.90" },
    ],
    tax: "Added with your address",
    due: "$44.10",
    pay: "Pay $44.10 and subscribe",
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
    firstMonth: false,
    totals: null,
  });
  expect(summary).toMatchObject({
    name: "Player, yearly",
    amount: "$490",
    after: "Today, then $490 a year",
    lines: [{ label: "Player", amount: "$490.00" }],
    pay: "Pay $490.00 and subscribe",
  });
  expect(summary.lines).toHaveLength(1);
  expect(summary.terms).toContain("each year until you cancel");
});

test("a year with a code: 10% off the first year, then the yearly price", () => {
  const summary = buildPaymentSummary({
    action: YEARLY_CODED,
    firstMonth: true,
    totals: null,
  });
  expect(summary).toMatchObject({
    name: "Player, yearly",
    amount: "$441",
    after: "Today, then $490 a year",
    lines: [
      { label: "Player", amount: "$490.00" },
      { label: "10% off for 12 months", amount: "−$49.00" },
    ],
    due: "$441.00",
    pay: "Pay $441.00 and subscribe",
  });
  expect(summary.terms).toContain("each year until you cancel");
});

test("a code's owner is named under the discount row", () => {
  const summary = buildPaymentSummary({
    action: { ...MONTHLY, codeLabel: "Coach Rivera's code" },
    firstMonth: true,
    totals: null,
  });
  expect(summary.lines[1]).toEqual({
    label: "10% off for 12 months",
    detail: "Coach Rivera's code",
    amount: "−$4.90",
  });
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
    totals: totals({ taxCents: 260, totalCents: 4670 }),
  });
  expect(taxed).toMatchObject({
    amount: "$46.70",
    after: "A month for 12 months, then $49 a month plus tax",
    tax: "$2.60",
    due: "$46.70",
    pay: "Pay $46.70 and subscribe",
  });
  // An address with no tax is $0.00, not "Added with your address".
  const untaxed = buildPaymentSummary({
    action: MONTHLY,
    firstMonth: true,
    totals: totals({ taxCents: 0 }),
  });
  expect([untaxed.tax, untaxed.after]).toEqual([
    "$0.00",
    "A month for 12 months, then $49 a month",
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

test("one verified match: once, named as the match, with the code's 10% off a first one", () => {
  const MATCH: PaidAction = {
    kind: "hours",
    hours: 2.5,
    amountCents: 8650,
    matchSeconds: 9000,
  };
  expect(
    buildPaymentSummary({ action: MATCH, firstMonth: false, totals: null }),
  ).toMatchObject({
    name: "One verified match",
    amount: "$86.50",
    lines: [{ label: "One verified match", amount: "$86.50" }],
    pay: "Pay $86.50",
    terms:
      "You authorize Advantage to charge this card once. Payments by Stripe.",
  });
  // Stripe's totals carry the code's 10% off the amount.
  const discounted = buildPaymentSummary({
    action: { ...MATCH, amountCents: 7785 },
    firstMonth: true,
    totals: totals({
      subtotalCents: 8650,
      discountCents: 865,
      taxCents: 0,
      totalCents: 7785,
    }),
  });
  expect(discounted.lines).toEqual([
    { label: "One verified match", amount: "$86.50" },
    { label: "10% off for 12 months", amount: "−$8.65" },
  ]);
  expect(discounted.due).toBe("$77.85");
});
