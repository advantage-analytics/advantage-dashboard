import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PLANS_BEGIN } from "@/lib/billing/plans";
import { DROPPED_CONNECTION } from "@/lib/ui/action-rejected";
import {
  boundaryErrors,
  capturedExceptions,
  failActionsWith,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * The Admin › Teams Pilot card: what its writes do when the request never
 * comes back, and how each way of failing reads.
 *
 * PostHog issue 01a14f7d: `TypeError: Load failed` on /admin/teams/[id] in
 * Safari, right after an admin confirmed the card's Grant / Revoke team pool
 * dialog, and a full reload of the page six seconds later. The actions answer
 * refusals as `{ ok: false }`, but a fetch that fails rejects instead, and the
 * card awaited it inside `startTransition` with no handler — so the rejection
 * was thrown to the error boundary and the page was replaced by an error
 * screen. The harness' boundary records whatever reaches it.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/pilot-usage-card-harness.tsx");
});

test.afterAll(async () => {
  await harness?.close();
});

const dialogOf = (page: Page) =>
  page.getByRole("alertdialog").or(page.getByRole("dialog"));

async function endPilot(page: Page) {
  await page.getByRole("button", { name: "End pilot" }).click();
  await dialogOf(page).getByRole("button", { name: "End pilot" }).click();
}

for (const { trigger, confirm } of [
  { trigger: "Revoke team pool", confirm: "Revoke pool" },
  { trigger: "End pilot", confirm: "End pilot" },
]) {
  test(`a dropped request on "${trigger}" stays in the dialog instead of the error screen`, async ({
    page,
  }) => {
    const errors: string[] = [];
    await openHarness(page, harness.origin, errors);
    await failActionsWith(page, "dropped");

    await page.getByRole("button", { name: trigger }).click();
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: confirm }).click();

    await expect(dialog.getByText(DROPPED_CONNECTION)).toBeVisible();
    expect(await boundaryErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
    // The card is still there behind the dialog — nothing replaced the page.
    await expect(
      page.getByRole("alert").filter({ hasText: "Page error" }),
    ).toHaveCount(0);
  });
}

test("a dropped request on Edit pilot stays in the dialog, and a saved one closes it", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await failActionsWith(page, "dropped");

  await page.getByRole("button", { name: "Edit pilot" }).click();
  const dialog = dialogOf(page);
  const hours = dialog.getByLabel("Hours a month");
  await expect(hours).toHaveValue("30");
  await hours.fill("20");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog.getByText(DROPPED_CONNECTION)).toBeVisible();
  await expect(hours).toHaveValue("20");
  expect(await boundaryErrors(page)).toEqual([]);

  await page.evaluate(() => {
    window.__actionFailure = undefined;
  });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.routerRefreshes)).toBe(1);
  expect(errors).toEqual([]);
});

test("a team not on a pilot is only offered Start a pilot, which asks for hours and a last day", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00Z"));
  await openHarness(page, harness.origin, [], "/?eligible=0&pilot=none");
  for (const name of ["Edit pilot", "End pilot", "Revoke team pool"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Start a pilot" }).click();
  const dialog = dialogOf(page);
  await expect(dialog).toContainText("Harbor High School can upload");
  const start = dialog.getByRole("button", { name: "Start pilot" });
  await expect(start).toBeDisabled();
  await dialog.getByLabel("Hours a month").fill("30");
  await expect(start).toBeDisabled();
  await dialog.getByRole("radio", { name: "May 31" }).click();
  await expect(start).toBeEnabled();
});

test("a pilot that is over can be edited but not ended again", async ({
  page,
}) => {
  await openHarness(page, harness.origin, [], "/?pilot=ended");
  await expect(page.getByRole("button", { name: "Edit pilot" })).toBeVisible();
  await expect(page.getByRole("button", { name: "End pilot" })).toHaveCount(0);
});

for (const failure of ["dropped", "closed", "closedInDev"] as const) {
  test(`a request failing as ${failure} reads as unreachable and is not reported`, async ({
    page,
  }) => {
    await openHarness(page, harness.origin, []);
    await failActionsWith(page, failure);
    await endPilot(page);

    await expect(dialogOf(page).getByText(DROPPED_CONNECTION)).toBeVisible();
    expect(await capturedExceptions(page)).toEqual([]);
  });
}

test("a throw inside the action reads differently and reaches PostHog", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "server");
  await endPilot(page);

  await expect(
    dialogOf(page).getByText("Something went wrong on our side."),
  ).toBeVisible();
  await expect(dialogOf(page).getByText(DROPPED_CONNECTION)).toHaveCount(0);
  expect(await boundaryErrors(page)).toEqual([]);
  expect(await capturedExceptions(page)).toEqual([
    {
      message:
        "Minified React error #441; visit https://react.dev/errors/441 for the full message",
      digest: "1234567890",
    },
  ]);
});

