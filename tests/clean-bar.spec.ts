import { expect, test } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The bar after a save has 320px for its words, Undo and Keep checking. Once
 * Undo asks "Yes, undo it", the words no longer fit and read "Report up…".
 */
let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/clean-bar-harness.tsx",
  ));
});
test.afterAll(async () => {
  await close?.();
});

test("asking to undo takes the line, and looking away gives it back", async ({
  page,
}) => {
  await page.goto(origin);
  const saved = page.getByText("Report updated");
  const undo = page.locator("[data-clean-undo]");
  await expect(saved).toBeVisible();

  await undo.click();
  await expect(undo).toHaveText("Yes, undo it");
  await expect(undo).toBeFocused();
  await expect(saved).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-undone");

  await undo.blur();
  await expect(saved).toBeVisible();
  await expect(undo).toHaveText("Undo");

  await undo.click();
  await undo.click();
  await expect(page.locator("body")).toHaveAttribute("data-undone", "yes");
});

test("a match all checked keeps its bar, with Edit point for the open point", async ({
  page,
}) => {
  await page.goto(`${origin}?state=checked`);
  await expect(page.getByText("All checked")).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit point" });
  await expect(edit).toBeVisible();
  await edit.click();
  await expect(page.locator("body")).toHaveAttribute("data-started", "yes");
});

test("all checked with no point open, the button does not promise one", async ({
  page,
}) => {
  await page.goto(`${origin}?state=checked-none`);
  await expect(page.locator("[data-clean-action]")).toHaveText("Edit points");
});

test("not started it says Check match, and part way Keep checking", async ({
  page,
}) => {
  for (const [state, label] of [
    ["new", "Check match"],
    ["some", "Keep checking"],
  ]) {
    await page.goto(`${origin}?state=${state}`);
    await expect(page.getByText("2 to check")).toBeVisible();
    await expect(page.locator("[data-clean-action]")).toHaveText(label);
  }
});
