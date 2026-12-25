import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * T6: the playlist rows under the match report's Video row (boards 3, 3b),
 * through the real `MatchReportViewSwitcher` over the real report and
 * playlists providers (`fixtures/report-playlist-rows-harness.tsx`), with
 * every playlist write held by the mock client until the spec settles it.
 * Styled with the app's real CSS, so hover reveals and opacity are measured.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/report-playlist-rows-harness.tsx",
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

const COUNT = 8; // `approach-points.ts`'s MATCH

async function open(page: Page, query = "?tab=film"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/${query}`);
  await expect(page.getByRole("tab", { name: "Video" })).toBeVisible();
  return errors;
}

const rows = (page: Page) =>
  page.getByRole("list", { name: "Video playlists" });
const row = (page: Page, id: string) =>
  page.locator(`[data-playlist-row="${id}"]`);
const choose = (page: Page, id: string) =>
  row(page, id).locator("[data-playlist-choose]");
const eye = (page: Page, id: string) => row(page, id).getByRole("switch");
const menuButton = (page: Page, id: string) =>
  row(page, id).locator("[data-playlist-menu]");
const search = (page: Page) => page.evaluate(() => window.location.search);

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(0);
}

async function opacity(page: Page, id: string): Promise<string> {
  return menuButton(page, id).evaluate((el) => getComputedStyle(el).opacity);
}

test("nests All points, each playlist and New playlist under the Video row", async ({
  page,
}) => {
  const errors = await open(page);
  const list = rows(page);
  await expect(list).toBeVisible();
  const items = list.locator(":scope > li");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toHaveText(`All points${COUNT}`);
  await expect(items.nth(1)).toContainText("Dictating with the backhand");
  await expect(items.nth(2)).toContainText("Second-serve returns");
  await expect(items.nth(3)).toHaveText("New playlist");

  // Under Video, indented past its icon column, outside the tablist.
  const video = await page.getByRole("tab", { name: "Video" }).boundingBox();
  const block = await list.boundingBox();
  expect(block!.y).toBeGreaterThanOrEqual(video!.y + video!.height);
  expect(block!.x).toBeGreaterThan(video!.x + 15);
  await expect(page.getByRole("tablist").locator("ul")).toHaveCount(0);
  await expect(
    list.evaluate((el) => getComputedStyle(el).borderLeftWidth),
  ).resolves.toBe("1px");

  // No playlist open: All points is the current row.
  await expect(
    list.getByRole("button", { name: /^All points/ }),
  ).toHaveAttribute("aria-current", "true");
  // Counts are points: 3 and 4.
  await expect(row(page, "pl-hidden")).toContainText("4");
  await expect(
    page.getByText(
      "Players always get the video and every point. A playlist stays hidden until you turn its eye on.",
    ),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("the rows are drawn only on the Video view of a match with a video", async ({
  page,
}) => {
  await open(page, "?tab=statistics");
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole("tab", { name: "Video" }).click();
  await expect(rows(page)).toBeVisible();

  await open(page, "?tab=film&video=0");
  await expect(rows(page)).toHaveCount(0);
});

test("a row opens its playlist and All points goes back", async ({ page }) => {
  await open(page);
  await choose(page, "pl-hidden").click();
  await expect.poll(() => search(page)).toContain("pl=pl-hidden");
  await expect(choose(page, "pl-hidden")).toHaveAttribute(
    "aria-current",
    "true",
  );
  // The open row shows its ⋯ without a pointer over it.
  await page.mouse.move(900, 800);
  await expect.poll(() => opacity(page, "pl-hidden")).toBe("1");
  await expect.poll(() => opacity(page, "pl-shown")).toBe("0");

  await rows(page)
    .getByRole("button", { name: /^All points/ })
    .click();
  await expect.poll(() => search(page)).not.toContain("pl=");
});

test("the open playlist's row asks for its cover again", async ({ page }) => {
  await open(page);
  const reopens = page.getByTestId("reopens");
  // Opening one is not a reopen; the Video tab cues it by its id.
  await choose(page, "pl-hidden").click();
  await expect.poll(() => search(page)).toContain("pl=pl-hidden");
  await expect(reopens).toHaveText("0");

  await choose(page, "pl-hidden").click();
  await expect(reopens).toHaveText("1");
  await choose(page, "pl-hidden").click();
  await expect(reopens).toHaveText("2");
  expect(await search(page)).toContain("pl=pl-hidden");

  await choose(page, "pl-shown").click();
  await expect.poll(() => search(page)).toContain("pl=pl-shown");
  await expect(reopens).toHaveText("2");
});

test("the eye turns a playlist on and off for players", async ({ page }) => {
  await open(page);
  const hidden = eye(page, "pl-hidden");
  await expect(hidden).toHaveAttribute("aria-checked", "false");
  await expect(hidden).toHaveAccessibleName(
    "Show Second-serve returns to players",
  );
  // One eye throughout: its slash is drawn back, not swapped for another icon.
  const mark = await hidden.locator(".eye-mark").elementHandle();
  await expect(hidden.locator(".eye-mark")).not.toHaveAttribute("data-open");
  await hidden.click();
  await expect(hidden).toHaveAttribute("aria-checked", "true");
  await expect(hidden.locator(".eye-mark")).toHaveAttribute("data-open");
  expect(await mark!.evaluate((el) => el.isConnected)).toBe(true);
  // The mask covers the whole icon, so neither corner of the eye is cut.
  const mask = hidden.locator(".eye-mark mask");
  for (const [name, value] of Object.entries({ x: "0", y: "0", width: "24" })) {
    await expect(mask).toHaveAttribute(name, value);
  }
  await settle(page, "ok");
  await expect(hidden).toHaveAttribute("aria-checked", "true");

  // A refused change turns the eye back and says so.
  await hidden.click();
  await expect(hidden).toHaveAttribute("aria-checked", "false");
  await settle(page, "refuse");
  await expect(hidden).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("alert")).toContainText("could not be changed");
});

test("turning on a playlist with replies asks first, in one sentence", async ({
  page,
}) => {
  await open(page, "?tab=film&replies=7");
  const hidden = eye(page, "pl-hidden");
  await hidden.click();
  const dialog = page.getByRole("alertdialog", {
    name: "Show this playlist to your players?",
  });
  await expect(dialog).toContainText("They will also see its 7 replies.");
  // However long the chat is, the dialog does not carry it.
  await expect(dialog.locator("[data-note]")).toHaveCount(0);
  // Cancel leaves it hidden, and nothing was written.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(hidden).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => window.__playlistsQueued())).toBe(0);

  await hidden.click();
  await dialog.getByRole("button", { name: "Show playlist" }).click();
  await settle(page, "ok");
  await expect(hidden).toHaveAttribute("aria-checked", "true");
  // Hiding it asks nothing.
  await hidden.click();
  await settle(page, "ok");
  await expect(hidden).toHaveAttribute("aria-checked", "false");
});

test("one reply reads as one, and an unread chat never turns it on", async ({
  page,
}) => {
  await open(page, "?tab=film&replies=1");
  await page.evaluate(() => {
    window.__repliesFail = true;
  });
  const hidden = eye(page, "pl-hidden");
  await hidden.click();
  await expect(page.getByRole("alert")).toContainText("could not be changed");
  await expect(hidden).toHaveAttribute("aria-checked", "false");

  await page.evaluate(() => {
    window.__repliesFail = false;
  });
  await hidden.click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "They will also see its 1 reply.",
  );
});

test("the eye answers at once while the replies are still loading", async ({
  page,
}) => {
  await open(page, "?tab=film&replies=1");
  await page.evaluate(() => {
    window.__repliesHold = true;
  });
  const hidden = eye(page, "pl-hidden");
  const dialog = page.getByRole("alertdialog");
  await hidden.click();
  await expect(hidden).toHaveAttribute("aria-checked", "true");
  // Pressed again, it closes, and the answer coming in asks nothing.
  await hidden.click();
  await expect(hidden).toHaveAttribute("aria-checked", "false");
  await hidden.click();
  await expect(hidden).toHaveAttribute("aria-checked", "true");
  // Nothing is shown to players before the coach has been asked.
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__playlistsQueued())).toBe(0);
  await page.evaluate(() => {
    window.__repliesHold = false;
  });
  await expect(dialog).toContainText("They will also see its 1 reply.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(hidden).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => window.__playlistsQueued())).toBe(0);
});

test("Rename turns the row into a field in place", async ({ page }) => {
  await open(page);
  await row(page, "pl-shown").hover();
  await expect.poll(() => opacity(page, "pl-shown")).toBe("1");
  await menuButton(page, "pl-shown").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();

  const field = page.getByRole("textbox", { name: "Rename playlist" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Dictating with the backhand");
  // In the row's own place, inside the list.
  await expect(row(page, "pl-shown").getByRole("textbox")).toHaveCount(1);
  await field.fill("  Backhand   down the line ");
  await field.press("Enter");
  await expect(choose(page, "pl-shown")).toHaveText("Backhand down the line");
  await expect(choose(page, "pl-shown")).toBeFocused();
  await settle(page, "ok");
  await expect(choose(page, "pl-shown")).toHaveText("Backhand down the line");

  // Escape leaves the name as it was and writes nothing.
  await row(page, "pl-shown").hover();
  await menuButton(page, "pl-shown").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Rename playlist" }).fill("Nope");
  await page.keyboard.press("Escape");
  await expect(choose(page, "pl-shown")).toHaveText("Backhand down the line");
  expect(await page.evaluate(() => window.__playlistsQueued())).toBe(0);
});

test("Delete asks first, then removes the playlist", async ({ page }) => {
  await open(page, "?tab=film&pl=pl-hidden");
  await menuButton(page, "pl-hidden").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();

  const dialog = page.getByRole("alertdialog", {
    name: "Delete this playlist?",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Second-serve returns");
  // Cancel changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, "pl-hidden")).toHaveCount(1);

  await menuButton(page, "pl-hidden").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete playlist" }).click();
  await settle(page, "ok");
  await expect(dialog).toBeHidden();
  await expect(row(page, "pl-hidden")).toHaveCount(0);
  // The open playlist is gone, so the report is back on All points.
  await expect.poll(() => search(page)).not.toContain("pl=");
  await expect(
    rows(page).getByRole("button", { name: /^All points/ }),
  ).toHaveAttribute("aria-current", "true");
});

test("New playlist names an empty, hidden playlist in place", async ({
  page,
}) => {
  await open(page);
  await rows(page).getByRole("button", { name: "New playlist" }).click();
  const field = page.getByRole("textbox", { name: "New playlist name" });
  await expect(field).toBeFocused();
  await expect(
    page.getByText(
      "Name it and press Enter. It starts empty and hidden from players; add points from the list or a filter.",
    ),
  ).toBeVisible();

  // An empty name makes nothing.
  await field.press("Enter");
  await expect(field).toHaveCount(0);
  expect(await page.evaluate(() => window.__playlistsQueued())).toBe(0);

  await rows(page).getByRole("button", { name: "New playlist" }).click();
  await page
    .getByRole("textbox", { name: "New playlist name" })
    .fill("Net approaches");
  await page.keyboard.press("Enter");
  // The caret goes back to New playlist, ready for the next one.
  await expect(
    rows(page).getByRole("button", { name: "New playlist" }),
  ).toBeFocused();

  // Without a ring, which a key press brings back.
  const newPlaylist = rows(page).getByRole("button", { name: "New playlist" });
  const ring = () =>
    newPlaylist.evaluate((el) => {
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(el);
      return (
        (outlineStyle !== "none" && outlineWidth !== "0px") ||
        boxShadow !== "none"
      );
    });
  await expect.poll(ring).toBe(false);
  await page.keyboard.press("Shift");
  await expect(newPlaylist).toBeFocused();
  await expect.poll(ring).toBe(true);

  // In flight: shown at once, hidden, empty, and not yet openable.
  const pending = rows(page).locator(
    '[data-playlist-row^="pending-playlist-"]',
  );
  await expect(pending).toContainText("Net approaches");
  await expect(pending.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(pending.getByRole("switch")).toBeDisabled();
  const pendingRow = pending.locator("[data-playlist-choose]");
  await expect(pendingRow).toHaveAttribute("aria-disabled", "true");
  await pendingRow.click({ force: true });
  expect(await search(page)).not.toContain("pl=");

  await settle(page, "ok");
  const made = row(page, "pl-new-1");
  await expect(made).toContainText("Net approaches");
  await expect(made).toContainText("0");
  await expect(made.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
});

test("New playlist gets its ring back when its next field closes by a click away", async ({
  page,
}) => {
  await open(page);
  const newPlaylist = rows(page).getByRole("button", { name: "New playlist" });
  const field = page.getByRole("textbox", { name: "New playlist name" });
  await newPlaylist.click();
  await field.fill("Net approaches");
  await page.keyboard.press("Enter");
  await expect(newPlaylist).toBeFocused();
  await expect(newPlaylist).toHaveAttribute("data-focus-ring", "none");

  await newPlaylist.click();
  await expect(field).toBeFocused();
  await field.blur();
  await expect(newPlaylist).toBeVisible();
  await expect(newPlaylist).not.toHaveAttribute("data-focus-ring");
});

/** Counts the animations of one name, pausing each so a spec can look at it. */
async function holdAnimations(page: Page, name: string) {
  await page.evaluate((wanted) => {
    const w = window as unknown as { __held: number };
    w.__held = 0;
    document.addEventListener("animationstart", (event) => {
      if (event.animationName !== wanted) return;
      w.__held += 1;
      (event.target as HTMLElement).getAnimations()[0]?.pause();
    });
  }, name);
  return () =>
    page.evaluate(() => (window as unknown as { __held: number }).__held);
}

test("a new playlist's row slides in once, whatever the database's timing", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const slides = await holdAnimations(page, "playlist-row-in");

  await rows(page).getByRole("button", { name: "New playlist" }).click();
  await page
    .getByRole("textbox", { name: "New playlist name" })
    .fill("Net approaches");
  await page.keyboard.press("Enter");
  await expect.poll(slides).toBe(1);

  // Saved mid-slide: the same row carries on, still moving.
  await settle(page, "ok");
  const made = row(page, "pl-new-1");
  await expect(made).toHaveClass(/playlist-row-in/);
  await made.evaluate((el) => el.getAnimations()[0]?.finish());
  await expect(made).not.toHaveClass(/playlist-row-in/);
  expect((await made.boundingBox())!.height).toBe(32);

  // Renaming swaps the row for a field and back; it does not arrive again.
  await made.hover();
  await menuButton(page, "pl-new-1").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.keyboard.press("Escape");
  await expect(choose(page, "pl-new-1")).toBeVisible();
  expect(await slides()).toBe(1);
});

test("a deleted playlist's row waits for the database, then folds away", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const held = await holdAnimations(page, "playlist-row-out");
  const gone = row(page, "pl-shown");
  const confirm = page.getByRole("button", { name: "Delete playlist" });
  await gone.hover();
  await menuButton(page, "pl-shown").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();

  // Refused: the row never left, and nothing folded.
  await confirm.click();
  await expect(gone).toHaveCount(1);
  await settle(page, "refuse");
  await expect(page.getByRole("alertdialog")).toContainText(
    "That playlist could not be deleted",
  );
  await expect(gone).toHaveCount(1);
  expect(await held()).toBe(0);

  // Accepted: it folds in its own place, out of reach, then goes.
  await confirm.click();
  await settle(page, "ok");
  await expect.poll(held).toBe(1);
  await expect(rows(page).locator(":scope > li").nth(1)).toHaveAttribute(
    "data-playlist-row",
    "pl-shown",
  );
  await expect(gone).toHaveAttribute("inert", "");
  await gone.evaluate((el) => el.getAnimations()[0]?.finish());
  await expect(gone).toHaveCount(0);
});

test("a deleted playlist's row still goes under reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await row(page, "pl-shown").hover();
  await menuButton(page, "pl-shown").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete playlist" }).click();
  await settle(page, "ok");
  await expect(row(page, "pl-shown")).toHaveCount(0);
});

test("a playlist's count rises once when points are added", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, "?tab=film&add=1");
  const held = await holdAnimations(page, "playlist-count-in");
  const count = row(page, "pl-hidden").locator("[data-playlist-count]");
  await expect(count).toHaveText("4");
  await expect(count).not.toHaveClass(/playlist-count-in/);

  await page.locator("[data-add-cut-to-playlist]").click();
  await page
    .getByRole("menuitemradio", { name: /Second-serve returns/ })
    .click();
  await expect(count).toHaveText(String(COUNT));
  await expect.poll(held).toBe(1);

  // The database's answer does not play it again.
  await settle(page, "ok");
  await expect(count).toHaveText(String(COUNT));
  expect(await held()).toBe(1);
});

test("a player sees only playlists turned on, with no eye, menu or New playlist", async ({
  page,
}) => {
  const errors = await open(page, "?tab=film&role=player");
  const list = rows(page);
  const items = list.locator(":scope > li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveText(`All points${COUNT}`);
  await expect(items.nth(1)).toHaveText("Dictating with the backhand3");
  await expect(list.getByRole("switch")).toHaveCount(0);
  await expect(list.locator("[data-playlist-menu]")).toHaveCount(0);
  await expect(list.getByRole("button", { name: "New playlist" })).toHaveCount(
    0,
  );
  await expect(page.getByText(/Players always get the video/)).toHaveCount(0);

  await choose(page, "pl-shown").click();
  await expect.poll(() => search(page)).toContain("pl=pl-shown");
  expect(errors).toEqual([]);
});

test("every control is reached by keyboard, and the menu opens from it", async ({
  page,
}) => {
  await open(page);
  await rows(page)
    .getByRole("button", { name: /^All points/ })
    .focus();

  const order: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    await page.keyboard.press("Tab");
    order.push(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const row = el
          .closest("[data-playlist-row]")
          ?.getAttribute("data-playlist-row");
        const what = el.hasAttribute("data-playlist-choose")
          ? "row"
          : el.hasAttribute("data-playlist-menu")
            ? "menu"
            : el.getAttribute("role") === "switch"
              ? "eye"
              : (el.textContent ?? "").trim();
        return row ? `${row}:${what}` : what;
      }),
    );
  }
  expect(order).toEqual([
    "pl-shown:row",
    "pl-shown:menu",
    "pl-shown:eye",
    "pl-hidden:row",
    "pl-hidden:menu",
    "pl-hidden:eye",
    "New playlist",
  ]);

  // Focus in a row shows its ⋯; Enter opens the menu, Escape closes it.
  await menuButton(page, "pl-hidden").focus();
  await expect.poll(() => opacity(page, "pl-hidden")).toBe("1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);

  // Space on the eye toggles it.
  await eye(page, "pl-hidden").focus();
  await page.keyboard.press("Space");
  await expect(eye(page, "pl-hidden")).toHaveAttribute("aria-checked", "true");
  await settle(page, "ok");
});

/* ── Blue dots: what has not been opened (`match-news-context.tsx`) ─────── */

const dot = (page: Page, id: string) =>
  row(page, id).locator("[data-news-dot]");

test("a new playlist has a dot after its name, and opening it saves and clears it", async ({
  page,
}) => {
  await open(page, "?tab=film&news=1");
  await expect(dot(page, "pl-shown")).toBeVisible();
  await expect(dot(page, "pl-hidden")).toBeVisible();

  const name = await choose(page, "pl-shown")
    .locator("span.truncate")
    .boundingBox();
  const at = await dot(page, "pl-shown").boundingBox();
  expect(Math.round(at!.x - (name!.x + name!.width))).toBe(8);

  await choose(page, "pl-shown").click();
  await expect(dot(page, "pl-shown")).toHaveCount(0);
  await expect(dot(page, "pl-hidden")).toBeVisible();
  expect(await page.evaluate(() => window.__playlistsSent())).toEqual([
    {
      table: "mark_playlist_opened",
      op: "rpc",
      payload: { p_playlist_id: "pl-shown" },
    },
  ]);
});

test("folded away on another tab, the dot is said by Video", async ({
  page,
}) => {
  await open(page, "?tab=statistics&news=1");
  await expect(
    page.getByRole("tab", { name: /Video/ }).locator("[data-news-dot]"),
  ).toBeVisible();
  await page.getByRole("tab", { name: /Video/ }).click();
  await expect(
    page.getByRole("tab", { name: /Video/ }).locator("[data-news-dot]"),
  ).toHaveCount(0);
});

test("nothing new, no dots", async ({ page }) => {
  await open(page);
  await expect(page.locator("[data-news-dot]")).toHaveCount(0);
});

for (const tone of ["light", "dark"]) {
  test(`the ${tone} points list marks the point with the new note`, async ({
    page,
  }) => {
    await open(page, `?tab=film&news=1&list=${tone}`);
    const list = page.getByTestId("points");
    await expect(list.locator("[data-news-dot]")).toHaveCount(1);
    const at = await list.locator("[data-news-dot]").boundingBox();
    const slot = await list
      .locator("[data-mark]")
      .filter({ has: page.locator("[data-news-dot]") })
      .boundingBox();
    // On the tile's top right corner.
    expect(at!.x + at!.width).toBeGreaterThan(slot!.x + slot!.width - 3);
    expect(at!.y).toBeLessThan(slot!.y);
  });
}
