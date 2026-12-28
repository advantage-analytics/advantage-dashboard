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

test("Undo names how many fixes it takes back", async ({ page }) => {
  for (const [fixes, label] of [
    [6, "Undo all 6 fixes"],
    [1, "Undo 1 fix"],
  ] as const) {
    await page.goto(`${origin}?fixes=${fixes}`);
    const undo = page.locator("[data-clean-undo]");
    await undo.click();
    await expect(undo).toHaveText(label);
  }
});

test("while checking it says where the saving is, and what leaving does", async ({
  page,
}) => {
  const action = page.locator("[data-clean-action]");
  for (const [status, words] of [
    ["saved", "Saved"],
    ["waiting", "Saved on this device"],
    ["saving", "Saving…"],
    ["offline", "Offline. Saved on this device"],
    ["retrying", "Couldn't save. Trying again…"],
    ["changed", "This match changed somewhere else. Reload"],
  ]) {
    await page.goto(`${origin}?status=${status}&width=480`);
    await expect(page.locator("[data-clean-bar]")).toContainText(words);
    await expect(action).toHaveText("Finish later");
  }
  await page.goto(`${origin}?status=saved&width=480`);
  await action.hover();
  await expect(
    page.getByText("Your fixes are saved and the stats are up to date."),
  ).toBeVisible();
  await page.goto(`${origin}?status=saved&left=0&width=480`);
  await expect(page.getByText("All checked")).toBeVisible();
  await expect(action).toHaveText("Finish");
  await action.hover();
  await expect(
    page.getByText("Writes a new summary from your fixes."),
  ).toBeVisible();
});
