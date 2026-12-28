import { expect, test, type Browser, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The "Built for the bigger screen" gate must cover a phone at any viewport
 * width. Width alone let a phone through turned sideways (an iPhone is
 * 844–956px wide in landscape) and in "Request desktop site" mode (~980px),
 * which is how a match page was opened on a phone.
 *
 * The harness page has no viewport meta, so a mobile context lays out at
 * ~980px whatever `viewport` says, exactly as desktop-site mode does: every
 * phone case here would pass the old width-only gate. The real app does ship
 * a viewport meta, so a portrait phone there is also caught by the CSS.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/mobile-gate-harness.tsx",
    {
      alias: {
        "next/image$": resolve("tests/fixtures/next-image-browser-mock.tsx"),
        // PostHog on, with each capture recorded on `window.capturedEvents`.
        "@/lib/posthog-client$": resolve(
          "tests/fixtures/posthog-client-browser-mock.ts",
        ),
        "posthog-js$": resolve("tests/fixtures/posthog-browser-mock.ts"),
      },
    },
  ));
});

test.afterAll(async () => {
  await close?.();
});

async function gateVisible(
  browser: Browser,
  options: {
    viewport: { width: number; height: number };
    /** Physical screen; defaults to the viewport (a device that is not zoomed out). */
    screen?: { width: number; height: number };
    hasTouch: boolean;
    isMobile: boolean;
  },
  path = "/dashboard/matches/abc",
) {
  const context = await browser.newContext({
    screen: options.viewport,
    ...options,
  });
  const page = await context.newPage();
  await page.goto(`${origin}${path}`);
  await expect(page.getByText("Match report behind the gate")).toBeAttached();
  // Let the post-hydration phone check run.
  await page.waitForTimeout(200);
  const visible = await page
    .getByRole("alertdialog", { name: "Built for the bigger screen" })
    .isVisible();
  await context.close();
  return visible;
}

const iphoneScreen = { width: 430, height: 932 };

test("a phone in portrait sees the gate", async ({ browser }) => {
  expect(
    await gateVisible(browser, {
      viewport: { width: 430, height: 932 },
      screen: iphoneScreen,
      hasTouch: true,
      isMobile: true,
    }),
  ).toBe(true);
});

test("a phone in landscape sees the gate", async ({ browser }) => {
  expect(
    await gateVisible(browser, {
      viewport: { width: 932, height: 430 },
      hasTouch: true,
      isMobile: true,
    }),
  ).toBe(true);
});

test("a phone asking for the desktop site sees the gate", async ({
  browser,
}) => {
  expect(
    await gateVisible(browser, {
      viewport: { width: 980, height: 2120 },
      screen: iphoneScreen,
      hasTouch: true,
      isMobile: true,
    }),
  ).toBe(true);
});

test("a tablet passes, portrait and landscape", async ({ browser }) => {
  for (const [w, h] of [
    [820, 1180],
    [1180, 820],
  ]) {
    expect(
      await gateVisible(browser, {
        viewport: { width: w, height: h },
        hasTouch: true,
        isMobile: true,
      }),
    ).toBe(false);
  }
});

test("a desktop passes", async ({ browser }) => {
  expect(
    await gateVisible(browser, {
      viewport: { width: 1440, height: 900 },
      hasTouch: false,
      isMobile: false,
    }),
  ).toBe(false);
});

test("Ask stays open on a phone", async ({ browser }) => {
  expect(
    await gateVisible(
      browser,
      {
        viewport: { width: 932, height: 430 },
        hasTouch: true,
        isMobile: true,
      },
      "/dashboard/ask",
    ),
  ).toBe(false);
});

