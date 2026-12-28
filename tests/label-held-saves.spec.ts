import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The console's saves, held (use-held-saves.ts): the real console on a made-up
 * match, with every request it would make recorded in order.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/label-held-saves-harness.tsx",
    {
      alias: {
        "next/link$": resolve("tests/fixtures/next-link-browser-mock.tsx"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

test.use({ viewport: { width: 1280, height: 800 } });

const calls = (page: Page) => page.evaluate(() => window.calls);

const line = (page: Page) => page.locator("[data-save-status]").first();
const kept = (page: Page) =>
  page.evaluate(() =>
    Object.keys(window.localStorage).filter((key) =>
      key.startsWith("label-held:"),
    ),
  );
/** One plain edit: the selected stroke's spin. */
const edit = (page: Page, key = "2") => page.keyboard.press(key);

async function open(page: Page) {
  await page.goto(origin);
  await expect(page.locator("[data-label-rail-undo]")).toBeVisible();
  // The tab's lock is asked for as the console mounts.
  await page.waitForTimeout(100);
}

test("a plain edit is drawn and kept here, and no request is made", async ({
  page,
}) => {
  await open(page);
  await edit(page);
  await expect(line(page)).toHaveText("Saved on this device");
  expect(await calls(page)).toEqual([]);
  expect(await kept(page)).toHaveLength(1);
});

test("a minute after the last edit they go as one request", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  await edit(page, "2");
  await page.clock.fastForward(40_000);
  await edit(page, "3");
  await page.clock.fastForward(40_000);
  // 80 s after the first, 40 s after the last: still kept.
  expect(await calls(page)).toEqual([]);
  await page.clock.fastForward(21_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  const [[name, writes]] = (await calls(page)) as [string, unknown[]][];
  expect(name).toBe("held");
  expect(writes).toHaveLength(2);
  await expect(line(page)).toHaveText(/^Saved · /);
  expect(await kept(page)).toEqual([]);
});

test("edits that never pause go five minutes after the first", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  for (let i = 0; i < 7; i += 1) {
    await edit(page, i % 2 === 0 ? "2" : "3");
    await page.clock.fastForward(45_000);
  }
  // 5 min 15 s of edits 45 s apart: one request, at the five-minute mark.
  await expect.poll(() => calls(page)).toHaveLength(1);
});

const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");
/** The edited stroke's spin, as its row says it. */
const rail = (page: Page) =>
  page
    .locator("[data-shot-id]")
    .first()
    .evaluate((row) => /Flat|Slice|Kick|Topspin/.exec(row.textContent!)?.[0]);

test("an edit not sent yet is undone here, and no request is made", async ({
  page,
}) => {
  await open(page);
  const before = await rail(page);
  await edit(page, "2");
  await expect.poll(() => rail(page)).not.toBe(before);
  await undo(page);
  await expect.poll(() => rail(page)).toBe(before);
  expect(await kept(page)).toEqual([]);
  expect(await calls(page)).toEqual([]);
});

test("several are undone one at a time, and redone in order", async ({
  page,
}) => {
  await open(page);
  const seen = [await rail(page)];
  for (const key of ["2", "3", "1"]) {
    // A spin moves on to the next stroke lacking one: back to the first.
    await page
      .locator("[data-shot-id]")
      .first()
      .click({ position: { x: 8, y: 12 } });
    await edit(page, key);
    await expect.poll(() => rail(page)).not.toBe(seen.at(-1));
    seen.push(await rail(page));
  }
  for (const was of seen.slice(0, -1).reverse()) {
    await undo(page);
    await expect.poll(() => rail(page)).toBe(was);
  }
  for (const next of seen.slice(1)) {
    await redo(page);
    await expect.poll(() => rail(page)).toBe(next);
  }
  expect(await calls(page)).toEqual([]);
  // Redone edits are kept to be sent, each once.
  const stored = await page.evaluate(() =>
    Object.entries(window.localStorage)
      .filter(([key]) => key.startsWith("label-held:"))
      .flatMap(([, value]) => JSON.parse(value) as unknown[]),
  );
  expect(stored).toHaveLength(3);
});

test("presses faster than the screen each take one back", async ({ page }) => {
  await open(page);
  const before = await rail(page);
  for (const key of ["2", "3", "1"]) await edit(page, key);
  await page.evaluate(() => {
    for (let i = 0; i < 3; i += 1) {
      document.querySelector<HTMLElement>("[data-label-rail-undo]")!.click();
    }
  });
  await expect.poll(() => rail(page)).toBe(before);
  expect(await calls(page)).toEqual([]);
});

test("a check not sent yet is undone here", async ({ page }) => {
  await open(page);
  const checked = page
    .locator("[data-point-id]")
    .first()
    .getByRole("button", {
      name: /checked|check/i,
    });
  const before = await checked.first().getAttribute("aria-label");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => kept(page)).toHaveLength(1);
  await undo(page);
  await expect.poll(() => kept(page)).toEqual([]);
  await expect(checked.first()).toHaveAttribute("aria-label", before!);
  expect(await calls(page)).toEqual([]);
});

test("a new edit after an undo ends what could be redone", async ({ page }) => {
  await open(page);
  await edit(page, "2");
  await undo(page);
  const button = page.locator("[data-label-rail-redo]");
  await expect(button).toBeEnabled();
  await edit(page, "3");
  await expect(button).toBeDisabled();
  const now = await rail(page);
  await redo(page);
  await page.waitForTimeout(200);
  expect(await rail(page)).toBe(now);
});

test("an edit already sent is undone on the server", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await edit(page);
  await page.clock.fastForward(61_000);
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.locator("[data-label-rail-undo]").click();
  await page.clock.fastForward(1_000);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held", "undo"]);
});

