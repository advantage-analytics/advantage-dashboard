import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { REPORT_VIEWS } from "@/components/dashboard/matches/match-detail/report-view";
import { createLoader } from "./fixtures/vm-modules";

/**
 * The match report's skeleton (`(detail)/loading.tsx` and the two code-split
 * views' chunk fallbacks). Offline: rendered to static markup and read as
 * text — what is asserted is the Carbon/DS contract, not pixels.
 *
 *   - one `role="status"` per region, labelled "Loading …"
 *   - every bar is `aria-hidden` and in the skeleton token, motion-safe
 *   - the chrome the page already knows is real text: the view names on the
 *     rail, the pane's `<h1>`, the cards' eyebrows and group labels
 *   - nothing interactive (no `<button>`) and no hex colour
 */

type View = (typeof REPORT_VIEWS)[number]["value"];

const passthrough = (tag: string) =>
  function Stub(props: Record<string, unknown>) {
    const { children, ...rest } = props;
    const attrs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest))
      if (typeof value !== "function" && typeof value !== "object")
        attrs[key] = value;
    return React.createElement(tag, attrs, children as React.ReactNode);
  };

const loader = createLoader({
  stubs: {
    "next/navigation": {
      usePathname: () => "/dashboard/matches/m",
      useSearchParams: () => new URLSearchParams(),
    },
    "next/image": { __esModule: true, default: passthrough("img") },
    "next/link": { __esModule: true, default: passthrough("a") },
    "framer-motion": {
      useReducedMotion: () => true,
      motion: new Proxy({}, { get: (_, tag) => passthrough(String(tag)) }),
      AnimatePresence: passthrough("div"),
    },
  },
});
const { MatchReportPending, MatchReportPendingFrame } = loader.load(
  "src/components/dashboard/loading/match-report-pending.tsx",
) as {
  MatchReportPending: React.ComponentType<{
    view: View;
    facts?: { kind: string; width: number }[];
    noPoints?: boolean;
  }>;
  MatchReportPendingFrame: React.ComponentType<{
    view: View;
    readOnly?: { footer: React.ReactNode; actions: React.ReactNode };
  }>;
};

function render(view: View) {
  return renderToStaticMarkup(
    React.createElement(MatchReportPending, { view }),
  );
}

const PANE_LABEL: Record<View, string> = {
  statistics: "Loading statistics",
  shots: "Loading visualizations",
  film: "Loading video",
};

for (const { value, label } of REPORT_VIEWS) {
  test(`${value}: the rail and the pane each announce one loading status`, () => {
    const html = render(value);
    expect(html).toContain('role="status" aria-label="Loading match summary"');
    expect(html).toContain(`role="status" aria-label="${PANE_LABEL[value]}"`);
    // The pane's status is the one for THIS view, not the other two.
    for (const other of Object.values(PANE_LABEL)) {
      if (other !== PANE_LABEL[value])
        expect(html).not.toContain(`aria-label="${other}"`);
    }
  });

  test(`${value}: the title and the switcher rows are real text`, () => {
    const html = render(value);
    expect(html).toMatch(new RegExp(`<h1[^>]*>${label}</h1>`));
    for (const view of REPORT_VIEWS) expect(html).toContain(view.label);
  });

  test(`${value}: bars are hidden, tokened and motion-safe; nothing is clickable`, () => {
    const html = render(value);
    const bars =
      html.match(/<span aria-hidden="true" class="block[^"]*"/g) ?? [];
    expect(bars.length).toBeGreaterThan(5);
    for (const bar of bars) {
      expect(bar).toContain("bg-[var(--surface-skeleton)]");
      expect(bar).toContain("motion-safe:animate-pulse");
    }
    expect(html).not.toContain("<button");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).not.toContain("animate-pulse motion-reduce");
  });
}

test("statistics: the cards' eyebrows and the head-to-head groups are drawn", () => {
  const html = render("statistics");
  for (const text of [
    "Advantage Intelligence",
    "Head to head",
    "Serve",
    "Return",
    "Points",
    "Performance tracker",
    "Rally length",
    "How points ended",
  ])
    expect(html).toContain(text);
});

test("shots: the wall is four court-first cards, each with its split bar", () => {
  const wall = render("shots");
  expect(wall.match(/aspect-ratio:388 \/ 270/g)?.length).toBe(4);
  expect(wall.match(/h-1\.5 rounded-\[3px\]/g)?.length).toBe(4);
});

