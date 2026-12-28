import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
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

/**
 * The Edit match dialog's format controls in a real browser, over
 * `tests/fixtures/edit-match-harness.tsx`. The spec's server answers the
 * dialog's GET as a failed, a completed or a hand-scored match, and records
 * what Save PATCHes. Nothing here touches a database, and a real retry to the
 * vendor is `tests/resubmit-authorization.spec.ts`'s, against fakes.
 */

const MATCH = {
  id: "m-1",
  tournament_name: "Open",
  round: null,
  date: "2026-10-01T00:00:00+00:00",
  match_type: "singles",
  court_type: null,
  player1_id: "owner",
  player1_name: "Ava Adams",
  player2_name: "Riley Rival",
  score: { player1: [6, 6], player2: [4, 4] },
  format: { best_of: 3, ad_scoring: false, play_on_lets: false },
  duration: null,
  player_hand: null,
  player_backhand: null,
  opponent_hand: null,
  opponent_backhand: null,
  program_id: null,
  event_entry_id: null,
  source_provider: null,
  opponent_program_id: null,
  opponent_school: null,
  opponent_program: null,
};

const LOADED = {
  match: MATCH,
  event: null,
  canAttach: false,
  canDetach: false,
  canEditRound: false,
  rebuild: null,
};

const FAILED = {
  ...LOADED,
  match: { ...MATCH, source_provider: "splitstep" },
  analysis: { status: "failed" },
  awaitingRetry: true,
};
const COMPLETED = {
  ...LOADED,
  match: { ...MATCH, source_provider: "splitstep" },
  analysis: { status: "completed" },
  awaitingRetry: false,
};
const HAND_SCORED = { ...LOADED, analysis: null, awaitingRetry: false };

let server: Server;
let origin: string;
let outputPath: string;
let answer: unknown = FAILED;
let patches: Record<string, unknown>[] = [];
/** What the rebuild route answers, and what was asked before it ran. */
let rederive: { status: number; body: unknown } = { status: 200, body: {} };
let rebuilds = 0;

test.beforeAll(async () => {
  outputPath = mkdtempSync(join(tmpdir(), "edit-match-"));
  const mocks = resolve("tests/fixtures/edit-match-browser-mocks.tsx");
  const result = await new Promise<{ errors?: unknown[] }>((done, reject) => {
    webpack(
      {
        mode: "development",
        devtool: false,
        entry: resolve("tests/fixtures/edit-match-harness.tsx"),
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
            "next/navigation": mocks,
            "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
            "next/image": resolve(
              "tests/fixtures/match-drawer-deps-browser-mock.tsx",
            ),
            "@/lib/supabase/client": resolve(
              "tests/fixtures/supabase-client-browser-mock.ts",
            ),
            "@/lib/matches/edit-match-suggestions": mocks,
            "@/lib/matches/change-scoring": mocks,
            "@/lib/schedule/attach-line": mocks,
            "@/lib/data/programs-server": mocks,
            "@/components/dashboard/matches/match-drawer": mocks,
            "@/components/dashboard/matches/match-detail/verified-fact": mocks,
            "@/components/dashboard/toast/toast-provider": mocks,
            "@/components/dashboard/workspace-provider": mocks,
            "@": resolve("src"),
          },
        },
      },
      (error, stats) => (error ? reject(error) : done(stats.toJson())),
    );
  });
  expect(result.errors ?? []).toEqual([]);

  const bundle = readFileSync(join(outputPath, "bundle.js"));
  const stylesheet = (
    await postcss([tailwindcss()]).process(
      readFileSync(resolve("src/app/globals.css"), "utf8"),
      { from: resolve("src/app/globals.css") },
    )
  ).css;

  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0];
    if (path === "/api/matches/m-1") {
      response.setHeader("content-type", "application/json");
      if (request.method === "PATCH") {
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
          patches.push(JSON.parse(body));
          response.end(JSON.stringify({ match: MATCH }));
        });
        return;
      }
      response.end(JSON.stringify(answer));
      return;
    }
    if (path === "/api/splitstep/jobs/job-1/rederive") {
      rebuilds += 1;
      response.statusCode = rederive.status;
      response.setHeader("content-type", "application/json");
      // Held a moment, so a scoring change sent before it would be seen.
      setTimeout(() => response.end(JSON.stringify(rederive.body)), 300);
      return;
    }
    if (path === "/bundle.js") {
      response.setHeader("content-type", "text/javascript; charset=utf-8");
      response.end(bundle);
      return;
    }
    if (path === "/style.css") {
      response.setHeader("content-type", "text/css; charset=utf-8");
      response.end(stylesheet);
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(
      '<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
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

/** The dialog over `loaded`, ready; page errors collect in the returned list. */
async function open(page: Page, loaded: unknown): Promise<string[]> {
  answer = loaded;
  patches = [];
  rebuilds = 0;
  rederive = { status: 200, body: {} };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  return errors;
}

const menu = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: false }).filter({ hasText: /./ });
const caption = (page: Page, name: string) =>
  page.locator("span", { hasText: new RegExp(`^${name}$`) });

