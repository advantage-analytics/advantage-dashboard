import { expect, test, type Locator } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as nextWebpack from "next/dist/compiled/webpack/webpack";

/** Production ChartMenu + VizStateProvider and the two production court
 * renderers, backed by offline world-coordinate fixtures. No database edits. */
let server: Server;
let origin: string;
let outputPath: string;

test.beforeAll(async () => {
  outputPath = mkdtempSync(join(tmpdir(), "viz-serve-zones-"));
  const webpack = (
    nextWebpack as unknown as {
      webpack: (
        config: unknown,
        cb: (
          error: Error | null,
          stats: { toJson(): { errors?: unknown[] } },
        ) => void,
      ) => void;
    }
  ).webpack;
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/viz-serve-zones-harness.tsx"),
        output: { path: outputPath, filename: "bundle.js" },
        module: {
          rules: [
            {
              test: /\.tsx?$/,
              exclude: /node_modules/,
              use: resolve("tests/fixtures/tsx-transpile-loader.js"),
            },
          ],
        },
        resolve: {
          extensions: [".tsx", ".ts", ".jsx", ".js"],
          alias: {
            // The chart menu's band rows read the bands context, whose
            // server action a plain bundle cannot load.
            "@/lib/posthog-client$": resolve(
              "tests/fixtures/posthog-client-off-mock.ts",
            ),
            "@/app/dashboard/matches/(detail)/[matchId]/viz-bands-actions":
              resolve("tests/fixtures/viz-fullscreen-actions-browser-mock.ts"),
            "@": resolve("src"),
            "next/navigation": resolve(
              "tests/fixtures/viz-navigation-browser-mock.ts",
            ),
          },
        },
      },
      (error, stats) => (error ? reject(error) : done(stats.toJson())),
    );
  });
  expect(result.errors ?? []).toEqual([]);
  const bundle = readFileSync(join(outputPath, "bundle.js"));
  server = createServer((request, response) => {
    response.setHeader(
      "content-type",
      request.url?.startsWith("/bundle.js")
        ? "text/javascript; charset=utf-8"
        : "text/html; charset=utf-8",
    );
    response.end(
      request.url?.startsWith("/bundle.js")
        ? bundle
        : '<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  if (server?.listening)
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
  if (outputPath) rmSync(outputPath, { recursive: true, force: true });
});

/** A zone's shade: the wash's opacity, darker for more serves. */
const shade = async (cell: Locator) =>
  Number(await cell.getAttribute("fill-opacity"));
/** `zoneShade` of a zone with no serves. */
const UNPLAYED = 0.35;

test("Serve placement → Zones renders six cells and agrees with scatter, player and filtered populations", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/?view=shots&cut=serve`);
  const focused = page.getByTestId("focused");
  const fullscreen = page.getByTestId("fullscreen");
  await expect(fullscreen.locator("[data-viz-mark]")).toHaveCount(42);
  // Both court renderers project the asymmetric deuce-wide dot left of centre.
  const marker = fullscreen
    .locator('[data-viz-mark="p1-low-0-0"] circle')
    .first();
  const x = Number(await marker.getAttribute("cx"));
  expect(x).toBeLessThan(197.5);
  const focusedXs = await focused
    .locator("circle")
    .evaluateAll((dots) => dots.map((d) => Number(d.getAttribute("cx"))));
  expect(focusedXs).toContain(x);
  await page.getByRole("button", { name: "Scatter", exact: true }).click();
  await page.getByRole("menuitemradio", { name: /Zones/ }).click();
  await expect(focused.locator("[data-serve-zone]")).toHaveCount(6);
  await expect(fullscreen.locator("[data-serve-zone-cell]")).toHaveCount(6);
  await expect(focused.locator("circle")).toHaveCount(0);
  await expect(fullscreen.locator("[data-viz-mark]")).toHaveCount(0);
  const deuce = '[data-serve-zone="deuce-wide"]';
  // The lightbox court prints names only: the figures live in the
  // Statistics panel. Its zone still answers the pointer,
  // and its sentence still carries the figures for a screen reader.
  await expectNamesOnly(fullscreen);
  // A card's zone prints its name and no figure.
  await expect(focused.locator(`${deuce} text`)).toHaveText(["WIDE"]);
  expect(await shade(focused.locator(`${deuce} rect`))).toBeGreaterThan(
    UNPLAYED,
  );
  await expect(fullscreen.locator(deuce)).toHaveAttribute(
    "aria-label",
    /100% of 2 points won/,
  );
  await page.getByRole("button", { name: "Switch player" }).click();
  await expect(focused.locator(`${deuce} text`)).toHaveText(["WIDE"]);
  expect(await shade(focused.locator(`${deuce} rect`))).toBeGreaterThan(
    UNPLAYED,
  );
  await expect(fullscreen.locator(deuce)).toHaveAttribute(
    "aria-label",
    /17% of 12 points won/,
  );
  await expectNamesOnly(fullscreen);
  await page.getByRole("button", { name: "Deuce wide, second set" }).click();
  await expect(page.locator("output")).toHaveText("6 of 42");
  expect(await shade(focused.locator(`${deuce} rect`))).toBeGreaterThan(
    UNPLAYED,
  );
  await expect(fullscreen.locator('[data-serve-zone="ad-wide"]')).toHaveCount(
    0,
  );
  // The native `<title>` is gone: a zone answers with the dark readout, by
  // hover and by a tap that pins it until the next press.
  const zoneReadout = fullscreen.locator("[data-viz-readout]");
  const zone = fullscreen.locator(deuce);
  await expect(fullscreen.locator("[data-serve-zone] title")).toHaveCount(0);
  await expect(zone).toHaveAttribute(
    "aria-label",
    "Selected player — Deuce wide: 17% of 6 points won",
  );
  await fullscreen.locator('[data-serve-zone-cell="deuce-wide"]').hover();
  await expect(zoneReadout).toContainText("Deuce widePoints won");
  await expect(zoneReadout).toContainText("Selected player1 of 617%");
  await expect(zoneReadout).not.toContainText("Click to");
  await fullscreen.locator('[data-serve-zone-cell="deuce-wide"]').click();
  await page.mouse.move(0, 0);
  await expect(zoneReadout).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(zoneReadout).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath("filtered-serve-zones.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Empty set" }).click();
  await expect(page.locator("output")).toHaveText("0 of 42");
  await expect(focused.locator("[data-serve-zone]")).toHaveCount(6);
  await expect(fullscreen.locator("[data-serve-zone-cell]")).toHaveCount(6);
  // No serves: every zone the lightest shade.
  for (const cell of await focused.locator("[data-serve-zone] rect").all())
    expect(await shade(cell)).toBeCloseTo(UNPLAYED, 6);
  expect(errors).toEqual([]);
});

test("on Scatter the lightbox court names its zones without figures, and a zone still answers hover and a tap", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/?view=shots&cut=serve`);
  const fullscreen = page.getByTestId("fullscreen");
  await expect(fullscreen.locator("[data-viz-mark]")).toHaveCount(42);
  await expect(fullscreen.locator("[data-serve-zone-cell]")).toHaveCount(0);
  await expectNamesOnly(fullscreen);
  // The zone's hit area is its own service-box cell, under the marks.
  const zone = fullscreen.locator('[data-serve-zone="deuce-wide"]');
  const readout = fullscreen.locator("[data-viz-readout]");
  await zone.scrollIntoViewIfNeeded();
  const box = (await zone.boundingBox())!;
  // A corner of the cell, clear of the marks clustered at its middle.
  await page.mouse.move(box.x + 2, box.y + 2);
  await expect(readout).toContainText("Deuce wide");
  await page.mouse.click(box.x + 2, box.y + 2);
  await page.mouse.move(0, 0);
  await expect(readout).toContainText("Deuce wide");
  expect(errors).toEqual([]);
});

