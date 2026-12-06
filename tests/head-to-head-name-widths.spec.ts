import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The head to head's two column widths. On the match report and the season
 * card both columns take the longer surname's width (`shared`, the default),
 * exactly as before. The shared report's phone page asks for `own`: each
 * column as wide as its own surname, and long statistic labels on a second
 * line instead of an ellipsis, so "Second serve points won" never reads as
 * "Second serve points w…" on a 360px phone.
 */

const TABLE =
  "src/components/dashboard/matches/match-detail/head-to-head-table.tsx";

const passThrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

type TableModule = {
  HeadToHeadTable: React.ComponentType<Record<string, unknown>>;
  columnWidth: (you: string, opp: string) => number;
  nameColumnWidth: (name: string) => number;
};

function load(): TableModule {
  return createLoader({
    stubs: {
      "@/components/ui/tooltip": {
        Tooltip: passThrough,
        TooltipTrigger: passThrough,
        TooltipContent: passThrough,
      },
    },
  }).load(TABLE) as TableModule;
}

const GROUPS = [
  {
    title: "Serve",
    rows: [
      {
        label: "Second serve points won",
        you: { display: "73%" },
        opp: { display: "46%" },
        leader: "you",
      },
    ],
  },
];

function render(nameWidths?: "shared" | "own"): string {
  const { HeadToHeadTable } = load();
  return renderToStaticMarkup(
    React.createElement(HeadToHeadTable, {
      groups: GROUPS,
      youName: "Exsted",
      oppName: "Mosejczuk",
      caption: "Whole match",
      nameWidths,
    }),
  );
}

test.describe("Head to head column widths", () => {
  test("a shared column is still the longer surname's width", () => {
    const { columnWidth, nameColumnWidth } = load();
    // The formula the table always used: 8.2px a character, the marker and
    // the gutter, 64px at the least and 140px at the most.
    const before = (a: string, b: string) =>
      Math.min(
        140,
        Math.max(64, Math.ceil(Math.max(a.length, b.length) * 8.2) + 24),
      );
    for (const [a, b] of [
      ["Lee", "Vargas"],
      ["Exsted", "Mosejczuk"],
      ["O'Connell-DeCerchio", "Ng"],
    ]) {
      expect(columnWidth(a, b)).toBe(before(a, b));
    }
    expect(nameColumnWidth("Exsted")).toBe(74);
    expect(nameColumnWidth("Mosejczuk")).toBe(98);
  });

  test("shared, the default, sets one width and leaves labels on one line", () => {
    const html = render();
    expect(html).toContain("--h2h-col:98px");
    expect(html).not.toContain("--h2h-you:");
    expect(html).not.toContain("whitespace-normal");
  });

  test("own sizes each column to its surname and lets labels wrap", () => {
    const html = render("own");
    expect(html).toContain("--h2h-you:74px");
    expect(html).toContain("--h2h-opp:98px");
    expect(html).toContain("whitespace-normal");
    expect(html).toContain(">Second serve points won</span>");
  });
});
