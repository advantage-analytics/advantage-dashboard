import { expect, test } from "@playwright/test";

import { isPlaylistNoteRequested } from "@/components/dashboard/matches/match-detail/film/use-playlist-note-request";

/**
 * Opening a playlist shows its note over the playlist's first point, cued and
 * paused (`film-tab.tsx`, `showFor`); the strip's "Playlist note" asks the
 * same over the playing point. Either way the note holds while that point is
 * the one under the playhead, and gives way when another plays.
 */
test.describe("the playlist note request", () => {
  const opened = { playlistId: "pl-a", pointId: "p1" };

  test("holds over the cued first point of the open playlist", () => {
    expect(isPlaylistNoteRequested(opened, "pl-a", "p1")).toBe(true);
  });

  test("gives way when another point plays", () => {
    expect(isPlaylistNoteRequested(opened, "pl-a", "p2")).toBe(false);
  });

  test("belongs to the playlist it was made for", () => {
    expect(isPlaylistNoteRequested(opened, "pl-b", "p1")).toBe(false);
    expect(isPlaylistNoteRequested(opened, null, "p1")).toBe(false);
  });

  test("an empty playlist's note shows with no point under the playhead", () => {
    const empty = { playlistId: "pl-a", pointId: null };
    expect(isPlaylistNoteRequested(empty, "pl-a", null)).toBe(true);
    expect(isPlaylistNoteRequested(null, "pl-a", null)).toBe(false);
  });
});
