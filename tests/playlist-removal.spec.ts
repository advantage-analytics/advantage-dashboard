import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Taking a point out of the open playlist from its own row, and Undo on the
 * strip (`playlist-removal.tsx`), through the real strip and point list
 * (`fixtures/playlist-removal-harness.tsx`). The mock client holds each write
 * until the spec settles it.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/playlist-removal-harness.tsx",
    {
      alias: {
        "@/lib/supabase/client$": resolve(
          "tests/fixtures/match-playlists-client-browser-mock.ts",
        ),
      },
    },
  ));
});

test.afterAll(async () => {
  await close?.();
});

const rows = (page: Page) =>
  page.locator('[aria-label="Point list"] [data-point-id][role=button]');
const minus = (page: Page) => page.locator("[data-remove-from-playlist]");
const line = (page: Page) => page.locator("[data-playlist-removal]");

async function open(page: Page, query = ""): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/${query}`);
  await expect(rows(page).first()).toBeVisible();
}

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBeGreaterThan(0);
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
}

async function takeOut(page: Page, index: number): Promise<void> {
  await rows(page).nth(index).hover();
  await rows(page)
    .nth(index)
    .getByRole("button", { name: "Remove from playlist" })
    .click();
}

test("the minus takes the point out at once and Undo puts it back", async ({
  page,
}) => {
  await open(page);
  await expect(rows(page)).toHaveCount(4);
  const second = await rows(page).nth(1).getAttribute("data-point-id");
  // The line joins the strip without moving anything under it.
  const listTop = async () =>
    (await page.getByLabel("Point list").first().boundingBox())!.y;
  const before = await listTop();

  await takeOut(page, 1);
  // Before the database has answered.
  await expect(rows(page)).toHaveCount(3);
  await expect(line(page)).toHaveText("Removed 1 point·Undo");
  expect(await listTop()).toBe(before);
  await settle(page, "ok");

  // A press on the minus is not a press on the row.
  expect(
    await page.evaluate(() => document.body.dataset.selected),
  ).toBeUndefined();

  await line(page).getByRole("button", { name: "Undo" }).click();
  await settle(page, "ok");
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(1)).toHaveAttribute("data-point-id", second!);
  await expect(line(page)).toHaveCount(0);
});

test("several taken out are one line and one Undo", async ({ page }) => {
  await open(page);
  await takeOut(page, 0);
  await settle(page, "ok");
  await takeOut(page, 0);
  await settle(page, "ok");
  await expect(rows(page)).toHaveCount(2);
  await expect(line(page)).toHaveText("Removed 2 points·Undo");
  await line(page).getByRole("button", { name: "Undo" }).click();
  await settle(page, "ok");
  await expect(rows(page)).toHaveCount(4);
});

test("a refused removal puts the point back and says so", async ({ page }) => {
  await open(page);
  await takeOut(page, 1);
  await expect(rows(page)).toHaveCount(3);
  await settle(page, "refuse");
  await expect(rows(page)).toHaveCount(4);
  await expect(line(page)).toHaveText(
    "That point couldn’t be removed. Try again.",
  );
});

test("Undo goes away by itself", async ({ page }) => {
  await open(page);
  await takeOut(page, 1);
  await settle(page, "ok");
  await page.mouse.move(1200, 780);
  await expect(line(page)).toHaveCount(0, { timeout: 9_000 });
  await expect(rows(page)).toHaveCount(3);
});

test("no minus for a player, or on All points", async ({ page }) => {
  await open(page, "?role=player");
  await rows(page).nth(1).hover();
  await expect(minus(page)).toHaveCount(0);
  await open(page, "?open=0");
  await rows(page).nth(1).hover();
  await expect(minus(page)).toHaveCount(0);
});

test("a refused Undo is offered again", async ({ page }) => {
  await open(page);
  await takeOut(page, 1);
  await settle(page, "ok");
  await line(page).getByRole("button", { name: "Undo" }).click();
  await settle(page, "refuse");
  await expect(rows(page)).toHaveCount(3);
  await expect(line(page)).toHaveText("Removed 1 point·Undo");
  await line(page).getByRole("button", { name: "Undo" }).click();
  await settle(page, "ok");
  await expect(rows(page)).toHaveCount(4);
});
