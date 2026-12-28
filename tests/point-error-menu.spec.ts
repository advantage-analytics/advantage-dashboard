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
 * Forced or unforced on a verified match's list (`point-error-tags.tsx`): an
 * error's row carries a ⋯ for whoever may tag, the row names who changed it,
 * and a refused write puts the row back. The harness mounts the real
 * `PointList` under the real provider, over a database held in the page.
 */
test.beforeAll(async () => {
  const outputPath = mkdtempSync(join(tmpdir(), "point-error-menu-"));
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/point-error-menu-harness.tsx"),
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

const ERROR_ROW = '[data-point-id="p4"]';
const calls = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () => (window as unknown as { tagCalls: [string, unknown][] }).tagCalls,
  );

test("only an error's row carries the ⋯, and only for someone who may tag", async ({
  page,
}) => {
  await page.goto(origin);
  await expect(page.locator("[data-error-menu]")).toHaveCount(1);
  await expect(page.locator(`${ERROR_ROW} [data-error-menu]`)).toHaveCount(1);
  await page.goto(`${origin}/?player`);
  await expect(page.locator(ERROR_ROW)).toBeVisible();
  await expect(page.locator("[data-error-menu]")).toHaveCount(0);
  await page.goto(`${origin}/?off`);
  await expect(page.locator(ERROR_ROW)).toBeVisible();
  await expect(page.locator("[data-error-menu]")).toHaveCount(0);
});

test("the menu marks Advantage's call, and choosing the other kind tags the point", async ({
  page,
}) => {
  await page.goto(origin);
  await page.locator(`${ERROR_ROW} [data-error-menu]`).click();
  const unforced = page.getByRole("menuitemradio", { name: /Unforced error/ });
  await expect(unforced).toHaveAttribute("aria-checked", "true");
  await expect(unforced).toContainText("Advantage’s call");
  await page.getByRole("menuitemradio", { name: /^Forced error/ }).click();
  await expect(page.locator(ERROR_ROW)).toContainText(
    "Forced · changed by you",
  );
  expect((await calls(page)).at(-1)).toEqual([
    "set_point_error_tag",
    { p_point_id: "p4", p_kind: "forced" },
  ]);
  // Opening the menu never plays the point.
  await expect(page.locator("html")).not.toHaveAttribute("data-selected", "1");
});

test("a tag names who set it, to a player too; Advantage's kind takes it off", async ({
  page,
}) => {
  await page.goto(`${origin}/?tagged&player`);
  await expect(page.locator(ERROR_ROW)).toContainText(
    "Forced · changed by Sam Lee",
  );
  await page.goto(`${origin}/?tagged`);
  await expect(page.locator(ERROR_ROW)).toContainText(
    "Forced · changed by Sam Lee",
  );
  await page.locator(`${ERROR_ROW} [data-error-menu]`).click();
  await expect(
    page.getByRole("menuitemradio", { name: /^Forced error/ }),
  ).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: /Unforced error/ }).click();
  await expect(page.locator(ERROR_ROW)).not.toContainText("changed by");
  expect((await calls(page)).at(-1)).toEqual([
    "set_point_error_tag",
    { p_point_id: "p4", p_kind: null },
  ]);
});

test("a refused write puts the row back", async ({ page }) => {
  await page.goto(`${origin}/?refuse`);
  await page.locator(`${ERROR_ROW} [data-error-menu]`).click();
  await page.getByRole("menuitemradio", { name: /^Forced error/ }).click();
  await expect.poll(async () => (await calls(page)).length).toBeGreaterThan(1);
  await expect(page.locator(ERROR_ROW)).not.toContainText("changed by");
});

test("the last row flags the point for Advantage", async ({ page }) => {
  await page.goto(origin);
  await page.locator(`${ERROR_ROW} [data-error-menu]`).click();
  await page
    .getByRole("menuitem", { name: "Flag for Advantage to review" })
    .click();
  expect(
    await page.evaluate(
      () => (window as unknown as { flagged: string[] }).flagged,
    ),
  ).toEqual(["p4"]);
});

test("a tag left on a point that is now a winner says nothing", async ({
  page,
}) => {
  await page.goto(`${origin}/?stale`);
  const winner = page.locator('[data-point-id="p1"]');
  await expect(winner).toBeVisible();
  // The names have been read by the time the error's menu answers.
  await page.locator(`${ERROR_ROW} [data-error-menu]`).click();
  await expect(winner).not.toContainText("changed by");
  await expect(winner.locator("[data-error-menu]")).toHaveCount(0);
});
