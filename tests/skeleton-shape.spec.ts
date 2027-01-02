import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A skeleton and the page it stands for are two files, so a part added to one
 * is easily left out of the other: the check bar went under the points list
 * and the Video skeleton never heard of it. This draws both at one size and
 * measures them. Nothing has to be marked up for it: a card is anything with
 * the card shadow, and a card's head and foot are what is left above and
 * below its largest part, the part that scrolls.
 *
 * What a skeleton says for real, a view's name or "All points", has to stand
 * where the page then has it, and so does what the page puts at fixed places:
 * the title, its icons and the first row of a list. Anything the page adds
 * above them moves them, so nothing new can push the page down unseen.
 *
 * It fails when a card is added, removed or resized on one side only, and when
 * a list gains or loses a fixed strip above or below its rows. Fix the
 * skeleton; add to `later` or `rowPx` only for what the match itself decides.
 *
 * To cover another page, draw it and its skeleton in a harness and give its
 * views to `VIEWS`.
 */

interface View {
  tab: string;
  /** What to load the harness with, besides the tab and the state. */
  query?: string;
  /** The states that must have the loaded view's shape. */
  pending: string[];
  /**
   * How far a card's height may be off: a pixel or two of rounding, or one
   * table row on Statistics, where the match decides which rows it has.
   */
  rowPx: number;
  /** The window's, when not a laptop's 1280. */
  width?: number;
  /** The fewest cards the page has, so an empty page cannot pass. */
  cards?: number;
  /** Cards as long as the match, which the skeleton cannot know. */
  long?: RegExp;
  /** Cards only some matches have, which the skeleton leaves out. */
  later?: RegExp;
}

/** Statistics' cards down to the first one as tall as the match decides. */
const FIXED =
  /^(Head to head|Performance tracker|How points ended|Rally length)$/i;

const VIEWS: Record<string, View> = {
  statistics: { tab: "statistics", pending: ["route"], rowPx: 32 },
  visualizations: {
    tab: "shots",
    pending: ["route"],
    rowPx: 3,
    later: /^(Approaches|Errors),/,
  },
  // The marks' key drops to a second line here, above the cards.
  "visualizations, in a narrow window": {
    tab: "shots",
    pending: ["route"],
    rowPx: 3,
    width: 1000,
    later: /^(Approaches|Errors),/,
  },
  "statistics, before the first check": {
    tab: "statistics",
    query: "check=1&notice=1",
    pending: ["route"],
    rowPx: 32,
  },
  "statistics, with no summary": {
    tab: "statistics",
    query: "check=1&summary=0",
    pending: ["route"],
    rowPx: 32,
  },
  // An import has every row but Passed, so the whole tab's shape is known.
  "statistics, on an imported match": {
    tab: "statistics",
    query: "video=0",
    pending: ["route"],
    rowPx: 1,
  },
  "statistics, in a narrow window": {
    tab: "statistics",
    query: "video=0&summary=0",
    pending: ["route"],
    rowPx: 1,
    width: 1000,
  },
  "video, for who may check it": {
    tab: "film",
    query: "check=1",
    pending: ["route", "chunk", "counting"],
    rowPx: 3,
  },
  "video, for everyone else": {
    tab: "film",
    pending: ["route", "chunk"],
    rowPx: 3,
  },
  // Under 720px of pane the list goes under the player and the page scrolls.
  "video, in a narrow window": {
    tab: "film",
    query: "check=1",
    pending: ["route", "chunk"],
    rowPx: 3,
    width: 1000,
    long: /^Point list/,
  },
  "visualizations, on the sample match": {
    tab: "shots",
    query: "sample=1",
    pending: ["route"],
    rowPx: 3,
    width: 1000,
    later: /^(Approaches|Errors),/,
  },
  "video, on the sample match": {
    tab: "film",
    query: "sample=1",
    pending: ["route"],
    rowPx: 1,
    width: 1000,
    long: /^Point list/,
  },
  "video, on a match without one": {
    tab: "film",
    query: "video=0",
    pending: ["route", "chunk"],
    rowPx: 3,
    cards: 0,
  },
};

