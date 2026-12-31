import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The label console on a hard load (PostHog issue 01a2c856, React #418 on
 * /label/[sessionId]): the server draws the page with no storage, and the
 * browser hydrates it with whatever the console's own fixes left there. The
 * rail's flag count read those kept keys in a `useState` initialiser, so a
 * fix this browser had already tried drew "3" over the server's "2".
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-hydration-harness.tsx",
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

async function load(page: Page, search: string) {
  await page.goto(`${origin}/${search}`);
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
  await expect(page.locator("[data-label-rail-undo]")).toBeVisible();
  // The effects after hydration, and the render they ask for.
  await page.waitForTimeout(300);
}

const flags = (page: Page) =>
  page.locator("[data-label-rail-to-check]").getAttribute("aria-label");

test("a fix this browser already tried hydrates without a mismatch, and is not run again", async ({
  page,
}) => {
  await load(page, "?kept");
  expect(await page.evaluate(() => window.recoverable)).toEqual([]);
  // Then the console draws what this browser keeps: the let's question is
  // asked, since its fix was tried here before.
  await expect.poll(() => flags(page)).toBe("3 flags to fix");
  expect(
    (await page.evaluate(() => window.calls)).filter(
      ([name]) => name === "shot" || name === "shots",
    ),
  ).toEqual([]);
});

test("a fix not tried yet still runs once the page is hydrated", async ({
  page,
}) => {
  await load(page, "");
  expect(await page.evaluate(() => window.recoverable)).toEqual([]);
  await expect
    .poll(async () =>
      (await page.evaluate(() => window.calls)).some(
        ([name]) => name === "shot" || name === "shots",
      ),
    )
    .toBe(true);
});
