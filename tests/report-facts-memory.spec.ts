import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A match opened before loads with the facts line it had: the same facts, in
 * the same places, so nothing on the line moves when the words land.
 */
const DETAIL = "@/components/dashboard/matches/match-detail/";
let harness: Awaited<ReturnType<typeof startStyledHarness>>;
test.beforeAll(async () => {
  const mocks = resolve("tests/fixtures/report-facts-memory-mocks.tsx");
  harness = await startStyledHarness(
    "tests/fixtures/report-facts-memory-harness.tsx",
    {
      alias: {
        "next/link": resolve("tests/fixtures/next-link-browser-mock.tsx"),
        "@/components/dashboard/matches/match-data-provider$": mocks,
        [`${DETAIL}verified-fact$`]: mocks,
        [`${DETAIL}pending-fact$`]: mocks,
        [`${DETAIL}cleaned-fact$`]: mocks,
        [`${DETAIL}report-more-menu$`]: mocks,
        "@/components/dashboard/workspace-provider$": mocks,
        [`${DETAIL}match-report-context$`]: mocks,
        [`${DETAIL}use-match-ask-href$`]: mocks,
      },
    },
  );
});
test.afterAll(() => harness?.close());

const facts = (page: Page) =>
  page.locator("[data-fact]").evaluateAll((nodes) => {
    const left = nodes[0]?.getBoundingClientRect().left ?? 0;
    return nodes.map((node) => ({
      kind: node.getAttribute("data-fact"),
      x: Math.round(node.getBoundingClientRect().left - left),
    }));
  });

test("a return visit's skeleton has the match's own facts, in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(harness.origin);
  const loaded = await facts(page);
  expect(loaded.map(({ kind }) => kind)).toEqual([
    "points",
    "date",
    "event",
    "court",
    "scouting",
    "status",
  ]);

  await expect
    .poll(() => page.evaluate(() => localStorage.length))
    .toBeGreaterThan(0);

  await page.getByRole("button", { name: "m-1" }).click();
  const pending = await facts(page);
  expect(pending.map(({ kind }) => kind)).toEqual(
    loaded.map(({ kind }) => kind),
  );
  pending.forEach(({ x }, i) =>
    expect(Math.abs(x - loaded[i].x)).toBeLessThanOrEqual(3),
  );

  // No words are kept, only kinds and widths.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain("Champaign");
  // And that some of it was checked, for the button under the points list.
  expect(stored).toContain('\\"checking\\":true');

  await page.getByRole("button", { name: "m-2" }).click();
  expect((await facts(page)).map(({ kind }) => kind)).toEqual([
    "points",
    "date",
    "event",
    "court",
  ]);
});

test("a hard load keeps what the other reports' lines looked like", async ({
  page,
}) => {
  const KEY = "list-shape:report-facts:ws-1";
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [
      KEY,
      JSON.stringify([{ id: "m-2", facts: [{ kind: "court", width: 24 }] }]),
    ],
  );
  await page.goto(`${harness.origin}/?hard-load`);
  await expect
    .poll(() =>
      page.evaluate(
        (key) =>
          (JSON.parse(localStorage.getItem(key) ?? "[]") as { id: string }[])
            .map(({ id }) => id)
            .join(),
        KEY,
      ),
    )
    .toBe("m-1,m-2");
});
