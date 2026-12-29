import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * `label_video_frame_clicked`: a click on the console film's frame, which
 * plays or pauses it. The layer is a plain `div`, which posthog-js
 * autocapture skips (it records buttons, links and form controls, or a child
 * of a pointer-cursor element), so its `controlName` produced no events: 0 in
 * two days against 1,016 on the Play overlay beside it (2026-12-29 UX
 * report). A labeller who pauses by clicking the film left no trace.
 *
 * The real `LabelVideoPlayer` on a playable film, and on one still loading.
 * The Play overlay is a button and autocaptures, so it sends no frame event.
 */

let origin: string;
let close: () => Promise<void>;

const SESSION = "/label/9f1c2d3e-0000-4000-8000-000000000000";
const FILM = readFileSync(
  resolve("tests/fixtures/match-video/h264-faststart.mp4"),
);

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-video-problem-harness.tsx",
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

async function frameClicks(page: Page) {
  return page.evaluate(() =>
    (window.capturedEvents ?? []).filter(
      (e) => e.event === "label_video_frame_clicked",
    ),
  );
}

const hit = (page: Page) => page.locator("[data-label-video-hit]");

test("a click on the playing film sends one pause event", async ({ page }) => {
  await page.route("**/film.mp4**", (route) =>
    route.fulfill({ status: 200, contentType: "video/mp4", body: FILM }),
  );
  await page.goto(
    `${origin}${SESSION}?src=${encodeURIComponent("/film.mp4?sig=SECRET-SIGNATURE")}`,
  );
  const frame = page.locator("[data-label-video-frame]");
  await expect(frame).toHaveAttribute("data-video-ready", "true");

  // Play from the overlay: a button, autocaptured, so no frame event.
  await page
    .locator('[data-ph-capture-attribute-control="label_video_play_overlay"]')
    .click();
  await expect
    .poll(() =>
      page
        .getByTestId("label-video")
        .evaluate((v) => (v as HTMLVideoElement).paused),
    )
    .toBe(false);
  expect(await frameClicks(page)).toHaveLength(0);

  await hit(page).click({ force: true });
  await expect
    .poll(() =>
      page
        .getByTestId("label-video")
        .evaluate((v) => (v as HTMLVideoElement).paused),
    )
    .toBe(true);

  const sent = await frameClicks(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].properties).toEqual({ action: "pause", ready: true });
  expect(JSON.stringify(sent)).not.toContain("SECRET");
});

test("a click on a film still loading sends a play event, not ready", async ({
  page,
}) => {
  // The request is held open, so the film never becomes playable.
  await page.route("**/stalled.mp4**", () => {});
  await page.goto(
    `${origin}${SESSION}?src=${encodeURIComponent("/stalled.mp4?sig=SECRET-SIGNATURE")}`,
  );
  await expect(page.locator("[data-label-video-frame]")).toHaveAttribute(
    "data-video-ready",
    "false",
  );

  await hit(page).click({ force: true });
  await expect.poll(async () => (await frameClicks(page)).length).toBe(1);
  const [event] = await frameClicks(page);
  expect(event.properties).toEqual({ action: "play", ready: false });
});
