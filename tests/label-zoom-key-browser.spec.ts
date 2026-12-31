import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Z in the label console: turns the court's Zoom on, then switches between the
 * hit side and the landing side. ⇧Z turns it off. ⌘Z stays Undo.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-publish-wait-harness.tsx",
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

test("Z zooms the court, then switches its side, and Shift+Z zooms out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${origin}/`);
  const zoom = page.locator("[data-court-zoom]");
  const pressedSide = page.locator('[data-court-side][aria-pressed="true"]');

  // A shot picked: the court is there to place on, whole.
  await page.locator("[data-shot-id]").first().click();
  await expect(zoom).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("z");
  await expect(zoom).toHaveAttribute("aria-pressed", "true");
  const first = await pressedSide.getAttribute("data-court-side");
  await expect(page.locator("[data-court-zoom-key]")).toHaveText("Z");
  await page.screenshot({ path: test.info().outputPath("zoom.png") });

  await page.keyboard.press("z");
  await expect(pressedSide).not.toHaveAttribute("data-court-side", first!);
  await page.keyboard.press("z");
  await expect(pressedSide).toHaveAttribute("data-court-side", first!);

  // Undo is not a side switch, and a held Z switches once.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pressedSide).toHaveAttribute("data-court-side", first!);
  await page.keyboard.down("z");
  await page.keyboard.down("z");
  await page.keyboard.up("z");
  await expect(pressedSide).not.toHaveAttribute("data-court-side", first!);

  await page.keyboard.press("Shift+Z");
  await expect(zoom).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Shift+Z");
  await expect(zoom).toHaveAttribute("aria-pressed", "false");
});
