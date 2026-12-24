import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as nextWebpack from "next/dist/compiled/webpack/webpack";

/**
 * The app-wide 404 (`src/app/not-found.tsx`): it names the account a signed-in
 * visitor is using, offers a way to change it, and offers sign-in to everyone
 * else. The body runs in a webpack bundle on the signed-in gate's Supabase
 * mock (`?session=`), as `signed-in-auth.spec.ts` does.
 */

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

test.beforeAll(async () => {
  const outputPath = mkdtempSync(join(tmpdir(), "page-not-found-"));
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/page-not-found-harness.tsx"),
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
            "@/lib/supabase/client": resolve(
              "tests/fixtures/signed-in-gate-supabase-mock.ts",
            ),
            "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
            "posthog-js": resolve(
              "tests/fixtures/signed-in-gate-posthog-mock.ts",
            ),
            "@/lib/posthog-client": resolve(
              "tests/fixtures/posthog-client-browser-mock.ts",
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

async function open(page: Page, path: string) {
  await page.goto(`${origin}${path}`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
}

const calls = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("calls") ?? "[]"));

for (const session of ["none", "revoked"]) {
  test(`session ${session}: offers sign-in, returning to the same address`, async ({
    page,
  }) => {
    await open(page, `/label?session=${session}`);
    await expect(page.getByTestId("not-found-account")).toHaveCount(0);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/login/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(
      `/label?session=${session}`,
    );
  });
}

test("signed in: names the account and leads to the dashboard", async ({
  page,
}) => {
  await open(page, "/admin?session=live");
  await expect(page).toHaveTitle("Page not found · Advantage");
  await expect(page.getByTestId("not-found-account")).toContainText(
    "jordan.avery@university.edu",
  );
  await expect(
    page.getByRole("link", { name: "Go to dashboard" }),
  ).toHaveAttribute("href", "/dashboard");
});

test("Use a different account signs out this device and returns here after login", async ({
  page,
}) => {
  await open(page, "/label?session=live");
  await page.getByRole("button", { name: "Use a different account" }).click();
  await page.waitForURL(/\/login/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(
    "/label?session=live",
  );
  const made = await calls(page);
  expect(made).toContain("signOut:local");
  expect(made).toContain("posthog.reset");
});

test("a failed sign-out stays and says so", async ({ page }) => {
  await open(page, "/label?session=live&signOut=fail");
  await page.getByRole("button", { name: "Use a different account" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Couldn\u2019t sign you out. Try again.",
  );
  expect(new URL(page.url()).pathname).toBe("/label");
});

test("the root 404 ships only the lazy wrapper with every page", () => {
  for (const file of [
    "src/app/not-found.tsx",
    "src/components/not-found/page-not-found.tsx",
    "src/components/not-found/page-not-found-body-lazy.tsx",
  ]) {
    const source = readFileSync(file, "utf8");
    expect(source, file).not.toMatch(
      /from "[^"]*(page-not-found-body|supabase|posthog|signed-in-account)"/,
    );
    expect(source, file).not.toMatch(/next\/headers/);
  }
});
