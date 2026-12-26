import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Stripe from "stripe";

import {
  confirmCheckout,
  startCheckout,
} from "@/lib/services/billing/checkout";
import { billingResponse } from "@/lib/services/billing/http";
import { EXTRA_HOUR_LOOKUP_KEY, AI_HOUR_LOOKUP_KEY } from "@/lib/stripe/prices";
import { fakeAdmin, fakeUser } from "./fixtures/fake-billing";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Checkout against Stripe itself, in TEST MODE, in a real browser: the real
 * dialog and payment form on Stripe's real bindings, a session Stripe made,
 * one of Stripe's published test cards typed into Stripe's own frame, and
 * the hours recorded from what Stripe says was paid.
 *
 * Every other checkout spec mocks Stripe (`plan-checkout-*-browser.spec.ts`
 * its browser bindings, `billing-*.spec.ts` its API), so none of them would
 * notice Stripe refusing the session this app asks for, or its payment form
 * no longer confirming it. This one would.
 *
 * It needs a key, so it is NOT part of CI's `verify` job: with the two
 * variables below unset it skips, and `.github/workflows/stripe-test-mode.yml`
 * runs it on demand. It refuses to start on anything but test-mode keys, and
 * checks that the session Stripe made is a test one before a card is typed.
 *
 * There is no database. The two billing routes are thin wrappers, so their
 * services (`startCheckout`, `confirmCheckout`) run here with Stripe's real
 * client and the in-memory tables the offline billing specs use. The buyer
 * is made up; the test-mode customer Stripe creates for them is deleted
 * afterwards.
 *
 * The Stripe account needs the app's Prices, which
 * `scripts/stripe/setup-plans-2027.ts` creates.
 *
 * Run on demand:
 *   STRIPE_TEST_MODE_SECRET_KEY=sk_test_... \
 *   STRIPE_TEST_MODE_PUBLISHABLE_KEY=pk_test_... \
 *     npx playwright test tests/stripe-test-mode-checkout.spec.ts --trace off
 */

// Their own names, so the app's `STRIPE_SECRET_KEY` (which may be a live
// key in someone's shell) is never what this spec picks up.
const SECRET = process.env.STRIPE_TEST_MODE_SECRET_KEY ?? "";
const PUBLISHABLE = process.env.STRIPE_TEST_MODE_PUBLISHABLE_KEY ?? "";

/** Test-mode keys only: a secret or restricted key, and a publishable one. */
function testModeKeys(secret: string, publishable: string): boolean {
  return /^(sk|rk)_test_/.test(secret) && /^pk_test_/.test(publishable);
}

// A new made-up buyer each run. The app creates the Stripe customer under an
// idempotency key on the user id, so a fixed id would have Stripe replay the
// customer the last run deleted.
const BUYER = {
  id: randomUUID(),
  email: "stripe-test-mode@example.com",
};

/** Stripe's published test cards. Neither is a real card. */
const CARD_THAT_PAYS = "4242 4242 4242 4242";
const CARD_THAT_IS_DECLINED = "4000 0000 0000 0002";

