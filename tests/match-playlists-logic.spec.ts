import { expect, test } from "@playwright/test";
import {
  PLAYLIST_NAME_MAX_LENGTH,
  PLAYLIST_NOTE_MAX_LENGTH,
  newPointCount,
  normalizePlaylistName,
  normalizePlaylistNote,
  playlistNameFromFilter,
  toPlaylist,
} from "@/lib/data/match-playlists-logic";

// The client's rules for match playlists. They mirror the CHECKs in
// `20261215120000_match_playlists.sql`, so a normalized value is never one
// the table refuses. No network, no database.

test("a name is trimmed with inner spaces collapsed, 1–60 characters", () => {
  expect(normalizePlaylistName("  Second   serves  ")).toBe("Second serves");
  expect(normalizePlaylistName("")).toBeNull();
  expect(normalizePlaylistName("  \n\t ")).toBeNull();
  expect(normalizePlaylistName("x")).toBe("x");
  expect(
    normalizePlaylistName("x".repeat(PLAYLIST_NAME_MAX_LENGTH)),
  ).toHaveLength(PLAYLIST_NAME_MAX_LENGTH);
  expect(
    normalizePlaylistName(` ${"x".repeat(PLAYLIST_NAME_MAX_LENGTH)} `),
  ).toHaveLength(PLAYLIST_NAME_MAX_LENGTH);
  expect(
    normalizePlaylistName("x".repeat(PLAYLIST_NAME_MAX_LENGTH + 1)),
  ).toBeNull();
});

test("a note is trimmed, empty clears it, and over 600 is refused", () => {
  expect(normalizePlaylistNote("  watch the toss  ")).toEqual({
    ok: true,
    note: "watch the toss",
  });
  expect(normalizePlaylistNote("   ")).toEqual({ ok: true, note: null });
  expect(normalizePlaylistNote("")).toEqual({ ok: true, note: null });
  expect(
    normalizePlaylistNote(` ${"x".repeat(PLAYLIST_NOTE_MAX_LENGTH)} `),
  ).toEqual({ ok: true, note: "x".repeat(PLAYLIST_NOTE_MAX_LENGTH) });
  expect(
    normalizePlaylistNote("x".repeat(PLAYLIST_NOTE_MAX_LENGTH + 1)),
  ).toEqual({ ok: false });
});

test("the new-points count leaves out points the playlist already holds", () => {
  // Some new.
  expect(newPointCount(["a", "b", "c", "d"], ["b", "d", "z"])).toBe(2);
  // None new.
  expect(newPointCount(["a", "b"], new Set(["a", "b", "c"]))).toBe(0);
  // All new, and a point listed twice counts once.
  expect(newPointCount(["a", "a", "b"], [])).toBe(2);
  expect(newPointCount([], ["a"])).toBe(0);
});

test("a new playlist's name is the filter's own sentence when it fits", () => {
  expect(playlistNameFromFilter("Second serve · Won by Revelli · Saved")).toBe(
    "Second serve · Won by Revelli · Saved",
  );
  expect(playlistNameFromFilter("  Pressure   points ")).toBe(
    "Pressure points",
  );
});

test("a long filter sentence keeps the leading parts that fit", () => {
  const long =
    "Second serve · Won by Revelli · Rally of 5 to 8 shots · Deuce side · Saved";
  const name = playlistNameFromFilter(long)!;
  expect(name).toBe("Second serve · Won by Revelli · Rally of 5 to 8 shots");
  expect(name.length).toBeLessThanOrEqual(PLAYLIST_NAME_MAX_LENGTH);
  expect(normalizePlaylistName(name)).toBe(name);
});

test("a single part too long is cut at a word with an ellipsis", () => {
  const name = playlistNameFromFilter(
    "Forehand winners down the line from the deuce side after a wide serve",
  )!;
  expect(name.endsWith("…")).toBe(true);
  expect(name.length).toBeLessThanOrEqual(PLAYLIST_NAME_MAX_LENGTH);
  expect(name).not.toMatch(/\s…$/);
  expect(normalizePlaylistName(name)).toBe(name);
});

test("nothing to name it by leaves the field empty", () => {
  expect(playlistNameFromFilter("")).toBeNull();
  expect(playlistNameFromFilter("   ")).toBeNull();
  expect(playlistNameFromFilter("All points")).toBeNull();
});

test("a playlist row maps to the app's shape with its point ids", () => {
  const row = {
    id: "p1",
    match_id: "m1",
    name: "Return games",
    note: null,
    visible_to_players: false,
    note_by: "u2",
    note_at: "2026-12-15T10:04:00Z",
    created_by: "u1",
    created_at: "2026-12-15T10:00:00Z",
    updated_at: "2026-12-15T10:05:00Z",
  };
  expect(
    toPlaylist({
      ...row,
      match_playlist_items: [{ point_id: "a" }, { point_id: "b" }],
    }),
  ).toEqual({
    id: "p1",
    matchId: "m1",
    name: "Return games",
    note: null,
    visibleToPlayers: false,
    noteBy: "u2",
    noteAt: "2026-12-15T10:04:00Z",
    createdBy: "u1",
    createdAt: "2026-12-15T10:00:00Z",
    updatedAt: "2026-12-15T10:05:00Z",
    pointIds: ["a", "b"],
  });
  expect(toPlaylist({ ...row, match_playlist_items: null }).pointIds).toEqual(
    [],
  );
});
