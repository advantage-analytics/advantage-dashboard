import { expect, test, type Page, type Route } from "@playwright/test";
import { resolve } from "node:path";

import { LABEL_VIDEO_SLOW_MS } from "@/components/admin/labels/use-label-video-problem-report";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * `label_video_problem`: the labelling console's film failed, or never
 * became playable. Before it, nothing was captured — a labeller sat 21
 * minutes on /label/[id] with the film stuck at 0:00 (job e0297d46,
 * 2026-12-25) and only a session replay showed it.
 *
 * The real `LabelVideoPlayer`: on a URL the browser refuses (the harness
 * answers every path with an HTML page), and on one whose request never
 * answers. At most one event per source, never the URL or its signature.
 */

let origin: string;
let close: () => Promise<void>;

const SESSION = "/label/9f1c2d3e-0000-4000-8000-000000000000";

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

async function problems(page: Page) {
  return page.evaluate(() =>
    (window.capturedEvents ?? []).filter(
      (e) => e.event === "label_video_problem",
    ),
  );
}

test("a refused film sends one error event, with no URL in it", async ({
  page,
}) => {
  await page.goto(
    `${origin}${SESSION}?src=${encodeURIComponent("/clip.mp4?sig=SECRET-SIGNATURE")}`,
  );
  await expect(
    page
      .getByTestId("film-reload-panel")
      .or(page.getByTestId("film-format-panel")),
  ).toBeVisible();
  await page.waitForTimeout(300);

  const sent = await problems(page);
  expect(sent).toHaveLength(1);
  expect(sent[0].properties).toMatchObject({
    reason: "error",
    error_code: 4,
    ready: false,
    hidden: false,
    route: "/label/[id]",
  });
  const serialized = JSON.stringify(sent);
  expect(serialized).not.toContain("SECRET");
  expect(serialized).not.toContain("clip.mp4");
  expect(serialized).not.toContain("9f1c2d3e");
});

test("a film that never becomes playable sends one slow event, once", async ({
  page,
}) => {
  await page.clock.install();
  let stalled: Route | null = null;
  // The request is held open: the element waits, as it did on 12-25.
  await page.route("**/stalled.mp4**", (route) => {
    stalled = route;
  });
  await page.goto(
    `${origin}${SESSION}?src=${encodeURIComponent("/stalled.mp4?sig=SECRET-SIGNATURE")}`,
  );
  await expect(page.getByTestId("label-video")).toBeAttached();
  await expect.poll(() => stalled !== null).toBe(true);

  // The page clock keeps running while the page loads, so "not yet" is
  // checked well short of the threshold.
  await page.clock.runFor(LABEL_VIDEO_SLOW_MS / 2);
  expect(await problems(page)).toHaveLength(0);

  await page.clock.runFor(LABEL_VIDEO_SLOW_MS);
  await expect.poll(async () => (await problems(page)).length).toBe(1);
  const [event] = await problems(page);
  const properties = event.properties as Record<string, unknown>;
  expect(properties).toMatchObject({
    reason: "slow",
    error_code: null,
    ready: false,
    hidden: false,
    route: "/label/[id]",
  });
  expect(properties.waited_ms).toBeGreaterThanOrEqual(LABEL_VIDEO_SLOW_MS);
  expect(properties.waited_ms).toBeLessThan(LABEL_VIDEO_SLOW_MS * 2);
  expect(JSON.stringify(event)).not.toContain("SECRET");

  // The same source failing afterwards is not a second report.
  await stalled!.abort("failed");
  await expect(
    page
      .getByTestId("film-reload-panel")
      .or(page.getByTestId("film-format-panel")),
  ).toBeVisible();
  await page.clock.runFor(LABEL_VIDEO_SLOW_MS * 2);
  expect(await problems(page)).toHaveLength(1);
});
