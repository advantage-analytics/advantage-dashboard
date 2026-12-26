import { resolve } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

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
    {
      alias: {
        "next/navigation": resolve(
          "tests/fixtures/clean-autosave-navigation-mock.ts",
        ),
      },
    },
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
  adScoring: boolean;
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
const inMatch = (page: Page) => call<string[]>(page, "__stored");
const check = (page: Page, id: string) => call<void>(page, "__check", id);
const status = (page: Page, kind: string) =>
  expect.poll(async () => (await state(page)).status.kind).toBe(kind);

/**
 * The browser's copy has been read. That takes real time, which the page's
 * clock does not move, and an edit made before it is not one a person makes.
 */
const copyRead = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("advantage-clean-match", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("cleanings");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          // Queued behind the check's own.
          const last = db
            .transaction("cleanings", "readwrite")
            .objectStore("cleanings")
            .count();
          last.onsuccess = () => {
            db.close();
            resolve();
          };
        };
      }),
  );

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
  await copyRead(page);
  await page.clock.runFor(300);
}
/** Past the pause after an edit, and the save itself. */
const pause = async (page: Page, ms = 60_200) => {
  await page.clock.runFor(ms);
  await page.clock.runFor(200);
};

test("saves after a pause, once, and goes on from there with Undo intact", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("[data-clean-action]")).toHaveText("Finish later");
  expect(await state(page)).toMatchObject({ status: { kind: "none" } });
  await pause(page);
  expect(await sent(page)).toHaveLength(0);

  await call(page, "__takes", "1000");
  await check(page, "p1");
  // Waiting is not saving, and it is safe here meanwhile.
  await expect(
    page.getByText("Saved on this device", { exact: true }),
  ).toBeVisible();
  // An edit made meanwhile starts the pause over.
  await page.clock.runFor(50_000);
  await check(page, "p2");
  await page.clock.runFor(59_000);
  expect(await sent(page)).toHaveLength(0);
  await page.clock.runFor(1100);
  expect(await sent(page)).toHaveLength(1);
  await expect(page.getByText("Saving…")).toBeVisible();
  await page.clock.runFor(1100);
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
  await pause(page);
  await status(page, "saved");
  // The same one again, named as unanswered, and then what came after it.
  const [first, again, newer] = await sent(page);
  expect(again.rows).toEqual(first.rows);
  // The rows themselves go once: a long match's do not fit twice.
  expect(again.going!.unanswered).toEqual({
    ids: ["p1", "p2", "p3"],
    rows: [],
    adScoring: false,
  });
  // And what it changed, as it was before.
  expect(again.going!.before!.map((p) => [p.id, p.checkedAt])).toEqual([
    ["p1", null],
  ]);
  expect(newer.going!.unanswered).toBeUndefined();
  expect(await inMatch(page)).toEqual(["p1", "p2"]);
});

test("an unanswered save, edits, then a failed one: still nobody else's change", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "lost");
  await check(page, "p1");
  await pause(page);
  await status(page, "retrying");
  await call(page, "__mode", "down");
  await check(page, "p2");
  await pause(page, 4100);
  await status(page, "retrying");
  await call(page, "__mode", "ok");
  await pause(page, 8100);
  await pause(page);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1", "p2"]);
});

test("a reload before the answer came keeps the edits made since", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "lost");
  await check(page, "p1");
  await pause(page);
  await status(page, "retrying");
  await check(page, "p2");
  await page.clock.runFor(400);
  await page.reload();
  await expect(page.getByText("1 to check")).toBeVisible();
  await pause(page);
  await pause(page);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1", "p2"]);
});

