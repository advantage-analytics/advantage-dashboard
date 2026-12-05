import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import {
  payApprovedCommissions,
  payoutKey,
  readPayoutBoard,
  readPayoutQueue,
} from "@/lib/services/affiliates/payout";

import { fakeStripe } from "./fixtures/fake-billing";
import { fakeTables, type Row } from "./fixtures/fake-tables";

/**
 * T10 of docs/plans/affiliate-program.md: the admin payout (board 5c). One
 * Stripe transfer per affiliate Stripe can pay, for their approved, unpaid
 * commissions, against the fake Stripe client only: no live transfer in a
 * test. A batch is claimed before money moves, so no rerun pays it twice.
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
  {
    id: "aff-started",
    name: "Lena Ruiz",
    type: "coach",
    stripe_account_id: "acct_lena",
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
      // Pressed "Set up payouts", never finished Stripe's form.
      { id: "acct_lena", payouts_enabled: false },
    ],
  });
  const run = (isAdmin = true) =>
    payApprovedCommissions({
      isAdmin: async () => isAdmin,
      admin: db.client,
      stripe: fake.stripe as Stripe,
      now: NOW,
    });
  const row = (id: string) =>
    db.tables.affiliate_commissions.find((c) => c.id === id)!;
  return { db, fake, run, row };
}

const sample = () => [
  commission("c1", "aff-ready", 1500),
  commission("c2", "aff-ready", 3000),
  commission("c3", "aff-creator", 5000),
  commission("c4", "aff-unset", 1500),
  commission("c5", "aff-ready", 2250, "pending"),
  commission("c6", "aff-ready", 1500, "void"),
  commission("c7", "aff-ready", 1500, "paid", "2027-03-01T00:00:00.000Z"),
  commission("c8", "aff-started", 2000),
];

test.describe("the page's list", () => {
  test("each affiliate's sum of approved unpaid commissions; one without an account has none", async () => {
    const { db } = world(sample());
    const rows = await readPayoutQueue(db.client);
    expect(
      rows.map((row) => ({
        name: row.name,
        total: row.totalCents,
        ids: row.commissionIds,
        account: row.stripeAccountId !== null,
      })),
    ).toEqual([
      { name: "Matt Okafor", total: 5000, ids: ["c3"], account: true },
      { name: "Priya Shah", total: 4500, ids: ["c1", "c2"], account: true },
      { name: "Lena Ruiz", total: 2000, ids: ["c8"], account: true },
      { name: "Sam Whitlock", total: 1500, ids: ["c4"], account: false },
    ]);
  });
});

test.describe("the board", () => {
  test("readiness comes from Stripe, and no account id reaches the page", async () => {
    const { db, fake } = world(sample());
    fake.fail["accounts.retrieve"] = (id) =>
      id === "acct_matt" ? new Error("down") : null;
    const rows = await readPayoutBoard(db.client, fake.stripe as Stripe);
    expect(
      Object.fromEntries(rows.map((row) => [row.name, row.readiness])),
    ).toEqual({
      "Priya Shah": "ready",
      "Matt Okafor": "unknown",
      "Sam Whitlock": "not_set_up",
      "Lena Ruiz": "incomplete",
    });
    expect(JSON.stringify(rows)).not.toContain("acct_");
  });
});

test.describe("Pay", () => {
  test("one transfer per affiliate Stripe can pay, keyed and labelled by its claim", async () => {
    const { fake, run } = world(sample());
    const result = await run();
    expect(result).toMatchObject({ ok: true, notSetUp: 2, failed: [] });

    expect(
      fake.transfers.map(({ destination, amount }) => ({
        destination,
        amount,
      })),
    ).toEqual([
      { destination: "acct_matt", amount: 5000 },
      { destination: "acct_priya", amount: 4500 },
    ]);
    for (const transfer of fake.transfers) {
      expect(transfer.key).toBe(payoutKey(transfer.metadata.payout_claim));
    }
  });

  test("a sent transfer marks its commissions paid; the not-set-up and unfinished ones stay approved", async () => {
    const { run, row } = world(sample());
    await run();
    for (const [id, transfer] of [
      ["c1", "tr_fake_2"],
      ["c2", "tr_fake_2"],
      ["c3", "tr_fake_1"],
    ]) {
      expect(row(id)).toMatchObject({
        status: "paid",
        paid_at: NOW.toISOString(),
        stripe_transfer_id: transfer,
      });
    }
    for (const id of ["c4", "c8"]) {
      expect(row(id)).toMatchObject({
        status: "approved",
        paid_at: null,
        stripe_transfer_id: null,
      });
    }
  });

  test("a failed transfer keeps its claim, and the next run pays that batch once", async () => {
    const { fake, run, row } = world(sample());
    fake.fail["transfers.create"] = (params) =>
      (params as { destination: string }).destination === "acct_matt"
        ? new Error("insufficient funds")
        : null;
    const result = await run();
    expect(result).toMatchObject({
      ok: true,
      failed: [{ name: "Matt Okafor", message: "insufficient funds" }],
    });
    expect(row("c3")).toMatchObject({ status: "approved", paid_at: null });
    expect(String(row("c3").stripe_transfer_id)).toMatch(/^claim:/);
    expect(row("c1")).toMatchObject({ status: "paid" });

    delete fake.fail["transfers.create"];
    await run();
    expect(row("c3")).toMatchObject({ status: "paid" });
    expect(
      fake.transfers.filter((t) => t.destination === "acct_matt"),
    ).toHaveLength(1);
  });

  test("a transfer Stripe refuses lets its claim go: a refund can void the row, and the next run claims afresh", async () => {
    const { fake, run, row } = world(sample());
    fake.fail["transfers.create"] = (params) =>
      (params as { destination: string }).destination === "acct_matt"
        ? Object.assign(new Error("balance_insufficient"), { statusCode: 400 })
        : null;
    const result = await run();
    expect(result).toMatchObject({
      ok: true,
      failed: [{ name: "Matt Okafor", message: "balance_insufficient" }],
    });
    expect(row("c3")).toMatchObject({
      status: "approved",
      paid_at: null,
      stripe_transfer_id: null,
    });

    delete fake.fail["transfers.create"];
    await run();
    expect(row("c3")).toMatchObject({ status: "paid" });
    expect(
      fake.transfers.filter((t) => t.destination === "acct_matt"),
    ).toHaveLength(1);
  });

  test("paying twice transfers once", async () => {
    const { fake, run } = world(sample());
    await run();
    const second = await run();
    expect(second).toMatchObject({ ok: true, sent: [] });
    expect(fake.transfers).toHaveLength(2);
  });

  function markFailsOnce(db: ReturnType<typeof world>["db"]) {
    const realFrom = db.client.from.bind(db.client);
    let failing = true;
    (db.client as unknown as { from: typeof realFrom }).from = (table) => {
      const chain = realFrom(table) as unknown as Record<string, unknown>;
      if (table !== "affiliate_commissions" || !failing) return chain as never;
      const update = chain.update as (values: Row) => unknown;
      chain.update = (values: Row) => {
        if (values.status === "paid") {
          failing = false;
          db.fail.affiliate_commissions = "write failed";
        }
        return update(values);
      };
      return chain as never;
    };
  }

  test("sent but not marked: a rerun a day later finds the transfer, never sends a second", async () => {
    const { db, fake, run, row } = world([commission("c1", "aff-ready", 1500)]);
    markFailsOnce(db);
    const first = await run();
    db.fail.affiliate_commissions = undefined;
    if (first.ok) {
      expect(first.failed[0].message).toContain("Pay again to finish");
    }
    // Stripe forgets idempotency keys after a day; the claim is what holds.
    fake.forgetTransferKeys();
    await run();
    expect(fake.transfers).toHaveLength(1);
    expect(row("c1")).toMatchObject({
      status: "paid",
      stripe_transfer_id: "tr_fake_1",
    });
  });

  test("sent but not marked, then a new commission approved: the old batch isn't paid again", async () => {
    const { db, fake, run, row } = world([commission("c1", "aff-ready", 1500)]);
    markFailsOnce(db);
    await run();
    db.fail.affiliate_commissions = undefined;
    db.tables.affiliate_commissions.push(commission("c2", "aff-ready", 700));

    const second = await run();
    expect(fake.transfers.map((t) => t.amount)).toEqual([1500, 700]);
    expect(row("c1")).toMatchObject({ stripe_transfer_id: "tr_fake_1" });
    expect(row("c2")).toMatchObject({
      status: "paid",
      stripe_transfer_id: "tr_fake_2",
    });
    expect(second).toMatchObject({ ok: true, failed: [] });
  });

  test("a read failure answers a sentence and sends nothing", async () => {
    const { db, fake, run } = world(sample());
    db.fail.affiliate_commissions = "down";
    expect(await run()).toMatchObject({ ok: false, code: "read_failed" });
    expect(fake.transfers).toHaveLength(0);
  });

  test("the action re-checks admin, and pending, void and paid rows are never paid", async () => {
    const { fake, run, row } = world(sample());
    expect(await run(false)).toMatchObject({ ok: false, code: "forbidden" });
    expect(fake.calls).toHaveLength(0);

    await run();
    expect(row("c5")).toMatchObject({
      status: "pending",
      stripe_transfer_id: null,
    });
    expect(row("c6")).toMatchObject({
      status: "void",
      stripe_transfer_id: null,
    });
    expect(row("c7")).toMatchObject({ stripe_transfer_id: null });

    const action = readFileSync(
      resolve("src/app/admin/affiliates/actions.ts"),
      "utf8",
    );
    expect(action).toMatch(
      /export async function payAffiliates[\s\S]*requireAdmin\(\)/,
    );
  });
});
