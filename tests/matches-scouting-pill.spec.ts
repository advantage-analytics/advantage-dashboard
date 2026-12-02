import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The Matches page's Scouting pill (`lifecycle-chips.tsx`): a fourth view
 * beside All · New · In progress, drawn for program staff alone, the only
 * readers of scouting film. On a program with no film at all its empty body
 * is the shared "no film yet" offer (`shared/scouting-empty-body.tsx`), with
 * the Matches page's own line; a cut that finds no film names the cut.
 */

function LinkStub({
  href,
  children,
  className,
}: {
  href: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return React.createElement("a", { href, className }, children);
}

const loader = createLoader({
  stubs: { "next/link": { __esModule: true, default: LinkStub } },
});

const { LifecycleChips } = loader.load(
  "src/components/dashboard/matches/lifecycle-chips.tsx",
) as {
  LifecycleChips: React.ComponentType<{
    active: string;
    onSelect: (v: string) => void;
    showScouting?: boolean;
  }>;
};

const { ScoutingEmptyBody } = loader.load(
  "src/components/dashboard/shared/scouting-empty-body.tsx",
) as { ScoutingEmptyBody: React.ComponentType<{ description?: string }> };

const labels = (html: string) =>
  [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

test("staff get a Scouting pill after In progress; everyone else does not", () => {
  const draw = (showScouting?: boolean) =>
    renderToStaticMarkup(
      React.createElement(LifecycleChips, {
        active: "all",
        onSelect: () => {},
        showScouting,
      }),
    );
  expect(labels(draw(true))).toEqual(["All", "New", "In progress", "Scouting"]);
  expect(labels(draw(false))).toEqual(["All", "New", "In progress"]);
  expect(labels(draw())).toEqual(["All", "New", "In progress"]);
});

test("the no-film body offers the upload, with the page's own line", () => {
  const line = "The film lands here.";
  const html = renderToStaticMarkup(
    React.createElement(ScoutingEmptyBody, { description: line }),
  );
  expect(html).toContain("No scouting film yet");
  expect(html).toContain(line);
  expect(html).toContain("Upload scouting film");
  expect(html).toContain("/dashboard/matches/new?subject=scouting");

  // Opponents keeps its own line by default.
  expect(
    renderToStaticMarkup(React.createElement(ScoutingEmptyBody)),
  ).toContain("both show up here with their stats");
});

test("the page gates the pill on program staff and filters it to film", () => {
  const page = readFileSync(
    "src/components/dashboard/matches/matches-page-content.tsx",
    "utf8",
  );
  expect(page).toContain("const canScout = isProgramStaff(active);");
  expect(page).toContain("showScouting={canScout}");
  // A shared ?lifecycle=scouting link opened by a player falls back to All.
  expect(page).toContain('if (v === "scouting") return canScout ? v : "all";');
  expect(page).toMatch(
    /lifecycle === "scouting"\) \{\s*result = result\.filter\(\(m\) => isScoutingMatch\(m\)\);/,
  );
  // No film at all: the offer, not an empty cut.
  expect(page).toMatch(
    /lifecycle === "scouting" && !matches\.some\(isScoutingMatch\) \? \(\s*<ScoutingEmptyBody description=\{MATCHES_SCOUTING_LINE\} \/>/,
  );
});
