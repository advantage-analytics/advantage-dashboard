import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { MatchLineProps } from "@/components/dashboard/matches/match-line";

import { createLoader } from "./fixtures/vm-modules";

// Loaded from the real file: Playwright's own JSX transform does not make
// React elements, so the component cannot be imported and rendered directly.
const { MatchLine, matchLineResult } = createLoader({ stubs: {} }).load(
  "src/components/dashboard/matches/match-line.tsx",
) as {
  MatchLine: React.ComponentType<MatchLineProps>;
  matchLineResult: (input: {
    sets: readonly { player1: number; player2: number }[];
    won: boolean;
  }) => boolean | null;
};

/**
 * The analysing screen's match line (`match-line.tsx`, drawn by
 * `analysis-steps-column.tsx` from the match page's short-circuit). Scouting
 * film reads like any other match, from seat one, the first name: "A vs B ·
 * Won 6-4, 6-3", as Home, the Matches table and Search say it. A level score
 * still carries no word.
 */

const STRAIGHT = [
  { player1: 6, player2: 4 },
  { player1: 6, player2: 3 },
];
const LEVEL = [
  { player1: 6, player2: 4 },
  { player1: 3, player2: 6 },
];

const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test("a decided score keeps its word, and a level score has none", () => {
  expect(matchLineResult({ sets: STRAIGHT, won: true })).toBe(true);
  expect(matchLineResult({ sets: STRAIGHT, won: false })).toBe(false);
  expect(matchLineResult({ sets: LEVEL, won: true })).toBeNull();
  expect(matchLineResult({ sets: [], won: true })).toBeNull();
});

test("the line for film reads 'A vs B · Won 6-4, 6-3', seat one first", () => {
  const line = words(
    renderToStaticMarkup(
      React.createElement(MatchLine, {
        player: "Lucia Ortega",
        opponent: "Elin Lindqvist",
        sets: STRAIGHT,
        won: matchLineResult({ sets: STRAIGHT, won: true }),
      }),
    ),
  );
  expect(line).toBe("Lucia Ortega vs Elin Lindqvist · Won 6-4, 6-3");
});

test("the match page hands the analysing screen that rule, with the match's own flag", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toMatch(
    /won: matchLineResult\(\{\s*sets: lineSets,\s*won: match\.won\s*\}\)/,
  );
  expect(page).not.toMatch(/won: setsYou === setsOpp \? null : match\.won/);
});
