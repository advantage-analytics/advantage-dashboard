import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The header's trail on a match with a long event name. "Matches" never
 * truncates, so when its box shrank the event's name printed over it, and the
 * last crumb ran up against the plan pill.
 */
const fixture = (name: string) => resolve("tests/fixtures", name);

/** What the header opens, each with server code behind it. */
const MENUS = [
  "search/search-command-palette",
  "whats-new-panel",
  "workspace-switcher",
  "beta-welcome-dialog",
  "logout-dialog",
  "support/support-dialog-mount",
];

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/header-trail-harness.tsx",
    {
      alias: {
        ...Object.fromEntries(
          MENUS.map((name) => [
            `@/components/dashboard/${name}`,
            fixture("header-menus-browser-mock.tsx"),
          ]),
        ),
        "next/dynamic": fixture("next-dynamic-browser-mock.tsx"),
        "next/link": fixture("next-link-browser-mock.tsx"),
        "next/image": fixture("next-image-browser-mock.tsx"),
        "@/lib/supabase/client": fixture("header-trail-supabase-mock.ts"),
        "@/app/dashboard/onboarding-actions": fixture(
          "onboarding-actions-browser-mock.ts",
        ),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

// The dashboard's own rail (64px, or 232px open) is not in the harness, so its
// width is left empty beside the header.
for (const [width, rail] of [
  [768, 64],
  [1024, 64],
  [1440, 232],
])
  test(`at ${width} no crumb prints over the next, or meets the pill`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(origin);
    await page.addStyleTag({ content: `#root { margin-left: ${rail}px }` });
    const trail = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(trail).toContainText("A Player With a Rather Long Name vs");

    const found = await trail.evaluate((nav) => {
      // The words as drawn: a link's box, a truncated name's own.
      const words = [...nav.querySelectorAll("a, .truncate")].map((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right };
      });
      const cluster = nav.closest("header")!.lastElementChild!;
      return {
        words,
        cluster: cluster.getBoundingClientRect().left,
        sideways: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(found.words).toHaveLength(3);
    for (const [i, word] of found.words.entries()) {
      // Enough of each name is left to read.
      if (i > 0) expect(word.right - word.left).toBeGreaterThan(80);
      // The chevron between two crumbs is 12px.
      const next = found.words[i + 1];
      if (next) expect(next.left - word.right).toBeGreaterThanOrEqual(12);
    }
    expect(found.cluster - found.words[2].right).toBeGreaterThanOrEqual(16);
    expect(found.sideways).toBeLessThanOrEqual(0);
  });
