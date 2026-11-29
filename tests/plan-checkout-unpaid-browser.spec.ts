import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A checkout whose payment answer was lost, on the real dialog and payment
 * form with Stripe's bindings mocked. Pay comes back only on the same session,
 * and only once the server says it is open and unpaid; a new session always
 * names the one it takes the place of.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  const stripe = resolve("tests/fixtures/stripe-checkout-browser-mock.tsx");
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/plan-checkout-harness.tsx",
    {
      alias: {
        "@stripe/react-stripe-js/checkout$": stripe,
        "@stripe/stripe-js$": stripe,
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
});

type Answer = { status: number; body: unknown };
const session = (status: string, paymentStatus: string): Answer => ({
  status: 409,
  body: {
    error: "The payment hasn't gone through yet.",
    code: "not_paid",
    detail: { status, paymentStatus },
  },
});
const UNPAID = session("open", "unpaid");
const EXPIRED = session("expired", "unpaid");
const SETTLING = session("complete", "unpaid");
const DOWN: Answer = {
  status: 503,
  body: { error: "down", code: "checkout_unavailable" },
};
const PAID: Answer = {
  status: 200,
  body: {
    kind: "hours",
    hours: 1,
    seconds: 3600,
    expiresAt: "2028-04-29T00:00:00.000Z",
  },
};

/** The two endpoints: `confirm` is whatever `server.confirm` is now. */
async function open(page: Page) {
  const server = {
    confirm: UNPAID,
    checkout: null as Answer | null,
    confirms: [] as string[],
    checkouts: [] as Record<string, unknown>[],
  };
  let sessions = 0;
  await page.route("**/api/billing/confirm", async (route) => {
    server.confirms.push(route.request().postDataJSON().sessionId);
    await route.fulfill({
      status: server.confirm.status,
      json: server.confirm.body,
    });
  });
  await page.route("**/api/billing/checkout", async (route) => {
    server.checkouts.push(route.request().postDataJSON());
    const scripted = server.checkout;
    server.checkout = null;
    if (scripted) {
      await route.fulfill({ status: scripted.status, json: scripted.body });
      return;
    }
    sessions += 1;
    await route.fulfill({
      json: {
        clientSecret: `secret_${sessions}`,
        sessionId: `cs_test_session000${sessions}`,
        firstMonthDiscount: false,
      },
    });
  });
  await page.goto(origin);
  return server;
}

const state = async (page: Page) =>
  JSON.parse((await page.getByTestId("state").textContent())!) as {
    open: boolean;
    pending: boolean;
    done: unknown;
  };
const secrets = (page: Page) => page.evaluate(() => window.__stripe.secrets);
const pay = (page: Page) => page.getByRole("button", { name: /^Pay \$35/ });

/** Into the payment step, a card typed, and Pay pressed with a lost answer. */
async function payAndLoseTheAnswer(page: Page) {
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await page.getByLabel("Card number").fill("4242");
  await page.evaluate(() => void window.__stripe.confirms.push("throw"));
  await pay(page).click();
}

test("open and unpaid: the same form, the card still in it, and Pay charges that session", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const server = await open(page);
  await payAndLoseTheAnswer(page);
  await expect(page.getByText("Adding 1 extra hour")).toBeVisible();
  // No Pay while it is being looked up.
  await expect(pay(page)).toBeHidden();

  await expect(page.getByRole("alert")).toHaveText(
    "The payment couldn't be made. Try again in a moment.",
    { timeout: 20_000 },
  );
  expect(server.confirms).toHaveLength(6);
  await expect(page.getByLabel("Card number")).toHaveValue("4242");
  await expect(pay(page)).toBeEnabled();
  expect(await state(page)).toMatchObject({ open: true, pending: false });
  expect(await secrets(page)).toEqual(["secret_1"]);

  server.confirm = PAID;
  await pay(page).click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ open: false, done: { kind: "hours", hours: 1 } });
  // One session, start to finish.
  expect(server.checkouts).toHaveLength(1);
  expect(new Set(server.confirms)).toEqual(new Set(["cs_test_session0001"]));
});

test("left for the rows instead: the next checkout closes it first", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const server = await open(page);
  await payAndLoseTheAnswer(page);
  await expect(page.getByRole("alert")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Back|Change/ }).click();
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page.getByLabel("Card number")).toHaveValue("");
  expect(server.checkouts).toEqual([
    { kind: "hours", hours: 1 },
    { kind: "hours", hours: 1, replaces: "cs_test_session0001" },
  ]);
  // That one is settled: a third names nothing.
  await page.getByRole("button", { name: /Back|Change/ }).click();
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect.poll(() => server.checkouts.length).toBe(3);
  expect(server.checkouts[2]).toEqual({ kind: "hours", hours: 1 });
});

