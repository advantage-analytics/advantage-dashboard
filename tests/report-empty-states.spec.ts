import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { MatchPoint } from "@/lib/data/match-points-server";
import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * The match report's empty states, offline: each view (or card) is loaded
 * through `fixtures/vm-modules` with its providers stubbed and every other
 * import replaced by a marker. What is checked is the DS rule — an honest
 * zero in the region's own anatomy with `—` where a value goes, one
 * region-level statement when the whole view is empty, never a skeleton and
 * never sample data — and the two gates that decide which one draws.
 */

function point(overrides: Partial<MatchPoint> = {}): MatchPoint {
  return {
    id: "p1",
    pointNumber: 1,
    setNumber: 1,
    gameNumber: 1,
    setScore: "0-0",
    gameScore: "0-0",
    pointScore: "0-0",
    resultType: "",
    eventType: "",
    description: "",
    player: "player1",
    wonByPlayer1: true,
    serverIsPlayer1: true,
    isBreakPoint: false,
    isSetPoint: false,
    isMatchPoint: false,
    rallyLength: 0,
    duration: null,
    videoTime: null,
    saved: false,
    savedBy: [],
    ...overrides,
  };
}

const sides = {
  you: { isPlayer1: true, name: "Alex Rivera" },
  opp: { isPlayer1: false, name: "Sam Okafor" },
  sets: [],
};

/** The real primitives a card empty is built from; everything else is a marker. */
const REAL = new Set([
  "@/components/ui/empty-mark",
  "@/components/ui/notice-slot",
  "@/lib/data/match-verification",
  "@/lib/utils",
  "@/components/dashboard/matches/match-detail/report-view",
  // T18: the fold-unreconciled clause is only checkable against the real
  // component's copy, not a marker's `data-component` span.
  "@/components/dashboard/matches/match-detail/unpublished-stats-notice",
  "@/components/dashboard/matches/new-match-wizard/styles",
  // The cards bucket rally lengths through the filter model's bands (one
  // source for the card, the head-to-head tally and the Rally length pills);
  // it is pure — no React, no next/navigation — so it loads for real.
  "@/components/dashboard/matches/match-detail/match-filters/model",
  // The Shots tab's points, with a derived match's aces named — pure over
  // the stubbed `useMatchData`, so it loads for real.
  "@/components/dashboard/matches/match-detail/shots/use-viz-points",
  // The Net game card's classifiers and its hatch fill: pure, loaded for real.
  "@/components/dashboard/matches/match-detail/match-filters/net-game",
  "@/components/dashboard/matches/match-detail/chart-fills",
  // The head-to-head rows and the Point endings tally — the cards' own
  // calculators, pure so the player profile's season fold can run them on
  // the server; a marker here would hand the cards `NaN` totals.
  "@/components/dashboard/matches/match-detail/head-to-head-rows",
  "@/components/dashboard/matches/match-detail/point-endings-tally",
  // The How points ended card's drawing (T5): the body the report's card
  // and the player profile's season card share. Loaded for real so the
  // card's own anatomy — names, dashes, sentence — is what is checked.
  "@/components/dashboard/matches/match-detail/point-endings-body",
  // The momentum plot's frame, shared by the report's and the season's
  // tracker: pure constants and path builders.
  "@/components/dashboard/matches/match-detail/momentum-plot",
  // The Rally length and Net game cards' drawings (T6), shared with the
  // player profile's season cards, and the Rally length tally (pure, run by
  // the season fold too): loaded for real so the cards' own anatomy is what
  // is checked.
  "@/components/dashboard/matches/match-detail/rally-length-bands",
  "@/components/dashboard/matches/match-detail/rally-length-body",
  "@/components/dashboard/matches/match-detail/net-game-body",
]);