test("saved but not read back: it asks again, and edits made meanwhile stay", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "unread");
  await call(page, "__takes", "1000");
  await check(page, "p1");
  await page.clock.runFor(60_100);
  await check(page, "p2");
  await pause(page, 1100);
  await status(page, "retrying");
  await call(page, "__mode", "ok");
  await call(page, "__takes", "50");
  await pause(page, 4100);
  await pause(page);
  await status(page, "saved");
  expect((await state(page)).checked).toBe(2);
  expect(await inMatch(page)).toEqual(["p1", "p2"]);
});

test("an edit made while Finish later saves is saved too", async ({ page }) => {
  await open(page);
  await call(page, "__takes", "1000");
  await check(page, "p1");
  await page.getByRole("button", { name: "Finish later" }).click();
  await page.clock.runFor(500);
  await check(page, "p2");
  await page.clock.runFor(700);
  await page.clock.runFor(1200);
  await expect.poll(() => inMatch(page)).toEqual(["p1", "p2"]);
  await expect
    .poll(async () => (await state(page)).ended)
    .toMatchObject({
      saved: true,
    });
});

test("closed with all checked and no connection: finished when it is back", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  for (const id of ["p1", "p2", "p3"]) await check(page, id);
  await call(page, "__close");
  await expect(page.locator("[data-clean-bar]")).toHaveAttribute(
    "data-clean-bar",
    "watching",
  );
  await context.setOffline(false);
  await pause(page, 100);
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  expect((await sent(page))[0]).toMatchObject({
    complete: true,
    going: { leaving: true },
  });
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

test("an edit made while a save is on its way goes too when the page is left", async ({
  page,
}) => {
  await open(page);
  await call(page, "__takes", "1000");
  await check(page, "p1");
  await page.clock.runFor(60_100);
  expect(await sent(page)).toHaveLength(1);
  await check(page, "p2");
  await call(page, "__unmount");
  await page.clock.runFor(1100);
  await expect.poll(async () => (await sent(page)).length).toBe(2);
  await page.clock.runFor(1100);
  await expect.poll(() => inMatch(page)).toEqual(["p1", "p2"]);
});

test("back at it after leaving offline: only Finish asks for the summary", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await check(page, "p1");
  await page.getByRole("button", { name: "Finish later" }).click();
  await page.getByRole("button", { name: "Keep checking" }).click();
  await context.setOffline(false);
  await check(page, "p2");
  await check(page, "p3");
  await pause(page);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1", "p2", "p3"]);
  expect((await sent(page)).map((s) => s.going!.leaving)).not.toContain(true);
});

test("straight back while the last save is going: it is waited for", async ({
  page,
}) => {
  await open(page);
  await call(page, "__takes", "1000");
  await check(page, "p1");
  await page.clock.runFor(60_100);
  await check(page, "p2");
  await call(page, "__unmount");
  await call(page, "__back", "checking");
  await expect(page.getByText("Reading the match")).toBeVisible();
  await page.clock.runFor(1100);
  await page.clock.runFor(1100);
  await expect(page.getByText("1 to check")).toBeVisible();
  await page.clock.runFor(300);
  // The browser's copy is read in its own time, not the page clock's.
  await expect
    .poll(() => state(page))
    .toMatchObject({ canUndo: true, unsaved: false, opened: "backup-1" });
  await call(page, "__takes", "50");
  await check(page, "p3");
  await pause(page);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1", "p2", "p3"]);
});

test("an unfinished point is still there after the page is left", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "hold");
  await check(page, "p1");
  await page.clock.runFor(300);
  await call(page, "__unmount");
  await page.clock.runFor(300);
  await expect.poll(() => inMatch(page)).toEqual(["p1"]);
  await call(page, "__back", "checking");
  await expect(page.getByText("2 to check")).toBeVisible();
  await page.clock.runFor(300);
  await expect
    .poll(() => state(page))
    .toMatchObject({ canUndo: true, unsaved: true, opened: "backup-1" });
});

