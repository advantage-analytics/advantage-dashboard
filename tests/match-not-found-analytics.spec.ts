import { expect, test } from "@playwright/test";
import {
  capturedEvents,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * `match_not_found`: the match detail's "Match not found" screen sent nothing,
 * so a viewer who opened a match they cannot read (2026-12-01, a Mac shared by
 * two accounts) and bounced back to the list showed up only in a replay. One
 * event per render, with the match id when the address held a UUID and
 * nothing typed into it otherwise.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/match-not-found-harness.tsx");
});

test.afterAll(async () => {
  await harness?.close();
});

const MATCH = "1fd86d16-0000-4000-8000-000000000000";

const notFoundEvents = async (page: import("@playwright/test").Page) =>
  (await capturedEvents(page)).filter(
    (entry) => entry.event === "match_not_found",
  );

test("a missing match's screen is recorded once, with its id", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(
    page,
    harness.origin,
    errors,
    `/dashboard/matches/${MATCH}`,
  );

  await expect(page.getByText("Match not found")).toBeVisible();
  await expect
    .poll(() => notFoundEvents(page))
    .toEqual([{ event: "match_not_found", properties: { match_id: MATCH } }]);
  expect(errors).toEqual([]);
});

test("a mistyped address is recorded without what was typed", async ({
  page,
}) => {
  await openHarness(
    page,
    harness.origin,
    [],
    "/dashboard/matches/my-secret-note",
  );

  await expect(page.getByText("Match not found")).toBeVisible();
  await expect
    .poll(() => notFoundEvents(page))
    .toEqual([{ event: "match_not_found", properties: { match_id: null } }]);
});