let origin: string;
let close: () => Promise<void>;

const fixture = (name: string) => resolve("tests/fixtures", name);

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/match-report-shape-harness.tsx",
    {
      alias: {
        "next/dynamic": fixture("next-dynamic-browser-mock.tsx"),
        "next/link": fixture("next-link-browser-mock.tsx"),
        "next/image": fixture("match-drawer-deps-browser-mock.tsx"),
        "@/lib/supabase/client": fixture("supabase-client-browser-mock.ts"),
        [resolve("src/app/dashboard/onboarding-actions.ts")]: fixture(
          "onboarding-actions-browser-mock.ts",
        ),
        [resolve(
          "src/components/dashboard/matches/match-detail/report-issue-actions.ts",
        )]: fixture("report-issue-actions-browser-mock.ts"),
        "@/components/dashboard/matches/match-actions/edit-match-dialog":
          fixture("sample-page-browser-mocks.tsx"),
        "@/components/dashboard/matches/match-actions/delete-match-dialog":
          fixture("sample-page-browser-mocks.tsx"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

interface Card {
  name: string;
  x: number;
  width: number;
  height: number;
  /** Fixed strips over and under the part that scrolls; null: none scrolls. */
  strips: { head: number; foot: number } | null;
}

async function open(page: Page, view: View, state: string) {
  await page.goto(
    `${origin}/?tab=${view.tab}&state=${state}&${view.query ?? ""}`,
  );
  // Loaded once no card holds a bar (the harness has no film, so the player's
  // frame stays one); any other state has some.
  const bars = page.locator(
    ':is(.surface-card, [class*="shadow-card"]) [data-pending-bar]',
  );
  if (state === "loaded") {
    await expect(page.locator("h1")).toBeVisible();
    await expect(bars).toHaveCount(0);
  } else if (state === "counting") {
    // Past the tab's own skeleton, which has bars too.
    await expect(
      page.locator('[data-check-bar][aria-busy="true"]'),
    ).toBeVisible();
  } else if (view.cards !== 0) await expect(bars.first()).toBeVisible();
  else await expect(page.locator("h1")).toBeVisible();
}

/** Every card in the pane, in reading order of the page's own source. */
function cards(page: Page, state: string): Promise<Card[]> {
  return page.evaluate(
    (loaded) => {
      const isCard = (el: Element) =>
        el.classList.contains("surface-card") ||
        el.classList.contains("shadow-[var(--shadow-card)]");
      // A skeleton cuts its rows off where the page scrolls them.
      const scrolls = (el: Element) =>
        (loaded ? /auto|scroll/ : /auto|scroll|hidden/).test(
          getComputedStyle(el).overflowY,
        );
      return [...document.querySelectorAll("*")].filter(isCard).map((card) => {
        const box = card.getBoundingClientRect();
        // The part that scrolls, when it takes most of the card.
        const body = [...card.querySelectorAll("*")]
          .filter(scrolls)
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.height > box.height / 2 && r.width > box.width - 4)
          .sort((a, b) => a.height - b.height)[0];
        return {
          name:
            card.getAttribute("aria-label") ??
            card.querySelector(".eyebrow")?.textContent ??
            "",
          x: Math.round(box.x),
          width: Math.round(box.width),
          height: Math.round(box.height),
          strips: body
            ? {
                head: Math.round(body.top - box.top),
                foot: Math.round(box.bottom - body.bottom),
              }
            : null,
        };
      });
    },
    state === "loaded" || state === "counting",
  );
}

interface Mark {
  what: string;
  /** In the rail or the title row, where nothing may move at all. */
  still: boolean;
  /** In the check bar, which ends the points list. */
  foot: boolean;
  x: number;
  y: number;
}

/** Every word on screen, the title's icons and each list's first row. */
function marks(page: Page): Promise<Mark[]> {
  return page.evaluate(() => {
    const title = document.querySelector("h1")!;
    // The sample's title shares a line with its pill, a level further down.
    const row = title.closest(".items-end")!;
    const pane = row.parentElement!.getBoundingClientRect().left;
    const found: Mark[] = [];
    const add = (what: string, box: DOMRect, el: Element) => {
      if (box.width < 2 || box.height < 2) return;
      if (
        !el.checkVisibility({ visibilityProperty: true }) ||
        el.closest("[inert], .sr-only")
      )
        return;
      const still = box.left < pane || row.contains(el);
      const y = Math.round((box.top + box.height / 2) * 2) / 2;
      const foot = el.closest("[data-check-bar]") !== null;
      found.push({ what, still, foot, x: Math.round(box.left), y });
    };
    const texts = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const words = node.textContent!.trim();
      if (!words || node.parentElement!.closest("script, style")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      add(words, range.getBoundingClientRect(), node.parentElement!);
    }
    for (const icon of row.lastElementChild!.children)
      add("an icon beside the title", icon.getBoundingClientRect(), icon);
    const first = document.querySelector(
      '[aria-label="Point list"] .min-h-\\[52px\\]',
    );
    if (first) add("the first point", first.getBoundingClientRect(), first);
    const chart = document.querySelector(
      '[class*="min-[640px]:grid-cols-2"] > *',
    );
    if (chart) add("the first chart", chart.getBoundingClientRect(), chart);
    return found;
  });
}

for (const [name, view] of Object.entries(VIEWS)) {
  test(`${name}: the skeleton has the loaded page's parts`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: view.width ?? 1280, height: 800 });
    await open(page, view, "loaded");
    const loaded = (await cards(page, "loaded")).filter(
      (card) => !view.later?.test(card.name),
    );
    expect(loaded.length).toBeGreaterThanOrEqual(view.cards ?? 2);
    const settled = await marks(page);
    // A first visit: nothing of this match is remembered on the device.
    await page.evaluate(() => localStorage.clear());

    for (const state of view.pending) {
      await open(page, view, state);
      const pending = await cards(page, state);
      const said = `${name}, ${state}`;
      expect(
        pending.length,
        `${said}: ${pending.length} cards for the page's ${loaded.length} (${loaded.map((c) => c.name).join(" · ")})`,
      ).toBe(loaded.length);
      for (const [i, want] of loaded.entries()) {
        const got = pending[i];
        const card = `${said}: "${want.name}"`;
        const near = (a: number, b: number, what: string, px: number) =>
          expect(
            Math.abs(a - b),
            `${card} ${what}: ${a}px in the skeleton, ${b}px loaded`,
          ).toBeLessThanOrEqual(px);
        near(got.x, want.x, "left edge", 2);
        near(got.width, want.width, "width", 2);
        if (view.long?.test(want.name)) continue;
        near(got.height, want.height, "height", view.rowPx);
        if (!want.strips) continue;
        expect(got.strips, `${card}: rows that fill the card`).not.toBeNull();
        near(got.strips!.head, want.strips.head, "strip above its rows", 4);
        near(got.strips!.foot, want.strips.foot, "strip under its rows", 4);
      }

      const early = await marks(page);
      expect(early.length, `${said}: words to compare`).toBeGreaterThan(3);
      const off = early.flatMap(({ what, still, foot, x, y }) => {
        // The end of a list as long as the match is as far down as it is long.
        if (foot && view.long) return [];
        const [there] = settled
          .filter((mark) => mark.what === what)
          .map((mark) => ({ dx: mark.x - x, dy: mark.y - y }))
          .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
        if (!there) return [`"${what}" is not on the page`];
        const px = still || FIXED.test(what) ? 1 : view.rowPx;
        return Math.abs(there.dy) > px || Math.abs(there.dx) > 2
          ? [`"${what}" moves by ${there.dx}, ${there.dy}`]
          : [];
      });
      expect(off, `${said}: what moves when the page lands`).toEqual([]);
      // The other way round in the rail: its rows' names never wait.
      const tabs = settled.find(({ what }) => what === "Statistics")!;
      const unsaid = settled.filter(
        ({ what, still, x, y }) =>
          still &&
          Math.abs(x - tabs.x) < 40 &&
          y > tabs.y &&
          !/^\d+$/.test(what) &&
          !early.some((mark) => mark.what === what && mark.still),
      );
      expect(unsaid, `${said}: rail rows with no place`).toEqual([]);
      const icons = (all: Mark[]) =>
        all.filter(({ what }) => what === "an icon beside the title").length;
      expect(icons(early), `${said}: icons beside the title`).toBe(
        icons(settled),
      );
    }
  });
}