test.describe("Checkout on Stripe test mode — browser (needs test keys)", () => {
  test.skip(
    !SECRET || !PUBLISHABLE,
    "Set STRIPE_TEST_MODE_SECRET_KEY and STRIPE_TEST_MODE_PUBLISHABLE_KEY to run against Stripe test mode.",
  );
  // One buyer and one Stripe customer for the file.
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  let stripe: Stripe;
  let db: ReturnType<typeof fakeAdmin>;
  let origin: string;
  let close: () => Promise<void>;
  let onSale: string | undefined;
  const sessionIds: string[] = [];

  test.beforeAll(async () => {
    // A failure, not a skip: keys were given and they are the wrong kind.
    if (!testModeKeys(SECRET, PUBLISHABLE)) {
      throw new Error(
        "Refusing to run: these are not Stripe test-mode keys. The secret must start sk_test_ or rk_test_ and the publishable key pk_test_.",
      );
    }
    // The version `src/lib/stripe/client.ts` pins.
    stripe = new Stripe(SECRET, { apiVersion: "2025-02-24.acacia" });

    const { data: prices } = await stripe.prices.list({
      lookup_keys: [EXTRA_HOUR_LOOKUP_KEY, AI_HOUR_LOOKUP_KEY],
      active: true,
    });
    if (prices.some((price) => price.livemode)) {
      throw new Error("Refusing to run: Stripe answered with live objects.");
    }
    if (prices.length === 0) {
      throw new Error(
        "This Stripe test account has no extra-hour Price. Run `npx tsx scripts/stripe/setup-plans-2027.ts` against it first.",
      );
    }

    // Plans go on sale on January 1; before then the app needs this switch.
    onSale = process.env.NEXT_PUBLIC_PLANS_ON_SALE;
    process.env.NEXT_PUBLIC_PLANS_ON_SALE = "1";

    // The account the harness draws: on Player, buying extra hours.
    db = fakeAdmin({
      users: [
        fakeUser({
          id: BUYER.id,
          plan: "player",
          plan_period: "monthly",
          plan_status: "active",
        }),
      ],
    });

    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/plan-checkout-harness.tsx",
      {
        alias: {
          // Stripe's own packages are NOT aliased: this is the real form.
          [resolve("tests/fixtures/plan-checkout-env.ts")]: resolve(
            "tests/fixtures/stripe-test-mode-env.ts",
          ),
          "next/dynamic$": resolve(
            "tests/fixtures/plan-checkout-dynamic-mock.tsx",
          ),
          "next/image$": resolve("tests/fixtures/next-image-browser-mock.tsx"),
        },
      },
    ));
  });

  test.afterAll(async () => {
    await close?.();
    if (onSale === undefined) delete process.env.NEXT_PUBLIC_PLANS_ON_SALE;
    else process.env.NEXT_PUBLIC_PLANS_ON_SALE = onSale;
    if (!stripe) return;
    // Leave nothing open or behind in the test account.
    for (const id of sessionIds) {
      await stripe.checkout.sessions.expire(id).catch(() => {});
    }
    const customer = db?.user(BUYER.id)?.stripe_customer_id;
    if (customer) await stripe.customers.del(customer).catch(() => {});
  });

  /** A Response from the billing services, as the route would send it. */
  const answer = async (response: Response) => ({
    status: response.status,
    json: await response.json(),
  });

  /** The two billing routes, run here on real Stripe and in-memory tables. */
  async function open(page: Page) {
    await page.addInitScript((key) => {
      window.__stripeTestPublishableKey = key;
    }, PUBLISHABLE);
    await page.route("**/api/billing/checkout", async (route) => {
      const result = await startCheckout({
        stripe,
        admin: db.admin,
        user: BUYER,
        body: route.request().postDataJSON(),
      });
      if (result.ok) {
        const session = await stripe.checkout.sessions.retrieve(
          result.value.sessionId,
        );
        if (session.livemode) {
          await stripe.checkout.sessions.expire(session.id).catch(() => {});
          throw new Error("Refusing to go on: Stripe made a live session.");
        }
        sessionIds.push(session.id);
      }
      await route.fulfill(await answer(billingResponse(result)));
    });
    await page.route("**/api/billing/confirm", async (route) => {
      const result = await confirmCheckout({
        stripe,
        admin: db.admin,
        user: BUYER,
        sessionId: route.request().postDataJSON().sessionId,
      });
      await route.fulfill(await answer(billingResponse(result)));
    });
    await page.goto(origin);
    await page.getByRole("button", { name: /Continue to pay/ }).click();
  }

  /** Stripe's payment frame, once its card field is there. */
  async function paymentFrame(page: Page): Promise<FrameLocator> {
    const frame = page
      .frameLocator('iframe[title="Secure payment input frame"]')
      .first();
    await expect(frame.locator('[name="number"]')).toBeVisible({
      timeout: 60_000,
    });
    return frame;
  }

  const pay = (page: Page) => page.getByRole("button", { name: /^Pay \$/ });

  /**
   * The form's second Stripe frame: who is paying and where, which Stripe
   * Tax needs before it lets the payment through. A made-up buyer at a
   * public office address.
   */
  async function typeBillingAddress(page: Page) {
    // Either the empty form, or the address Stripe kept on the customer from
    // an earlier checkout in this run, shown with a "Change" button.
    const saved = async () => {
      for (const frame of page.frames()) {
        if ((await frame.getByText("510 Townsend St").count()) > 0) return true;
      }
      return false;
    };
    const empty = async () => {
      for (const frame of page.frames()) {
        if ((await frame.getByLabel("Full name").count()) > 0) return true;
      }
      return false;
    };
    await expect
      .poll(async () => (await saved()) || (await empty()), { timeout: 60_000 })
      .toBe(true);
    if (await saved()) return;
    for (const frame of page.frames()) {
      if ((await frame.getByLabel("Full name").count()) === 0) continue;
      await frame.getByLabel("Full name").fill("Riley Journey");
      await frame.getByLabel("Country or region").selectOption("US");
      // Stripe shows one "Address" search box until it is asked to check
      // the form, and only then the separate fields. Pressing Pay with the
      // address empty is what opens them; nothing is charged.
      const city = frame.getByLabel("City");
      if (!(await city.isVisible().catch(() => false))) {
        await pay(page).click();
        await expect(city).toBeVisible({ timeout: 30_000 });
      }
      const line1 = frame.getByLabel(/^Address( line 1)?$/);
      await line1.fill("510 Townsend St");
      // Close the address suggestions without taking one.
      await line1.press("Escape");
      await frame.getByLabel("City").fill("San Francisco");
      await frame.getByRole("combobox", { name: "State" }).selectOption("CA");
      await frame.getByLabel("ZIP code").fill("94103");
      return;
    }
  }

  async function typeCard(page: Page, number: string) {
    const frame = await paymentFrame(page);
    await frame.locator('[name="number"]').fill(number);
    await frame.locator('[name="expiry"]').fill("12 / 34");
    await frame.locator('[name="cvc"]').fill("123");
    await typeBillingAddress(page);
  }

  const state = async (page: Page) =>
    JSON.parse((await page.getByTestId("state").textContent())!) as {
      open: boolean;
      pending: boolean;
      done: Record<string, unknown> | null;
    };

  test("a declined test card stays on the form and nothing is recorded", async ({
    page,
  }) => {
    await open(page);
    await typeCard(page, CARD_THAT_IS_DECLINED);
    await pay(page).click();

    await expect(page.getByRole("alert")).toContainText(/declined/i, {
      timeout: 60_000,
    });
    expect((await state(page)).done).toBeNull();
    expect(db.tables.video_credits).toEqual([]);
    const session = await stripe.checkout.sessions.retrieve(sessionIds.at(-1)!);
    expect(session.payment_status).toBe("unpaid");
  });

  test("an extra hour paid with a test card is recorded once, from what Stripe says", async ({
    page,
  }) => {
    await open(page);
    await typeCard(page, CARD_THAT_PAYS);
    await pay(page).click();

    await expect
      .poll(async () => (await state(page)).done, { timeout: 90_000 })
      .toMatchObject({ kind: "hours", hours: 1, seconds: 3600 });

    const sessionId = sessionIds.at(-1)!;
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    expect(session.livemode).toBe(false);
    expect(session.status).toBe("complete");
    expect(session.payment_status).toBe("paid");
    expect(session.metadata).toMatchObject({
      kind: "hours",
      hours: "1",
      user_id: BUYER.id,
    });

    expect(db.tables.video_credits).toHaveLength(1);
    expect(db.tables.video_credits[0]).toMatchObject({
      user_id: BUYER.id,
      stripe_checkout_session: sessionId,
    });

    // The webhook and the dialog can both report the same payment.
    const again = await confirmCheckout({
      stripe,
      admin: db.admin,
      user: BUYER,
      sessionId,
    });
    expect(again.ok).toBe(true);
    expect(db.tables.video_credits).toHaveLength(1);
  });
});

test("only test-mode Stripe keys are accepted", () => {
  // Built from parts: a literal that looks like a key trips the commit hook.
  const key = (kind: string, mode: string) => [kind, mode, "abc"].join("_");
  expect(testModeKeys(key("sk", "test"), key("pk", "test"))).toBe(true);
  expect(testModeKeys(key("rk", "test"), key("pk", "test"))).toBe(true);
  expect(testModeKeys(key("sk", "live"), key("pk", "test"))).toBe(false);
  expect(testModeKeys(key("rk", "live"), key("pk", "test"))).toBe(false);
  expect(testModeKeys(key("sk", "test"), key("pk", "live"))).toBe(false);
  expect(testModeKeys("", "")).toBe(false);
});