async function save(page: Page) {
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => patches.length).toBe(1);
  return patches[0];
}

test.describe("Edit match's format controls", () => {
  test("a failed analysis offers Scoring alone, and Save sends only that", async ({
    page,
  }, testInfo) => {
    const errors = await open(page, FAILED);
    await expect(caption(page, "Scoring")).toBeVisible();
    await expect(caption(page, "Format")).toHaveCount(0);
    await expect(caption(page, "Lets")).toHaveCount(0);
    await expect(page.getByText(/^Analyzed as/)).toHaveCount(0);
    await caption(page, "Scoring").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("scoring-control.png"),
      animations: "disabled",
    });

    await menu(page, "Scoring").click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
    expect((await save(page)).format).toEqual({ ad_scoring: true });
    expect(errors).toEqual([]);
  });

  test("a failed analysis with the scoring untouched sends no format", async ({
    page,
  }) => {
    await open(page, FAILED);
    expect(await save(page)).not.toHaveProperty("format");
  });

  test("a completed analysis offers no format control and sends no format", async ({
    page,
  }) => {
    await open(page, COMPLETED);
    await expect(caption(page, "Scoring")).toHaveCount(0);
    await expect(page.getByText(/^Analyzed as/)).toBeVisible();
    expect(await save(page)).not.toHaveProperty("format");
  });

  const CHECKABLE = { ...COMPLETED, canChangeScoring: true };
  const NOTE = /Saving counts every point again with ad scoring/;
  const asked = (page: Page) =>
    page.evaluate(
      () => (window as unknown as { scoringAsked?: unknown[] }).scoringAsked,
    );

  test("an analysed match its owner may check has its points counted again", async ({
    page,
  }, testInfo) => {
    const errors = await open(page, CHECKABLE);
    await expect(caption(page, "Scoring")).toBeVisible();
    await expect(caption(page, "Format")).toHaveCount(0);
    await expect(page.getByText(NOTE)).toHaveCount(0);
    await menu(page, "Scoring").click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
    // In sight with no scrolling: the dialog does not grow for it.
    await expect(page.getByText(NOTE)).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: testInfo.outputPath("recount-note.png"),
      animations: "disabled",
    });
    // Never through PATCH: that refuses an analysed match's format.
    expect(await save(page)).not.toHaveProperty("format");
    await expect
      .poll(() => asked(page))
      .toEqual([{ matchId: "m-1", adScoring: true }]);
    expect(errors).toEqual([]);
  });

  test("left as it was, nothing is counted again", async ({ page }) => {
    await open(page, CHECKABLE);
    await save(page);
    expect(await asked(page)).toBeUndefined();
  });

  test("a refused change says what was saved and what was not", async ({
    page,
  }) => {
    await open(page, CHECKABLE);
    await page.evaluate(() => {
      (window as unknown as { scoringAnswer: unknown }).scoringAnswer = {
        ok: false,
        error: "Advantage is reviewing this match.",
      };
    });
    await menu(page, "Scoring").click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
    await save(page);
    await expect(
      page.getByText(
        "Your other changes were saved, but the scoring wasn't: Advantage is reviewing this match.",
      ),
    ).toBeVisible();
  });

  const REBUILDABLE = {
    ...CHECKABLE,
    rebuild: { jobId: "job-1", bookmarks: 0 },
  };
  /** A new score and Ad, saved together with the rebuild. */
  async function saveBoth(page: Page) {
    await page.getByLabel("Riley Rival, set 1").fill("3");
    await menu(page, "Scoring").click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
    await page.getByRole("button", { name: "Save and rebuild" }).click();
    await expect.poll(() => rebuilds).toBe(1);
  }

  test("a new score and scoring together: rebuilt first, then counted again", async ({
    page,
  }) => {
    await open(page, REBUILDABLE);
    await saveBoth(page);
    expect(await asked(page)).toBeUndefined();
    await expect
      .poll(() => asked(page))
      .toEqual([{ matchId: "m-1", adScoring: true }]);
  });

  test("a rebuild that kept the points still counts them again", async ({
    page,
  }) => {
    await open(page, REBUILDABLE);
    rederive = { status: 409, body: { status: "completed" } };
    await saveBoth(page);
    await expect(
      page.getByText("They were counted again with ad scoring."),
    ).toBeVisible();
  });

  test("a hand-scored match keeps all three controls", async ({ page }) => {
    await open(page, HAND_SCORED);
    await expect(caption(page, "Format")).toBeVisible();
    await expect(caption(page, "Scoring")).toBeVisible();
    await expect(caption(page, "Lets")).toBeVisible();
    expect((await save(page)).format).toEqual(MATCH.format);
  });
});

