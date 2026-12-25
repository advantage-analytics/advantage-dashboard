import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Publish rebuilds the match and takes most of a minute. The confirm closes at
 * once, so the button itself has to say the publish is running: with only a
 * greyed "Publish" on screen, a labeller left mid-publish, came back and
 * pressed Publish again.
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

for (const { name, query, button, idle, waiting } of [
  {
    name: "a labeller's Publish",
    query: "",
    button: "[data-submit-review]",
    idle: "Publish",
    waiting: "Publishing…",
  },
  {
    name: "a practice copy's Submit",
    query: "?kind=practice",
    button: "[data-submit-review]",
    idle: "Submit",
    waiting: "Submitting…",
  },
  {
    name: "an admin's Publish",
    query: "?as=admin",
    button: "[data-mark-complete]",
    idle: "Publish",
    waiting: "Publishing…",
  },
  {
    name: "an admin's Reopen",
    query: "?as=admin&status=complete",
    button: "[data-reopen-session]",
    idle: "Reopen",
    waiting: "Reopening…",
  },
]) {
  test(`${name} says it is running until the server answers`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${origin}/${query}`);
    const action = page.locator(button);
    await expect(action).toHaveText(idle);
    await action.click();
    await page
      .getByRole("alertdialog")
      // "Publish anyway" when the session still has open errors.
      .getByRole("button", { name: new RegExp(`^${idle}`) })
      .click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("waiting.png") });
    await expect(action).toHaveText(waiting);
    await expect(action).toBeDisabled();

    // Refused: the button is back, ready to be tried again.
    await page.evaluate(() => window.settleStatus({ error: "Not this time." }));
    await expect(action).toHaveText(idle);
    await expect(action).toBeEnabled();
  });
}
