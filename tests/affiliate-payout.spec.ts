import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import {
  payApprovedCommissions,
  payoutKey,
  readPayoutQueue,
} from "@/lib/services/affiliates/payout";

import { fakeStripe } from "./fixtures/fake-billing";
import { fakeTables, type Row } from "./fixtures/fake-tables";

/**
 * T10 of docs/plans/affiliate-program.md: the admin payout (board 5c). One
 * Stripe transfer per set-up affiliate for their approved, unpaid
 * commissions, against the fake Stripe client only: no live transfer in a
 * test.
 */

const NOW = new Date("2027-04-01T15:00:00.000Z");

const affiliates: Row[] = [
  {
    id: "aff-ready",
    name: "Priya Shah",
    type: "coach",
    stripe_account_id: "acct_priya",
  },
  {
    id: "aff-creator",
    name: "Matt Okafor",
    type: "creator",
    stripe_account_id: "acct_matt",
  },
  {
    id: "aff-unset",
    name: "Sam Whitlock",
    type: "coach",
    stripe_account_id: null,
  },
];

function commission(
  id: string,
  affiliate: string,
  cents: number,
  status = "approved",
  paidAt: string | null = null,
): Row {
  return {
    id,
    affiliate_id: affiliate,
    commission_cents: cents,
    status,
    paid_at: paidAt,
    stripe_transfer_id: null,
  };
}

function world(commissions: Row[]) {
  const db = fakeTables({
    affiliates: affiliates.map((row) => ({ ...row })),
    affiliate_commissions: commissions,
  });
  const fake = fakeStripe({
    connectAccounts: [
      { id: "acct_priya", payouts_enabled: true },
      { id: "acct_matt", payouts_enabled: true },
    ],
  });
  const run = (isAdmin = true) =>
    payApprovedCommissions({
      isAdmin: async () => isAdmin,
      admin: db.client,
      stripe: fake.stripe as Stripe,
      now: NOW,
    });
  return { db, fake, run };
}

const sample = () => [
  commission("c1", "aff-ready", 1500),
  commission("c2", "aff-ready", 3000),
  commission("c3", "aff-creator", 5000),
  commission("c4", "aff-unset", 1500),
  commission("c5", "aff-ready", 2250, "pending"),
  commission("c6", "aff-ready", 1500, "void"),
  commission("c7", "aff-ready", 1500, "paid", "2027-03-01T00:00:00.000Z"),
];

test.describe("the page's list", () => {
  test("each affiliate's sum of approved unpaid commissions; one without an account is not set up", async () => {
    const { db } = world(sample());
    const rows = await readPayoutQueue(db.client);
    expect(
      rows.map((row) => ({
        name: row.name,
        total: row.totalCents,
        ids: row.commissionIds,
        ready: row.stripeAccountId !== null,
      })),
    ).toEqual([
      { name: "Matt Okafor", total: 5000, ids: ["c3"], ready: true },
      { name: "Priya Shah", total: 4500, ids: ["c1", "c2"], ready: true },
      { name: "Sam Whitlock", total: 1500, ids: ["c4"], ready: false },
    ]);
  });
});

