import { expect, test } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The feature tours' steps in a real browser: a target brought to the page by
 * its `reach`, a hidden one passed over, a step whose target never comes left
 * out of the count, and the end said once.
 */

let harness: Awaited<ReturnType<typeof startStyledHarness>>;
test.beforeAll(async () => {
  harness = await startStyledHarness(
    "tests/fixtures/feature-steps-harness.tsx",
  );
});
test.afterAll(async () => {
  await harness?.close();
});

test("walks the steps that are on the page and ends once", async ({ page }) => {
  await page.goto(harness.origin);
  const card = page.getByRole("dialog");
  await expect(card.getByText("First", { exact: true })).toBeVisible();
  await expect(page.locator("#way")).toHaveText("Way 1");
  await expect(page.locator("#first")).toHaveAttribute("data-tour-active", "");

  await card.getByRole("button", { name: "Next" }).click();
  await expect(card.getByText("Third", { exact: true })).toBeVisible();
  await expect(card.getByText("2 of 2")).toBeVisible();
  await expect(page.locator("#first")).not.toHaveAttribute("data-tour-active");

  await card.getByRole("button", { name: "Done" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator("#ended")).toHaveText("1");
});

test("Escape ends it", async ({ page }) => {
  await page.goto(harness.origin);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#ended")).toHaveText("1");
});

test("a menu opened as the card closes keeps its focus", async ({ page }) => {
  await page.goto(harness.origin);
  await page.locator("#menu-button").focus();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator("#menu-button").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Focus is handed back a task after the card unmounts.
  await page.waitForTimeout(100);
  await expect(page.getByRole("menu")).toBeFocused();
});
