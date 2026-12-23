import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { SAMPLE_MATCH_ID, sampleMatchData } from "@/lib/sample-match";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Two journeys in one sitting, in a real browser: a player opens their match
 * report, then shares it.
 *
 * The Share popover is rendered to markup elsewhere (`share-popover.spec.ts`)
 * and the public page it leads to is opened against a live database on demand
 * (`match-share-browser.spec.ts`); nothing clicked Share, turned the link on
 * and copied it. This does, over `fixtures/report-share-journey-harness.tsx`:
 * the report's real providers, rail and views over the committed, anonymised
 * sample match, with the popover's server actions answered in the page. It
 * runs in CI with no keys and writes nowhere.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  const mocks = resolve("tests/fixtures/sample-page-browser-mocks.tsx");
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/report-share-journey-harness.tsx",
    {
      alias: {
        "@/app/dashboard/matches/(detail)/[matchId]/share-actions$": resolve(
          "tests/fixtures/share-actions-browser-mock.ts",
        ),
        "next/dynamic$": resolve(
          "tests/fixtures/next-dynamic-browser-mock.tsx",
        ),
        "next/link$": resolve("tests/fixtures/next-link-browser-mock.tsx"),
        "next/image$": resolve(
          "tests/fixtures/match-drawer-deps-browser-mock.tsx",
        ),
        "@/lib/supabase/client$": resolve(
          "tests/fixtures/supabase-client-browser-mock.ts",
        ),
        [resolve("src/app/dashboard/onboarding-actions.ts")]: resolve(
          "tests/fixtures/onboarding-actions-browser-mock.ts",
        ),
        [resolve(
          "src/components/dashboard/matches/match-detail/report-issue-actions.ts",
        )]: resolve("tests/fixtures/report-issue-actions-browser-mock.ts"),
        "@/components/dashboard/matches/match-actions/edit-match-dialog$":
          mocks,
        "@/components/dashboard/matches/match-actions/delete-match-dialog$":
          mocks,
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

async function open(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/${query}`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  return errors;
}

const tab = (page: Page, name: "Statistics" | "Visualizations") =>
  page.getByRole("tab", { name });
const shareButton = (page: Page) =>
  page.getByRole("button", { name: "Share", exact: true });
const rung = (page: Page, name: string) =>
  page.getByRole("radio", { name: new RegExp(`^${name}`) });
const shareCalls = (page: Page) =>
  page.evaluate(() => window.__shareCalls ?? []);

async function openShare(page: Page) {
  await shareButton(page).click();
  await expect(
    page.getByRole("radiogroup", { name: "Who can open this match" }),
  ).toBeVisible();
}

test("a player opens their report: both players, the score and the statistics, then the visualizations", async ({
  page,
}) => {
  const errors = await open(page);
  const { match } = sampleMatchData();

  const scoreboard = page.locator('[data-tour="scoreboard"]');
  await expect(scoreboard).toContainText(match.player1.name);
  await expect(scoreboard).toContainText(match.player2.name);

  // The report opens on Statistics, with figures drawn — not the empty state.
  await expect(tab(page, "Statistics")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator('[data-tour="insight"]')).toBeVisible();
  const headToHead = page.locator('[data-tour="head-to-head"]');
  await expect(headToHead).toBeVisible();
  await expect(headToHead).toContainText(/\d+%/);

  await tab(page, "Visualizations").click();
  await expect(tab(page, "Visualizations")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(new URL(page.url()).searchParams.get("tab")).toBe("shots");
  await expect(page.locator('[data-tour="shots"]')).toBeVisible();

  // It is theirs, so it can be shared.
  await expect(shareButton(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("sharing: private until the link rung is chosen, then the public link is there to copy", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  const errors = await open(page);
  await openShare(page);

  // Private to start with, and nothing on the panel hands out a URL.
  await expect(rung(page, "Only you")).toHaveAttribute("aria-checked", "true");
  await expect(rung(page, "Anyone with the link")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(page.getByRole("button", { name: "Copy" })).toHaveCount(0);
  await expect(page.getByText("/m/", { exact: false })).toHaveCount(0);
  expect(await shareCalls(page)).toEqual([]);

  await rung(page, "Anyone with the link").click();

  await expect(rung(page, "Anyone with the link")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  const link = `${origin}/m/journey-token-1`;
  await expect(
    page.getByText(link.replace(/^https?:\/\//, ""), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Anyone with the link can open this match report."),
  ).toBeVisible();
  // One link asked for, for this match, without a video it does not have.
  expect(await shareCalls(page)).toEqual([
    ["enableMatchShare", SAMPLE_MATCH_ID, { includeVideo: false }],
  ]);

  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  // The mail row carries the same public link.
  const mailto = await page
    .getByRole("link", { name: "Email the link" })
    .getAttribute("href");
  expect(mailto).toMatch(/^mailto:/);
  expect(decodeURIComponent(mailto!)).toContain(link);
  expect(errors).toEqual([]);
});

test("turning the link off asks first, and turning it on again makes a new link", async ({
  page,
}) => {
  await open(page);
  await openShare(page);
  await rung(page, "Anyone with the link").click();
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();

  await rung(page, "Only you").click();
  await expect(
    page.getByText(
      "Turn off the link? It stops working for everyone who has it. Turning it back on makes a new one.",
    ),
  ).toBeVisible();
  // Keep link has the focus, so Enter cannot end a link by accident.
  await expect(page.getByRole("button", { name: "Keep link" })).toBeFocused();
  await page.getByRole("button", { name: "Keep link" }).click();
  await expect(rung(page, "Anyone with the link")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect((await shareCalls(page)).map(([name]) => name)).toEqual([
    "enableMatchShare",
  ]);

  await rung(page, "Only you").click();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(rung(page, "Only you")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("button", { name: "Copy" })).toHaveCount(0);
  await expect(page.getByText("/m/", { exact: false })).toHaveCount(0);

  await rung(page, "Anyone with the link").click();
  await expect(
    page.getByText(`${origin}/m/journey-token-2`.replace(/^https?:\/\//, ""), {
      exact: true,
    }),
  ).toBeVisible();
  expect((await shareCalls(page)).map(([name]) => name)).toEqual([
    "enableMatchShare",
    "disableMatchShare",
    "enableMatchShare",
  ]);
});

test("a link that will not turn on says so and leaves the match private", async ({
  page,
}) => {
  await open(page, "?share=refuse");
  await openShare(page);
  await rung(page, "Anyone with the link").click();

  await expect(
    page.getByText("Couldn't update sharing. Try again."),
  ).toBeVisible();
  await expect(rung(page, "Only you")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("button", { name: "Copy" })).toHaveCount(0);
});

test("whoever opens the link reads the same report with no Share control", async ({
  page,
}) => {
  const errors = await open(page, "?reader=1");
  const { match } = sampleMatchData();
  await expect(page.locator('[data-tour="scoreboard"]')).toContainText(
    match.player1.name,
  );
  await expect(page.locator('[data-tour="head-to-head"]')).toBeVisible();
  await expect(shareButton(page)).toHaveCount(0);
  // The shortcut is the owner's too: it opens nothing here.
  await page.keyboard.press("Control+Shift+L");
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  expect(errors).toEqual([]);
});
