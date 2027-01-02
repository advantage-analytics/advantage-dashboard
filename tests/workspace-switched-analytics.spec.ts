import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * `workspace_switched`. A coach switched workspace ~30 times on 2027-01-01,
 * and on 2027-01-02 a switch made on a match page dropped him on /dashboard
 * and he had to reopen the match. Nothing recorded a switch, so the daily
 * report could neither count them nor see which page they were made on: the
 * action redirects, and the next `$pageview` is the new workspace's home.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/workspace-switch-harness.tsx",
    {
      alias: {
        "@/lib/workspace/actions$": resolve(
          "tests/fixtures/workspace-switch-actions-mock.ts",
        ),
        "@/lib/posthog-client$": resolve(
          "tests/fixtures/posthog-client-browser-mock.ts",
        ),
        "posthog-js$": resolve("tests/fixtures/posthog-browser-mock.ts"),
        "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
      },
    },
  ));
});

test.afterAll(async () => {
  await close?.();
});

const MATCH = "2ae97e27-0000-4000-8000-000000000000";
const TEAM_ID = "22222222-2222-4222-8222-222222222222";

async function open(page: Page, path: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}${path}`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  return errors;
}

const switchEvents = (page: Page) =>
  page.evaluate(() =>
    (window.capturedEvents ?? []).filter(
      (entry) => entry.event === "workspace_switched",
    ),
  );

const switchCalls = (page: Page) =>
  page.evaluate(() => window.workspaceSwitchCalls ?? []);

test("the sidebar's switch names both kinds and the page it left, ids collapsed", async ({
  page,
}) => {
  const errors = await open(page, `/dashboard/matches/${MATCH}`);
  await page.getByRole("button", { name: /Switch workspace/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /State University/ })
    .click();

  await expect.poll(() => switchCalls(page)).toEqual([TEAM_ID]);
  expect(await switchEvents(page)).toEqual([
    {
      event: "workspace_switched",
      properties: {
        from_kind: "personal",
        to_kind: "team",
        from_path: "/dashboard/matches/[id]",
        surface: "sidebar",
      },
    },
  ]);
  expect(errors).toEqual([]);
});

test("the profile menu's switch is told apart by its surface", async ({
  page,
}) => {
  await open(page, "/dashboard/settings");
  await page
    .getByRole("region", { name: "Profile menu" })
    .getByRole("option", { name: /State University/ })
    .click();

  await expect.poll(() => switchCalls(page)).toEqual([TEAM_ID]);
  expect(await switchEvents(page)).toEqual([
    {
      event: "workspace_switched",
      properties: {
        from_kind: "personal",
        to_kind: "team",
        from_path: "/dashboard/settings",
        surface: "profile_menu",
      },
    },
  ]);
});

test("picking the workspace already active is not a switch", async ({
  page,
}) => {
  await open(page, "/dashboard");
  await page
    .getByRole("region", { name: "Profile menu" })
    .getByRole("option", { name: /Personal/ })
    .click();

  expect(await switchCalls(page)).toEqual([]);
  expect(await switchEvents(page)).toEqual([]);
});
