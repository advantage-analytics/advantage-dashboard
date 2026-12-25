import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The number on the report's flag is points AND games, as the film room and
 * the Matches list count them. A match nobody has counted is counted by the
 * server; it never shows the games alone, as it once did.
 */
const DETAIL = "@/components/dashboard/matches/match-detail/";
let harness: Awaited<ReturnType<typeof startStyledHarness>>;
test.beforeAll(async () => {
  const mocks = resolve("tests/fixtures/report-flag-browser-mocks.tsx");
  harness = await startStyledHarness("tests/fixtures/report-flag-harness.tsx", {
    alias: {
      "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
      "@/components/dashboard/matches/match-data-provider$": mocks,
      [`${DETAIL}match-report-context$`]: mocks,
      [`${DETAIL}use-match-ask-href$`]: mocks,
    },
  });
});
test.afterAll(() => harness?.close());

const asked = () => (window as unknown as { asked: string[] }).asked;

test("a match with no count is counted by the server", async ({ page }) => {
  await page.goto(harness.origin);
  await expect(
    page.getByRole("button", { name: "14 to check. Check match" }),
  ).toBeVisible();
  expect(await page.evaluate(asked)).toEqual(["m-1"]);
});

test("a stored count is shown as it is, and not counted again", async ({
  page,
}) => {
  await page.goto(`${harness.origin}/?stored=5`);
  await expect(
    page.getByRole("button", { name: "5 to check. Check match" }),
  ).toBeVisible();
  expect(await page.evaluate(asked)).toEqual([]);
});