test("left for good offline: the next visit sends it, opened or not", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await check(page, "p1");
  await page.getByRole("button", { name: "Finish later" }).click();
  await call(page, "__unmount");
  await page.clock.runFor(300);
  expect(await sent(page)).toHaveLength(0);
  await context.setOffline(false);
  await call(page, "__back", "");
  await expect(
    page.getByRole("button", { name: "Keep checking" }),
  ).toBeVisible();
  await page.clock.runFor(300);
  await pause(page);
  await expect.poll(() => inMatch(page)).toEqual(["p1"]);
  expect((await sent(page)).map((s) => s.going!.leaving)).toEqual([false]);
});

test("a bookmark after a saved change of scoring leaves the scoring alone", async ({
  page,
}) => {
  await open(page);
  await call(page, "__scoring");
  await pause(page);
  await status(page, "saved");
  await call(page, "__bookmark");
  await page.clock.runFor(300);
  expect(await state(page)).toMatchObject({ adScoring: true, unsaved: false });
});

test("another tab on the match leaves this one's edits to it", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  await page.clock.runFor(300);
  const other = await page.context().newPage();
  await other.clock.install();
  await other.addInitScript(() => sessionStorage.setItem("report", "1"));
  await other.goto(origin);
  await other.clock.runFor(300);
  await expect(other.getByText("2 to check")).toBeVisible();
  await pause(other, 5000);
  expect(await sent(other)).toHaveLength(0);
  await pause(page);
  await status(page, "saved");
});

test("a save that answers long after its page was left does not touch the new page's edits", async ({
  page,
}) => {
  await open(page);
  await call(page, "__takes", "15000");
  await check(page, "p1");
  await page.clock.runFor(60_100);
  await call(page, "__unmount");
  await call(page, "__back", "checking");
  // Not waited for past ten seconds.
  await page.clock.runFor(10_100);
  await expect(page.getByText("2 to check")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  await check(page, "p2");
  await page.clock.runFor(300);
  await copyRead(page);
  await page.clock.runFor(5000);
  await page.reload();
  await expect(page.getByText("1 to check")).toBeVisible();
});

/** A page that comes to the match's report, not to the check. */
async function toReport(context: BrowserContext) {
  const page = await context.newPage();
  await page.clock.install();
  await page.addInitScript(() => sessionStorage.setItem("report", "1"));
  await page.goto(origin);
  await expect(page.locator("[data-clean-bar]")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  return page;
}
/** Long enough for a save that is going to be sent to have been. */
const settled = async (page: Page) => {
  for (let i = 0; i < 4; i += 1) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(50);
  }
};

test("the tab is closed offline: the report sends what was left", async ({
  page,
  context,
}) => {
  await open(page);
  await context.setOffline(true);
  await check(page, "p1");
  await pause(page);
  await status(page, "offline");
  await page.clock.runFor(300);
  await copyRead(page);
  await page.close();
  await context.setOffline(false);
  const report = await toReport(context);
  await settled(report);
  await expect.poll(() => inMatch(report)).toEqual(["p1"]);
});

/** Everything checked, unsent, and the browser reopened on the report. */
const leftAllChecked = async (page: Page, then: () => void) => {
  await open(page);
  await call(page, "__mode", "down");
  for (const id of ["p1", "p2", "p3"]) await check(page, id);
  await pause(page);
  await status(page, "retrying");
  await page.clock.runFor(300);
  await copyRead(page);
  await page.evaluate(() => sessionStorage.setItem("report", "1"));
  await page.evaluate(then);
  await page.reload();
  await copyRead(page);
  await page.clock.runFor(300);
};

test("a finished check left behind waits for the count, and is sent as finished", async ({
  page,
}) => {
  await leftAllChecked(page, () => sessionStorage.setItem("counting", "1"));
  await page.clock.runFor(10_000);
  await page.waitForTimeout(100);
  expect(await sent(page)).toHaveLength(0);
  await call(page, "__counted");
  await settled(page);
  await expect.poll(() => inMatch(page)).toEqual(["p1", "p2", "p3"]);
  expect((await sent(page))[0].complete).toBe(true);
});

test("somebody else signed in on this browser does not send what was left", async ({
  page,
}) => {
  await leftAllChecked(page, () => localStorage.setItem("viewer", "admin"));
  await page.clock.runFor(10_000);
  await page.waitForTimeout(100);
  expect(await sent(page)).toHaveLength(0);
  expect((await state(page)).checked).toBe(0);
  // Still there for the one who made it.
  await page.evaluate(() => localStorage.setItem("viewer", "player"));
  await page.reload();
  await copyRead(page);
  await page.clock.runFor(300);
  await settled(page);
  await expect.poll(() => inMatch(page)).toEqual(["p1", "p2", "p3"]);
});

test("reloaded onto the report before the save went: it goes from there", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "down");
  await check(page, "p1");
  await pause(page);
  await status(page, "retrying");
  await page.clock.runFor(300);
  await copyRead(page);
  await page.evaluate(() => sessionStorage.setItem("report", "1"));
  await page.reload();
  await copyRead(page);
  await page.clock.runFor(300);
  await settled(page);
  await expect.poll(() => inMatch(page)).toEqual(["p1"]);
});

