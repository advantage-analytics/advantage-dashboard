import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The report's ⋯ menu: only what works, and how much is left to check as the
 * points count it now. The number saved with the match can be older than the
 * checks, so it is never the one shown.
 */
const DETAIL = "@/components/dashboard/matches/match-detail/";
let harness: Awaited<ReturnType<typeof startStyledHarness>>;
test.beforeAll(async () => {
  const mocks = resolve("tests/fixtures/report-menu-browser-mocks.tsx");
  harness = await startStyledHarness("tests/fixtures/report-menu-harness.tsx", {
    alias: {
      "next/navigation": resolve(
        "tests/fixtures/next-navigation-browser-mock.ts",
      ),
      "next/dynamic": resolve("tests/fixtures/next-dynamic-browser-mock.tsx"),
      "@/components/dashboard/matches/match-data-provider$": mocks,
      [`${DETAIL}match-report-context$`]: mocks,
      [`${DETAIL}use-match-sides$`]: mocks,
      // Fetched only once their row is chosen; only Edit match is here.
      "@/components/dashboard/matches/match-actions/edit-match-dialog$": mocks,
      "@/components/dashboard/matches/match-actions/delete-match-dialog$":
        mocks,
      "@/components/dashboard/billing/plan-checkout-dialog$": mocks,
    },
  });
});
test.afterAll(() => harness?.close());

const asked = () => (window as unknown as { asked: string[] }).asked;
async function openMenu(page: Page, query = "") {
  await page.goto(`${harness.origin}/${query}`);
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
}
const rows = (page: Page) => page.getByRole("menuitem");

test("an unverified match: check, edit, verify, then delete", async ({
  page,
}) => {
  await openMenu(page, "?stored=5&now=15");
  await expect(rows(page)).toHaveText([
    /^Check match\s*15 to check$/,
    "Edit match",
    /^Get this match verified/,
    "Delete match",
  ]);
  // Counted as the menu opened; the saved 5 was never drawn.
  expect(await page.evaluate(asked)).toEqual(["m-1"]);
  await rows(page).first().click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", "yes");
});

test("all checked, the row edits points and carries no number", async ({
  page,
}) => {
  await openMenu(page, "?stored=0&now=0");
  await expect(rows(page).first()).toHaveText("Edit points");
});

test("a match nobody has counted is counted before the menu opens", async ({
  page,
}) => {
  await page.goto(harness.origin);
  await expect.poll(() => page.evaluate(asked)).toEqual(["m-1"]);
});

test("an edit makes the menu count again, since a score changes the games", async ({
  page,
}) => {
  await openMenu(page, "?stored=5&now=15");
  await expect(rows(page).first()).toHaveText(/15 to check/);
  await rows(page).nth(1).click();
  await page.getByRole("button", { name: "Save the edit" }).click();
  await page.getByRole("button", { name: "More" }).click();
  await expect.poll(() => page.evaluate(asked)).toEqual(["m-1", "m-1"]);
});

test("a verified match offers no checking, and says the score is locked", async ({
  page,
}) => {
  await openMenu(page, "?verified=1&stored=5");
  await expect(rows(page)).toHaveText([
    /^Edit match\s*Score is locked$/,
    "Delete match",
  ]);
  expect(await page.evaluate(asked)).toEqual([]);

  await openMenu(page, "?verified=1&admin=1");
  await expect(rows(page).first()).toHaveText("Compare with the analyst");
});
