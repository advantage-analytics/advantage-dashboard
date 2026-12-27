import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The console's saves, held (use-held-saves.ts): the real console on a made-up
 * match, with every request it would make recorded in order.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-held-saves-harness.tsx",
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

const calls = (page: Page) => page.evaluate(() => window.calls);

const line = (page: Page) => page.locator("[data-save-status]").first();
const kept = (page: Page) =>
  page.evaluate(() =>
    Object.keys(window.localStorage).filter((key) =>
      key.startsWith("label-held:"),
    ),
  );
/** One plain edit: the selected stroke's spin. */
const edit = (page: Page, key = "2") => page.keyboard.press(key);

async function open(page: Page) {
  await page.goto(origin);
  await expect(page.locator("[data-label-rail-undo]")).toBeVisible();
  // The tab's lock is asked for as the console mounts.
  await page.waitForTimeout(100);
}

test("a plain edit is drawn and kept here, and no request is made", async ({
  page,
}) => {
  await open(page);
  await edit(page);
  await expect(line(page)).toHaveText("Saved on this device");
  expect(await calls(page)).toEqual([]);
  expect(await kept(page)).toHaveLength(1);
});

test("a minute after the last edit they go as one request", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  await edit(page, "2");
  await page.clock.fastForward(40_000);
  await edit(page, "3");
  await page.clock.fastForward(40_000);
  // 80 s after the first, 40 s after the last: still kept.
  expect(await calls(page)).toEqual([]);
  await page.clock.fastForward(21_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  const [[name, writes]] = (await calls(page)) as [string, unknown[]][];
  expect(name).toBe("held");
  expect(writes).toHaveLength(2);
  await expect(line(page)).toHaveText(/^Saved · /);
  expect(await kept(page)).toEqual([]);
});

test("edits that never pause go five minutes after the first", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  for (let i = 0; i < 7; i += 1) {
    await edit(page, i % 2 === 0 ? "2" : "3");
    await page.clock.fastForward(45_000);
  }
  // 5 min 15 s of edits 45 s apart: one request, at the five-minute mark.
  await expect.poll(() => calls(page)).toHaveLength(1);
});

const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");
/** The edited stroke's spin, as its row says it. */
const rail = (page: Page) =>
  page
    .locator("[data-shot-id]")
    .first()
    .evaluate((row) => /Flat|Slice|Kick|Topspin/.exec(row.textContent!)?.[0]);

test("an edit not sent yet is undone here, and no request is made", async ({
  page,
}) => {
  await open(page);
  const before = await rail(page);
  await edit(page, "2");
  await expect.poll(() => rail(page)).not.toBe(before);
  await undo(page);
  await expect.poll(() => rail(page)).toBe(before);
  expect(await kept(page)).toEqual([]);
  expect(await calls(page)).toEqual([]);
});

test("several are undone one at a time, and redone in order", async ({
  page,
}) => {
  await open(page);
  const seen = [await rail(page)];
  for (const key of ["2", "3", "1"]) {
    // A spin moves on to the next stroke lacking one: back to the first.
    await page
      .locator("[data-shot-id]")
      .first()
      .click({ position: { x: 8, y: 12 } });
    await edit(page, key);
    await expect.poll(() => rail(page)).not.toBe(seen.at(-1));
    seen.push(await rail(page));
  }
  for (const was of seen.slice(0, -1).reverse()) {
    await undo(page);
    await expect.poll(() => rail(page)).toBe(was);
  }
  for (const next of seen.slice(1)) {
    await redo(page);
    await expect.poll(() => rail(page)).toBe(next);
  }
  expect(await calls(page)).toEqual([]);
  // Redone edits are kept to be sent, each once.
  const stored = await page.evaluate(() =>
    Object.entries(window.localStorage)
      .filter(([key]) => key.startsWith("label-held:"))
      .flatMap(([, value]) => JSON.parse(value) as unknown[]),
  );
  expect(stored).toHaveLength(3);
});

test("presses faster than the screen each take one back", async ({ page }) => {
  await open(page);
  const before = await rail(page);
  for (const key of ["2", "3", "1"]) await edit(page, key);
  await page.evaluate(() => {
    for (let i = 0; i < 3; i += 1) {
      document.querySelector<HTMLElement>("[data-label-rail-undo]")!.click();
    }
  });
  await expect.poll(() => rail(page)).toBe(before);
  expect(await calls(page)).toEqual([]);
});

test("a check not sent yet is undone here", async ({ page }) => {
  await open(page);
  const checked = page
    .locator("[data-point-id]")
    .first()
    .getByRole("button", {
      name: /checked|check/i,
    });
  const before = await checked.first().getAttribute("aria-label");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => kept(page)).toHaveLength(1);
  await undo(page);
  await expect.poll(() => kept(page)).toEqual([]);
  await expect(checked.first()).toHaveAttribute("aria-label", before!);
  expect(await calls(page)).toEqual([]);
});

test("a new edit after an undo ends what could be redone", async ({ page }) => {
  await open(page);
  await edit(page, "2");
  await undo(page);
  const button = page.locator("[data-label-rail-redo]");
  await expect(button).toBeEnabled();
  await edit(page, "3");
  await expect(button).toBeDisabled();
  const now = await rail(page);
  await redo(page);
  await page.waitForTimeout(200);
  expect(await rail(page)).toBe(now);
});

test("an edit already sent is undone on the server", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await edit(page);
  await page.clock.fastForward(61_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.locator("[data-label-rail-undo]").click();
  await page.clock.fastForward(1_000);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held", "undo"]);
});

test("hiding the tab sends what is kept", async ({ page }) => {
  await open(page);
  await edit(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held"]);
});

test("a save that cannot be sent stays here and goes when it can", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  await page.evaluate(() => (window.offline = true));
  await edit(page);
  // Tried once and not arrived: it may have, so Undo is the server's.
  await page.clock.fastForward(61_000);
  await page.locator("[data-label-rail-undo]").click();
  await page.clock.fastForward(1_000);
  expect(await calls(page)).toEqual([]);
  await expect(line(page)).toHaveText("Saved on this device");
  expect(await kept(page)).toHaveLength(1);

  await page.evaluate(() => (window.offline = false));
  await page.clock.fastForward(20_000);
  // The edit, and then the Undo that was waiting for it.
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held", "undo"]);
});

test("edits a closed tab left behind are sent by the next console", async ({
  page,
}) => {
  await open(page);
  await edit(page);
  const [key] = await kept(page);
  const left = await page.evaluate((k) => window.localStorage.getItem(k), key);
  // The tab goes without sending: its store stays, its lock is let go.
  await page.addInitScript(
    ([k, value]) => window.localStorage.setItem(`${k}-gone`, value!),
    [key, left] as const,
  );
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(origin);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held"]);
  expect((await calls(page))[0][1]).toEqual(JSON.parse(left!));
  await expect.poll(() => kept(page)).toEqual([]);
});
