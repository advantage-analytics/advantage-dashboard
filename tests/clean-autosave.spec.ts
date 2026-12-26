import { expect, test, type Page } from "@playwright/test";

import type { SaveCleanMatchInput } from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";
import type { MatchPoint } from "@/lib/data/match-points-server";

import { pt } from "./fixtures/film-point";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Check match saves by itself (`useCleanAutosave`), in a real browser: after a
 * pause, through a lost connection and a lost answer, never over somebody
 * else's change, and on across a reload.
 */
let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/clean-autosave-harness.tsx",
  ));
});
test.afterAll(async () => {
  await close?.();
});

const POINTS: MatchPoint[] = [1, 2, 3].map((n) =>
  pt({
    id: `p${n}`,
    pointNumber: n,
    videoTime: n * 10,
    serverIsPlayer1: true,
    wonByPlayer1: true,
    resultType: "Ace",
    savedBy: [],
    shots: [
      {
        id: `s${n}`,
        shotNumber: 1,
        isPlayer1: true,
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
  }),
);

type State = {
  status: { kind: string };
  checked: number;
  canUndo: boolean;
  unsaved: boolean;
  opened: string | null;
  ended: unknown;
};
const call = <T>(page: Page, name: string, arg?: string) =>
  page.evaluate(
    ([n, a]) => (window as unknown as Record<string, (x?: string) => T>)[n!](a),
    [name, arg] as const,
  ) as Promise<T>;
const state = (page: Page) => call<State>(page, "__state");
const sent = (page: Page) => call<SaveCleanMatchInput[]>(page, "__sent");
const check = (page: Page, id: string) => call<void>(page, "__check", id);
const status = (page: Page, kind: string) =>
  expect.poll(async () => (await state(page)).status.kind).toBe(kind);

async function open(page: Page) {
  await page.clock.install();
  await page.addInitScript(
    (first) => {
      if (!localStorage.getItem("served"))
        localStorage.setItem("served", first);
    },
    JSON.stringify({ points: POINTS }),
  );
  await page.goto(origin);
  await expect(page.getByText("3 to check")).toBeVisible();
  await page.clock.runFor(300);
}
/** Past the pause after an edit, and the save itself. */
const pause = async (page: Page, ms = 2200) => {
  await page.clock.runFor(ms);
  await page.clock.runFor(200);
};

test("saves after a pause, once, and goes on from there with Undo intact", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("[data-clean-action]")).toHaveText("Finish later");
  expect(await state(page)).toMatchObject({ status: { kind: "none" } });
  await pause(page, 5000);
  expect(await sent(page)).toHaveLength(0);

  await check(page, "p1");
  await expect(page.getByText("Saving…")).toBeVisible();
  await page.clock.runFor(1000);
  await check(page, "p2");
  await page.clock.runFor(1500);
  expect(await sent(page)).toHaveLength(0);
  await pause(page, 600);
  await status(page, "saved");
  expect(await sent(page)).toHaveLength(1);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await state(page)).toMatchObject({
    unsaved: false,
    canUndo: true,
    opened: "backup-1",
  });

  // Undone: that is saved too, on the same check's backup.
  await call(page, "__undo");
  await pause(page);
  await status(page, "saved");
  const [first, second, ...rest] = await sent(page);
  expect(rest).toHaveLength(0);
  expect(second.going).toMatchObject({ opened: "backup-1", leaving: false });
  expect(second.sourceKey).not.toBe(first.sourceKey);
  expect((await state(page)).checked).toBe(1);
});

test("offline it is kept, says so, and goes when the connection is back", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await check(page, "p1");
  await pause(page);
  await expect(page.getByText("Offline. Saved on this device")).toBeVisible();
  expect(await sent(page)).toHaveLength(0);
  await context.setOffline(false);
  await pause(page, 100);
  await status(page, "saved");
  expect(await sent(page)).toHaveLength(1);
});

test("a save that fails is tried again by itself", async ({ page }) => {
  await open(page);
  await call(page, "__mode", "down");
  await check(page, "p1");
  await pause(page);
  await expect(page.getByText("Couldn't save. Trying again…")).toBeVisible();
  await call(page, "__mode", "ok");
  await pause(page, 4100);
  await status(page, "saved");
});

test("a save that landed but was never answered is not taken for someone else's", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "lost");
  await check(page, "p1");
  await pause(page);
  await status(page, "retrying");
  await call(page, "__mode", "ok");
  await check(page, "p2");
  await pause(page, 4100);
  await status(page, "saved");
  expect((await sent(page)).at(-1)!.going!.unanswered).toHaveLength(3);
});

test("changed somewhere else: it stops, writes nothing and offers Reload", async ({
  page,
}) => {
  await open(page);
  await call(page, "__elsewhere");
  await check(page, "p1");
  await pause(page);
  await expect(
    page.getByText("This match changed somewhere else."),
  ).toBeVisible();
  const asked = (await sent(page)).length;
  await check(page, "p2");
  await pause(page, 70_000);
  expect(await sent(page)).toHaveLength(asked);
  await page.locator("[data-clean-reload]").click();
  await expect(page.getByText("3 to check")).toBeVisible();
});

test("one unfinished point is named, and leads there", async ({ page }) => {
  await open(page);
  await call(page, "__mode", "hold");
  await check(page, "p1");
  await pause(page);
  await page.getByText("Point p2 isn't saved.").click();
  await expect(page.locator("body")).toHaveAttribute("data-went", "p2");
  // Asked once: the same rows would only be held back again.
  await pause(page, 70_000);
  expect(await sent(page)).toHaveLength(1);
});

test("a reload part way carries on: checks, Undo and the check's own backup", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await pause(page, 500);
  await page.reload();
  await expect(page.getByText("2 to check")).toBeVisible();
  await page.clock.runFor(300);
  await expect
    .poll(() => state(page))
    .toMatchObject({ canUndo: true, unsaved: false, opened: "backup-1" });
  await check(page, "p2");
  await pause(page);
  await status(page, "saved");
  expect((await sent(page))[0].going!.opened).toBe("backup-1");
});

test("Finish later leaves at once; Finish asks for the summary", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await page.getByRole("button", { name: "Finish later" }).click();
  await expect(
    page.getByRole("button", { name: "Keep checking" }),
  ).toBeVisible();
  // Everything was saved already: leaving part way asks for nothing more.
  expect(await sent(page)).toHaveLength(1);
  await expect.poll(async () => (await state(page)).canUndo).toBe(false);

  await page.getByRole("button", { name: "Keep checking" }).click();
  await check(page, "p2");
  await check(page, "p3");
  await expect(page.getByText("All checked")).toBeVisible();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.clock.runFor(200);
  await expect
    .poll(async () => (await state(page)).ended)
    .toMatchObject({ stay: false, saved: true });
  expect((await sent(page)).at(-1)).toMatchObject({
    complete: true,
    going: { leaving: true, opened: null },
  });
});

test("leaving offline lets go, and saves when it can", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await check(page, "p1");
  await page.getByRole("button", { name: "Finish later" }).click();
  await expect(
    page.getByRole("button", { name: "Keep checking" }),
  ).toBeVisible();
  expect((await state(page)).unsaved).toBe(true);
  await context.setOffline(false);
  await pause(page, 100);
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  await expect.poll(async () => (await state(page)).unsaved).toBe(false);
});

test("going to another page sends what is waiting", async ({ page }) => {
  await open(page);
  await check(page, "p1");
  await call(page, "__unmount");
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  expect((await sent(page))[0].going!.leaving).toBe(true);
});
