import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * `film_playback_failed`: the Video tab's player gave up and drew a panel in
 * place of the film. Before it, nothing was captured — a share-link reader
 * who opened the Video view five times and never played (2026-12-05) could
 * only be guessed at from a session replay.
 *
 * The real `FilmPlayer`, on a URL the browser refuses (the harness server
 * answers every path with an HTML page). One event per panel shown, with the
 * slug the player computed and the element's `MediaError` code, and never
 * the URL or anything signed in it.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/film-playback-failed-harness.tsx",
    {
      alias: {
        // PostHog on, with each capture recorded on `window.capturedEvents`.
        "@/lib/posthog-client$": resolve(
          "tests/fixtures/posthog-client-browser-mock.ts",
        ),
        "posthog-js$": resolve("tests/fixtures/posthog-browser-mock.ts"),
      },
    },
  ));
});

test.afterAll(async () => {
  await close?.();
});

async function failures(page: Page) {
  return page.evaluate(() =>
    (window.capturedEvents ?? []).filter(
      (e) => e.event === "film_playback_failed",
    ),
  );
}

test("a share reader's refused film sends one event, with no URL in it", async ({
  page,
}) => {
  const secret = "sig=SECRET-SIGNATURE";
  await page.goto(
    `${origin}/m/AbC123token?ro=1&src=${encodeURIComponent(`/clip.mp4?${secret}`)}`,
  );
  await expect(page.getByTestId("film-reload-panel")).toBeVisible();
  // Let any second report land before counting.
  await page.waitForTimeout(300);

  const sent = await failures(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].properties).toEqual({
    failure: "link",
    error_code: 4,
    renewable: false,
    read_only: true,
    fullscreen: false,
    surface: "share",
    route: "/m/[token]",
  });
  const serialized = JSON.stringify(sent);
  expect(serialized).not.toContain("SECRET");
  expect(serialized).not.toContain("clip.mp4");
  expect(serialized).not.toContain("AbC123token");
});

test("a link that is still good reads as the file's format, on the dashboard", async ({
  page,
}) => {
  const expiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await page.goto(
    `${origin}/dashboard/matches/9f1c2d3e-0000-4000-8000-000000000000?src=${encodeURIComponent(`/clip.mp4?se=${expiry}`)}`,
  );
  await expect(page.getByTestId("film-format-panel")).toBeVisible();
  await page.waitForTimeout(300);

  const sent = await failures(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].properties).toEqual({
    failure: "format",
    error_code: 4,
    renewable: false,
    read_only: false,
    fullscreen: false,
    surface: "dashboard",
    route: "/dashboard/matches/[id]",
  });
});

test("the renewal hook's terminal problem is reported by its reason", async ({
  page,
}) => {
  await page.goto(`${origin}/dashboard/matches/abc?problem=denied`);
  await expect(page.getByTestId("film-playback-problem")).toBeVisible();
  await page.waitForTimeout(300);

  const sent = await failures(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].properties).toMatchObject({
    failure: "denied",
    error_code: null,
    renewable: true,
  });
});
