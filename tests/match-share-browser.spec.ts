import { expect, test, type Page } from "@playwright/test";
import { type SupabaseClient } from "@supabase/supabase-js";

import {
  HAVE_ENV,
  SKIP_REASON,
  createAdminClient,
  createLogin,
  deleteAuthUsers,
  runMarker,
} from "./fixtures/live-db";

/**
 * The public match report (`/m/[token]`) in a real browser against a local
 * `next dev` and the live database behind it, signed OUT the whole way:
 *
 *  1. A bad token lands on "That link isn't valid" — never on `/login`.
 *  2. A live token renders the report: the rail scoreboard with both
 *     players, and none of the dashboard's controls (no Share button). A
 *     phone gets the one-column phone report over it, a tablet does not.
 *  3. The token's Open Graph image answers `200 image/png`.
 *  4. `?pl=` naming a playlist that is gone or hidden opens the normal link
 *     view, drops the parameter, and offers no reply box anywhere.
 *  5. A link that leaves the statistics out has no Statistics view; this
 *     match (an import: no visualizations, no video) then has no view left
 *     and lands on the unavailable pane, with no statistic printed.
 *  6. Once the link row is deleted, the same URL is not-found again.
 *
 * Opening a VISIBLE playlist and the coach's notes in the This point card
 * need a playable video, which this spec does not upload: those run offline
 * against the same providers in `film-read-only-states.spec.ts`.
 *
 * One throwaway user (the match needs a `created_by`), one match, one link
 * row, all seeded through the service role and removed in `afterAll`.
 *
 * Needs a dev server this spec does not start, pointed at the same Supabase
 * project as the shell's keys. The base URL must be loopback.
 *
 * Run on demand:
 *   MATCH_SHARE_BROWSER_BASE_URL=http://localhost:3000 \
 *     npx playwright test --project=live-db tests/match-share-browser.spec.ts
 */

const baseURL = process.env.MATCH_SHARE_BROWSER_BASE_URL;

/** A crashed run's user is findable by hand:
 *  `select * from auth.users where email like 'match-share-browser-%'`. */
const { mark: MARK, password: PASSWORD } = runMarker("match-share-browser");

/** A cold `next dev` compiles each route on first hit. */
const NAV_TIMEOUT = 60_000;

