import { expect, test, type Page } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { recountRows } from "@/components/dashboard/matches/match-detail/film/clean/clean-scoring";
import type { MatchPoint } from "@/lib/data/match-points-server";
import type { MatchScore } from "@/lib/services/labels/session";

import type { ServedMatch } from "./fixtures/clean-session-harness";
import { pt } from "./fixtures/film-point";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Unsaved checks when the match changes under them, through the real
 * `useCleanSession`: in the open tab, and after a reload. A change of scoring
 * alone keeps them. Anything else besides it has the save refused, however
 * often the scoring changes after, or the older rows go over the fix.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/clean-session-harness.tsx",
  ));
});

test.afterAll(async () => {
  await close?.();
});

const SCORE = { player1: [1], player2: [6] } as MatchScore;

/** One set, a string of winners per game. */
function match(games: string[]): MatchPoint[] {
  let n = 0;
  return games.flatMap((winners, g) =>
    [...winners].map((w) => {
      n += 1;
      return pt({
        id: `p${n}`,
        pointNumber: n,
        videoTime: n * 10,
        setNumber: 1,
        gameNumber: g + 1,
        serverIsPlayer1: g % 2 === 0,
        wonByPlayer1: w === "1",
        resultType: "Ace",
        shots: [
          {
            id: `s${n}`,
            shotNumber: 1,
            isPlayer1: g % 2 === 0,
            shotType: "First Serve",
            spinType: "Topspin",
            zone: null,
            result: "In",
            videoTime: n * 10,
            bounceVideoTime: null,
            contactX: 1,
            contactY: 0.5,
            landingX: -2,
            landingY: 17,
          },
        ],
      });
    }),
  );
}

/** The points as Edit match stores them after a change of scoring. */
function counted(points: MatchPoint[], ad: boolean): MatchPoint[] {
  const rows = recountRows(toLabelPoints(points), ad, SCORE, null);
  return points.map((p, i) => ({
    ...p,
    gameNumber: rows[i].gameNumber!,
    serverIsPlayer1: rows[i].server === "p1",
    shots: p.shots!.map((s, k) => ({
      ...s,
      isPlayer1: rows[i].shots[k].hitter === "p1",
    })),
  }));
}

const otherServer = (points: MatchPoint[], id: string) =>
  points.map((p) =>
    p.id === id ? { ...p, serverIsPlayer1: !p.serverIsPlayer1 } : p,
  );

type Harness = {
  __serve(next: ServedMatch): void;
  __check(id: string): void;
  __undo(): void;
  __servers(): (string | null)[];
  __saveStands(): boolean;
};
const inPage = {
  serve: (page: Page, points: MatchPoint[], ad: boolean) =>
    page.evaluate((next) => (window as unknown as Harness).__serve(next), {
      points,
      ad,
      score: SCORE,
    } satisfies ServedMatch),
  stands: (page: Page) =>
    page.evaluate(() => (window as unknown as Harness).__saveStands()),
};

/** A room on `points`, no-ad, with one point ticked and kept. */
async function openWithWork(page: Page, points: MatchPoint[]) {
  await page.addInitScript(
    (first) => {
      if (!localStorage.getItem("served"))
        localStorage.setItem("served", first);
    },
    JSON.stringify({ points, ad: false, score: SCORE }),
  );
  await page.goto(origin);
  await expect(page.getByText("nothing to save")).toBeVisible();
  // The last visit's work is looked for first; an edit after that is kept.
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as Harness).__check("p2"));
  await expect(page.getByText("unsaved")).toBeVisible();
  expect(await inPage.stands(page)).toBe(true);
}

/** Past the room's own delay before it writes to the browser. */
const kept = (page: Page) => page.waitForTimeout(500);

// Counted without the entered score, the first game's extra point would move.
const GAMES = ["22221", "2222"];

test("a change of scoring alone keeps the checks, open and reloaded", async ({
  page,
}) => {
  const points = match(GAMES);
  await openWithWork(page, points);
  await kept(page);
  await inPage.serve(page, counted(points, true), true);
  await expect(page.getByText("unsaved")).toBeVisible();
  expect(await inPage.stands(page)).toBe(true);
  await kept(page);
  await page.reload();
  await expect(page.getByText("unsaved")).toBeVisible();
  expect(await inPage.stands(page)).toBe(true);
});

test("checks kept before a change of scoring come back after a reload", async ({
  page,
}) => {
  const points = match(GAMES);
  await openWithWork(page, points);
  await kept(page);
  await page.evaluate(
    (next) => localStorage.setItem("served", next),
    JSON.stringify({ points: counted(points, true), ad: true, score: SCORE }),
  );
  await page.reload();
  await expect(page.getByText("unsaved")).toBeVisible();
  expect(await inPage.stands(page)).toBe(true);
});

test("someone else's server fix has the save refused, through one change of scoring and the next", async ({
  page,
}) => {
  const points = match(["1111", "2222"]);
  await openWithWork(page, points);
  const fixed = otherServer(points, "p6");
  await inPage.serve(page, counted(fixed, true), true);
  expect(await inPage.stands(page)).toBe(false);
  await inPage.serve(page, fixed, false);
  expect(await inPage.stands(page)).toBe(false);
  await inPage.serve(page, counted(fixed, true), true);
  expect(await inPage.stands(page)).toBe(false);
  await kept(page);
  // A reload lets the old work go and starts from the match as it is.
  await page.reload();
  await expect(page.getByText("nothing to save")).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.getByText("nothing to save")).toBeVisible();
  expect(await inPage.stands(page)).toBe(true);
});

test("a server fix read before the scoring changes is remembered", async ({
  page,
}) => {
  const points = match(["1111", "2222"]);
  await openWithWork(page, points);
  const fixed = otherServer(points, "p6");
  await inPage.serve(page, fixed, false);
  expect(await inPage.stands(page)).toBe(false);
  await inPage.serve(page, counted(fixed, true), true);
  expect(await inPage.stands(page)).toBe(false);
  await inPage.serve(page, fixed, false);
  expect(await inPage.stands(page)).toBe(false);
});

test("the last check of a game carries the server on, in one step of Undo", async ({
  page,
}) => {
  const points = match(["1111", "2222"]).map((p) => ({
    ...p,
    serverIsPlayer1: true,
    shots: p.shots!.map((s) => ({ ...s, isPlayer1: true })),
  }));
  await openWithWork(page, points);
  const run = (name: "__servers" | "__undo") =>
    page.evaluate((n) => (window as unknown as Harness)[n](), name);
  const all = (first: string, second: string) =>
    [first, second].flatMap((server) => Array<string>(4).fill(server));
  expect(await run("__servers")).toEqual(all("p1", "p1"));
  await page.evaluate(() => {
    for (const id of ["p1", "p3", "p4"]) {
      (window as unknown as Harness).__check(id);
    }
  });
  expect(await run("__servers")).toEqual(all("p1", "p2"));
  await run("__undo");
  expect(await run("__servers")).toEqual(all("p1", "p1"));
});
