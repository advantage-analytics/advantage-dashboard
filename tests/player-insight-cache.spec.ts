import { expect, test } from "@playwright/test";

import {
  isKeepableInsight,
  playerInsightCacheKey,
  type PlayerInsightCacheKey,
} from "@/lib/data/player-insight-cache";

/**
 * The season claim kept in the server process: who may read an entry back,
 * and which answers are never kept.
 */

const KEY: PlayerInsightCacheKey = {
  viewerId: "viewer-1",
  workspace: "program-1",
  subject: "player:abc",
  name: "Maya Reid",
  signature: "3:m1,m2,m3:68% first serves in",
};

test("every part of the key separates entries", () => {
  const base = playerInsightCacheKey(KEY);
  for (const change of [
    { viewerId: "viewer-2" },
    { workspace: "personal" },
    { subject: "opponent:abc" },
    { name: "Maya Reid-Vale" },
    { signature: "4:m1,m2,m3,m4:70% first serves in" },
  ] satisfies Partial<PlayerInsightCacheKey>[]) {
    expect(playerInsightCacheKey({ ...KEY, ...change })).not.toBe(base);
  }
  expect(playerInsightCacheKey({ ...KEY })).toBe(base);
});

test("a part cannot run into the next", () => {
  expect(
    playerInsightCacheKey({ ...KEY, subject: "self", name: "team" }),
  ).not.toBe(
    playerInsightCacheKey({ ...KEY, subject: 'self","team', name: "" }),
  );
});

test("the mock answer is never kept", () => {
  expect(
    isKeepableInsight({
      claim: "No LLM provider configured.",
      description: null,
    }),
  ).toBe(false);
  expect(
    isKeepableInsight({
      claim: "Serves hold under pressure.",
      description: null,
    }),
  ).toBe(true);
});