test("unknown: pending, no Pay, and Check again finds it unpaid or paid", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const server = await open(page);
  server.confirm = DOWN;
  await payAndLoseTheAnswer(page);
  const again = page.getByRole("button", { name: "Check again" });
  await expect(again).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByText("We couldn't confirm your payment yet."),
  ).toBeVisible();
  await expect(pay(page)).toHaveCount(0);
  expect((await state(page)).pending).toBe(true);
  await page.screenshot({ path: test.info().outputPath("pending.png") });

  // Still unknown, and settling, are both still pending.
  for (const answer of [DOWN, SETTLING]) {
    server.confirm = answer;
    await again.click();
    await expect(again).toBeEnabled();
    expect((await state(page)).pending).toBe(true);
  }
  // Closed and reopened, it is still where it was.
  await page.getByRole("button", { name: "Close" }).first().click();
  await page.getByRole("button", { name: "Buy hours" }).click();
  await expect(again).toBeVisible();

  server.confirm = UNPAID;
  await again.click();
  await expect(pay(page)).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveText(
    "The payment couldn't be made. Try again in a moment.",
  );
  expect((await state(page)).pending).toBe(false);
  // The same session, opened again.
  expect(await secrets(page)).toEqual(["secret_1", "secret_1"]);
  expect(server.checkouts).toHaveLength(1);

  server.confirm = PAID;
  await pay(page).click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ done: { kind: "hours" } });
});

test("unknown, then paid: Check again records it", async ({ page }) => {
  test.setTimeout(60_000);
  const server = await open(page);
  server.confirm = DOWN;
  await payAndLoseTheAnswer(page);
  const again = page.getByRole("button", { name: "Check again" });
  await expect(again).toBeVisible({ timeout: 20_000 });
  server.confirm = PAID;
  await again.click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ open: false, pending: false, done: { kind: "hours" } });
});

test("expired unpaid: back to the rows with the sentence, free to start again", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const server = await open(page);
  server.confirm = EXPIRED;
  await payAndLoseTheAnswer(page);
  await expect(
    page.getByRole("button", { name: /Continue to pay/ }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("alert")).toHaveText(
    "The payment couldn't be made. Try again in a moment.",
  );
  expect((await state(page)).pending).toBe(false);
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect.poll(() => server.checkouts.length).toBe(2);
  expect(server.checkouts[1]).not.toHaveProperty("replaces");
});

test("a reload while unknown: the next checkout names it, and one that was paid is recorded instead", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const server = await open(page);
  server.confirm = DOWN;
  await payAndLoseTheAnswer(page);
  await expect(page.getByRole("button", { name: "Check again" })).toBeVisible({
    timeout: 20_000,
  });

  await page.reload();
  server.checkout = {
    status: 409,
    body: { error: "Your last payment went through.", code: "payment_found" },
  };
  server.confirm = PAID;
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ open: false, done: { kind: "hours", hours: 1 } });
  expect(server.checkouts[1]).toEqual({
    kind: "hours",
    hours: 1,
    replaces: "cs_test_session0001",
  });
  // Settled: the next purchase is its own.
  await page.getByRole("button", { name: "Buy hours" }).click();
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect.poll(() => server.checkouts.length).toBe(3);
  expect(server.checkouts[2]).toEqual({ kind: "hours", hours: 1 });
});

test("a reload while Stripe is still being asked: the next checkout names it", async ({
  page,
}) => {
  const server = await open(page);
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await page.evaluate(() => void window.__stripe.confirms.push("hang"));
  await pay(page).click();
  await expect(page.getByRole("button", { name: "Paying…" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect.poll(() => server.checkouts.length).toBe(2);
  expect(server.checkouts[1]).toEqual({
    kind: "hours",
    hours: 1,
    replaces: "cs_test_session0001",
  });
});

test("a declined card stays on the form, as before", async ({ page }) => {
  const server = await open(page);
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await page.evaluate(() => void window.__stripe.confirms.push("decline"));
  await pay(page).click();
  await expect(page.getByRole("alert")).toHaveText("Your card was declined.");
  expect(server.confirms).toEqual([]);
});
