import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * "Match details" in the console's ⋯: an admin fixes the upload's details on a
 * match that has no card on the board. The real console and dialog, styled, on
 * a made-up match.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-session-details-harness.tsx",
    {
      alias: {
        "next/link$": resolve("tests/fixtures/next-link-browser-mock.tsx"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

test.use({ viewport: { width: 1280, height: 800 } });

const menu = (page: Page) => page.locator("[data-label-rail-session-menu]");
const item = (page: Page) =>
  page.getByRole("menuitem", { name: "Match details" });
const details = (page: Page) => page.locator("[data-match-details]");
const scoring = (page: Page) =>
  page.locator("[data-label-rail-progress]").getAttribute("data-match-format");

test("a changed detail is saved, and the console takes it up", async ({
  page,
}) => {
  await page.goto(origin);
  const before = await scoring(page);
  const wasAd = before!.startsWith("Ad");
  await menu(page).click();
  await item(page).click();
  await expect(details(page)).toBeVisible();

  await page.locator('[data-match-detail="rules"] button').click();
  await page.getByRole("button", { name: /^Scoring/ }).click();
  await page.getByRole("menuitemradio", { checked: false }).first().click();
  await expect
    .poll(() => page.evaluate(() => window.saved.map(([name]) => name)))
    .toEqual(["saveFields"]);

  // The page read again brings the new scoring, and the console draws it.
  await page.evaluate((ad) => window.serverRead({ adScoring: ad }), !wasAd);
  await expect.poll(() => scoring(page)).not.toBe(before);
  // The dialog stays up over it.
  await expect(details(page)).toBeVisible();
});

test("a read nothing asked for leaves the console as it is", async ({
  page,
}) => {
  await page.goto(origin);
  await page
    .locator("[data-label-console]")
    .evaluate((node) => node.setAttribute("data-kept", ""));
  await page.evaluate(() => window.serverRead());
  await page.waitForTimeout(100);
  await expect(page.locator("[data-kept]")).toHaveCount(1);
});

test("without the details' actions, as for a labeller, there is no item", async ({
  page,
}) => {
  await page.goto(`${origin}/?labeller`);
  await menu(page).click();
  await expect(
    page.getByRole("menuitem", { name: "Keyboard shortcuts" }),
  ).toBeVisible();
  await expect(item(page)).toHaveCount(0);
});