test("hiding the tab sends what is kept", async ({ page }) => {
  await open(page);
  await edit(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held"]);
});

test("a save that cannot be sent stays here and goes when it can", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  await page.evaluate(() => (window.offline = true));
  await edit(page);
  const edited = await rail(page);
  // Tried once and not arrived: it may have, so Undo is the server's, which
  // cannot be reached. It says so, and the edit stays.
  await page.clock.fastForward(61_000);
  await page.locator("[data-label-rail-undo]").click();
  await page.clock.fastForward(1_000);
  expect(await calls(page)).toEqual([]);
  await expect(line(page)).toHaveText(/^Not saved · .*Check your connection/);
  expect(await rail(page)).toBe(edited);
  expect(await kept(page)).toHaveLength(1);

  await page.evaluate(() => (window.offline = false));
  await page.clock.fastForward(20_000);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held"]);
  await expect(line(page)).toHaveText(/^Saved · /);
});

test("edits a closed tab left behind are sent by the next console", async ({
  page,
}) => {
  await open(page);
  await edit(page);
  const [key] = await kept(page);
  const left = await page.evaluate((k) => window.localStorage.getItem(k), key);
  // The tab goes without sending: its store stays, its lock is let go.
  await page.addInitScript(
    ([k, value]) => window.localStorage.setItem(`${k}-gone`, value!),
    [key, left] as const,
  );
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(origin);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["held"]);
  expect((await calls(page))[0][1]).toEqual(JSON.parse(left!));
  await expect.poll(() => kept(page)).toEqual([]);
});

test("left-behind edits that do not arrive are kept, marked as sent", async ({
  page,
}) => {
  await open(page);
  await edit(page);
  const [key] = await kept(page);
  const left = await page.evaluate((k) => window.localStorage.getItem(k), key);
  await page.addInitScript(
    ([k, value]) => {
      window.localStorage.setItem(`${k}-gone`, value!);
      // As the harness starts up, before its first effect.
      Object.defineProperty(window, "offline", { get: () => true, set() {} });
    },
    [key, left] as const,
  );
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(origin);
  await expect
    .poll(() =>
      page.evaluate(
        (k) => JSON.parse(window.localStorage.getItem(`${k}-gone`)!)[0].again,
        key,
      ),
    )
    .toBe(true);
});

test("left-behind edits that are refused say so", async ({ page }) => {
  await open(page);
  await edit(page);
  const [key] = await kept(page);
  const left = await page.evaluate((k) => window.localStorage.getItem(k), key);
  await page.addInitScript(
    ([k, value]) => {
      window.localStorage.setItem(`${k}-gone`, value!);
      // As the harness starts up, before its first effect.
      Object.defineProperty(window, "takenAway", {
        get: () => true,
        set() {},
      });
      window.rereads = true;
      window.addEventListener("harness-refresh", () =>
        window.calls.push(["refresh"]),
      );
    },
    [key, left] as const,
  );
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(origin);
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toContain("refresh");
  // Still said by the console mounted on the match read afresh.
  await expect(line(page)).toHaveText("Not saved · That was refused.");
  await page.waitForTimeout(300);
  await expect(line(page)).toHaveText("Not saved · That was refused.");
  expect(await kept(page)).toEqual([]);
});

