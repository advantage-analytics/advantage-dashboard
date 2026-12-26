import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as nextWebpack from "next/dist/compiled/webpack/webpack";

const webpack = (
  nextWebpack as unknown as {
    webpack: (
      config: unknown,
      callback: (error: Error | null, stats: WebpackStats) => void,
    ) => void;
  }
).webpack;

type WebpackStats = { toJson(): { errors?: unknown[] } };

let server: Server;
let origin: string;

/**
 * The flag on a point opens the Verified fact's report dialog through
 * `PointReportProvider`. A match page can hold two facts, the title row's and
 * the one inside Edit match: closing that dialog must leave the flag working.
 */
test.beforeAll(async () => {
  const outputPath = mkdtempSync(join(tmpdir(), "point-report-"));
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/point-report-harness.tsx"),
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
          alias: { "@": resolve("src") },
        },
      },
      (error: Error | null, stats: WebpackStats) => {
        if (error) reject(error);
        else done(stats.toJson());
      },
    );
  });
  expect(result.errors ?? []).toEqual([]);

  const bundle = readFileSync(join(outputPath, "bundle.js"));
  server = createServer((request, response) => {
    if (request.url?.startsWith("/bundle.js")) {
      response.setHeader("content-type", "text/javascript; charset=utf-8");
      response.end(bundle);
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(
      '<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  if (!server) return;
  await new Promise<void>((done, reject) =>
    server.close((error) => (error ? reject(error) : done())),
  );
});

test("the flag opens the title row's dialog on the point", async ({ page }) => {
  await page.goto(origin);
  await page.locator("#flag").click();
  await expect(page.locator("#opened")).toHaveText("title:30-15");
});

test("opening and closing Edit match leaves the flag, and gives it back to the title row", async ({
  page,
}) => {
  await page.goto(origin);
  await page.locator("#toggle-edit").click();
  await page.locator("#flag").click();
  await expect(page.locator("#opened")).toHaveText("edit:30-15");
  await page.locator("#toggle-edit").click();
  await expect(page.locator("#flag")).toBeVisible();
  await page.locator("#flag").click();
  await expect(page.locator("#opened")).toHaveText("title:30-15");
});

test("with no fact that may report there is no flag", async ({ page }) => {
  await page.goto(origin);
  await page.locator("#toggle-title").click();
  await expect(page.locator("#flag")).toHaveCount(0);
  await expect(page.locator("#no-flag")).toBeVisible();
});

test("a sent flag stays filled, and is filled again on coming back", async ({
  page,
}) => {
  const flag = page.locator("#flag");
  await page.goto(origin);
  await expect(flag).toBeVisible();
  await expect(flag).not.toHaveAttribute("data-sent");
  await page.click("#send");
  await expect(flag).toHaveAttribute("data-sent");

  await page.goto(`${origin}/?sent=1`);
  await expect(flag).toHaveAttribute("data-sent");
});