function render(
  file: string,
  exportName: string,
  points: MatchPoint[],
  stubs: Record<string, unknown> = {},
  props: Record<string, unknown> = {},
) {
  const real = createLoader();
  const loader = createLoader({
    markUnknown: true,
    stubs: new Proxy(
      {
        // The Statistics cards read the report for `hasPlayableVideo`; a
        // test that cares passes its own, which replaces this one.
        "@/components/dashboard/matches/match-detail/match-report-context": {
          useMatchReport: () => ({
            meta: { hasPlayableVideo: false },
            actions: {},
          }),
        },
        // The filter context, as the provider builds it with no filters: the
        // cards read only `errorSplitJudged` (and `youIsPlayer1`) off it.
        "@/components/dashboard/matches/match-detail/match-filters/provider": {
          useMatchFilters: () => ({
            context: {
              youIsPlayer1: true,
              hands: { player1: null, player2: null },
              errorSplitJudged: false,
            },
          }),
        },
        ...stubs,
        "@/components/dashboard/matches/match-data-provider": {
          useMatchData: () => ({ points, match: {}, statsResult: null }),
        },
        "@/components/dashboard/matches/match-detail/use-match-sides": {
          useMatchSides: () => sides,
        },
        "@/lib/data/match-utils": {
          surnameLabels: (a: string, b: string) => [a, b],
        },
        "framer-motion": {
          useReducedMotion: () => true,
          motion: new Proxy({}, { get: (_, tag) => String(tag) }),
          AnimatePresence: ({ children }: { children: React.ReactNode }) =>
            children,
        },
      } as Record<string, unknown>,
      {
        has: (target, id) =>
          id in target ||
          REAL.has(String(id)) ||
          // Every other `@/` or relative import is a marker, never a file.
          String(id).startsWith("@/") ||
          String(id).startsWith("."),
        get: (target, id) => {
          if (id in target) return target[id as string];
          if (REAL.has(String(id)))
            return real.load(
              `src/${String(id).slice(2)}.tsx`.replace(
                /\.tsx$/,
                existsTsx(String(id)) ? ".tsx" : ".ts",
              ),
            );
          return new Proxy({}, { get: (_, name) => marker(String(name)) });
        },
      },
    ),
  });
  const exports = loader.load(file) as Record<
    string,
    React.ComponentType<Record<string, unknown>>
  >;
  return renderToStaticMarkup(React.createElement(exports[exportName], props));
}

import { existsSync } from "node:fs";
import { resolve } from "node:path";
function existsTsx(id: string) {
  return existsSync(resolve(process.cwd(), "src", `${id.slice(2)}.tsx`));
}

const DETAIL = "src/components/dashboard/matches/match-detail/";

test.describe("StatisticsView", () => {
  const file = DETAIL + "statistics-view.tsx";
  const report = (statsPublished: boolean) => ({
    useMatchReport: () => ({ meta: { statsPublished, isDerived: false } }),
  });
  const stubs = (statsPublished: boolean) => ({
    "@/components/dashboard/matches/match-detail/match-report-context":
      report(statsPublished),
    "@/components/dashboard/matches/match-detail/match-report": {
      MatchReport: { Insight: marker("Insight") },
    },
    "@/components/dashboard/matches/match-detail/check-first-notice": {
      useCheckFirstCount: () => null,
    },
    // The view's lob-keys fetch wraps the widgets row: a pass-through here,
    // so the markers inside it still render.
    "@/components/dashboard/matches/match-detail/statistics-lob-keys": {
      StatisticsLobKeysProvider: ({
        children,
      }: {
        children: React.ReactNode;
      }) => children,
    },
  });

  test("no points: one region-level empty, no notice, no cards, no insight", () => {
    const html = render(file, "StatisticsView", [], stubs(false));
    expect(html).toContain('data-component="StatisticsEmpty"');
    expect(html).not.toContain('data-component="UnpublishedStatsNotice"');
    expect(html).not.toContain('data-component="HeadToHeadCard"');
    expect(html).not.toContain('data-component="RallyLengthCard"');
    // A view with nothing says so once — the insight card's own empty would
    // be a second statement of the same absence.
    expect(html).not.toContain('data-component="Insight"');
  });

  test("points: the insight card is offered (it draws its own empty without a summary)", () => {
    const html = render(file, "StatisticsView", [point()], stubs(true));
    expect(html).toContain('data-component="Insight"');
  });

  test("points without published stats: the notice and the chart column, full width", () => {
    const html = render(file, "StatisticsView", [point()], stubs(false));
    expect(html).not.toContain('data-component="StatisticsEmpty"');
    // The notice is the real component (T18), not a marker: its own anatomy
    // is what proves it rendered.
    expect(html).toContain('aria-label="Statistics not published"');
    expect(html).toContain(
      "Every point below has been checked against the final score you",
    );
    expect(html).toContain('data-component="RallyLengthCard"');
    expect(html).not.toContain('data-component="HeadToHeadCard"');
  });

  test("fold unreconciled: the caveat strip renders, and the notice drops its accuracy clause", () => {
    const html = render(file, "StatisticsView", [point()], {
      ...stubs(false),
      "@/components/dashboard/matches/match-detail/match-report-context": {
        useMatchReport: () => ({
          meta: {
            statsPublished: false,
            isDerived: false,
            foldUnreconciled: true,
          },
        }),
      },
    });
    expect(html).toContain(
      "Some points may sit in the wrong game. The score shown is the one you entered.",
    );
    expect(html).toContain('aria-label="Statistics not published"');
    expect(html).not.toContain(
      "Every point below has been checked against the final score you",
    );
  });

  test("fold reconciled (the default): no caveat strip, and the notice keeps its accuracy clause", () => {
    const html = render(file, "StatisticsView", [point()], stubs(false));
    expect(html).not.toContain("Some points may sit in the wrong game");
    expect(html).toContain(
      "Every point below has been checked against the final score you",
    );
  });

  test("points with published stats: the full widgets row", () => {
    const html = render(file, "StatisticsView", [point()], stubs(true));
    expect(html).toContain('data-component="HeadToHeadCard"');
    expect(html).toContain('data-component="PointEndingsCard"');
    expect(html).toContain('data-component="NetGameCard"');
    expect(html).not.toContain('data-component="StatisticsEmpty"');
  });
});

