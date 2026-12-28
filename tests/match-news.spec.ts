import { expect, test } from "@playwright/test";

import { newsRows } from "@/components/dashboard/activity/tray-news";
import {
  NO_NEWS,
  parseMatchNews,
  withRead,
  type MatchNews,
} from "@/lib/data/match-news";

/** What `match_news()` becomes on screen: rows in Activity, and what a click clears. */

const NOW = new Date("2026-12-24T18:00:00Z");
const base = {
  match_id: "m1",
  read: false,
  for_me: true,
  seat_two: false,
  player1_name: "Jordan Avery",
  player2_name: "Sam Ellis",
  actor_id: "coach",
  actor_name: "Dana Reid",
  actor_avatar_path: null,
};
const note = (id: string, extra: object = {}) => ({
  ...base,
  id,
  point_id: `pt-${id}`,
  body: `Note ${id}`,
  at: "2026-12-24T12:00:00Z",
  replied: false,
  playlist_ids: [],
  ...extra,
});
const playlist = (id: string, extra: object = {}) => ({
  ...base,
  id,
  name: "Break points",
  point_count: 13,
  at: "2026-12-24T13:00:00Z",
  ...extra,
});
const parse = (raw: object): MatchNews =>
  parseMatchNews(raw, (path) => `https://cdn/${path}`);
const rows = (raw: object, staff = false) =>
  newsRows(parse(raw), { staff, now: NOW });

test("a player reads who, what and the opponent; staff read both names", () => {
  const raw = { playlists: [playlist("p1")], notes: [] };
  expect(rows(raw)[0]).toMatchObject({
    actorName: "Dana Reid",
    verb: "shared",
    object: "Break points",
    detail: "13 points",
    match: "vs Sam Ellis",
    href: "/dashboard/matches/m1?tab=film&pl=p1",
  });
  expect(rows(raw, true)[0].match).toBe("Avery vs Ellis");
  expect(
    rows({ playlists: [playlist("p1", { seat_two: true })], notes: [] })[0]
      .match,
  ).toBe("vs Jordan Avery");
});

test("one person's notes on a match are one row, quoting and opening the newest", () => {
  const [row, ...rest] = rows({
    playlists: [],
    notes: [
      note("a", { at: "2026-12-24T10:00:00Z" }),
      note("b", { at: "2026-12-24T11:00:00Z" }),
    ],
  });
  expect(rest).toHaveLength(0);
  expect(row).toMatchObject({
    verb: "left 2 notes",
    detail: "“Note b”",
    unread: 2,
    href: "/dashboard/matches/m1?tab=film&point=pt-b",
  });
});

test("an answer says so; notes outside this person's Activity make no row", () => {
  expect(
    rows({ playlists: [], notes: [note("a", { replied: true })] })[0].verb,
  ).toBe("replied to your note");
  // It may be on a teammate's match, so neither player is called theirs.
  expect(
    rows({ playlists: [], notes: [note("a", { replied: true })] })[0].match,
  ).toMatch(/^\S+ vs \S+$/);
  expect(
    rows({ playlists: [], notes: [note("a", { for_me: false })] }),
  ).toEqual([]);
});

test("a read row stays a week, below the unread ones", () => {
  const all = rows({
    playlists: [
      playlist("new", { at: "2026-12-20T00:00:00Z" }),
      playlist("read", { read: true, at: "2026-12-23T00:00:00Z" }),
      playlist("old", { read: true, at: "2026-12-10T00:00:00Z" }),
    ],
    notes: [],
  });
  expect(all.map((row) => row.key)).toEqual(["playlist-new", "playlist-read"]);
});

test("opening a playlist clears its dot, not its points'; reading a point clears both", () => {
  const news = parse({
    playlists: [playlist("p1")],
    notes: [note("a", { playlist_ids: ["p1", "p2"] })],
  });
  const opened = withRead(news, { playlistId: "p1" });
  expect(opened.playlists[0].read).toBe(true);
  expect(opened.notes[0]).toMatchObject({ read: false, playlistIds: ["p2"] });
  expect(withRead(opened, { pointId: "pt-a" }).notes[0].read).toBe(true);
  expect(withRead(NO_NEWS, { pointId: "x" })).toBe(NO_NEWS);
});