test.describe("Pay", () => {
  test("one transfer per set-up affiliate: destination, amount and a key from its commissions", async () => {
    const { fake, run } = world(sample());
    const result = await run();
    expect(result).toMatchObject({ ok: true, notSetUp: 1, failed: [] });

    expect(fake.transfers).toHaveLength(2);
    expect(
      fake.transfers.map(({ destination, amount, key }) => ({
        destination,
        amount,
        key,
      })),
    ).toEqual([
      {
        destination: "acct_matt",
        amount: 5000,
        key: payoutKey("aff-creator", ["c3"]),
      },
      {
        destination: "acct_priya",
        amount: 4500,
        key: payoutKey("aff-ready", ["c1", "c2"]),
      },
    ]);
    // The key depends on exactly the commissions, not their order.
    expect(payoutKey("aff-ready", ["c2", "c1"])).toBe(
      payoutKey("aff-ready", ["c1", "c2"]),
    );
    expect(payoutKey("aff-ready", ["c1"])).not.toBe(
      payoutKey("aff-ready", ["c1", "c2"]),
    );
  });

  test("a sent transfer marks its commissions paid; the not-set-up one stays approved", async () => {
    const { db, run } = world(sample());
    await run();
    const byId = new Map(
      db.tables.affiliate_commissions.map((row) => [row.id, row]),
    );
    for (const [id, transfer] of [
      ["c1", "tr_fake_2"],
      ["c2", "tr_fake_2"],
      ["c3", "tr_fake_1"],
    ]) {
      expect(byId.get(id)).toMatchObject({
        status: "paid",
        paid_at: NOW.toISOString(),
        stripe_transfer_id: transfer,
      });
    }
    expect(byId.get("c4")).toMatchObject({ status: "approved", paid_at: null });
  });

  test("a failed transfer leaves its commissions approved and pays the rest", async () => {
    const { db, fake, run } = world(sample());
    fake.fail["transfers.create"] = (params) =>
      (params as { destination: string }).destination === "acct_matt"
        ? new Error("insufficient funds")
        : null;
    const result = await run();
    expect(result).toMatchObject({
      ok: true,
      failed: [{ name: "Matt Okafor", message: "insufficient funds" }],
    });
    const byId = new Map(
      db.tables.affiliate_commissions.map((row) => [row.id, row]),
    );
    expect(byId.get("c3")).toMatchObject({ status: "approved", paid_at: null });
    expect(byId.get("c1")).toMatchObject({ status: "paid" });
  });

  test("paying twice transfers once", async () => {
    const { fake, run } = world(sample());
    await run();
    const second = await run();
    expect(second).toMatchObject({ ok: true, sent: [] });
    expect(fake.transfers).toHaveLength(2);
  });

  test("sent but not marked: paying again gets the same transfer back, not a second", async () => {
    const { db, fake, run } = world(sample());
    db.fail.affiliate_commissions = undefined;
    // The marking write fails once, after the transfers went.
    const realFrom = db.client.from.bind(db.client);
    let writes = 0;
    (db.client as unknown as { from: typeof realFrom }).from = (table) => {
      const chain = realFrom(table) as unknown as Record<string, unknown>;
      if (table !== "affiliate_commissions") return chain as never;
      const update = chain.update as (values: Row) => unknown;
      chain.update = (values: Row) => {
        writes++;
        if (writes === 1) db.fail.affiliate_commissions = "write failed";
        return update(values);
      };
      return chain as never;
    };
    const first = await run();
    db.fail.affiliate_commissions = undefined;
    expect(first).toMatchObject({ ok: true });
    if (first.ok) expect(first.failed).toHaveLength(2);
    await run();
    expect(fake.transfers).toHaveLength(2);
    expect(
      db.tables.affiliate_commissions
        .filter(
          (row) =>
            row.affiliate_id !== "aff-unset" &&
            row.id !== "c5" &&
            row.id !== "c6",
        )
        .every((row) => row.status === "paid"),
    ).toBe(true);
  });

  test("the action re-checks admin, and pending and void rows are never paid", async () => {
    const { db, fake, run } = world(sample());
    expect(await run(false)).toMatchObject({ ok: false, code: "forbidden" });
    expect(fake.calls).toHaveLength(0);

    await run();
    const byId = new Map(
      db.tables.affiliate_commissions.map((row) => [row.id, row]),
    );
    expect(byId.get("c5")).toMatchObject({
      status: "pending",
      stripe_transfer_id: null,
    });
    expect(byId.get("c6")).toMatchObject({
      status: "void",
      stripe_transfer_id: null,
    });
    expect(byId.get("c7")).toMatchObject({ stripe_transfer_id: null });

    const action = readFileSync(
      resolve("src/app/admin/affiliates/actions.ts"),
      "utf8",
    );
    expect(action).toMatch(
      /export async function payAffiliates[\s\S]*requireAdmin\(\)/,
    );
  });
});