test.describe("StatisticsView — stats_unavailable", () => {
  const file = DETAIL + "statistics-view.tsx";
  const copy = createLoader().load(
    "src/components/dashboard/matches/analysis-failure-copy.ts",
  ) as typeof import("../src/components/dashboard/matches/analysis-failure-copy");
  const stubs = {
    "@/components/dashboard/matches/match-detail/match-report-context": {
      useMatchReport: () => ({
        meta: {
          statsPublished: false,
          statsUnavailable: true,
          isDerived: true,
        },
      }),
    },
    "@/components/dashboard/matches/match-detail/match-report": {
      MatchReport: { Insight: marker("Insight") },
    },
    // The real copy, so the note is checked against the strings the progress
    // card and drawer use rather than a restatement of them.
    "@/components/dashboard/matches/analysis-failure-copy": copy,
  };
  const SECTIONS = [
    "Insight",
    "StatisticsEmpty",
    "UnpublishedStatsNotice",
    "HeadToHeadCard",
    "PerformanceTrackerChart",
    "RallyLengthCard",
    "PointEndingsCard",
  ];

  for (const [label, pts] of [
    ["no points", [] as MatchPoint[]],
    ["with points", [point()]],
  ] as const) {
    test(`${label}: the note in the notice slot, and no stat section`, () => {
      const html = render(file, "StatisticsView", [...pts], stubs);
      expect(html).toContain('data-testid="stats-unavailable-notice"');
      expect(html).toContain(
        "Analyzed, but the score couldn&#x27;t be read cleanly",
      );
      expect(html).toContain("so no statistics were saved for this match.");
      expect(html).toContain(
        copy.byClass.stats_unavailable.title.replace(/'/g, "&#x27;"),
      );
      for (const name of SECTIONS) {
        expect(html).not.toContain(`data-component="${name}"`);
      }
    });
  }
});

test.describe("MatchReportInsight", () => {
  const file = DETAIL + "report-insight-card.tsx";
  /** `next/link` as an anchor that keeps its href, so the link can be read. */
  function LinkStub(props: { href: string; children?: React.ReactNode }) {
    return React.createElement(
      "a",
      { "data-component": "Link", href: props.href },
      props.children,
    );
  }
  const stubs = (
    summary: string | null,
    askHref: (question?: string) => string | null = () => null,
  ) => ({
    "next/image": { __esModule: true, default: () => null },
    "next/link": { __esModule: true, default: LinkStub },
    "@/components/dashboard/matches/match-detail/match-report-context": {
      useMatchReport: () => ({
        state: { insight: "expanded" },
        actions: {},
        meta: { summary },
      }),
    },
    // The real foot: it prints the engine credit the empty card is read for.
    "@/components/dashboard/matches/match-detail/insight-mark": createLoader({
      stubs: { "next/image": { __esModule: true, default: () => null } },
    }).load(DETAIL + "insight-mark.tsx"),
    "@/components/dashboard/matches/match-detail/insight-text": {
      splitInsight: (text: string) => ({ claim: text, evidence: null }),
      whyThisQuestion: (claim: string) => `Q:${claim}`,
    },
    "@/components/dashboard/matches/match-detail/use-match-ask-href": {
      useMatchAskHref: askHref,
    },
  });

  test("no summary: the card's anatomy says what is missing — no toggle, no link, no figure", () => {
    const html = render(file, "MatchReportInsight", [], stubs(null));
    expect(html).toContain('data-testid="insight-empty"');
    expect(html).toContain('role="status"');
    expect(html).toContain("No Advantage Intelligence summary for this match.");
    expect(html).toContain("Advantage Intelligence</span>");
    expect(html).not.toContain("<button");
    expect(html).not.toContain('data-component="Link"');
    expect(html).not.toMatch(/\d+%/);
    expect(html).not.toContain("animate-pulse");
  });

  test("a summary draws the real card", () => {
    const html = render(
      file,
      "MatchReportInsight",
      [],
      stubs("You won the net."),
    );
    expect(html).not.toContain('data-testid="insight-empty"');
    expect(html).toContain("You won the net.");
  });

  test('"Why this" asks about the claim, with the match tagged', () => {
    const asked: (string | undefined)[] = [];
    const html = render(
      file,
      "MatchReportInsight",
      [],
      stubs("You won the net.", (question) => {
        asked.push(question);
        return "/dashboard/ask?match=m1&q=x";
      }),
    );
    expect(asked).toContain("Q:You won the net.");
    expect(html).toContain('href="/dashboard/ask?match=m1&amp;q=x"');
    expect(html).toContain("Why this");
  });

  test('no way into Ask (read-only, other workspace): no "Why this"', () => {
    const html = render(
      file,
      "MatchReportInsight",
      [],
      stubs("You won the net."),
    );
    expect(html).toContain("You won the net.");
    expect(html).not.toContain("Why this");
    expect(html).not.toContain('data-component="Link"');
  });
});

test.describe("card anatomy empties (points exist, the measure does not)", () => {
  test("rally length: eyebrow, three band labels with a dash, one sentence", () => {
    const html = render(DETAIL + "rally-length-card.tsx", "RallyLengthCard", [
      point({ rallyLength: 0 }),
    ]);
    expect(html).toContain('data-testid="rally-length-empty"');
    expect(html).toContain("Rally length");
    for (const band of ["Short", "Medium", "Long"])
      expect(html).toContain(band);
    expect(html).toContain("shots average");
    expect(html).toContain("No rally lengths were recorded");
    // Dashes, never zeros: four marks (average + three bands).
    expect(html.match(/>—</g)?.length).toBe(4);
    expect(html).not.toContain(">0<");
    expect(html).not.toContain("animate-pulse");
  });

  test("rally length: with a banded point the real card draws", () => {
    const html = render(DETAIL + "rally-length-card.tsx", "RallyLengthCard", [
      point({ rallyLength: 3 }),
    ]);
    expect(html).not.toContain('data-testid="rally-length-empty"');
    expect(html).toContain("Width is how often");
  });

  test("how points ended: both names, a dash per total, one sentence", () => {
    const html = render(
      DETAIL + "point-endings-card.tsx",
      "PointEndingsCard",
      [point({ resultType: "" })],
      {},
      { isDerived: false },
    );
    expect(html).toContain('data-testid="point-endings-empty"');
    expect(html).toContain("Alex Rivera");
    expect(html).toContain("Sam Okafor");
    expect(html.match(/>—</g)?.length).toBe(2);
    expect(html).toContain("No point on this match records how it ended.");
  });

  test("how points ended: a winner draws the real card", () => {
    const html = render(
      DETAIL + "point-endings-card.tsx",
      "PointEndingsCard",
      [point({ resultType: "Forehand Winner", player: "player1" })],
      {},
      { isDerived: false },
    );
    expect(html).not.toContain('data-testid="point-endings-empty"');
  });

  test("net game: nobody at the net — both names, a dash per total, one sentence", () => {
    const html = render(
      DETAIL + "net-game-card.tsx",
      "NetGameCard",
      [point()],
      {
        "@/components/dashboard/matches/match-detail/statistics-lob-keys": {
          useStatisticsLobKeys: () => null,
        },
      },
    );
    expect(html).toContain('data-testid="net-game-empty"');
    expect(html).toContain("Net game");
    expect(html).toContain("Alex Rivera");
    expect(html).toContain("Sam Okafor");
    expect(html.match(/>—</g)?.length).toBe(2);
    expect(html).toContain("Neither player came to the net in this match.");
    // No ball-paths file: Lobbed is left out of the legend.
    expect(html).not.toContain("Lobbed");
    expect(html).not.toContain("animate-pulse");
  });

  test("net game: a volley draws the real card", () => {
    const html = render(
      DETAIL + "net-game-card.tsx",
      "NetGameCard",
      [
        point({
          resultType: "Volley Winner",
          player: "player1",
          shots: [
            {
              id: "v",
              shotNumber: 3,
              isPlayer1: true,
              shotType: "Volley",
              spinType: null,
              zone: null,
              result: "In",
              videoTime: 1,
              bounceVideoTime: null,
              contactX: 0,
              contactY: 9,
              landingX: 0,
              landingY: 20,
            },
          ],
        }),
      ],
      {
        "@/components/dashboard/matches/match-detail/statistics-lob-keys": {
          useStatisticsLobKeys: () => null,
        },
      },
    );
    expect(html).not.toContain('data-testid="net-game-empty"');
    expect(html).toContain('data-testid="net-game-card"');
    // The fixture's server is player 1, whose first shot after the serve
    // is the volley.
    expect(html).toContain("Came in by · Serve and volley 1");
  });

  test("net game: no points at all draws nothing", () => {
    const html = render(DETAIL + "net-game-card.tsx", "NetGameCard", [], {
      "@/components/dashboard/matches/match-detail/statistics-lob-keys": {
        useStatisticsLobKeys: () => null,
      },
    });
    expect(html).toBe("");
  });

  test("performance tracker: one point is the midline and a sentence, not a flat trend", () => {
    const html = render(
      DETAIL + "performance-tracker-chart.tsx",
      "PerformanceTrackerChart",
      [point()],
    );
    expect(html).toContain('data-testid="performance-tracker-empty"');
    expect(html).toContain("Performance tracker");
    expect(html).toContain(
      "Momentum is drawn once at least two points are tagged.",
    );
    expect(html).not.toContain("above</span>");
  });
});

const passthrough = ({ children }: { children: React.ReactNode }) => children;

test.describe("ShotsTab", () => {
  const file = DETAIL + "shots/shots-tab.tsx";
  const stubs = (cut: string | null, mounted = false) => ({
    // The lightbox is `next/dynamic`-loaded; the stub stands in for it.
    "next/dynamic": {
      __esModule: true,
      default: () => marker("VizLightbox"),
    },
    "@/lib/ui/use-mounted": { useMounted: () => mounted },
    "@/components/dashboard/matches/match-detail/match-report-context": {
      useMatchReport: () => ({
        meta: {
          savedViews: [],
          workspaceRole: "owner",
          workspaceKind: "personal",
          workspaceName: "",
        },
        actions: { watchPoint: () => {} },
      }),
    },
    "@/components/dashboard/matches/match-detail/shots/viz-state-context": {
      useVizState: () => ({
        state: {
          cut,
          draft: false,
          viewId: null,
          filters: { player: "you" },
        },
      }),
      VizStateProvider: passthrough,
    },
    "@/components/dashboard/matches/match-detail/shots/viz-bands-context": {
      VizBandsProvider: passthrough,
    },
    // The tab's lob-keys read wraps the body: a pass-through here.
    "@/components/dashboard/matches/match-detail/shots/viz-lob-keys": {
      VizLobKeysProvider: passthrough,
    },
  });

  test("no points with a ?cut= link: the view-level empty, never an empty court", () => {
    const html = render(file, "ShotsTab", [], stubs("serve"));
    expect(html).toContain('data-component="VizEmpty"');
    expect(html).not.toContain('data-component="VizLightbox"');
    expect(html).not.toContain('data-component="VizWall"');
  });

  test("no points on the wall: the same empty", () => {
    const html = render(file, "ShotsTab", [], stubs(null));
    expect(html).toContain('data-component="VizEmpty"');
  });

  test("with points the wall draws, and a ?cut= opens the lightbox over it once mounted", () => {
    expect(render(file, "ShotsTab", [point()], stubs(null))).toContain(
      'data-component="VizWall"',
    );
    // Never in the server HTML: the lightbox is a client-only portal.
    const server = render(file, "ShotsTab", [point()], stubs("serve"));
    expect(server).toContain('data-component="VizWall"');
    expect(server).not.toContain('data-component="VizLightbox"');
    const client = render(file, "ShotsTab", [point()], stubs("serve", true));
    expect(client).toContain('data-component="VizWall"');
    expect(client).toContain('data-component="VizLightbox"');
  });
});