/** What is kept, as the names of its operations and the kinds of the rest. */
const keptNames = async (page: Page) => {
  const writes = await page.evaluate(() =>
    Object.entries(window.localStorage)
      .filter(([key]) => key.startsWith("label-held:"))
      .flatMap(
        ([, value]) =>
          JSON.parse(value) as { kind: string; name?: string; op: string }[],
      ),
  );
  return writes.map((write) => write.name ?? write.kind);
};
/** Every point and stroke row, in order, with what each says. */
const rows = (page: Page) =>
  page
    .locator("[data-point-id], [data-shot-id]")
    .evaluateAll((all) =>
      all.map((row) => (row as HTMLElement).innerText.replace(/\s+/g, " ")),
    );
const select = (page: Page, shotId: string) =>
  page
    .locator(`[data-shot-id="${shotId}"]`)
    .first()
    .click({ position: { x: 8, y: 12 } });

test.describe("row operations are kept as edits are", () => {
  for (const { what, on, key, names } of [
    { what: "delete", on: "s-return", key: "Backspace", names: ["deleteShot"] },
    { what: "add", on: "s-return", key: "a", names: ["addShot"] },
    { what: "split", on: "s-return", key: "x", names: ["splitPoint"] },
    {
      what: "combine",
      on: "s-return",
      key: "Shift+X",
      names: ["combinePoints"],
    },
    { what: "reset shot", on: "s-return", key: "r", names: ["resetShot"] },
    {
      what: "reset point",
      on: "s-return",
      key: "Shift+R",
      names: ["resetPoint"],
    },
  ]) {
    test(`${what}: drawn, undone and redone with no request`, async ({
      page,
    }) => {
      await page.clock.install();
      await open(page);
      await select(page, on);
      const before = await rows(page);
      await page.keyboard.press(key);
      await expect
        .poll(() => keptNames(page).then((all) => all.slice(0, 1)))
        .toEqual(names);
      await expect.poll(() => rows(page)).not.toEqual(before);
      await expect(line(page)).toHaveText("Saved on this device");
      const kept = await keptNames(page);
      // Which point is open can differ after a Redo, so the points and what
      // the store holds are what is compared.
      const drawn = await page.locator("[data-point-id]").count();
      await undo(page);
      await expect.poll(() => keptNames(page)).toEqual([]);
      await redo(page);
      await expect.poll(() => keptNames(page)).toEqual(kept);
      expect(await page.locator("[data-point-id]").count()).toBe(drawn);
      expect(await calls(page)).toEqual([]);
      await page.clock.fastForward(61_000);
      await expect
        .poll(async () => (await calls(page)).map(([name]) => name))
        .toEqual(["held"]);
      await expect(line(page)).toHaveText(/^Saved · /);
    });
  }

  test("a serve given to the other player is one Undo with all it takes", async ({
    page,
  }) => {
    await open(page);
    await select(page, "s-serve");
    const before = await rows(page);
    await page.keyboard.press("h");
    await expect
      .poll(() => keptNames(page).then((all) => all.length))
      .toBeGreaterThan(0);
    // Whatever the console put right after it is kept with it.
    await page.waitForTimeout(300);
    await expect.poll(() => rows(page)).not.toEqual(before);
    await undo(page);
    await expect.poll(() => keptNames(page)).toEqual([]);
    // Undo lands on the stroke, whose row then says its time as well.
    const said = (all: string[]) =>
      all.map((row) => row.replace(/ \d+:\d+\.\d/, ""));
    await expect.poll(async () => said(await rows(page))).toEqual(said(before));
    expect(await calls(page)).toEqual([]);
  });

  test("an added shot is edited and deleted before it is saved, in order", async ({
    page,
  }) => {
    await page.clock.install();
    await open(page);
    await select(page, "s-return");
    await page.keyboard.press("a");
    await page.keyboard.press("f");
    await page.keyboard.press("Backspace");
    await expect
      .poll(() => keptNames(page))
      .toEqual(["addShot", "shot", "deleteShot"]);
    expect(await calls(page)).toEqual([]);
    await page.clock.fastForward(61_000);
    await expect.poll(() => calls(page)).toHaveLength(1);
    const [, writes] = (await calls(page))[0] as [
      string,
      { args?: string[]; shotId?: string }[],
    ];
    // All three name the one row, by the id the console gave it.
    const id = writes[0].args![3];
    expect(writes[1].shotId).toBe(id);
    expect(writes[2].args![0]).toBe(id);
  });

  test("a new point's shots are edited before it is saved", async ({
    page,
  }) => {
    await open(page);
    await select(page, "s-return");
    await page.keyboard.press("x");
    await expect.poll(() => keptNames(page)).toEqual(["splitPoint"]);
    await select(page, "s-return");
    await page.keyboard.press("3");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect
      .poll(() => keptNames(page).then((all) => all.slice(0, 2)))
      .toEqual(["splitPoint", "shot"]);
    await expect
      .poll(() => keptNames(page).then((all) => all.at(-1)))
      .toBe("checked");
    expect(await calls(page)).toEqual([]);
  });

  test("a refused request says so and puts the stored rows back", async ({
    page,
  }) => {
    await page.clock.install();
    await open(page);
    await select(page, "s-return");
    const shots = await page.locator("[data-shot-id]").count();
    await page.evaluate(() => (window.refuses = true));
    await page.keyboard.press("a");
    await expect(page.locator("[data-shot-id]")).toHaveCount(shots + 1);
    await page.clock.fastForward(61_000);
    await expect(line(page)).toHaveText("Not saved · That was refused.");
    await expect(page.locator("[data-shot-id]")).toHaveCount(shots);
    expect(await keptNames(page)).toEqual([]);
  });

  test("refused with no rows to show: the match is read again", async ({
    page,
  }) => {
    await page.clock.install();
    await open(page);
    await select(page, "s-return");
    await page.evaluate(() => {
      window.takenAway = true;
      window.addEventListener("harness-refresh", () =>
        window.calls.push(["refresh"]),
      );
    });
    await page.keyboard.press("a");
    await page.clock.fastForward(61_000);
    await expect(line(page)).toHaveText("Not saved · That was refused.");
    expect((await calls(page)).map(([name]) => name)).toEqual([
      "held",
      "refresh",
    ]);
  });

  test("Publish stops when something kept was refused, then goes", async ({
    page,
  }) => {
    await open(page);
    await select(page, "s-return");
    await page.evaluate(() => (window.refuses = true));
    await page.keyboard.press("a");
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    const confirm = page.getByRole("alertdialog").getByRole("button", {
      name: /^Publish/,
    });
    await publish.click();
    await confirm.click();
    await expect(line(page)).toContainText("Some of your last changes");
    const names = async () => (await calls(page)).map(([name]) => name);
    expect(await names()).toEqual(["held"]);
    await page.evaluate(() => (window.refuses = false));
    await publish.click();
    await confirm.click();
    await expect.poll(names).toEqual(["held", "completeSession"]);
  });

  test("each kept edit says which it is and which way round it was made", async ({
    page,
  }) => {
    await open(page);
    await select(page, "s-return");
    await page.keyboard.press("a");
    await page.keyboard.press("Backspace");
    const writes = await page.evaluate(() =>
      Object.entries(window.localStorage)
        .filter(([key]) => key.startsWith("label-held:"))
        .flatMap(
          ([, value]) => JSON.parse(value) as { id: string; again?: true }[],
        ),
    );
    expect(writes.length).toBeGreaterThan(1);
    expect(new Set(writes.map(({ id }) => id)).size).toBe(writes.length);
    expect(writes.every(({ again }) => again === undefined)).toBe(true);
  });

  test("an unsent delete is undone here, and the edit before it on the server", async ({
    page,
  }) => {
    await page.clock.install();
    await open(page);
    await select(page, "s-return");
    await page.keyboard.press("2");
    await page.clock.fastForward(61_000);
    await expect.poll(() => calls(page)).toHaveLength(1);
    await page.keyboard.press("Backspace");
    await undo(page);
    await expect.poll(() => keptNames(page)).toEqual([]);
    // The one before it is on the server: Undo asks for it, once.
    await undo(page);
    await page.clock.fastForward(1_000);
    await expect
      .poll(async () => (await calls(page)).map(([name]) => name))
      .toEqual(["held", "undo"]);
  });
});