test("a bad response from in front of the app reaches PostHog", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "unexpected");
  await endPilot(page);

  await expect(
    dialogOf(page).getByText("Something went wrong on our side."),
  ).toBeVisible();
  expect(await capturedExceptions(page)).toHaveLength(1);
});

test("an action retired by a deploy asks for a reload and is not reported", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await failActionsWith(page, "stale");
  await endPilot(page);

  await expect(
    dialogOf(page).getByText("This page is out of date."),
  ).toBeVisible();
  expect(await boundaryErrors(page)).toEqual([]);
  expect(await capturedExceptions(page)).toEqual([]);
});

for (const failure of ["redirect", "notFound"] as const) {
  test(`${failure === "redirect" ? "redirect()" : "notFound()"} is not swallowed by the catch`, async ({
    page,
  }) => {
    await openHarness(page, harness.origin, []);
    await failActionsWith(page, failure);
    await endPilot(page);

    // It keeps travelling to Next's own boundaries, and nothing is reported.
    await expect
      .poll(() => boundaryErrors(page))
      .toEqual([
        failure === "redirect"
          ? "NEXT_REDIRECT"
          : "NEXT_HTTP_ERROR_FALLBACK;404",
      ]);
    expect(await capturedExceptions(page)).toEqual([]);
  });
}

const asDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

// ── What a team draws without the pool, either side of PLANS_BEGIN ─────────
//
// In the beta a team off the pool shares the individual figure. From
// `plansHaveBegun()` a team draws hours only from a season plan or a running
// pilot (`allowanceFor`), so the dialogs say it has none without one.

const NO_HOURS = "no video hours";

async function openRevoke(page: Page, query: string) {
  await openHarness(page, harness.origin, [], `/?${query}`);
  await page.getByRole("button", { name: "Revoke team pool" }).click();
  return dialogOf(page);
}

test("before plans begin, Revoke says the team goes back to the individual figure", async ({
  page,
}) => {
  const dialog = await openRevoke(page, "pilot=future");
  await expect(dialog).toContainText(
    "The team goes back to the individual figure",
  );
  await expect(dialog).toContainText("will draw the individual");
  await expect(dialog).not.toContainText(NO_HOURS);
  await expect(dialog).toContainText("Start a pilot puts the team back on");
});

test("once plans begin, Revoke says the team has no video hours unless it is on a plan", async ({
  page,
}) => {
  const dialog = await openRevoke(page, "pilot=future&begun=1");
  await expect(dialog).toContainText(
    "The team has no video hours unless it is on a plan",
  );
  await expect(dialog).toContainText(
    "has no video hours from its next upload unless it is on a plan",
  );
  await expect(dialog).not.toContainText("individual");
});

test("a college's Revoke before plans begin keeps its college wording", async ({
  page,
}) => {
  const dialog = await openRevoke(page, "org=college&pilot=future");
  await expect(dialog).toContainText(
    `Nothing changes for the team before ${asDay(PLANS_BEGIN)}`,
  );
  await expect(dialog).not.toContainText("individual");
});

test("the card carries no literal pilot end date and no hand-set workaround", () => {
  const source = readFileSync(
    resolve(__dirname, "..", "src/components/admin/pilot-usage-card.tsx"),
    "utf8",
  );
  expect(source).not.toContain("2026-12-31");
  expect(source).not.toContain("2027-05-31");
  expect(source).not.toMatch(/(Dec|December) 31/);
  expect(source).not.toMatch(/May 31/);
  expect(source).not.toContain("formatPilotEnd");
  expect(source).not.toContain("end date from this card afterwards");
});
