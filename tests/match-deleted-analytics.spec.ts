import { expect, test, type Page } from "@playwright/test";
import {
  capturedEvents,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * `match_deleted` carried no properties, so a replay (2026-12-23) of a player
 * deleting a dozen matches, each followed ~2s later by `match_not_found` on
 * the same address, could not tie one event to the other. It now names the
 * match (a UUID, never what was typed) and where the dialog was opened.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness(
    "tests/fixtures/delete-match-dialog-harness.tsx",
  );
});

test.afterAll(async () => {
  await harness?.close();
});

const MATCH = "2ae97e27-0000-4000-8000-000000000000";

const deletedEvents = async (page: Page) =>
  (await capturedEvents(page)).filter(
    (entry) => entry.event === "match_deleted",
  );

async function confirmDelete(page: Page, path: string, ok = true) {
  await page.route("**/api/matches/**", (route) =>
    route.fulfill({
      status: ok ? 200 : 500,
      contentType: "application/json",
      body: JSON.stringify(ok ? { success: true } : { error: "Nope" }),
    }),
  );
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors, path);
  await page.getByRole("button", { name: "Delete match" }).click();
  return errors;
}

test("a delete from the match's own page names the match and the page", async ({
  page,
}) => {
  const errors = await confirmDelete(
    page,
    `/dashboard/matches/${MATCH}?id=${MATCH}`,
  );
  await expect
    .poll(() => deletedEvents(page))
    .toEqual([
      {
        event: "match_deleted",
        properties: { match_id: MATCH, source: "match_detail" },
      },
    ]);
  expect(errors).toEqual([]);
});

test("a delete from the list names the match and the list", async ({
  page,
}) => {
  await confirmDelete(page, `/dashboard/matches?id=${MATCH}`);
  await expect
    .poll(() => deletedEvents(page))
    .toEqual([
      {
        event: "match_deleted",
        properties: { match_id: MATCH, source: "list" },
      },
    ]);
});

test("an id that is not a UUID is not sent", async ({ page }) => {
  await confirmDelete(page, "/dashboard/matches?id=my-secret-note");
  await expect
    .poll(() => deletedEvents(page))
    .toEqual([
      {
        event: "match_deleted",
        properties: { match_id: null, source: "list" },
      },
    ]);
});

test("a refused delete records nothing", async ({ page }) => {
  await confirmDelete(page, `/dashboard/matches?id=${MATCH}`, false);
  await expect(page.getByText("Nope")).toBeVisible();
  expect(await deletedEvents(page)).toEqual([]);
});
