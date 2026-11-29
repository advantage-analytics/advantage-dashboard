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
    scouting: boolean;
  }) => boolean | null;
};

/**
 * The analysing screen's match line (`match-line.tsx`, drawn by
 * `analysis-steps-column.tsx` from the match page's short-circuit) on
 * scouting film: both names and the score, and neither "Won" nor "Lost".
 * Film is two players from outside the team, so a result word there is said
 * of nobody's own match.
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

test("film has no result word, whoever took the sets", () => {
  for (const won of [true, false]) {
    expect(matchLineResult({ sets: STRAIGHT, won, scouting: true })).toBeNull();
  }
});

test("a played match keeps its word, and a level score still has none", () => {
  expect(matchLineResult({ sets: STRAIGHT, won: true, scouting: false })).toBe(
    true,
  );
  expect(matchLineResult({ sets: STRAIGHT, won: false, scouting: false })).toBe(
    false,
  );
  expect(
    matchLineResult({ sets: LEVEL, won: true, scouting: false }),
  ).toBeNull();
  expect(matchLineResult({ sets: [], won: true, scouting: false })).toBeNull();
});

test("the line for film reads 'A vs B · 6-4, 6-3', seat one first", () => {
  const line = (scouting: boolean) =>
    words(
      renderToStaticMarkup(
        React.createElement(MatchLine, {
          player: "Lucia Ortega",
          opponent: "Elin Lindqvist",
          sets: STRAIGHT,
          won: matchLineResult({ sets: STRAIGHT, won: true, scouting }),
        }),
      ),
    );
  expect(line(true)).toBe("Lucia Ortega vs Elin Lindqvist · 6-4, 6-3");
  expect(line(true)).not.toMatch(/Won|Lost/);
  expect(line(false)).toBe("Lucia Ortega vs Elin Lindqvist · Won 6-4, 6-3");
});

test("the match page hands the analysing screen that rule, with the match's own flag", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toMatch(
    /won: matchLineResult\(\{\s*sets: lineSets,\s*won: match\.won,\s*scouting: match\.isScouting === true,\s*\}\)/,
  );
  expect(page).not.toMatch(/won: setsYou === setsOpp \? null : match\.won/);
});
