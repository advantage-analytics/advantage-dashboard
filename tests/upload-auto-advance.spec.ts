import { expect, test, type Page } from "@playwright/test";

import {
  HOLD_AT_MOST_MS,
  MIN_CHECK_MS,
  afterVideoPick,
  type PickedVideoFacts,
} from "@/components/dashboard/matches/new-match-wizard/auto-advance";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A picked video that passes with nothing to read moves the file step on by
 * itself. Everything somebody has to read first holds it for Continue.
 */
const clean: PickedVideoFacts = {
  durationSeconds: 5400,
  warnings: [],
  notices: [],
  hoursNote: "none",
  remainingSeconds: 36_000,
  freeMatchSeconds: 0,
  blocked: false,
  loading: false,
};
const after = (facts: Partial<PickedVideoFacts>) =>
  afterVideoPick({ ...clean, ...facts });

test("a clean pass advances, and so does one the free match covers", () => {
  expect(after({})).toBe("advance");
  expect(
    after({
      hoursNote: "free-match",
      remainingSeconds: 0,
      freeMatchSeconds: 10_800,
    }),
  ).toBe("advance");
});

test("anything to read holds the step", () => {
  expect(after({ warnings: ["Recorded at 25 fps."] })).toBe("stay");
  expect(after({ notices: ["Keep the tab open."] })).toBe("stay");
  expect(after({ durationSeconds: null })).toBe("stay");
  expect(after({ remainingSeconds: 3600 })).toBe("stay");
  expect(after({ blocked: true })).toBe("stay");
  for (const hoursNote of [
    "no-hours",
    "free-match-too-long",
    "too-long",
    "past-due",
  ] as const)
    expect(after({ hoursNote })).toBe("stay");
});

test("a reading still loading is waited for, not guessed", () => {
  expect(after({ remainingSeconds: undefined })).toBe("wait");
  expect(after({ blocked: true, loading: true })).toBe("wait");
});

test.describe("in the browser", () => {
  let harness: Awaited<ReturnType<typeof startStyledHarness>>;
  test.beforeAll(async () => {
    harness = await startStyledHarness(
      "tests/fixtures/auto-advance-harness.tsx",
    );
  });
  test.afterAll(() => harness.close());
  test.beforeEach(({ page }) => page.goto(harness.origin));

  const call = (page: Page, name: "pick" | "setWizard", patch = {}) =>
    page.evaluate(
      ([fn, arg]) =>
        (window as unknown as Record<string, (p: unknown) => void>)[
          fn as string
        ](arg),
      [name, patch] as const,
    );
  const past = MIN_CHECK_MS + 400;
  const title = (page: Page) => page.locator("h1");
  /** Every word the step has shown, in order. */
  const shown = (page: Page) =>
    page.evaluate(() => (window as unknown as { shown: string[] }).shown);

  test("goes from checking to the next step, with the row never drawn", async ({
    page,
  }) => {
    await call(page, "setWizard", { isProbing: true });
    await call(page, "pick");
    await expect(title(page)).toHaveText("trim");
    await expect(title(page)).toBeFocused();
    expect(await shown(page)).toEqual(["empty", "checking", "trim"]);

    // Back: the same pick shows its row and never pushes forward again.
    await call(page, "setWizard", { step: "file" });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("row");

    // A replacement is a new pick.
    await call(page, "setWizard", { isProbing: true });
    await call(page, "pick");
    await expect(title(page)).toHaveText("trim");
  });

  test("an instant check is on screen long enough to read", async ({
    page,
  }) => {
    await call(page, "setWizard", { isProbing: true });
    await call(page, "pick");
    await page.waitForTimeout(MIN_CHECK_MS / 3);
    await expect(title(page)).toHaveText("checking");
    await expect(title(page)).toHaveText("trim");
  });

  test("an open dialog keeps the reader here", async ({ page }) => {
    await call(page, "pick", { dialog: true });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("row");
  });

  test("a caution holds for good; a slow hours reading only waits", async ({
    page,
  }) => {
    await call(page, "pick", { videoWarnings: ["Recorded at 25 fps."] });
    await call(page, "setWizard", { videoWarnings: [] });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("row");

    await call(page, "pick", { remainingQuotaSeconds: undefined });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("checking");
    await call(page, "setWizard", { remainingQuotaSeconds: 36_000 });
    await expect(title(page)).toHaveText("trim");
  });

  test("a reading that never comes gives the row back", async ({ page }) => {
    await page.clock.install();
    await page.reload();
    await call(page, "pick", { remainingQuotaSeconds: undefined });
    await expect(title(page)).toHaveText("checking");
    await page.clock.runFor(HOLD_AT_MOST_MS + 100);
    await expect(title(page)).toHaveText("row");
    await call(page, "setWizard", { remainingQuotaSeconds: 36_000 });
    await page.clock.runFor(HOLD_AT_MOST_MS);
    await expect(title(page)).toHaveText("row");
  });
});
