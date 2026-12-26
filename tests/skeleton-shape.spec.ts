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
  /** Cards only some matches have, which the skeleton leaves out. */
  later?: RegExp;
}

const VIEWS: Record<string, View> = {
  statistics: { tab: "statistics", pending: ["route"], rowPx: 32 },
  visualizations: {
    tab: "shots",
    pending: ["route"],
    rowPx: 3,
    later: /^(Approaches|Errors),/,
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
  } else await expect(bars.first()).toBeVisible();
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

for (const [name, view] of Object.entries(VIEWS)) {
  test(`${name}: the skeleton has the loaded page's parts`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, view, "loaded");
    const loaded = (await cards(page, "loaded")).filter(
      (card) => !view.later?.test(card.name),
    );
    expect(loaded.length).toBeGreaterThan(1);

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
        near(got.height, want.height, "height", view.rowPx);
        if (!want.strips) continue;
        expect(got.strips, `${card}: rows that fill the card`).not.toBeNull();
        near(got.strips!.head, want.strips.head, "strip above its rows", 4);
        near(got.strips!.foot, want.strips.foot, "strip under its rows", 4);
      }
    }
  });
}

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
  await expect(bar.locator("[data-pending-bar]")).toHaveCount(2);
  await expect(bar.getByRole("button")).toHaveCount(0);
});
