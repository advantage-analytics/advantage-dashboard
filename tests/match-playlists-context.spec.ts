import { expect, test, type Page } from "@playwright/test";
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
 * T4: the match's playlists live in `MatchPlaylistsProvider`, seeded by the
 * layout's server read and changed only through its write callbacks. Each
 * write shows at once (`useOptimistic`), settles on the database's answer,
 * and on a refusal the list goes back to what it was.
 *
 * `match-playlists-harness.tsx` mounts the real provider with
 * `@/lib/supabase/client` aliased to a mock that holds every write until
 * `window.__playlistsSettle()` answers it — so each case reads the list
 * while the write is in flight, then after it lands.
 */
test.beforeAll(async () => {
  const outputPath = mkdtempSync(join(tmpdir(), "match-playlists-context-"));
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/match-playlists-harness.tsx"),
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
            "@/lib/supabase/client$": resolve(
              "tests/fixtures/match-playlists-client-browser-mock.ts",
            ),
            "@": resolve("src"),
          },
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
      "<!doctype html><html><body>" +
        '<div id="empty-root"></div>' +
        '<div id="seeded-root"></div>' +
        '<script src="/bundle.js"></script></body></html>',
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

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(origin);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  return errors;
}

const seeded = (page: Page) => page.locator("#seeded-root");
const names = (page: Page) =>
  seeded(page).getByTestId("playlist").allTextContents();

async function press(page: Page, button: string): Promise<void> {
  await seeded(page).getByRole("button", { name: button, exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
}

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(0);
}

test("renders with an empty playlist list", async ({ page }) => {
  const errors = await open(page);
  const empty = page.locator("#empty-root");
  await expect(empty.getByTestId("count")).toHaveText("0");
  await expect(empty.getByTestId("playlist")).toHaveCount(0);
  // The seeded root beside it got its own list, not this one's.
  await expect(seeded(page).getByTestId("count")).toHaveText("1");
  expect(errors).toEqual([]);
});

test("adds a playlist at once and keeps the database's row", async ({
  page,
}) => {
  const errors = await open(page);
  await press(page, "create");
  // In flight: the normalized name, under a placeholder id.
  await expect
    .poll(() => names(page))
    .toEqual(["Break points", "Second serves"]);
  await expect(seeded(page).getByTestId("playlist").nth(1)).toHaveAttribute(
    "data-id",
    /^pending-playlist-/,
  );
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("create:ok");
  await expect(seeded(page).getByTestId("playlist").nth(1)).toHaveAttribute(
    "data-id",
    "pl-new-1",
  );
  expect(await names(page)).toEqual(["Break points", "Second serves"]);
  expect(errors).toEqual([]);
});

test("a refused add leaves the list as it was", async ({ page }) => {
  await open(page);
  await press(page, "create");
  await expect(seeded(page).getByTestId("count")).toHaveText("2");
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("create:refused");
  await expect(seeded(page).getByTestId("count")).toHaveText("1");
  expect(await names(page)).toEqual(["Break points"]);
});

test("renames, and a refused rename restores the previous name", async ({
  page,
}) => {
  await open(page);
  await press(page, "rename-big");
  await expect.poll(() => names(page)).toEqual(["Big points"]);
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("rename:ok");
  expect(await names(page)).toEqual(["Big points"]);

  await press(page, "rename-nope");
  await expect.poll(() => names(page)).toEqual(["Nope"]);
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("rename:refused");
  expect(await names(page)).toEqual(["Big points"]);
});

test("a refused visibility change turns the eye back", async ({ page }) => {
  await open(page);
  const row = seeded(page).getByTestId("playlist").first();
  await press(page, "show");
  await expect(row).toHaveAttribute("data-visible", "true");
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("visible:refused");
  await expect(row).toHaveAttribute("data-visible", "false");
});

test("removes, and a refused remove brings the playlist back", async ({
  page,
}) => {
  await open(page);
  await press(page, "delete-pl-1");
  await expect(seeded(page).getByTestId("count")).toHaveText("0");
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("delete:refused");
  expect(await names(page)).toEqual(["Break points"]);

  await press(page, "delete-pl-1");
  await expect(seeded(page).getByTestId("count")).toHaveText("0");
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("delete:ok");
  await expect(seeded(page).getByTestId("count")).toHaveText("0");
});

test("adds and removes points, rolling a refused removal back", async ({
  page,
}) => {
  await open(page);
  const row = seeded(page).getByTestId("playlist").first();
  await press(page, "add-points");
  // A point already held is not added twice.
  await expect(row).toHaveAttribute("data-points", "p1,p2,p3");
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("add:ok");
  await expect(row).toHaveAttribute("data-points", "p1,p2,p3");

  await press(page, "remove-point");
  await expect(row).toHaveAttribute("data-points", "p2,p3");
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("remove:refused");
  await expect(row).toHaveAttribute("data-points", "p1,p2,p3");
});

test("the match's main idea: at once under the viewer's name, and back if refused", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("#empty-root").getByTestId("idea")).toHaveText(
    "unread",
  );
  const idea = seeded(page).getByTestId("idea");
  await expect(idea).toHaveText("Move up. (coach-1)");
  await press(page, "idea-write");
  await expect(idea).toHaveText("Go deep. (viewer-1)");
  await settle(page, "refuse");
  await expect(seeded(page).getByTestId("last")).toHaveText("idea:refused");
  await expect(idea).toHaveText("Move up. (coach-1)");
  await press(page, "idea-write");
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("idea:ok");
  await expect(idea).toHaveText("Go deep. (viewer-1)");

  await press(page, "idea-clear");
  await expect(idea).toHaveText("none");
  await settle(page, "refuse");
  await expect(idea).toHaveText("Go deep. (viewer-1)");
  await press(page, "idea-clear");
  await settle(page, "ok");
  await expect(seeded(page).getByTestId("last")).toHaveText("idea:ok");
  await expect(idea).toHaveText("none");
});
