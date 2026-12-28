import { expect, test } from "@playwright/test";

import {
  isCoverRequested,
  isCoverUp,
} from "@/components/dashboard/matches/match-detail/film/use-cover-request";

/**
 * Opening a playlist shows its cover over the playlist's first point, cued and
 * paused (`film-tab.tsx`, `showFor`). It holds while that point is the one
 * under the playhead, and gives way when another plays.
 */
test.describe("the cover request", () => {
  const opened = { playlistId: "pl-a", pointId: "p1" };

  test("holds over the cued first point of the open playlist", () => {
    expect(isCoverRequested(opened, "pl-a", "p1")).toBe(true);
  });

  test("gives way when another point plays", () => {
    expect(isCoverRequested(opened, "pl-a", "p2")).toBe(false);
  });

  test("belongs to the playlist it was made for", () => {
    expect(isCoverRequested(opened, "pl-b", "p1")).toBe(false);
    expect(isCoverRequested(opened, null, "p1")).toBe(false);
  });

  test("an empty playlist's note shows with no point under the playhead", () => {
    const empty = { playlistId: "pl-a", pointId: null };
    expect(isCoverRequested(empty, "pl-a", null)).toBe(true);
    expect(isCoverRequested(null, "pl-a", null)).toBe(false);
  });
});

test("a cover before any point: a playlist's always, All points' by its visit", () => {
  const up = (
    openPlaylistId: string | null,
    activePointId: string | null,
    allPoints: "none" | "asked" | "open",
    request: Parameters<typeof isCoverUp>[0]["request"] = null,
  ) => isCoverUp({ request, openPlaylistId, activePointId, allPoints });
  expect(up("pl-a", null, "none")).toBe(true);
  expect(up("pl-a", "p1", "open")).toBe(false);
  expect(up(null, null, "open")).toBe(true);
  expect(up(null, "p1", "open")).toBe(false);
  // On its way to a point: only the rail's row brings it up.
  expect(up(null, null, "asked")).toBe(false);
  const pressed = { playlistId: null, pointId: "p1" };
  expect(up(null, "p1", "asked", pressed)).toBe(true);
  expect(up(null, "p2", "asked", pressed)).toBe(false);
  expect(up(null, "p1", "none", pressed)).toBe(false);
});