test("a check left before, opened again: another tab still leaves its edits alone", async ({
  page,
  context,
}) => {
  await open(page);
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await call(page, "__unmount");
  await page.clock.runFor(300);
  await copyRead(page);
  await call(page, "__back", "checking");
  await expect(page.getByText("2 to check")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  await check(page, "p2");
  await page.clock.runFor(300);
  await copyRead(page);
  const other = await toReport(context);
  await expect(other.getByText("1 to check")).toBeVisible();
  await settled(other);
  expect(await sent(other)).toHaveLength(0);
  await pause(page);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1", "p2"]);
});

test("the room closed and the page left while the last save fails: the next visit sends it", async ({
  page,
}) => {
  await open(page);
  await call(page, "__takes", "3000");
  await call(page, "__mode", "down");
  await check(page, "p1");
  await call(page, "__shut");
  await page.clock.runFor(500);
  await call(page, "__unmount");
  await page.clock.runFor(3000);
  await page.waitForTimeout(50);
  await call(page, "__mode", "ok");
  await call(page, "__takes", "50");
  await call(page, "__back", "");
  await expect(page.locator("[data-clean-bar]")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  await settled(page);
  await expect.poll(() => inMatch(page)).toEqual(["p1"]);
});

test("a point turned down is asked about again soon after it is changed", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "hold");
  await check(page, "p1");
  await pause(page);
  await expect(page.getByText("Point p2 isn't saved.")).toBeVisible();
  await call(page, "__mode", "ok");
  await check(page, "p2");
  await pause(page, 2200);
  await status(page, "saved");
});

for (const during of [false, true]) {
  test(`back on the page as the browser kept it, ${during ? "left during its last save" : "all saved"}: it goes on`, async ({
    page,
  }) => {
    await open(page);
    await check(page, "p1");
    if (!during) {
      await pause(page);
      await status(page, "saved");
    }
    await call(page, "__unmount");
    await page.clock.runFor(1000);
    await expect.poll(() => inMatch(page)).toEqual(["p1"]);
    await page.clock.runFor(1000);
    await copyRead(page);
    // It still holds the points from before that save.
    await call(page, "__restored");
    await expect(page.getByText("2 to check")).toBeVisible();
    await copyRead(page);
    await page.clock.runFor(300);
    await check(page, "p2");
    await pause(page);
    await status(page, "saved");
    expect(await inMatch(page)).toEqual(["p1", "p2"]);
    expect(await state(page)).toMatchObject({ opened: "backup-1" });
  });
}

