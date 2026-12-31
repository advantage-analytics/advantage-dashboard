import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A fix in the label console goes on to the next question of the same point,
 * the earliest shot first, whoever picked the shot that was fixed.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-fix-next-harness.tsx",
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

const row = (page: Page, id: string) => page.locator(`[data-shot-id="${id}"]`);
const selected = (page: Page) => page.locator("[data-shot-id][data-selected]");
const expectOn = (page: Page, id: string) =>
  expect(selected(page)).toHaveAttribute("data-shot-id", id);

async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${origin}/${query}`);
  await row(page, "serve").waitFor();
}

/** A click on the court, as fractions of what is drawn. */
async function placeOnCourt(page: Page, x: number, y: number) {
  const box = (await page.locator("[data-place-court]").boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

test("the point's questions start at the serve", async ({ page }) => {
  await open(page);
  await row(page, "last").click();
  await expectOn(page, "last");
  await page.keyboard.press("]");
  await expectOn(page, "serve");
});

test("a stroke put right from its menu goes on too", async ({ page }) => {
  await open(page);
  await row(page, "fourth").click();
  await expectOn(page, "fourth");
  await row(page, "fourth").getByText("Forehand", { exact: true }).click();
  await page.getByRole("menuitemradio", { name: /Forehand volley/ }).click();
  await expectOn(page, "serve");
});

test("a shot picked by hand and fixed goes to the earliest question left", async ({
  page,
}) => {
  await open(page);
  await row(page, "return").click();
  await expectOn(page, "return");
  await placeOnCourt(page, 0.5, 0.2);
  // Its spin is still to come: it waits.
  await page.waitForTimeout(400);
  await expectOn(page, "return");
  await page.keyboard.press("2");
  await expectOn(page, "serve");
  await page.screenshot({ path: test.info().outputPath("serve.png") });
});

test("the last question of the point fixed stays in the point", async ({
  page,
}) => {
  await open(page, "?only=return");
  await row(page, "return").click();
  await placeOnCourt(page, 0.5, 0.2);
  await page.keyboard.press("2");
  await page.waitForTimeout(600);
  await expect(row(page, "return")).toBeVisible();
  await expect(row(page, "ace")).toHaveCount(0);
});

test("a shot with nothing asked stays selected when changed", async ({
  page,
}) => {
  await open(page);
  await row(page, "last").click();
  await page.keyboard.press("h");
  await page.waitForTimeout(400);
  await expectOn(page, "last");
});
