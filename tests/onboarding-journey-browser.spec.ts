import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import {
  REFUSED_SENTENCE,
  type OnboardingCall,
} from "./fixtures/onboarding-journey-actions-mock";

/**
 * The second half of signing up, in a real browser: a new player answers the
 * onboarding questions and is sent on to the dashboard.
 *
 * `sign-up-journey-browser.spec.ts` stops at "check your email", and the
 * walk through the questions only ran against a live database on demand
 * (`onboarding-flow-browser.spec.ts`), so CI never clicked through them. This
 * does, over `fixtures/onboarding-journey-harness.tsx` with the flow's server
 * actions replaced by a recording stand-in: it runs with no keys, no
 * database and no account anywhere.
 *
 * What it does not prove is the write itself or where the server sends a
 * finished player. Those stay with the live spec.
 *
 * The name and date of birth are made up for this file.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/onboarding-journey-harness.tsx",
    {
      alias: {
        [resolve("src/app/onboarding/actions.ts")]: resolve(
          "tests/fixtures/onboarding-journey-actions-mock.ts",
        ),
        "@/lib/supabase/client$": resolve(
          "tests/fixtures/supabase-client-browser-mock.ts",
        ),
        "next/link$": resolve("tests/fixtures/next-link-browser-mock.tsx"),
        "next/image$": resolve("tests/fixtures/next-image-browser-mock.tsx"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

async function open(page: Page, query = "") {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/onboarding${query}`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  await expect(page.locator("#onboarding-first-name")).toBeVisible();
  return errors;
}

const calls = (page: Page): Promise<OnboardingCall[]> =>
  page.evaluate(() => window.__onboardingCalls ?? []);

const next = (page: Page) =>
  page.getByRole("button", { name: "Continue" }).click();

/** The name step: both halves and an adult's date of birth. */
async function fillName(page: Page) {
  await page.locator("#onboarding-first-name").fill("Riley");
  await page.locator("#onboarding-last-name").fill("Journey");
  await page
    .getByRole("group", { name: "Date of birth" })
    .getByRole("spinbutton")
    .first()
    .click();
  await page.keyboard.type("01152000");
}

/** Name, "I play", not on a college team: leaves the page on the recording step. */
async function walkToRecordingStep(page: Page) {
  await fillName(page);
  await next(page);
  await page.getByRole("radio", { name: "I play" }).click();
  await next(page);
  await page
    .getByRole("radio", { name: "No — I play club, tournaments or juniors" })
    .click();
  await next(page);
  await expect(
    page.getByRole("radiogroup", { name: "How do you record your matches?" }),
  ).toBeVisible();
}

test("a new player answers every question and is sent to the dashboard", async ({
  page,
}) => {
  const errors = await open(page);
  await walkToRecordingStep(page);
  expect(await calls(page)).toEqual([]);

  await page.getByRole("radio", { name: "SwingVision" }).click();
  await next(page);
  await page.getByRole("radio", { name: "Somewhere else" }).click();
  await page.locator("#onboarding-acquisition-detail").fill("Reddit thread");
  await page.getByRole("button", { name: "Go to my dashboard" }).click();

  await expect.poll(() => new URL(page.url()).pathname).toBe("/dashboard");
  expect(await calls(page)).toEqual([
    {
      action: "finishOnboarding",
      input: {
        choice: "solo",
        firstName: "Riley",
        lastName: "Journey",
        dob: "2000-01-15",
        recordingSource: "swing-vision",
        acquisitionSource: "other",
        acquisitionSourceDetail: "Reddit thread",
      },
    },
  ]);
  expect(errors).toEqual([]);
});

test("skipping both optional questions still finishes, with nothing recorded for them", async ({
  page,
}) => {
  await open(page);
  await walkToRecordingStep(page);

  await page.getByRole("button", { name: "Skip" }).click();
  await expect(
    page.getByRole("radiogroup", { name: "How did you hear about Advantage?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();

  await expect.poll(() => new URL(page.url()).pathname).toBe("/dashboard");
  const sent = await calls(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].input).toMatchObject({
    choice: "solo",
    recordingSource: null,
    acquisitionSource: null,
    acquisitionSourceDetail: null,
  });
});

test("Back keeps every answer already given", async ({ page }) => {
  await open(page);
  await fillName(page);
  await next(page);
  await page.getByRole("radio", { name: "I play" }).click();
  await next(page);
  await expect(
    page.getByRole("radiogroup", {
      name: "Do you play for a college program?",
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("radio", { name: "I play" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#onboarding-first-name")).toHaveValue("Riley");
  await expect(page.locator("#onboarding-last-name")).toHaveValue("Journey");
  expect(await calls(page)).toEqual([]);
});

test("the name step does not move on until the name and date of birth are in", async ({
  page,
}) => {
  await open(page);
  await page.locator("#onboarding-first-name").fill("Riley");
  await expect(page.locator("[data-onboarding-continue]")).toBeDisabled();
  await expect(page.getByRole("radio", { name: "I play" })).toHaveCount(0);
});

test("a save that fails stays on the question and says so", async ({
  page,
}) => {
  await open(page, "?answer=refused");
  await walkToRecordingStep(page);
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: "Skip" }).click();

  await expect(page.getByText(REFUSED_SENTENCE)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/onboarding");
  expect(await calls(page)).toHaveLength(1);
});