test.describe("Edit match's schools", () => {
  const TEAM = {
    id: "team-1",
    kind: "team",
    role: "owner",
    name: "Harbor College",
    mark: "H",
    iconUrl: null,
    team: "mens",
    myPlayerId: null,
  };
  const FILM = {
    ...LOADED,
    analysis: { status: "completed" },
    match: {
      ...MATCH,
      source_provider: "splitstep",
      program_id: TEAM.id,
      player1_id: null,
      scouting: true,
      opponent_school: "Meridian State",
      player1_program_id: null,
      player1_school: null,
      player1_program: null,
    },
  };
  test.beforeEach(({ page }) =>
    page.addInitScript((team) => {
      (window as unknown as { workspaceActive: unknown }).workspaceActive =
        team;
    }, TEAM),
  );

  test("scouting film: two players, and player 1's school is sent alone", async ({
    page,
  }) => {
    await open(page, FILM);
    const players = page.getByRole("region", { name: "Players" });
    await expect(players.getByText("Player 1")).toBeVisible();
    await expect(players.getByText("Player 2")).toBeVisible();
    await expect(players.getByText("Your player")).toHaveCount(0);
    await expect(players.locator("[data-own-team]")).toHaveCount(0);
    await players
      .getByRole("button", { name: "Add their team, Player 1" })
      .click();
    await page.getByRole("combobox").fill("Fairfield");
    await page.getByRole("option", { name: /as typed/ }).click();
    await expect(players.getByText("Fairfield")).toBeVisible();
    await save(page);
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).toMatchObject({
      player1_program_id: null,
      player1_school: "Fairfield",
    });
    expect(patches[0]).not.toHaveProperty("opponent_school");
  });

  test("scouting film left alone sends no school", async ({ page }) => {
    await open(page, FILM);
    await save(page);
    await expect.poll(() => patches.length).toBe(1);
    expect(patches[0]).not.toHaveProperty("player1_school");
    expect(patches[0]).not.toHaveProperty("player1_program_id");
  });

  test("a team's own match reads its school back, with nothing to change", async ({
    page,
  }) => {
    await open(page, {
      ...FILM,
      match: { ...FILM.match, scouting: false, player1_id: "p-1" },
    });
    const own = page.locator("[data-own-team]");
    await expect(own).toHaveText(/Harbor College/);
    await expect(own.getByRole("button")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Change their team, Meridian State" }),
    ).toBeVisible();
  });
});