// /admin and /label mount the gate with `mountOnlyWhenShown`: the label
// console reads any alertdialog in the document as an open layer and stops
// answering its keys, so on a desktop the gate must not be in the DOM at all.
test.describe("mounted only while shown (/admin, /label)", () => {
  test("a desktop has no alertdialog in the document", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/admin/labels?only=1`);
    await expect(page.getByText("Match report behind the gate")).toBeAttached();
    await page.waitForTimeout(200);
    await expect(page.locator("[role='alertdialog']")).toHaveCount(0);
  });

  test("a narrow desktop window sees the gate", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 900 });
    await page.goto(`${origin}/label?only=1`);
    await expect(
      page.getByRole("alertdialog", { name: "Built for the bigger screen" }),
    ).toBeVisible();
  });

  test("a phone in landscape sees the gate", async ({ browser }) => {
    expect(
      await gateVisible(
        browser,
        {
          viewport: { width: 932, height: 430 },
          hasTouch: true,
          isMobile: true,
        },
        "/label?only=1",
      ),
    ).toBe(true);
  });

  test("a tablet passes", async ({ browser }) => {
    expect(
      await gateVisible(
        browser,
        {
          viewport: { width: 1180, height: 820 },
          hasTouch: true,
          isMobile: true,
        },
        "/admin?only=1",
      ),
    ).toBe(false);
  });
});

// `mobile_gate_shown` (UX report 2026-12-02): phone readers of a share link
// and a new sign-up on the wizard saw only this screen and left, and nothing
// said so. One event per mount, only when the gate really covers the screen,
// with the area and the path's ids collapsed.
test.describe("mobile_gate_shown", () => {
  async function capturedAt(
    browser: Browser,
    options: {
      viewport: { width: number; height: number };
      screen?: { width: number; height: number };
      hasTouch: boolean;
      isMobile: boolean;
    },
    path: string,
  ) {
    const context = await browser.newContext({
      screen: options.viewport,
      ...options,
    });
    const page = await context.newPage();
    await page.goto(`${origin}${path}`);
    await expect(page.getByText("Match report behind the gate")).toBeAttached();
    await page.waitForTimeout(200);
    const events = await page.evaluate(() =>
      (
        (window as unknown as { capturedEvents?: { event: string }[] })
          .capturedEvents ?? []
      ).filter((e) => e.event === "mobile_gate_shown"),
    );
    await context.close();
    return events;
  }

  const phone = {
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  };

  test("a phone on a share link sends it once, token collapsed", async ({
    browser,
  }) => {
    expect(await capturedAt(browser, phone, "/m/Xk3pQ9zTokenAbc")).toEqual([
      {
        event: "mobile_gate_shown",
        properties: { surface: "share", route: "/m/[token]", is_phone: true },
      },
    ]);
  });

  test("a phone on the dashboard sends it with the match id collapsed", async ({
    browser,
  }) => {
    expect(
      await capturedAt(
        browser,
        phone,
        "/dashboard/matches/9f2c1e4a-6b7d-4c3e-8a1f-2d3e4f5a6b7c",
      ),
    ).toEqual([
      {
        event: "mobile_gate_shown",
        properties: {
          surface: "dashboard",
          route: "/dashboard/matches/[id]",
          is_phone: true,
        },
      },
    ]);
  });

  test("a desktop sends nothing", async ({ browser }) => {
    expect(
      await capturedAt(
        browser,
        {
          viewport: { width: 1440, height: 900 },
          hasTouch: false,
          isMobile: false,
        },
        "/m/Xk3pQ9zTokenAbc",
      ),
    ).toEqual([]);
  });

  test("Ask on a phone sends nothing", async ({ browser }) => {
    expect(await capturedAt(browser, phone, "/dashboard/ask")).toEqual([]);
  });
});

// PostHog, 2026-12-17: a 1728px Mac desktop on a match page reported a 1×1
// viewport for a moment (the window moving to a 3440px monitor, or film going
// fullscreen) and sent `mobile_gate_shown`. A 0–1px viewport is not a layout
// measurement, so it must not count as narrow; a real narrow window still does.
test.describe("a momentary 1×1 viewport on a desktop", () => {
  const shownEvents = (page: Page) =>
    page.evaluate(() =>
      (
        (window as unknown as { capturedEvents?: { event: string }[] })
          .capturedEvents ?? []
      ).filter((e) => e.event === "mobile_gate_shown"),
    );

  async function openOnDesktop(page: Page, path: string) {
    await page.setViewportSize({ width: 1728, height: 1000 });
    await page.goto(`${origin}${path}`);
    await expect(page.getByText("Match report behind the gate")).toBeAttached();
    await page.waitForTimeout(200);
  }

  test("sends no mobile_gate_shown", async ({ page }) => {
    await openOnDesktop(page, "/dashboard/matches/abc");
    await page.setViewportSize({ width: 1, height: 1 });
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: 3440, height: 1400 });
    await page.waitForTimeout(200);
    expect(await shownEvents(page)).toEqual([]);
  });

  test("mounts no gate where it mounts only when shown", async ({ page }) => {
    await openOnDesktop(page, "/admin?only=1");
    await page.setViewportSize({ width: 1, height: 1 });
    await page.waitForTimeout(200);
    await expect(page.locator("[role='alertdialog']")).toHaveCount(0);
  });

  // 1px and 500px both match the narrow query, so the query fires no change
  // between them: the hook must still re-read once the width is real.
  test("a window that opens at 1×1 and then lays out narrow sees the gate", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1, height: 1 });
    await page.goto(`${origin}/label?only=1`);
    await expect(page.getByText("Match report behind the gate")).toBeAttached();
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: 500, height: 900 });
    await expect(
      page.getByRole("alertdialog", { name: "Built for the bigger screen" }),
    ).toBeVisible();
  });

  test("a real narrow window still sends it", async ({ page }) => {
    await openOnDesktop(page, "/dashboard/matches/abc");
    await page.setViewportSize({ width: 500, height: 900 });
    await page.waitForTimeout(200);
    expect(await shownEvents(page)).toHaveLength(1);
  });
});