test("film: a 16:9 frame in the skeleton token, never the player's dark ground", () => {
  const html = render("film");
  expect(html).toContain("aspect-video");
  expect(html).toContain("This point");
  expect(html).toContain("All points");
  expect(html).not.toContain("1A1A1C");
});

const kindsIn = (html: string) =>
  [...html.matchAll(/data-fact="(\w+)"/g)].map(([, kind]) => kind);

test("the facts line: the four most matches have, or the ones this match had", () => {
  expect(kindsIn(render("statistics"))).toEqual([
    "points",
    "date",
    "event",
    "court",
  ]);

  const html = renderToStaticMarkup(
    React.createElement(MatchReportPending, {
      view: "statistics",
      facts: [
        { kind: "points", width: 101 },
        { kind: "court", width: 40 },
        { kind: "status", width: 90 },
      ],
    }),
  );
  expect(kindsIn(html)).toEqual(["points", "court", "status"]);
  expect(html).toContain("width:101px");
  expect(html).toContain("tennis-court-icon.svg");
  // A check mark is a claim about the match: a loading page never draws one.
  const status = html.slice(html.indexOf('data-fact="status"'));
  expect(status.slice(0, status.indexOf("width:90px"))).not.toContain("<svg");
});

test("a report is remembered once, newest first, and the oldest drops off", () => {
  const { withReport } = loader.load(
    "src/components/dashboard/matches/match-detail/report-facts-memory.tsx",
  ) as {
    withReport: (
      seen: { id: string; facts: [] }[],
      report: { id: string; facts: [] },
    ) => { id: string }[];
  };
  const seen = Array.from({ length: 40 }, (_, i) => ({
    id: `m-${i}`,
    facts: [] as [],
  }));
  const again = withReport(seen, { id: "m-7", facts: [] });
  expect(again).toHaveLength(40);
  expect(again[0].id).toBe("m-7");
  const fresh = withReport(seen, { id: "new", facts: [] });
  expect(fresh).toHaveLength(40);
  expect(fresh.at(-1)?.id).toBe("m-38");
});

/**
 * The first-check notice's place is in the server's HTML for every owner who
 * may see it; only their browser knows whether they already have. A script in
 * the same HTML answers before the first paint. Statistics' own grey note,
 * which stands only while that notice does not, is settled the same way.
 */
for (const [seen, shown] of [
  [null, true],
  ["1", false],
] as const) {
  test(`the first-check notice's place is ${shown ? "kept for who has never checked" : "gone before paint for who has"}`, async ({
    page,
  }) => {
    const { CheckFirstPending, UnlessCheckFirst } = loader.load(
      "src/components/dashboard/loading/check-first-pending.tsx",
    ) as Record<string, React.ComponentType<{ children?: React.ReactNode }>>;
    const html =
      renderToStaticMarkup(React.createElement(CheckFirstPending)) +
      renderToStaticMarkup(
        React.createElement(UnlessCheckFirst, null, "Another note"),
      );
    await page.route("http://notice.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: html }),
    );
    if (seen)
      await page.addInitScript(
        (value) => localStorage.setItem("film-room:check-intro-seen", value),
        seen,
      );
    await page.goto("http://notice.test/");
    await expect(page.locator("[data-check-first-pending]")).toHaveCount(1);
    expect(
      await page
        .locator("[data-check-first-pending]")
        .evaluate((el) => getComputedStyle(el).display !== "none"),
    ).toBe(shown);
    await expect(page.getByText("Another note")).toBeVisible({
      visible: !shown,
    });
  });
}

test("shots: a read-only report's wall has no Default | Saved switch to wait for", () => {
  const pills = (readOnly?: { footer: null; actions: null }) =>
    renderToStaticMarkup(
      React.createElement(MatchReportPendingFrame, { view: "shots", readOnly }),
    ).match(/h-\[26px\] w-\[\d+px\] rounded-full/g)?.length;
  // You and Opponent, after the switch's two on a report of one's own.
  expect(pills()).toBe(4);
  // The admin's report, whose skeleton says only that it is read-only.
  expect(pills({ footer: null, actions: null })).toBe(2);
});

test("a match that had no points loads as its one sentence, not as cards", () => {
  const cards = renderToStaticMarkup(
    React.createElement(MatchReportPending, { view: "statistics" }),
  );
  const none = renderToStaticMarkup(
    React.createElement(MatchReportPending, {
      view: "statistics",
      noPoints: true,
    }),
  );
  expect(cards).toContain("Head to head");
  expect(none).not.toContain("Head to head");
  expect(none).toContain('aria-label="Loading statistics"');
});
