import { expect, test, type Page } from "@playwright/test";

import { sizeProblems } from "../scripts/eyes-on/size-checks.mjs";

/** What the eyes-on run reports at each screen size, on small pages. */

async function problems(page: Page, html: string, width = 768) {
  await page.setViewportSize({ width, height: 600 });
  await page.setContent(
    `<!doctype html><style>*{box-sizing:border-box}body{margin:0}</style>${html}`,
  );
  return page.evaluate(sizeProblems);
}

const clean = { sidewaysScroll: [], unreachableControls: [], clippedText: [] };

/** The dashboard's shell: the document never scrolls, one pane does. */
const shell = (inside: string, paneClass = "overflow-y-auto") => `
  <div style="display:flex;height:100vh;overflow:hidden">
    <nav style="width:60px;flex:none"></nav>
    <div class="${paneClass}" style="flex:1;min-width:0;overflow-y:auto">${inside}</div>
  </div>`;

test.describe("sideways scroll", () => {
  test("a page that fits has no problems", async ({ page }) => {
    expect(
      await problems(page, `<main><h1>Matches</h1><button>New</button></main>`),
    ).toEqual(clean);
  });

  test("a document wider than the screen, only at the size it happens", async ({
    page,
  }) => {
    const html = `<div aria-label="Wide card" style="width:900px;height:50px"></div>`;
    expect((await problems(page, html, 768)).sidewaysScroll).toEqual([
      { scroller: "page", by: 132, widest: 'div "Wide card"' },
    ]);
    expect((await problems(page, html, 1024)).sidewaysScroll).toEqual([]);
  });

  test("the dashboard's inner pane counts as the page", async ({ page }) => {
    const { sidewaysScroll } = await problems(
      page,
      shell(`<div aria-label="Row" style="width:800px;height:20px"></div>`),
    );
    expect(sidewaysScroll).toHaveLength(1);
    expect(sidewaysScroll[0]).toMatchObject({ by: 92, widest: 'div "Row"' });
  });

  test("a table's own scrolling strip is not the page", async ({ page }) => {
    const wide = `<div style="width:1400px;height:500px"></div>`;
    expect(
      await problems(
        page,
        shell(
          `<div class="overflow-x-auto" style="overflow-x:auto">${wide}</div>`,
        ),
      ),
    ).toEqual(clean);
  });

  test("names a hidden label that escapes its table's strip", async ({
    page,
  }) => {
    const { sidewaysScroll } = await problems(
      page,
      `<div class="overflow-x-auto" style="overflow-x:auto"><div style="width:1000px;text-align:right">
         <span style="position:absolute;width:1px;height:1px;overflow:hidden">Sort</span></div></div>`,
    );
    expect(sidewaysScroll).toMatchObject([
      { scroller: "page", widest: 'span "Sort"' },
    ]);
  });

  test("what a full-screen gate covers is not looked at", async ({ page }) => {
    const wide = `<div style="width:900px;height:20px"></div><button style="margin-left:900px">Far</button>`;
    const gate = `<div role="alertdialog" style="position:fixed;inset:0;background:#fff">Bigger screen</div>`;
    expect((await problems(page, shell(wide))).sidewaysScroll).toHaveLength(1);
    expect(await problems(page, shell(wide) + gate)).toEqual(clean);
  });

  test("a page that hides its overflow does not scroll", async ({ page }) => {
    expect(
      (
        await problems(
          page,
          `<div style="overflow-x:clip"><div style="width:900px;height:9px"></div></div>`,
        )
      ).sidewaysScroll,
    ).toEqual([]);
  });

  test("a phone is measured by its screen, not its zoomed-out page", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.setContent(
      `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><div style="width:500px;height:20px"></div>`,
    );
    const { sidewaysScroll } = await page.evaluate(sizeProblems);
    // Within a pixel: the zoomed-out page rounds.
    expect(Math.abs(sidewaysScroll[0].by - 110)).toBeLessThanOrEqual(1);
    await context.close();
  });
});

test.describe("controls nobody can press", () => {
  test("cut off by a box that does not scroll", async ({ page }) => {
    const { unreachableControls } = await problems(
      page,
      `<div style="overflow:hidden;width:300px"><div style="width:600px;display:flex;justify-content:space-between"><button>Back</button><button>Save</button></div></div>`,
    );
    expect(unreachableControls).toEqual(['button "Save" is off screen']);
  });

  test("in a strip that scrolls, it can be reached", async ({ page }) => {
    expect(
      await problems(
        page,
        `<div style="overflow-x:auto;width:300px"><div style="width:600px;text-align:right"><button>Last</button></div></div>`,
      ),
    ).toEqual(clean);
  });

  test("under something else", async ({ page }) => {
    const { unreachableControls } = await problems(
      page,
      `<div style="display:flex"><button>Filter</button><p style="margin:0 0 0 -80px;width:200px;background:#fff;position:relative">A long title</p></div>`,
    );
    expect(unreachableControls).toEqual([
      'button "Filter" is under p "A long title"',
    ]);
  });

  test("below the fold is fine, and so is a page behind a dialog", async ({
    page,
  }) => {
    expect(
      await problems(
        page,
        shell(
          `<div style="height:2000px"></div><button>Load more</button>
           <div style="position:fixed;inset:0;background:#0003"></div>
           <div role="dialog" style="position:fixed;inset:100px;background:#fff"><button>Close</button></div>`,
        ),
      ),
    ).toEqual(clean);
  });
});

test.describe("clipped text", () => {
  const box = (style: string) =>
    `<div style="width:80px;white-space:nowrap;overflow:hidden;${style}">Second serve return points won</div>`;

  test("cut with no ellipsis is reported", async ({ page }) => {
    expect((await problems(page, box(""))).clippedText).toEqual([
      '"Second serve return points won"',
    ]);
  });

  test("an ellipsis is a choice", async ({ page }) => {
    expect(await problems(page, box("text-overflow:ellipsis"))).toEqual(clean);
  });
});