test("a mark pinned on Scatter does not stop the fullscreen zones answering on Zones", async ({
  page,
}) => {
  await page.goto(`${origin}/?view=shots&cut=serve`);
  const fullscreen = page.getByTestId("fullscreen");
  const readout = fullscreen.locator("[data-viz-readout]");
  await fullscreen.locator('[data-viz-mark="p1-high-0-0"]').click();
  // The selected mark's card carries no control without video.
  await expect(readout).toContainText("First serve, point won");
  await expect(readout.locator("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Scatter", exact: true }).click();
  await page.getByRole("menuitemradio", { name: /Zones/ }).click();
  await expect(fullscreen.locator("[data-viz-mark]")).toHaveCount(0);
  await expect(readout).toHaveCount(0);
  await fullscreen.locator('[data-serve-zone-cell="deuce-wide"]').hover();
  await expect(readout).toContainText("Deuce wide");
});

test("Zones with only faults keeps the six empty cells instead of falling back to scatter", async ({
  page,
}) => {
  await page.goto(`${origin}/?view=shots&cut=serve&chart=zones&faults=1`);
  await expect(page.locator("output")).toHaveText("1 of 1");
  await expect(
    page.getByTestId("focused").locator("[data-serve-zone]"),
  ).toHaveCount(6);
  await expect(page.getByTestId("focused").locator("circle")).toHaveCount(0);
  await expect(
    page.getByTestId("fullscreen").locator("[data-serve-zone-cell]"),
  ).toHaveCount(6);
  // Names, never a zero, and no zone darker than another.
  for (const cell of await page
    .getByTestId("focused")
    .locator("[data-serve-zone] rect")
    .all())
    expect(await shade(cell)).toBeCloseTo(UNPLAYED, 6);
});

test("a tap on the heat map shows its label in the viewer's unit until the next press", async ({
  browser,
}) => {
  const context = await browser.newContext({ hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${origin}/?view=shots&cut=serve&chart=heat&metres=1`);
  const fullscreen = page.getByTestId("fullscreen");
  const readout = fullscreen.locator("[data-viz-readout]");
  const strongest = fullscreen.locator('[data-viz-heat-step="4"]').first();
  await strongest.scrollIntoViewIfNeeded();
  const box = (await strongest.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(readout).toContainText("Within 0.9 m");
  await expect(fullscreen.locator("[data-viz-heat-spot]")).toHaveCount(1);
  await page.getByRole("heading", { name: "Serve placement" }).tap();
  await expect(readout).toHaveCount(0);
  await context.close();
});

/**
 * Plan §5: every word the lightbox court prints is a name — the six zone
 * names and the two side words — and none of them holds a figure.
 */
async function expectNamesOnly(fullscreen: Locator) {
  const zoneLabels = fullscreen.locator("[data-serve-zone-label]");
  await expect(zoneLabels).toHaveText([
    "WIDE",
    "BODY",
    "T",
    "T",
    "BODY",
    "WIDE",
  ]);
  await expect(fullscreen.locator("[data-serve-side-label]")).toHaveText([
    "DEUCE COURT",
    "AD COURT",
  ]);
  await expect(fullscreen.locator("[data-serve-zone] text")).toHaveCount(0);
  const words = await fullscreen
    .locator("svg text")
    .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ""));
  for (const word of words) expect(word, word).not.toMatch(/\d|%/);
}
