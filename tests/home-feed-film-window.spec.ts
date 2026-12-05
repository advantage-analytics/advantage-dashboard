import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `getHomeFeed()` reads the newest 40 matches. Scouting film is listed among
 * them but counted in no figure, so a program that has just filmed 40 matches
 * must still count its own older ones. Offline.
 */

interface Row {
  id: string;
  date: string;
  scouting: boolean;
}

const rows = (prefix: string, count: number, scouting: boolean): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    // Film first, then the team's own.
    date: `2026-${scouting ? "11" : "10"}-01`,
    scouting,
  }));

function load(stored: Row[]) {
  const reads: Record<string, unknown>[] = [];
  const supabase = {
    from: () => {
      const filters: Record<string, unknown> = {};
      reads.push(filters);
      let limit = Infinity;
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "order", "is", "or"])
        chain[method] = () => chain;
      chain.eq = (column: string, value: unknown) => {
        filters[column] = value;
        return chain;
      };
      chain.limit = (n: number) => {
        limit = n;
        return chain;
      };
      chain.then = (done: (value: unknown) => unknown) =>
        Promise.resolve({
          data: stored
            .filter((row) => !("scouting" in filters) || !row.scouting)
            .slice(0, limit),
          error: null,
        }).then(done);
      return chain;
    },
  };
  const shown = (scored: Row[]) =>
    scored.map((row) => ({
      id: row.id,
      scouting: row.scouting,
      matchType: "Tournament",
      level: false,
      player1: { id: "ana" },
      score: { winner: "player1" },
      analysis: { status: "completed" },
    }));
  const mod = createLoader({
    stubs: {
      react: { cache: (fn: unknown) => fn },
      "@/lib/supabase/server": { createClient: async () => supabase },
      "@/lib/workspace/active-workspace-server": {
        getWorkspaceContext: async () => ({
          active: { id: "program", kind: "team", myPlayerId: null },
          viewer: { id: "viewer" },
        }),
      },
      "@/lib/data/matches-page-server": {
        enrichMatches: async (_client: unknown, scored: Row[]) => shown(scored),
        withRosterProfiles: async (
          _client: unknown,
          _program: string,
          enriched: unknown,
        ) => enriched,
      },
      "@/lib/data/match-verification-server": {
        loadVerificationPending: async () => null,
        withVerificationPending: async (list: unknown) => list,
      },
      "@/lib/data/matches-list-types": { transformDbMatch: () => ({}) },
      "@/lib/data/match-thumbnails-server": { signMatchThumbnails: () => ({}) },
    },
  }).load("src/lib/data/home-feed-server.ts") as {
    getHomeFeed: () => Promise<{
      latest: { id: string }[];
      matchCount: number;
      analyzed: number;
      lastFive: { played: number };
    }>;
  };
  return { ...mod, reads };
}

test("film that fills the window hides none of the team's own matches from the figures", async () => {
  const { getHomeFeed, reads } = load([
    ...rows("film", 40, true),
    ...rows("own", 7, false),
  ]);
  const feed = await getHomeFeed();
  expect(feed).toMatchObject({
    matchCount: 7,
    analyzed: 7,
    lastFive: { played: 5 },
  });
  // The list is still the newest rows, film among them.
  expect(feed.latest.map((row) => row.id)).toEqual(
    Array.from({ length: 6 }, (_, i) => `film${i}`),
  );
  expect(reads).toEqual([
    { program_id: "program" },
    { program_id: "program", scouting: false },
  ]);
});

test("a window with room, or with no film in it, is read once", async () => {
  for (const stored of [
    [...rows("film", 3, true), ...rows("own", 7, false)],
    rows("own", 50, false),
  ]) {
    const { getHomeFeed, reads } = load(stored);
    expect((await getHomeFeed()).matchCount).toBe(
      Math.min(40, stored.filter((row) => !row.scouting).length),
    );
    expect(reads).toHaveLength(1);
  }
});
