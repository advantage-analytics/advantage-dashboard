import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { columnWidth } from "@/components/dashboard/matches/match-detail/head-to-head-table";

import { sizeProblems } from "../scripts/eyes-on/size-checks.mjs";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * Two places that lost words in a narrow window, drawn by the real components
 * with the real styles: the head to head table's row names (768px) and the bar
 * over a shared report (390px).
 */

const fixture = (name: string) => resolve("tests/fixtures", name);

let report: Awaited<ReturnType<typeof startStyledHarness>>;
let header: Awaited<ReturnType<typeof startStyledHarness>>;

test.beforeAll(async () => {
  [report, header] = await Promise.all([
    startStyledHarness("tests/fixtures/match-report-shape-harness.tsx", {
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
    }),
    startStyledHarness("tests/fixtures/public-report-header-harness.tsx", {
      alias: {
        "next/link": fixture("next-link-browser-mock.tsx"),
        "next/image": fixture("match-drawer-deps-browser-mock.tsx"),
      },
    }),
  ]);
});

test.afterAll(async () => {
  await Promise.all([report?.close(), header?.close()]);
});

async function noSidewaysScroll(page: Page) {
  expect((await page.evaluate(sizeProblems)).sidewaysScroll).toEqual([]);
}

const INTER = readFileSync(
  resolve("src/app/m/[token]/inter-regular.woff"),
).toString("base64");

/** The app's own font, which a harness does not load: where a name wraps
 *  depends on it, and the fallback differs by machine. */
async function setInter(page: Page) {
  await page.addStyleTag({
    content: `@font-face{font-family:SpecInter;src:url(data:font/woff;base64,${INTER})}*{font-family:SpecInter!important}`,
  });
  await page.evaluate(() => document.fonts.load("12px SpecInter"));
}

/** The figures' columns as a surname of nine letters sets them
 *  (`columnWidth`): the sample match's own are short, which hides the fault. */
async function setLongSurname(page: Page) {
  await page.addStyleTag({
    content: `section{--h2h-col:${columnWidth("Abcdefghi", "Abc")}px!important}`,
  });
}

/** The dashboard's icon rail, which the harness does not draw. */
const ICON_RAIL = 64;

/** Each row of the table: its name, whether the name is cut, its height. */
function readRows(page: Page) {
  return page
    .locator('section[aria-labelledby="head-to-head-heading"]')
    .evaluate((card) =>
      [...card.querySelectorAll<HTMLElement>(".min-h-\\[30px\\]")].map(
        (row) => {
          const name = row.querySelector<HTMLElement>(".truncate")!;
          const text = document.createRange();
          text.selectNodeContents(name);
          const figures = [...row.querySelectorAll(".tabular.py-0\\.5")].map(
            (figure) => figure.getBoundingClientRect().left,
          );
          return {
            name: name.textContent,
            cut: name.scrollWidth > name.clientWidth,
            clear: text.getBoundingClientRect().right <= Math.min(...figures),
            spare:
              name.parentElement!.parentElement!.getBoundingClientRect().right -
              text.getBoundingClientRect().right,
            height: Math.round(row.getBoundingClientRect().height),
          };
        },
      ),
    );
}

test.describe("head to head", () => {
  for (const width of [768, 1024, 1440]) {
    test(`every row's name is whole at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width: width - ICON_RAIL, height: 900 });
      await page.goto(`${report.origin}/?tab=statistics&video=0`);
      await expect(page.getByText("Head to head")).toBeVisible();
      await setInter(page);
      // At 1440 the two columns share the row: a long surname cuts there too.
      if (width === 768) await setLongSurname(page);

      const rows = await readRows(page);
      expect(rows.length).toBeGreaterThan(15);
      expect(rows.filter((row) => row.cut || !row.clear)).toEqual([]);
      // Room to spare: text is drawn a few pixels wider on some systems.
      if (width === 768)
        expect(Math.min(...rows.map((row) => row.spare))).toBeGreaterThan(4);
      // On one line, at every size.
      expect(rows.filter((row) => row.height > 30)).toEqual([]);
      await noSidewaysScroll(page);
    });
  }
});

test.describe("the bar over a shared report", () => {
  const CRUMB = "Montgomery-Ashworth def. Featherstone · September 27, 2026";

  for (const crumb of [null, CRUMB]) {
    for (const width of [390, 768, 1024, 1440]) {
      test(`nothing is drawn over anything at ${width}px, ${crumb ? "with a match's name" : "on a link that is not valid"}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto(
          `${header.origin}/${crumb ? `?crumb=${encodeURIComponent(crumb)}` : ""}`,
        );
        await setInter(page);
        const bar = page.getByRole("banner");
        await expect(bar.getByText("Match report")).toBeVisible();
        await expect(bar.getByRole("link", { name: "Sign in" })).toBeVisible();
        // The sign-up door needs more room than a phone has.
        await expect(
          bar.getByRole("link", { name: "Advantage for your matches" }),
        ).toBeVisible({ visible: width >= 640 });

        const boxes = await bar.evaluate((node) =>
          [...node.querySelectorAll<HTMLElement>("a, nav > span")]
            .filter((part) => part.getClientRects().length > 0)
            .map((part) => {
              const { left, right } = part.getBoundingClientRect();
              return { text: part.textContent, left, right };
            }),
        );
        for (const [i, box] of boxes.entries()) {
          const from = i === 0 ? 0 : boxes[i - 1].right;
          expect(box.left, `"${box.text}" starts`).toBeGreaterThanOrEqual(from);
          expect(box.right, `"${box.text}" ends`).toBeLessThanOrEqual(width);
        }
        // The wordmark keeps its size; only the match's name gives way.
        expect(boxes[0].right - boxes[0].left).toBe(105);
        await noSidewaysScroll(page);
      });
    }
  }
});
