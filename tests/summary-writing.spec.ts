import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The summary card while a new summary is written (a light over the logo,
 * then the words) and as it comes in (word by word), in a real browser.
 */
const fixture = (name: string) => resolve("tests/fixtures", name);
let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/summary-writing-harness.tsx",
    {
      alias: {
        "next/link": fixture("next-link-browser-mock.tsx"),
        "next/image": fixture("match-drawer-deps-browser-mock.tsx"),
        "@/lib/supabase/client": fixture("supabase-client-browser-mock.ts"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

const NEW =
  "Your serve and your work at net won this match. You landed 81 percent of your first serves and converted every break point, which kept you in front from the middle of the first set. Work on your first serve returns next: you won 43 percent of them, your lowest figure.";

async function open(page: Page) {
  await page.route("**/logos/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: readFileSync("public/logos/logo3.svg"),
    }),
  );
  await page.goto(origin);
  await expect(page.locator('[data-tour="insight"]')).toBeVisible();
}
const reads = (page: Page, state: string, summary?: string) =>
  page.evaluate(
    ([s, t]) =>
      (window as unknown as { __page(s?: string, t?: string): void }).__page(
        s,
        t,
      ),
    [state, summary] as const,
  );
const card = (page: Page) => page.locator('[data-tour="insight"]');
/** The summary's own paragraphs, not those of the one leaving. */
const paragraphs = (page: Page) =>
  card(page).locator("p:not([data-summary-old] p)");
/** What runs now, by its keyframes' name. */
const moving = (page: Page) =>
  page.evaluate(() =>
    [
      ...new Set(
        document
          .getAnimations()
          .map((a) => (a as CSSAnimation).animationName)
          .filter((name) => name?.startsWith("summary-")),
      ),
    ].sort(),
  );

test("opening the page moves nothing, whatever the summary's state", async ({
  page,
}) => {
  await open(page);
  expect(await moving(page)).toEqual([]);
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  // A summary nobody was waiting for is only shown.
  await reads(page, "current", NEW);
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  await expect(card(page).getByRole("status")).toHaveCount(0);
});

test("while it is written one light crosses the logo and the words", async ({
  page,
}) => {
  await open(page);
  await reads(page, "writing");
  await expect(card(page).getByRole("status")).toHaveText(
    "Writing a new summary…",
  );
  expect(await moving(page)).toEqual([
    "summary-light-mark",
    "summary-light-words",
  ]);
  // One that failed stops it.
  await reads(page, "failed");
  await expect(card(page).getByRole("alert")).toBeVisible();
  expect(await moving(page)).toEqual([]);
});

test("the new one writes itself in, reads whole, and then is plain text", async ({
  page,
}) => {
  await open(page);
  await reads(page, "writing");
  const before = (await card(page).boundingBox())!.height;
  await reads(page, "current", NEW);
  expect(await moving(page)).toEqual(["summary-leave", "summary-word"]);
  await expect(card(page).getByRole("status")).toHaveText("Updated just now");
  // The old text is out of a reader's way, the new one is all there at once.
  await expect(card(page).locator("[data-summary-old]")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  const text = () =>
    paragraphs(page).evaluateAll((all) =>
      all.map((p) => p.textContent!.replace(/ Why this$/, "")).join(" "),
    );
  expect(await text()).toBe(NEW);
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  await expect(card(page).locator("[data-summary-old]")).toHaveCount(0);
  await expect(card(page).getByRole("status")).toHaveCount(0);
  expect(await text()).toBe(NEW);
  expect((await card(page).boundingBox())!.height).toBeGreaterThanOrEqual(
    before,
  );
});

test("the words sit where the plain text does", async ({ page }) => {
  await open(page);
  await reads(page, "writing");
  await reads(page, "current", NEW);
  const boxes = () =>
    paragraphs(page).evaluateAll((all) =>
      all.map((p) => {
        const { width, height } = p.getBoundingClientRect();
        return [width, height];
      }),
    );
  const during = await boxes();
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  expect(await boxes()).toEqual(during);
});

test("the card glides to a taller summary", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 700 });
  await open(page);
  await reads(page, "writing");
  const before = (await card(page).boundingBox())!.height;
  const heights = await page.evaluate(async (next) => {
    const box = document.querySelector('[data-tour="insight"]')!;
    (window as unknown as { __page(s: string, t: string): void }).__page(
      "current",
      next,
    );
    const seen: number[] = [];
    const until = performance.now() + 600;
    while (performance.now() < until) {
      await new Promise((frame) => requestAnimationFrame(frame));
      seen.push(box.getBoundingClientRect().height);
    }
    return seen;
  }, NEW);
  const after = heights.at(-1)!;
  expect(after).toBeGreaterThan(before + 5);
  expect(
    heights.some((h) => h > before + 1 && h < after - 1),
    "a height between the two",
  ).toBe(true);
});

test("folded and opened again, it does not write itself in twice", async ({
  page,
}) => {
  await open(page);
  await reads(page, "writing");
  await reads(page, "current", NEW);
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  await page.getByRole("button", { name: "Collapse summary" }).click();
  await page.getByRole("button", { name: "Show" }).click();
  await expect(
    page.getByRole("button", { name: "Collapse summary" }),
  ).toBeVisible();
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
});

test("focus on Why this stays there as the new one comes in", async ({
  page,
}) => {
  await open(page);
  await reads(page, "writing");
  const why = paragraphs(page).locator('[data-ask-about="why-this"]');
  await why.focus();
  await reads(page, "current", NEW);
  await expect(why).toBeFocused();
  await expect(card(page).locator("[data-summary-word]")).toHaveCount(0);
  await expect(why).toBeFocused();
});

test("reduced motion: the words change and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await reads(page, "writing");
  await expect(card(page).getByRole("status")).toBeVisible();
  expect(await moving(page)).toEqual([]);
  await reads(page, "current", NEW);
  expect(await moving(page)).toEqual([]);
  await expect(card(page).locator("[data-summary-old]")).toBeHidden();
  await expect(card(page).getByRole("status")).toHaveText("Updated just now");
});
