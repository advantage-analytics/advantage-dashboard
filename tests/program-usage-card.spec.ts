import { expect, test } from "@playwright/test";
import {
  boundaryErrors,
  capturedExceptions,
  failActionsWith,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * Settings › Usage: the program card's month stepper when the read never
 * comes back.
 *
 * PostHog issue 01a14f7d: `TypeError: Load failed` on
 * /dashboard/settings/usage in Safari, captured by `global-error.tsx`, and a
 * reload of the same page four seconds later. The stepper awaited
 * `loadProgramUsage` inside `startTransition` with no handler, so a dropped
 * connection was thrown to the error boundary — and with no `error.tsx` under
 * /dashboard, that is the root one: the whole app replaced over one button.
 * The harness' boundary records whatever reaches it.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/program-usage-card-harness.tsx");
});

test.afterAll(async () => {
  await harness?.close();
});

const LOAD_MONTH_ERROR = "Couldn't load that month. Try again.";

test("a dropped request on the month stepper keeps the month and says so", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "dropped");

  await page.getByRole("button", { name: "Previous month" }).click();

  await expect(page.getByRole("alert")).toHaveText(LOAD_MONTH_ERROR);
  // The month on screen is still the one that loaded.
  await expect(page.getByText("Nov 2026")).toBeVisible();
  expect(await boundaryErrors(page)).toEqual([]);
  expect(errors).toEqual([]);
  // Nothing to fix in a dropped connection, so nothing is reported.
  expect(await capturedExceptions(page)).toEqual([]);
});

test("a real failure is reported, and the next good step clears the sentence", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "server");

  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("alert")).toHaveText(LOAD_MONTH_ERROR);
  expect(await capturedExceptions(page)).toHaveLength(1);

  await page.evaluate(() => {
    window.__actionFailure = undefined;
  });
  await page.getByRole("button", { name: "Previous month" }).click();

  await expect(page.getByText("Oct 2026")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await boundaryErrors(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a deploy that retired the action says to reload, not to try again", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "stale");

  await page.getByRole("button", { name: "Previous month" }).click();

  // No retry from this tab can work, so the sentence must not offer one.
  await expect(page.getByRole("alert")).toHaveText(
    "This page is out of date. Reload it and try again.",
  );
  await expect(page.getByText("Nov 2026")).toBeVisible();
  expect(await boundaryErrors(page)).toEqual([]);
  expect(errors).toEqual([]);
  // Every open tab meets a deploy; it is not a failure to report.
  expect(await capturedExceptions(page)).toEqual([]);
});

const scoutingLine = /^Scouting film ·/;

test("scouting film is one right-aligned ink-600 line under the total", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors, "/?scouting=2400");
  const line = page.getByText(scoutingLine);
  await expect(line).toHaveText("Scouting film · 0:40 of 1:00");
  await expect(line).toHaveClass(/text-right/);
  await expect(line).toHaveClass(/text-\[var\(--ink-600\)\]/);
  // Nothing else on the card changed: the total, and no scouting anywhere else.
  await expect(page.getByText("1:00 / 75:00")).toBeVisible();
  await expect(page.getByText(/scouting/i)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("no scouting film, no line", async ({ page }) => {
  const errors: string[] = [];
  for (const query of ["/", "/?scouting=0", "/?scouting=29"]) {
    await openHarness(page, harness.origin, errors, query);
    await expect(page.getByText("1:00 / 75:00")).toBeVisible();
    await expect(page.getByText(/scouting/i)).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("the line follows the month stepper", async ({ page }) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors, "/?scouting=2400");
  const previous = page.getByRole("button", { name: "Previous month" });
  await previous.click();
  await expect(page.getByText("Oct 2026")).toBeVisible();
  await expect(page.getByText(scoutingLine)).toHaveCount(0);
  await previous.click();
  await expect(page.getByText("Sep 2026")).toBeVisible();
  await expect(page.getByText(scoutingLine)).toHaveText(
    "Scouting film · 0:10 of 0:30",
  );
  expect(errors).toEqual([]);
});
