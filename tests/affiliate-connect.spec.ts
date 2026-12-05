import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type Stripe from "stripe";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  PAYOUTS_PATH,
  payoutDashboardLink,
  readPayoutState,
  startPayoutSetup,
  type PayoutSetupResult,
  type PayoutState,
} from "@/lib/services/affiliates/connect";

import { fakeStripe } from "./fixtures/fake-billing";
import { fakeTables, type Row } from "./fixtures/fake-tables";
import { createLoader } from "./fixtures/vm-modules";

/**
 * T12 of docs/plans/affiliate-program.md: Stripe Connect Express onboarding
 * for coach and creator affiliates (board 7's Payouts card). Against the fake
 * Stripe client only: no live Connect call in a test.
 */

const ME = "user-me";
const ORIGIN = "https://app.example.com";

function coachRow(over: Row = {}): Row {
  return {
    id: "aff-1",
    user_id: ME,
    email: "coach@example.com",
    type: "coach",
    active: true,
    stripe_account_id: null,
    ...over,
  };
}

function setup(rows: Row[], seed: Parameters<typeof fakeStripe>[0] = {}) {
  const db = fakeTables({ affiliates: rows });
  const fake = fakeStripe(seed);
  return { db, fake, stripe: fake.stripe as Stripe };
}

test.describe("Set up payouts", () => {
  test("makes an Express account for the caller's own row, stores it, and answers Stripe's link", async () => {
    const { db, fake, stripe } = setup([coachRow()]);
    const result = await startPayoutSetup({
      admin: db.client,
      stripe,
      userId: ME,
      origin: ORIGIN,
    });

    expect(result).toEqual({
      ok: true,
      url: "https://connect.stripe.test/setup/acct_fake_1",
    });
    const [params, options] = fake.argsOf("accounts.create") as [
      Record<string, unknown>,
      { idempotencyKey: string },
    ];
    expect(params).toMatchObject({
      type: "express",
      email: "coach@example.com",
      capabilities: { transfers: { requested: true } },
      metadata: { affiliate_id: "aff-1" },
    });
    expect(options.idempotencyKey).toBe("affiliate-connect-aff-1");
    expect(db.tables.affiliates[0].stripe_account_id).toBe("acct_fake_1");
  });

  test("a caller with no affiliate row is refused, and Stripe is never asked", async () => {
    for (const rows of [
      [],
      [coachRow({ user_id: "someone-else" })],
      [coachRow({ type: "player" })],
      [coachRow({ active: false })],
    ]) {
      const { db, fake, stripe } = setup(rows);
      const result = await startPayoutSetup({
        admin: db.client,
        stripe,
        userId: ME,
        origin: ORIGIN,
      });
      expect(result).toMatchObject({ ok: false, code: "no_affiliate" });
      expect(fake.calls).toHaveLength(0);
    }
    const signedOut = setup([coachRow()]);
    expect(
      await startPayoutSetup({
        admin: signedOut.db.client,
        stripe: signedOut.stripe,
        userId: null,
        origin: ORIGIN,
      }),
    ).toMatchObject({ ok: false, code: "no_affiliate" });
  });

  test("a second press reuses the stored account and makes no new one", async () => {
    const { db, fake, stripe } = setup([coachRow()]);
    const params = { admin: db.client, stripe, userId: ME, origin: ORIGIN };
    await startPayoutSetup(params);
    const second = await startPayoutSetup(params);

    expect(second).toEqual({
      ok: true,
      url: "https://connect.stripe.test/setup/acct_fake_1",
    });
    expect(
      fake.names().filter((name) => name === "accounts.create"),
    ).toHaveLength(1);
    expect(fake.accounts.size).toBe(1);
  });

  test("an account stored meanwhile is kept, never replaced", async () => {
    const { db, stripe } = setup([coachRow()], {
      connectAccounts: [{ id: "acct_first", payouts_enabled: false }],
    });
    // Another press stores its account between this one's read and write.
    const realFrom = db.client.from.bind(db.client);
    let reads = 0;
    (db.client as unknown as { from: typeof realFrom }).from = (table) => {
      if (table === "affiliates" && ++reads === 2) {
        db.tables.affiliates[0].stripe_account_id = "acct_first";
      }
      return realFrom(table);
    };
    const result = await startPayoutSetup({
      admin: db.client,
      stripe,
      userId: ME,
      origin: ORIGIN,
    });
    expect(db.tables.affiliates[0].stripe_account_id).toBe("acct_first");
    expect(result).toEqual({
      ok: true,
      url: "https://connect.stripe.test/setup/acct_first",
    });
  });

  test("the link comes back to Settings › Affiliate both ways", async () => {
    const { db, fake, stripe } = setup([coachRow()]);
    await startPayoutSetup({
      admin: db.client,
      stripe,
      userId: ME,
      origin: ORIGIN,
    });
    const [link] = fake.argsOf("accountLinks.create") as [
      Record<string, string>,
    ];
    expect(PAYOUTS_PATH).toBe("/dashboard/settings/affiliate");
    expect(link).toEqual({
      account: "acct_fake_1",
      type: "account_onboarding",
      refresh_url: `${ORIGIN}/dashboard/settings/affiliate`,
      return_url: `${ORIGIN}/dashboard/settings/affiliate`,
    });
  });

  test("a Stripe failure answers a sentence, never throws", async () => {
    const { db, fake, stripe } = setup([coachRow()]);
    fake.fail["accounts.create"] = () => new Error("connect is off");
    const result = await startPayoutSetup({
      admin: db.client,
      stripe,
      userId: ME,
      origin: ORIGIN,
    });
    expect(result).toMatchObject({ ok: false, code: "stripe_failed" });
    expect(db.tables.affiliates[0].stripe_account_id).toBeNull();
  });
});

