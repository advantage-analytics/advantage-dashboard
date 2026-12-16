import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * T9: Add to playlist from the Video tab's "This point" card (board 1, and
 * board 2b's New playlist foot), through the real `FilmPointCard` over the
 * real report and playlists providers
 * (`fixtures/add-to-playlist-menu-harness.tsx`). Every playlist write is held
 * by the mock client until the spec settles it, so the optimistic tick and
 * the rolled-back one are both observed.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/add-to-playlist-menu-harness.tsx",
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

async function open(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/${query}`);
  await expect(page.getByRole("region", { name: "This point" })).toBeVisible();
  return errors;
}

const card = (page: Page) => page.getByRole("region", { name: "This point" });
const button = (page: Page) =>
  card(page).getByRole("button", { name: "Add to playlist" });
const menu = (page: Page) =>
  page.getByRole("menu", { name: "Add to a playlist" });
const row = (page: Page, name: string) =>
  menu(page).getByRole("menuitemradio", { name: new RegExp(`^${name}`) });

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(0);
}

test("staff get the glyph between the bookmark and copy link", async ({
  page,
}) => {
  const errors = await open(page);
  await expect(button(page)).toBeVisible();
  const labels = await card(page)
    .locator("button[aria-label]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(labels.slice(0, 3)).toEqual([
    "Bookmark this point",
    "Add to playlist",
    "Copy link to this point",
  ]);

  // The dark tooltip names it.
  await button(page).hover();
  await expect(page.getByRole("tooltip")).toContainText("Add to playlist");
  expect(errors).toEqual([]);
});

test("a personal workspace's owner gets it too", async ({ page }) => {
  await open(page, "?kind=personal");
  await expect(button(page)).toBeVisible();
});

test("players and read-only reports draw no glyph", async ({ page }) => {
  await open(page, "?role=player");
  await expect(
    card(page).getByRole("button", { name: "Copy link to this point" }),
  ).toBeVisible();
  await expect(button(page)).toHaveCount(0);

  await open(page, "?ro=1");
  await expect(button(page)).toHaveCount(0);
});

test("lists this match's playlists and ticks the ones the point is in", async ({
  page,
}) => {
  const errors = await open(page);
  await button(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(menu(page)).toContainText("Add to a playlist in this match");

  const backhand = row(page, "Dictating with the backhand");
  const returns = row(page, "Second-serve returns");
  await expect(backhand).toContainText("3 points in this match");
  await expect(returns).toContainText("4 points in this match");
  // Point 4 is in "Second-serve returns" only.
  await expect(returns).toHaveAttribute("aria-checked", "true");
  await expect(backhand).toHaveAttribute("aria-checked", "false");
  await expect(returns.locator("svg.lucide-check")).toHaveCount(1);
  await expect(backhand.locator("svg.lucide-check")).toHaveCount(0);

  // The menu ends in New playlist, in blue.
  const items = menu(page).locator('button[role^="menuitem"]');
  await expect(items).toHaveCount(3);
  await expect(items.nth(2)).toHaveText("New playlist");
  expect(errors).toEqual([]);
});

test("ticking and unticking write through the playlists context", async ({
  page,
}) => {
  await open(page);
  await button(page).click();
  const backhand = row(page, "Dictating with the backhand");

  // Tick: checked at once, and still checked once the database says yes.
  await backhand.click();
  await expect(backhand).toHaveAttribute("aria-checked", "true");
  await expect(backhand).toContainText("4 points in this match");
  await settle(page, "ok");
  await expect(backhand).toHaveAttribute("aria-checked", "true");

  // Untick it again.
  await backhand.click();
  await expect(backhand).toHaveAttribute("aria-checked", "false");
  await settle(page, "ok");
  await expect(backhand).toHaveAttribute("aria-checked", "false");
  await expect(backhand).toContainText("3 points in this match");
  await expect(menu(page).getByRole("alert")).toHaveCount(0);
});

test("a refused write restores the previous tick", async ({ page }) => {
  await open(page);
  await button(page).click();
  const backhand = row(page, "Dictating with the backhand");
  const returns = row(page, "Second-serve returns");

  await backhand.click();
  await expect(backhand).toHaveAttribute("aria-checked", "true");
  await settle(page, "refuse");
  await expect(backhand).toHaveAttribute("aria-checked", "false");
  await expect(menu(page).getByRole("alert")).toHaveText(
    "This point could not be added. Try again.",
  );

  await returns.click();
  await expect(returns).toHaveAttribute("aria-checked", "false");
  await settle(page, "refuse");
  await expect(returns).toHaveAttribute("aria-checked", "true");
  await expect(menu(page).getByRole("alert")).toHaveText(
    "This point could not be taken out. Try again.",
  );
});

test("New playlist opens a name field in place and creates it with the point", async ({
  page,
}) => {
  const errors = await open(page);
  await button(page).click();
  await menu(page).getByRole("menuitem", { name: "New playlist" }).click();

  const field = menu(page).getByRole("textbox", { name: "New playlist name" });
  await expect(field).toBeFocused();
  await expect(menu(page)).toContainText(
    "Starts with this point, hidden from players.",
  );
  const create = menu(page).getByRole("button", { name: "Create" });
  await expect(create).toBeDisabled();

  await field.fill("  Net   approaches ");
  await expect(create).toBeEnabled();
  await field.press("Enter");

  // Listed at once, while the playlist is still being made: not tickable.
  const made = row(page, "Net approaches");
  await expect(made).toHaveAttribute("aria-disabled", "true");
  await expect(
    menu(page).getByRole("menuitem", { name: "New playlist" }),
  ).toBeVisible();
  // The playlist, then (queued as soon as it lands) its first point.
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
  await page.evaluate(() => window.__playlistsSettle("ok"));
  await settle(page, "ok");
  await expect(made).not.toHaveAttribute("aria-disabled", "true");
  await expect(made).toHaveAttribute("aria-checked", "true");
  await expect(made).toContainText("1 point in this match");
  expect(errors).toEqual([]);
});

test("a refused create leaves the list as it was", async ({ page }) => {
  await open(page);
  await button(page).click();
  await menu(page).getByRole("menuitem", { name: "New playlist" }).click();
  await menu(page)
    .getByRole("textbox", { name: "New playlist name" })
    .fill("Net approaches");
  await menu(page).getByRole("button", { name: "Create" }).click();
  await expect(row(page, "Net approaches")).toHaveCount(1);
  await settle(page, "refuse");
  await expect(row(page, "Net approaches")).toHaveCount(0);
  await expect(menu(page).getByRole("alert")).toHaveText(
    "That playlist could not be made. Try again.",
  );
});

test("no playlists yet: just the New playlist foot", async ({ page }) => {
  await open(page, "?empty=1");
  await button(page).click();
  await expect(menu(page).getByRole("menuitemradio")).toHaveCount(0);
  await expect(
    menu(page).getByRole("menuitem", { name: "New playlist" }),
  ).toBeFocused();
});

test("keyboard: Enter opens, arrows walk the rows, Escape returns to the button", async ({
  page,
}) => {
  await open(page);
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await expect(row(page, "Dictating with the backhand")).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Second-serve returns")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    menu(page).getByRole("menuitem", { name: "New playlist" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Dictating with the backhand")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(
    menu(page).getByRole("menuitem", { name: "New playlist" }),
  ).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();

  // Space opens it too.
  await page.keyboard.press(" ");
  await expect(menu(page)).toBeVisible();
});
