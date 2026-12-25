import { expect, test, type Page } from "@playwright/test";

import {
  AUTO_ADVANCE_MS,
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
  const past = AUTO_ADVANCE_MS + 400;
  const title = (page: Page) => page.locator("h1");

  test("moves on after a pause, once, with focus on the new title", async ({
    page,
  }) => {
    await call(page, "pick");
    await page.waitForTimeout(AUTO_ADVANCE_MS / 2);
    await expect(title(page)).toHaveText("file");
    await expect(title(page)).toHaveText("trim");
    await expect(title(page)).toBeFocused();

    // Back: the same pick never pushes forward again.
    await call(page, "setWizard", { step: "file" });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");

    // A replacement is a new pick.
    await call(page, "pick");
    await expect(title(page)).toHaveText("trim");
  });

  test("a press, a key or an open dialog keeps the reader here", async ({
    page,
  }) => {
    await call(page, "pick");
    await page.getByRole("button", { name: "Replace" }).click();
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");

    await call(page, "pick");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");

    await call(page, "pick", { dialog: true });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");
  });

  test("a caution holds for good; a slow hours reading only waits", async ({
    page,
  }) => {
    await call(page, "pick", { videoWarnings: ["Recorded at 25 fps."] });
    await call(page, "setWizard", { videoWarnings: [] });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");

    await call(page, "pick", { remainingQuotaSeconds: undefined });
    await page.waitForTimeout(past);
    await expect(title(page)).toHaveText("file");
    await call(page, "setWizard", { remainingQuotaSeconds: 36_000 });
    await expect(title(page)).toHaveText("trim");
  });
});
