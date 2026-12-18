import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Board 2b on the real dialog: "Have a code?", Apply, the strip, and the code
 * carried to checkout. The two endpoints are mocked; every price comes from
 * the view model and the server's answers.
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
const RIVERA: Answer = {
  status: 200,
  body: {
    affiliateType: "coach",
    ownerName: "Coach Rivera",
    firstMonthGranted: true,
  },
};

async function open(page: Page, answer: Answer) {
  const server = {
    codes: [] as unknown[],
    checkouts: [] as Record<string, unknown>[],
  };
  await page.route("**/api/billing/checkout/code", async (route) => {
    server.codes.push(route.request().postDataJSON());
    await route.fulfill({ status: answer.status, json: answer.body });
  });
  await page.route("**/api/billing/checkout", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    server.checkouts.push(body);
    await route.fulfill({
      json: {
        clientSecret: "secret_1",
        sessionId: "cs_test_session0001",
        firstMonthDiscount: typeof body.code === "string",
      },
    });
  });
  await page.goto(`${origin}/?plan&code`);
  return server;
}

const field = (page: Page) => page.getByLabel("Code", { exact: true });
const cont = (page: Page) =>
  page.getByRole("button", { name: /Continue to pay/ });

test("a coach's code takes 10% off for 12 months and travels with checkout", async ({
  page,
}) => {
  const server = await open(page, RIVERA);
  await expect(cont(page)).toHaveText(/Continue to pay \$49/);
  await page.getByRole("button", { name: "Have a code?" }).click();
  await expect(field(page)).toBeFocused();
  await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  await field(page).fill("coachrivera");
  await expect(field(page)).toHaveValue("COACHRIVERA");
  await field(page).press("Enter");

  await expect(page.getByText("Coach Rivera's code")).toBeVisible();
  await expect(
    page.getByText("· 10% off your plan for 12 months"),
  ).toBeVisible();
  await expect(cont(page)).toHaveText(/Continue to pay \$44.10/);
  // Sent as typed; matching ignores case.
  expect(server.codes).toEqual([{ code: "coachrivera" }]);

  await cont(page).click();
  await expect.poll(() => server.checkouts.length).toBe(1);
  expect(server.checkouts[0]).toMatchObject({
    kind: "plan",
    plan: "player",
    period: "monthly",
    code: "coachrivera",
  });
  // The pay step's figures are Stripe's mock's from here: its discount row
  // is plan-checkout-view.spec.ts's (board 2b, 10).
});

test("Remove goes back to the link and list price", async ({ page }) => {
  await open(page, RIVERA);
  await page.getByRole("button", { name: "Have a code?" }).click();
  await field(page).fill("coachrivera");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(cont(page)).toHaveText(/\$44.10/);
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(
    page.getByRole("button", { name: "Have a code?" }),
  ).toBeVisible();
  await expect(cont(page)).toHaveText(/Continue to pay \$49/);
});

test("a refused code shows its words, keeps the price, and editing clears it", async ({
  page,
}) => {
  const words =
    "We don't know that code. Check the spelling, or leave it blank.";
  await open(page, {
    status: 404,
    body: { error: words, code: "invalid_code", detail: { reason: "unknown" } },
  });
  await page.getByRole("button", { name: "Have a code?" }).click();
  await field(page).fill("COACHRIVRA");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("alert")).toHaveText(words);
  await expect(cont(page)).toHaveText(/Continue to pay \$49/);
  await expect(cont(page)).toBeEnabled();
  await field(page).fill("COACHRIVER");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an empty field closes back to the link when left", async ({ page }) => {
  await open(page, RIVERA);
  await page.getByRole("button", { name: "Have a code?" }).click();
  await field(page).blur();
  await expect(
    page.getByRole("button", { name: "Have a code?" }),
  ).toBeVisible();
});
