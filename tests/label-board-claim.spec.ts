import { expect, test } from "@playwright/test";
import {
  boundaryErrors,
  capturedEvents,
  capturedExceptions,
  failActionsWith,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * `/label`: the labeller board's Claim when the request never comes back.
 *
 * PostHog issue 01a14f7d: `TypeError: Load failed` on /label in Safari,
 * captured by `global-error.tsx`. Claim awaited `claimLabelMatchAction` inside
 * `startTransition` with no handler, so a dropped connection was thrown to the
 * error boundary — and with no `error.tsx` under /label, that is the root one:
 * the whole board replaced over one button, and the failure reported as a bug.
 * The harness' boundary records whatever reaches it.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/label-board-claim-harness.tsx");
});

test.afterAll(async () => {
  await harness?.close();
});

const claim = (page: import("@playwright/test").Page) =>
  page.locator("[data-label-claim]").first().click();

test("a dropped claim stays on the row as a refusal and is not reported", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "dropped");

  await claim(page);

  await expect(
    page.getByText("Couldn't reach the server.", { exact: false }),
  ).toBeVisible();
  // The board is still there: nothing reached the error boundary.
  await expect(page.locator("[data-label-claim]")).toHaveCount(1);
  expect(await boundaryErrors(page)).toEqual([]);
  expect(errors).toEqual([]);
  expect(await capturedExceptions(page)).toEqual([]);
});

test("a server failure on claim is still reported", async ({ page }) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "server");

  await claim(page);

  await expect(
    page.getByText("Something went wrong on our side.", { exact: false }),
  ).toBeVisible();
  expect(await boundaryErrors(page)).toEqual([]);
  expect(await capturedExceptions(page)).toHaveLength(1);
});

test("a good claim opens the session", async ({ page }) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);

  await claim(page);

  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { routerPushes: string[] }).routerPushes,
      ),
    )
    .toEqual(["/label/33333333-3333-4333-8333-333333333333"]);
  expect(errors).toEqual([]);
});

// `label_job_claimed`: one event per press of Claim, landed or refused, with
// the job id and a fixed code and never the sentence the labeller read.
const JOB = "00000001-0000-4000-8000-000000000000";

const claimEvents = async (page: import("@playwright/test").Page) =>
  (await capturedEvents(page)).filter(
    (entry) => entry.event === "label_job_claimed",
  );

test("a good claim is recorded as claimed", async ({ page }) => {
  await openHarness(page, harness.origin, []);

  await claim(page);

  await expect
    .poll(() => claimEvents(page))
    .toEqual([
      {
        event: "label_job_claimed",
        properties: { job_id: JOB, ok: true, code: null },
      },
    ]);
});

test("a refused claim is recorded with its code, not its sentence", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await page.evaluate(() => {
    (window as unknown as { __claimRefusal: unknown }).__claimRefusal = {
      error: "Someone claimed that match first.",
      code: "taken",
    };
  });

  await claim(page);

  await expect(
    page.getByText("Someone claimed this one first. Take the next one."),
  ).toBeVisible();
  expect(await claimEvents(page)).toEqual([
    {
      event: "label_job_claimed",
      properties: { job_id: JOB, ok: false, code: "taken" },
    },
  ]);
});

test("a dropped claim is recorded as a network failure", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "dropped");

  await claim(page);

  await expect(
    page.getByText("Couldn't reach the server.", { exact: false }),
  ).toBeVisible();
  expect(await claimEvents(page)).toEqual([
    {
      event: "label_job_claimed",
      properties: { job_id: JOB, ok: false, code: "network" },
    },
  ]);
});

test("a claim the server failed is recorded as a server error", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "server");

  await claim(page);

  await expect(
    page.getByText("Something went wrong on our side.", { exact: false }),
  ).toBeVisible();
  expect(await claimEvents(page)).toEqual([
    {
      event: "label_job_claimed",
      properties: { job_id: JOB, ok: false, code: "server_error" },
    },
  ]);
});

test("a claim from a retired page is recorded as stale", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "stale");

  await claim(page);

  await expect(
    page.getByText("This page is out of date.", { exact: false }),
  ).toBeVisible();
  expect(await claimEvents(page)).toEqual([
    {
      event: "label_job_claimed",
      properties: { job_id: JOB, ok: false, code: "stale_page" },
    },
  ]);
});