test.describe("Public match report — browser, signed out (live)", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });
  test.skip(
    !baseURL,
    "Set MATCH_SHARE_BROWSER_BASE_URL to a local dev server to open a shared match in a browser.",
  );
  test.skip(!HAVE_ENV, SKIP_REASON);

  const authUserIds: string[] = [];
  let admin: SupabaseClient;
  let userId: string;
  let matchId: string;
  let hiddenPlaylistId: string;
  let page: Page;
  const token = `${MARK}-token`;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    expect(new URL(baseURL!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);

    admin = createAdminClient();
    ({ userId } = await createLogin(admin, "sharer", {
      mark: MARK,
      password: PASSWORD,
      authUserIds,
    }));

    const match = await admin
      .from("matches")
      .insert({
        created_by: userId,
        player1_id: userId,
        player1_name: "Share Browser",
        player2_name: "Share Opponent",
        date: new Date().toISOString(),
        tournament_name: `${MARK}-open`,
        score: { player1: [6, 6], player2: [3, 4] },
        source_provider: "swing-vision",
      })
      .select("id")
      .single();
    if (match.error) throw new Error(`match: ${match.error.message}`);
    matchId = match.data.id as string;

    const link = await admin
      .from("match_share_links")
      .insert({ match_id: matchId, token, created_by: userId });
    if (link.error) throw new Error(`link: ${link.error.message}`);

    // A playlist whose eye is off: a link never carries it.
    const playlist = await admin
      .from("match_playlists")
      .insert({
        match_id: matchId,
        name: `${MARK}-hidden`,
        visible_to_players: false,
        created_by: userId,
      })
      .select("id")
      .single();
    if (playlist.error) throw new Error(`playlist: ${playlist.error.message}`);
    hiddenPlaylistId = playlist.data.id as string;

    page = await browser.newPage();
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    await page?.close();
    if (!admin) return;
    if (matchId) {
      await admin.from("match_playlists").delete().eq("match_id", matchId);
      await admin.from("match_share_links").delete().eq("match_id", matchId);
      await admin.from("matches").delete().eq("id", matchId);
    }
    await deleteAuthUsers(admin, authUserIds);
  });

  test("a bad token lands on the not-found pane, not on sign-in", async () => {
    await page.goto(`${baseURL}/m/${MARK}-nope`, { timeout: NAV_TIMEOUT });
    await expect(
      page.getByRole("heading", { name: "That link isn't valid" }),
    ).toBeVisible({ timeout: NAV_TIMEOUT });
    expect(page.url()).not.toMatch(/\/login/);
  });

  test("a live token renders the read-only report", async () => {
    await page.goto(`${baseURL}/m/${token}`, { timeout: NAV_TIMEOUT });
    const rail = page.locator('aside[aria-label="Match summary"]');
    await expect(rail).toBeVisible({ timeout: NAV_TIMEOUT });
    await expect(rail).toContainText("Share Browser");
    await expect(rail).toContainText("Share Opponent");
    await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More" })).toHaveCount(0);
    expect(page.url()).not.toMatch(/\/login/);
  });

  test("a phone gets the phone report, a tablet the full one", async () => {
    const phone = page.getByTestId("shared-phone-report");
    await page.setViewportSize({ width: 393, height: 852 });
    try {
      await page.goto(`${baseURL}/m/${token}`, { timeout: NAV_TIMEOUT });
      await expect(phone).toBeVisible({ timeout: NAV_TIMEOUT });
      // The match itself, and one way to pass it on: never the old
      // "Built for the bigger screen" dead end.
      await expect(phone).toContainText("Share Browser");
      // One action, and a sheet with the ways to a bigger screen.
      await phone.getByRole("button", { name: "View this match" }).click();
      const sheet = page.getByRole("dialog", {
        name: "Open this match on a laptop or tablet",
      });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("link", { name: "Email me" })).toBeVisible();
      await expect(
        sheet.getByRole("button", { name: "Copy link" }),
      ).toBeVisible();
      await sheet.getByRole("button", { name: "Not now" }).click();
      await expect(sheet).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "Built for the bigger screen" }),
      ).toHaveCount(0);

      // A bigger screen would not fix a bad link, so it keeps its own pane.
      await page.goto(`${baseURL}/m/${MARK}-nope`, { timeout: NAV_TIMEOUT });
      await expect(
        page.getByRole("heading", { name: "That link isn't valid" }),
      ).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(phone).toHaveCount(0);

      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(`${baseURL}/m/${token}`, { timeout: NAV_TIMEOUT });
      await expect(
        page.locator('aside[aria-label="Match summary"]'),
      ).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(phone).toBeHidden();
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
    }
  });

  test("the Open Graph image answers with a PNG", async () => {
    const response = await page.request.get(
      `${baseURL}/m/${token}/opengraph-image`,
      { timeout: NAV_TIMEOUT },
    );
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");
  });

  test("?pl= naming a gone or hidden playlist opens the normal link view", async () => {
    const rail = page.locator('aside[aria-label="Match summary"]');
    for (const id of [
      hiddenPlaylistId,
      "00000000-0000-4000-8000-00000000dead",
    ]) {
      await page.goto(`${baseURL}/m/${token}?tab=film&pl=${id}`, {
        timeout: NAV_TIMEOUT,
      });
      await expect(rail).toBeVisible({ timeout: NAV_TIMEOUT });
      // No video on this link, so its one view: Statistics, as without `pl`.
      await expect(
        page.getByRole("heading", { level: 1, name: "Statistics" }),
      ).toBeVisible();
      await expect(rail).not.toContainText(`${MARK}-hidden`);
      await expect
        .poll(() => new URL(page.url()).searchParams.get("pl"))
        .toBe(null);
      // Nothing on a link writes: no reply box, no Add to playlist.
      await expect(
        page.getByRole("textbox", { name: "Add a note on this point" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Add to playlist" }),
      ).toHaveCount(0);
    }
  });

  test("a link without the statistics has no Statistics view", async () => {
    const off = await admin
      .from("match_share_links")
      .update({ include_statistics: false })
      .eq("match_id", matchId);
    if (off.error) throw new Error(`statistics off: ${off.error.message}`);
    try {
      for (const query of ["", "?tab=statistics"]) {
        await page.goto(`${baseURL}/m/${token}${query}`, {
          timeout: NAV_TIMEOUT,
        });
        // An import carries no visualizations and no video, so nothing is
        // left: the page's unavailable pane, never an empty report.
        await expect(
          page.getByRole("heading", { name: "That link isn't valid" }),
        ).toBeVisible({ timeout: NAV_TIMEOUT });
        await expect(page.getByRole("tab", { name: "Statistics" })).toHaveCount(
          0,
        );
        await expect(
          page.getByRole("heading", { level: 1, name: "Statistics" }),
        ).toHaveCount(0);
      }
    } finally {
      await admin
        .from("match_share_links")
        .update({ include_statistics: true })
        .eq("match_id", matchId);
    }
  });

  test("turning the link off makes the same URL not-found", async () => {
    const { error } = await admin
      .from("match_share_links")
      .delete()
      .eq("match_id", matchId);
    if (error) throw new Error(`link delete: ${error.message}`);
    await page.goto(`${baseURL}/m/${token}`, { timeout: NAV_TIMEOUT });
    await expect(
      page.getByRole("heading", { name: "That link isn't valid" }),
    ).toBeVisible({ timeout: NAV_TIMEOUT });
  });
});