test("edits that never pause are saved five minutes after the first", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  for (let i = 0; i < 3; i += 1) {
    await page.clock.runFor(50_000);
    await check(page, "p2");
    await page.clock.runFor(49_000);
    await call(page, "__undo");
  }
  await page.clock.runFor(2000);
  expect(await sent(page)).toHaveLength(0);
  await page.clock.runFor(1100);
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  await status(page, "saved");
  expect(await inMatch(page)).toEqual(["p1"]);
});

test("with one point unfinished, the others are not saved any sooner", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "hold");
  await check(page, "p1");
  await pause(page);
  await status(page, "held");
  await check(page, "p3");
  await page.clock.runFor(30_000);
  expect(await sent(page)).toHaveLength(1);
  await pause(page, 31_000);
  await expect.poll(async () => (await sent(page)).length).toBe(2);
});

/** The tab goes behind another, or the phone locks. */
const hide = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

test("hidden while a save is going: the edit made since goes right after it", async ({
  page,
}) => {
  await open(page);
  await call(page, "__takes", "2000");
  await check(page, "p1");
  await page.clock.runFor(60_100);
  await check(page, "p2");
  await hide(page);
  await page.clock.runFor(1500);
  expect(await sent(page)).toHaveLength(1);
  await page.clock.runFor(1000);
  await expect.poll(async () => (await sent(page)).length).toBe(2);
});

test("hiding the tab does not ask again about a point already held back", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "hold");
  await check(page, "p1");
  await pause(page);
  await status(page, "held");
  await hide(page);
  await page.clock.runFor(500);
  expect(await sent(page)).toHaveLength(1);
});

test("another tab that changed nothing leaves this one's copy alone", async ({
  page,
}) => {
  await open(page);
  const other = await page.context().newPage();
  await other.clock.install();
  await other.addInitScript(() => sessionStorage.setItem("report", "1"));
  await other.goto(origin);
  await expect(other.getByText("3 to check")).toBeVisible();
  await copyRead(other);
  await other.clock.runFor(300);
  await check(page, "p1");
  await page.clock.runFor(300);
  await copyRead(page);
  await call(other, "__unmount");
  await copyRead(other);
  await page.reload();
  await expect(page.getByText("2 to check")).toBeVisible();
});

test("an edit made before the finished check is read again is kept", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await call(page, "__late");
  await page.getByRole("button", { name: "Finish later" }).click();
  await page.getByRole("button", { name: "Keep checking" }).click();
  await check(page, "p2");
  await call(page, "__arrive");
  await expect(page.getByText("1 to check")).toBeVisible();
  await pause(page);
  await status(page, "saved");
  await expect.poll(() => inMatch(page)).toEqual(["p1", "p2"]);
});

test("a check read back and left with nothing new does not come back", async ({
  page,
}) => {
  await open(page);
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await page.clock.runFor(300);
  await copyRead(page);
  await page.reload();
  await expect(page.getByText("2 to check")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  await expect.poll(async () => (await state(page)).opened).not.toBeNull();
  await page.getByRole("button", { name: "Finish later" }).click();
  await expect(
    page.getByRole("button", { name: "Keep checking" }),
  ).toBeVisible();
  await page.clock.runFor(300);
  await copyRead(page);
  await page.reload();
  await expect(page.getByText("2 to check")).toBeVisible();
  await copyRead(page);
  await page.clock.runFor(300);
  // Another check, with its own backup: Undo takes back that one alone.
  expect((await state(page)).opened).toBeNull();
});

test("stats that could not be rebuilt are asked for again on the way out", async ({
  page,
}) => {
  await open(page);
  await call(page, "__mode", "stats");
  await check(page, "p1");
  await pause(page);
  await status(page, "saved");
  await call(page, "__mode", "ok");
  await page.getByRole("button", { name: "Finish later" }).click();
  await expect
    .poll(async () => (await state(page)).ended)
    .toMatchObject({ saved: true, statsBehind: false });
  expect((await sent(page)).at(-1)).toMatchObject({ going: { rebuild: true } });
});