test("in every window the line under the title is as tall as the page's", async ({
  page,
}) => {
  const heights = async (query: string, state: string) => {
    await open(page, { ...VIEWS.statistics, query }, state);
    const found: string[] = [];
    // Two lines or one turns on a few pixels, so not where that is decided:
    // the harness has no Inter, and the bars are Inter's widths.
    for (let width = 900; width <= 1300; width += 20) {
      await page.setViewportSize({ width, height: 800 });
      const line = page.locator("h1").locator("xpath=following::div[1]");
      found.push(`${width}: ${Math.round((await line.boundingBox())!.height)}`);
    }
    return found;
  };
  for (const query of ["", "video=0", "sample=1"])
    expect(await heights(query, "route"), query || "a first visit").toEqual(
      await heights(query, "loaded"),
    );
});

test("a wall seen before keeps every card's place, the match's own too", async ({
  page,
}) => {
  for (const width of [640, 1000, 1280, 1440])
    for (const query of ["", "sample=1"]) {
      await page.setViewportSize({ width, height: 800 });
      const view: View = { tab: "shots", query, pending: [], rowPx: 1 };
      await open(page, view, "loaded");
      const loaded = await cards(page, "loaded");
      await open(page, view, "route");
      const pending = await cards(page, "route");
      const said = `${width} ${query}`;
      expect(pending.length, said).toBe(loaded.length);
      // Within a pixel: a wrapped key's lines round by the system's own font.
      const off = loaded.filter((want, i) =>
        (["x", "width", "height"] as const).some(
          (side) => Math.abs(pending[i][side] - want[side]) > 1,
        ),
      );
      expect(
        off.map((card) => card.name),
        said,
      ).toEqual([]);
    }
});

