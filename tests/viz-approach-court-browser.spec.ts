import { chromium, expect, test, webkit, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as nextWebpack from "next/dist/compiled/webpack/webpack";

/** `CourtArt` on Approaches and Errors — the shared half court and its
 *  zones — from hand-built dots. No database edits. */
let server: Server;
let origin: string;
let outputPath: string;

test.beforeAll(async () => {
  outputPath = mkdtempSync(join(tmpdir(), "viz-approach-court-"));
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
        entry: resolve("tests/fixtures/viz-approach-court-harness.tsx"),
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
            "@/lib/posthog-client$": resolve(
              "tests/fixtures/posthog-client-off-mock.ts",
            ),
            "@/app/dashboard/matches/(detail)/[matchId]/viz-bands-actions":
              resolve("tests/fixtures/viz-fullscreen-actions-browser-mock.ts"),
            "@": resolve("src"),
            "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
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

/** A drawn court's lines, relative to its own art. */
async function courtBox(page: Page, id: string) {
  return page.getByTestId(id).evaluate((node) => {
    const art = node.querySelector("svg")!.getBoundingClientRect();
    const own = [...node.querySelectorAll("line")]
      .filter((line) => {
        const at = (name: string) => Number(line.getAttribute(name));
        // The far half's sidelines and baseline: the net line runs wider.
        return at("x1") !== at("x2") || at("x1") > 400 || at("x1") < 100;
      })
      .map((line) => line.getBoundingClientRect());
    return {
      width: Math.round(
        Math.max(...own.map((b) => b.right)) -
          Math.min(...own.map((b) => b.left)),
      ),
      art: [Math.round(art.width), Math.round(art.height)],
    };
  });
}

test("the Approaches card draws the same court as the other cards: one half, each approach where it landed", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await expect(page.getByTestId("card").getByRole("img")).toHaveAttribute(
    "aria-label",
    "approaches court, 4 points shown",
  );
  const viewBox = (id: string) =>
    page.getByTestId(id).locator("svg").getAttribute("viewBox");
  expect(await viewBox("card")).toBe(await viewBox("rally"));
  expect(await courtBox(page, "card")).toEqual(await courtBox(page, "rally"));
  // One mark an approach: where it was hit from is not on this half.
  await expect(page.locator("[data-approach-mark]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("on Zones the card shades the thirds, named for the opponent's wings when one hand is known", async ({
  page,
}) => {
  await page.goto(origin);
  const read = (id: string) =>
    page
      .getByTestId(id)
      .locator("[data-viz-section]")
      .evaluateAll((nodes) =>
        nodes.map((n) => [
          n.getAttribute("data-viz-section"),
          n.getAttribute("data-count"),
        ]),
      );
  const names = (id: string) =>
    page
      .getByTestId(id)
      .locator("[data-viz-section-names] text")
      .allTextContents();
  expect(await read("zones")).toEqual([
    ["left", "1"],
    ["middle", "1"],
    ["right", "2"],
  ]);
  expect(await names("zones")).toEqual(["LEFT", "MIDDLE", "RIGHT"]);
  expect(await names("lefty")).toEqual(["THEIR BH", "MIDDLE", "THEIR FH"]);
});

// Safari leaves a turned `<svg>`'s CSS rotation out of `getScreenCTM()`, so a
// landing card's hover is checked in its engine too. CI installs Chromium
// alone, and skips the WebKit one.
for (const engine of [chromium, webkit])
  test(`${engine.name()}: a turned card's heat map reads the spot under the pointer`, async () => {
    test.skip(
      engine === webkit && !existsSync(webkit.executablePath()),
      "WebKit is not installed",
    );
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.goto(origin);
      const card = page.getByTestId("heat");
      const centre = (selector: string) =>
        card
          .locator(selector)
          .last()
          .evaluate((node) => {
            const b = node.getBoundingClientRect();
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
          });
      const busiest = await centre("[data-viz-heat-tone]");
      await page.mouse.move(busiest.x, busiest.y);
      await expect(card).toHaveAttribute("data-spot-count", "12");
      const circle = await centre("[data-viz-heat-spot] path");
      expect(Math.abs(circle.x - busiest.x)).toBeLessThan(1.5);
      expect(Math.abs(circle.y - busiest.y)).toBeLessThan(1.5);
    } finally {
      await browser.close();
    }
  });
