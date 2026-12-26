import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FILM_TAB = resolve(
  "src/components/dashboard/matches/match-detail/film/film-tab.tsx",
);

// The idle warm-up of the fullscreen room is an optimisation: when its chunk
// fetch fails (a mail scanner's sandbox, a flaky network, a retired deploy) the
// rejection must be handled, or PostHog reports it as an unhandled
// ChunkLoadError (issue 01a1cc8b).
test("the fullscreen warm-up handles its own chunk-load failure", () => {
  const source = readFileSync(FILM_TAB, "utf8");
  expect(source).not.toMatch(/void\s+loadFilmFullscreen\(\)/);
  expect(source).toMatch(/loadFilmFullscreen\(\)\s*\.catch\(/);
});

// Check match is most of the film room's code and only a match's checker
// uses it. The film tab and the fullscreen room are downloaded by every
// viewer (the public share page included), so neither may import the
// cleaning model or its parts: `clean/film-tab-clean.tsx` loads them for a
// checker and hands them down as props (`clean/clean-kit.ts`).
const LIGHT_CLEAN_MODULES = [
  "clean-request-context",
  "clean-kit",
  "clean-store",
  // One small gate, asked before the checker's chunk is.
  "left-save",
  "not-a-point",
  "film-tab-clean",
];

for (const file of ["film-tab.tsx", "film-fullscreen.tsx"]) {
  test(`${file} imports no Check match code a non-checker would download`, () => {
    const source = readFileSync(
      resolve("src/components/dashboard/matches/match-detail/film", file),
      "utf8",
    );
    const heavy = [
      ...source.matchAll(/^import (type )?[^;]*?from "\.\/clean\/([^"]+)";/gm),
    ]
      .filter(([, typeOnly]) => !typeOnly)
      .map(([, , name]) => name)
      .filter((name) => !LIGHT_CLEAN_MODULES.includes(name));
    expect(heavy).toEqual([]);
  });
}

test("the checker's wrapper is the film tab's only way into Check match, and it is loaded on demand", () => {
  const source = readFileSync(FILM_TAB, "utf8");
  expect(source).toMatch(/import\("\.\/clean\/film-tab-clean"\)/);
  expect(source).not.toMatch(/from "\.\/clean\/film-tab-clean"/);
});