test.describe("the Payouts card's state", () => {
  test("none, incomplete and ready, as Stripe reports payouts", async () => {
    const none = setup([coachRow()]);
    expect(
      await readPayoutState({
        admin: none.db.client,
        stripe: none.stripe,
        userId: ME,
      }),
    ).toEqual({ kind: "none" });

    const started = setup([coachRow({ stripe_account_id: "acct_a" })], {
      connectAccounts: [{ id: "acct_a", payouts_enabled: false }],
    });
    expect(
      await readPayoutState({
        admin: started.db.client,
        stripe: started.stripe,
        userId: ME,
      }),
    ).toEqual({ kind: "incomplete" });

    const ready = setup([coachRow({ stripe_account_id: "acct_a" })], {
      connectAccounts: [
        {
          id: "acct_a",
          payouts_enabled: true,
          bank: { bank_name: "Chase", last4: "4410" },
        },
      ],
    });
    expect(
      await readPayoutState({
        admin: ready.db.client,
        stripe: ready.stripe,
        userId: ME,
      }),
    ).toEqual({ kind: "ready", bank: "Chase ••4410" });
  });

  test("Stripe not answering is its own state", async () => {
    const { db, fake, stripe } = setup(
      [coachRow({ stripe_account_id: "acct_a" })],
      {
        connectAccounts: [{ id: "acct_a", payouts_enabled: true }],
      },
    );
    fake.fail["accounts.retrieve"] = () => new Error("down");
    expect(
      await readPayoutState({ admin: db.client, stripe, userId: ME }),
    ).toEqual({
      kind: "unknown",
    });
  });

  test("Manage in Stripe signs in to their own account only", async () => {
    const ready = setup([coachRow({ stripe_account_id: "acct_a" })], {
      connectAccounts: [{ id: "acct_a", payouts_enabled: true }],
    });
    expect(
      await payoutDashboardLink({
        admin: ready.db.client,
        stripe: ready.stripe,
        userId: ME,
      }),
    ).toEqual({ ok: true, url: "https://connect.stripe.test/express/acct_a" });

    const none = setup([coachRow()]);
    expect(
      await payoutDashboardLink({
        admin: none.db.client,
        stripe: none.stripe,
        userId: ME,
      }),
    ).toMatchObject({ ok: false, code: "no_affiliate" });
  });
});

const loader = createLoader({});
const { AffiliatePayoutsCard } = loader.load(
  "src/components/dashboard/settings/affiliate-payouts-card.tsx",
) as {
  AffiliatePayoutsCard: React.ComponentType<{
    state: PayoutState;
    setUpPayouts: () => Promise<PayoutSetupResult>;
    manageInStripe: () => Promise<PayoutSetupResult>;
  }>;
};

const card = (state: PayoutState) => {
  const never = async (): Promise<PayoutSetupResult> => {
    throw new Error("not pressed in a render");
  };
  return renderToStaticMarkup(
    React.createElement(AffiliatePayoutsCard, {
      state,
      setUpPayouts: never,
      manageInStripe: never,
    }),
  )
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
};

test.describe("the Payouts card", () => {
  test("Set up payouts until Stripe pays out, then Manage in Stripe", () => {
    for (const kind of ["none", "incomplete"] as const) {
      const text = card({ kind });
      expect(text).toContain("Set up payouts");
      expect(text).toContain("Not set up yet");
      expect(text).not.toContain("Manage in Stripe");
    }
    const ready = card({ kind: "ready", bank: "Chase ••4410" });
    expect(ready).toContain("Manage in Stripe");
    expect(ready).toContain("Chase ••4410");
    expect(ready).not.toContain("Set up payouts");
  });

  test("Stripe not answering offers no button", () => {
    const text = card({ kind: "unknown" });
    expect(text).not.toContain("Set up payouts");
    expect(text).not.toContain("Manage in Stripe");
  });

  test("no bank or tax input of our own: Stripe's form takes them", () => {
    for (const file of [
      "src/components/dashboard/settings/affiliate-payouts-card.tsx",
      "src/lib/services/affiliates/connect.ts",
      "src/app/dashboard/settings/affiliate/actions.ts",
    ]) {
      const source = readFileSync(resolve(file), "utf8");
      expect(source, file).not.toMatch(
        /<input\b|\brouting_number\b|\baccount_number\b|\btax_id\b|\bssn\b/i,
      );
    }
  });
});
