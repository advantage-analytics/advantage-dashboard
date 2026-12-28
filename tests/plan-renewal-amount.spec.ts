import { expect, test } from "@playwright/test";

import { renewalAmountCents } from "../src/lib/services/billing/renewal";

/**
 * "Renews Feb 14 at …" prints what the subscription itself charges: a
 * founding price stays locked to the subscription, and a code still running
 * comes off. Never the plan's list price where the subscription says more.
 */

type Sub = Parameters<typeof renewalAmountCents>[0];

function sub(over: {
  unit?: number | null;
  quantity?: number;
  items?: number;
  discount?: { percent?: number | null; end?: number | null } | null;
  periodEnd?: number;
}): Sub {
  const item = {
    price: { unit_amount: over.unit === undefined ? 4900 : over.unit },
    quantity: over.quantity ?? 1,
  };
  return {
    items: { data: Array.from({ length: over.items ?? 1 }, () => item) },
    discount: over.discount
      ? {
          end: over.discount.end ?? null,
          coupon: { percent_off: over.discount.percent ?? null },
        }
      : null,
    current_period_end: over.periodEnd ?? 2_000_000_000,
  } as unknown as Sub;
}

test.describe("renewalAmountCents", () => {
  test("the subscription's own price, not the list price", () => {
    expect(renewalAmountCents(sub({ unit: 3900 }))).toBe(3900);
  });

  test("a code still running at renewal comes off", () => {
    expect(
      renewalAmountCents(
        sub({ discount: { percent: 10, end: 2_100_000_000 } }),
      ),
    ).toBe(4410);
    expect(renewalAmountCents(sub({ discount: { percent: 10 } }))).toBe(4410);
  });

  test("a code that has run out by the renewal takes nothing off", () => {
    expect(
      renewalAmountCents(
        sub({ discount: { percent: 10, end: 2_000_000_000 } }),
      ),
    ).toBe(4900);
  });

  test("says nothing where the subscription does not: the page falls back", () => {
    expect(renewalAmountCents(sub({ unit: null }))).toBeNull();
    expect(renewalAmountCents(sub({ items: 2 }))).toBeNull();
    expect(renewalAmountCents(sub({ items: 0 }))).toBeNull();
    // An amount-off coupon: not worked out here.
    expect(renewalAmountCents(sub({ discount: { percent: null } }))).toBeNull();
  });
});
