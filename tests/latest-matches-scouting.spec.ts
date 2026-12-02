import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { DisplayMatch } from "@/lib/data/matches-list-types";

import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * Home's "Latest matches" list on a scouting row (`home-feed/latest-matches.tsx`),
 * rendered offline from the real file.
 *
 * Scouting film is two players who are both somebody else's: neither name is
 * bold, but the verb and the result mark read from seat one, like any other
 * row ("A lost to B" beside a loss). A level score still reads "A vs B". An
 * ordinary row beside it is unchanged.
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
  stubs: {
    "next/link": { __esModule: true, default: LinkStub },
    "next/image": marker("Image"),
    "./home-shape-memory": { RememberHomeRows: () => null },
    "./match-frame": { MatchFrame: () => null },
    "./match-status": { MatchStatus: () => null },
  },
});

const { LatestMatches } = loader.load(
  "src/components/dashboard/home-feed/latest-matches.tsx",
) as { LatestMatches: React.ComponentType<Record<string, unknown>> };

function displayMatch(extra: Partial<DisplayMatch> = {}): DisplayMatch {
  return {
    id: "m-1",
    tournamentName: "Fall Invitational",
    date: "2026-11-20T00:00:00+00:00",
    matchType: "Tournament",
    verificationPending: false,
    player1: { name: "Ana Ace" },
    player2: { name: "Riley Park" },
    score: {
      sets: [
        { player1: 6, player2: 4 },
        { player1: 6, player2: 3 },
      ],
      winner: "player1",
    },
    ...extra,
  } as DisplayMatch;
}

const FILM = displayMatch({
  id: "film-1",
  scouting: true,
  player1: { name: "Lucia Ortega" },
  player2: { name: "Elin Lindqvist" },
});

const draw = (
  matches: DisplayMatch[],
  scope: "team" | "personal" = "team",
  empty?: { title: string; body: string },
) =>
  renderToStaticMarkup(
    React.createElement(LatestMatches, { matches, scope, empty }),
  );

/** The visible words of one row, tags out and whitespace collapsed. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test("a scouting row reads from seat one, with no name in bold", () => {
  const won = draw([FILM]);
  expect(words(won)).toContain("Lucia Ortega Scouting def. Elin Lindqvist");
  expect(won).toMatch(/lucide-circle-check/);
  expect(words(won)).toContain("Won");
  expect(won).not.toContain("Scouting, no result");
  // Neither name is the row's own: no bold seat one.
  expect(won).not.toContain("<b");
  // The Matches table's binoculars, so the ✓ is not read as the team's win.
  expect(won).toContain("data-scouting-mark");
  expect(won).toMatch(/lucide-binoculars/);
  // The score is still there, seat one first.
  expect(words(won)).toContain("6-4");

  const lost = draw([
    {
      ...FILM,
      score: {
        sets: [
          { player1: 2, player2: 6 },
          { player1: 4, player2: 6 },
        ],
        winner: "player2",
      },
    } as DisplayMatch,
  ]);
  expect(words(lost)).toContain("Lucia Ortega Scouting lost to Elin Lindqvist");
  expect(lost).toMatch(/lucide-circle-x/);
  expect(words(lost)).toContain("Lost");
});

test("a level scouting score still reads 'A vs B' with the no-result mark", () => {
  const html = draw([{ ...FILM, level: true } as DisplayMatch]);
  expect(words(html)).toContain("Lucia Ortega Scouting vs Elin Lindqvist");
  expect(html).not.toMatch(/lucide-circle-(check|x)/);
});

test("a scouting row names both players on a personal list too", () => {
  expect(words(draw([FILM], "personal"))).toContain(
    "Lucia Ortega Scouting def. Elin Lindqvist",
  );
});

test("an ordinary row is what it was: the verb, the bold player, the mark", () => {
  const won = draw([displayMatch()]);
  expect(words(won)).toContain("Ana Ace def. Riley Park");
  expect(won).toContain('<b class="font-medium">Ana Ace </b>');
  expect(won).toMatch(/lucide-circle-check/);
  expect(words(won)).toContain("Won");
  expect(won).not.toContain("Scouting");
  expect(won).not.toContain("data-scouting-mark");

  const lost = draw([
    displayMatch({
      score: { sets: [{ player1: 2, player2: 6 }], winner: "player2" },
    } as Partial<DisplayMatch>),
  ]);
  expect(words(lost)).toContain("Ana Ace lost to Riley Park");
  expect(words(lost)).toContain("Lost");
});

test("a team whose only matches are film still lists them, with no empty band", () => {
  const empty = {
    title: "Add the team’s first match",
    body: "Upload a video.",
  };
  const html = draw([FILM], "team", empty);
  expect(html).toContain('href="/dashboard/matches/film-1"');
  expect(html).not.toContain(empty.title);
  // And with nothing at all, the band is what says so.
  expect(draw([], "team", empty)).toContain(empty.title);
});