test("in the narrowest window the cards keep the room their keys wrap into", async ({
  page,
}) => {
  // Under the 768px the page is drawn for: the harness's font is narrower than
  // Inter, and it takes this much for the same keys to wrap.
  await page.setViewportSize({ width: 640, height: 800 });
  // Not the cards the match itself decides: its rows, summary and net points.
  const decided =
    /^(Head to head|Advantage Intell|Net game|Point list)|errors/i;
  // Their keys hold both names, which only the sample's skeleton knows.
  const named = /^(Performance tracker|Rally length)$/;
  for (const [tab, query] of [
    ["statistics", ""],
    ["statistics", "video=0"],
    ["statistics", "sample=1"],
    ["shots", ""],
    ["shots", "sample=1"],
    ["film", "sample=1"],
  ]) {
    const view: View = { tab, query, pending: [], rowPx: 1 };
    await open(page, view, "loaded");
    const loaded = await cards(page, "loaded");
    await page.evaluate(() => localStorage.clear());
    await open(page, view, "route");
    const off = (await cards(page, "route")).flatMap((got, i) => {
      const want = loaded[i];
      return decided.test(want.name) ||
        (query !== "sample=1" && named.test(want.name)) ||
        Math.abs(got.height - want.height) <= 1
        ? []
        : [`${want.name}: ${got.height}px, ${want.height}px loaded`];
    });
    expect(off, `${tab} ${query}`).toEqual([]);
  }
});

test("a coach's open row keeps the place of the eye that ends it", async ({
  page,
}) => {
  const ends = async (query: string, state: string) => {
    await open(page, { ...VIEWS.statistics, query }, state);
    // The eye itself, or what is drawn at the end of the row before it.
    const eye = page.locator(
      state === "loaded"
        ? '[data-player-view="statistics"] svg.size-\\[15px\\]'
        : "[data-eye-pending] [data-pending-bar]",
    );
    if ((await eye.count()) === 0) return null;
    const box = (await eye.boundingBox())!;
    return [box.x, box.y, box.width].map(Math.round);
  };
  const loaded = await ends("staff=1", "loaded");
  expect(loaded).not.toBeNull();
  expect(await ends("staff=1", "route")).toEqual(loaded);
  // Nobody else has one.
  expect(await ends("", "loaded")).toBeNull();
  expect(await ends("", "route")).toBeNull();
});

test("the points list is one the strips are measured on", async ({ page }) => {
  const view = VIEWS["video, for who may check it"];
  await open(page, view, "loaded");
  const list = (await cards(page, "loaded")).find(
    (card) => card.name === "Point list",
  );
  expect(list?.strips?.foot).toBeGreaterThan(40);
});

test("what is still being counted has a bar in its place, never a blank", async ({
  page,
}) => {
  await open(page, VIEWS["video, for who may check it"], "counting");
  const bar = page.locator('[data-check-bar][aria-busy="true"]');
  // Only the number waits: the button beside it is already the page's.
  await expect(bar.locator("[data-pending-bar]")).toHaveCount(1);
  await bar.getByRole("button", { name: "Check match" }).click();
  await expect(page.locator("[data-clean-bar]")).toBeVisible();
});

test("Check match and Play are there from the first frame, as the page has them", async ({
  page,
}) => {
  const view = VIEWS["video, for who may check it"];
  const buttons = async (query: string, state: string) => {
    await open(page, { ...view, query }, state);
    return page.evaluate(async () => {
      // The page's card rises a few pixels as it arrives: measure it at rest.
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      );
      return [
        document.querySelector("[data-check-bar]")?.lastElementChild,
        // The card's own Play, not the one over the picture.
        [
          ...document.querySelectorAll(".surface-card button, [data-play]"),
        ].find((el) => el.textContent?.trim() === "Play"),
      ].map((el) => {
        if (!el) return null;
        const { x, y, width, height } = el.getBoundingClientRect();
        const { backgroundColor } = getComputedStyle(el);
        const box = [x, y, width, height].map(Math.round);
        return [el.textContent?.trim(), ...box, backgroundColor].join(" ");
      });
    });
  };
  const counting = await buttons("check=1", "counting");
  expect(counting[0]).toContain("Check match");
  expect(counting[1]).toContain("Play");
  for (const state of ["route", "chunk"]) {
    expect(await buttons("check=1", state), state).toEqual(counting);
    // Nothing was left when it was last counted: the quiet way back in.
    const [done] = await buttons("check=1&left=0", state);
    expect(done, state).toContain("Edit points");
  }
});

// The dashboard's own rail (64px, or 232px open) is not in the harness, so its
// width is left empty beside the report.
for (const [width, rail, words] of [
  [768, 64, "12 points to check"],
  [1024, 64, "Advantage wasn’t sure about 12 points."],
  [1440, 232, "Advantage wasn’t sure about 12 points."],
] as const)
  for (const tab of ["statistics", "shots"])
    test(`the points-to-check bar says how many at ${width}, on ${tab}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const query = "check=1&notice=1&left=12";
      const besideRail = () =>
        page.addStyleTag({ content: `#root { margin-left: ${rail}px }` });
      const view = { tab, query, pending: [], rowPx: 0 };
      await open(page, view, "loaded");
      await besideRail();
      const bar = page.getByTestId("check-first-notice");
      await expect(bar).toBeVisible();
      const said = bar.locator(":scope > span");
      expect(await said.innerText()).toContain(words);
      // Nothing is cut off, and the page does not scroll sideways.
      expect(
        await said.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
      const height = (await bar.boundingBox())!.height;

      await page.evaluate(() => localStorage.clear());
      await open(page, view, "route");
      await besideRail();
      const place = page.locator("[data-check-first-pending]");
      expect((await place.boundingBox())!.height).toBe(height);
    });
