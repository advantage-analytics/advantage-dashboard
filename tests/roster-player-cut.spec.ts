import { expect, test } from "@playwright/test";

import {
  playedByRosterPlayer,
  ROSTER_PLAYER_PARAM,
  rosterPlayerChoices,
  rosterPlayerCounts,
  rosterPlayerNamed,
} from "@/lib/data/roster-player-cut";
import { transformDbMatch, type DbMatch } from "@/lib/data/matches-list-types";
import { canonicalRosterIds } from "@/lib/data/roster-ids";
import {
  LIST_CARD_OVERFLOW,
  listHeaderTop,
  TEAM_LIST_CARD_OVERFLOW,
} from "@/components/dashboard/matches/match-list-layout";
import { createLoader } from "./fixtures/vm-modules";

/**
 * The team Matches list's `?rosterPlayer=` cut (`roster-player-cut.ts`): the
 * All players pill, and the landing of the player profile's "N matches" link.
 * It must keep exactly the matches the profile counts — this player in EITHER
 * seat, by roster id. Pure, offline.
 */

const seats = (
  p1: { name: string; profileId?: string | null },
  p2: { name: string; profileId?: string | null },
) => ({ player1: p1, player2: p2 });

test("the param is the one the profile rail links with", () => {
  expect(ROSTER_PLAYER_PARAM).toBe("rosterPlayer");
});

test("keeps a match with the player in either seat, and nothing else", () => {
  const seatOne = seats(
    { name: "Ada Okafor", profileId: "p-ada" },
    { name: "Ana Castillo", profileId: null },
  );
  // A teammate recorded it first: Ada is seat two.
  const seatTwo = seats(
    { name: "Bea Lindqvist", profileId: "p-bea" },
    { name: "Ada Okafor", profileId: "p-ada" },
  );
  const notHers = seats(
    { name: "Bea Lindqvist", profileId: "p-bea" },
    { name: "Zed Quill", profileId: null },
  );
  // Outside a team nothing is resolved: the cut keeps nothing, never all.
  const unresolved = seats({ name: "Ada Okafor" }, { name: "Someone" });

  const kept = [seatOne, seatTwo, notHers, unresolved].filter((m) =>
    playedByRosterPlayer(m, "p-ada"),
  );
  expect(kept).toEqual([seatOne, seatTwo]);
});

test("the pill offers each of the program's players once, by name", () => {
  const list = [
    seats(
      { name: "Bea Lindqvist", profileId: "p-bea" },
      { name: "Ada  Okafor", profileId: "p-ada" },
    ),
    seats({ name: "Ada Okafor", profileId: "p-ada" }, { name: "Zed Quill" }),
    // Scouting film: neither seat is ours.
    seats({ name: "Lee Tran", profileId: null }, { name: "Omar Diaz" }),
  ];
  expect(rosterPlayerChoices(list).map(({ id, name }) => [id, name])).toEqual([
    ["p-ada", "Ada  Okafor"],
    ["p-bea", "Bea Lindqvist"],
  ]);
  // The match between teammates counts for both.
  expect(Object.fromEntries(rosterPlayerCounts(list))).toEqual({
    "p-ada": 2,
    "p-bea": 1,
  });
});

test("an old ?player=<name> link finds the same player", () => {
  const list = [
    seats({ name: "Ada  Okafor", profileId: "p-ada" }, { name: "Zed Quill" }),
  ];
  expect(rosterPlayerNamed(list, "ada okafor")).toBe("p-ada");
  expect(rosterPlayerNamed(list, "Zed Quill")).toBeNull();
});

test("the list row carries seat two's id, so the roster can resolve it", () => {
  const row: DbMatch = {
    id: "m-1",
    player1_id: "p-bea",
    player2_id: "u-ada",
    player1_name: "Bea Lindqvist",
    player2_name: "Ada Okafor",
    tournament_name: null,
    round: null,
    date: "2026-09-21T00:00:00+00:00",
    score: { player1: [6], player2: [3] },
    result: null,
    match_type: "singles",
    scouting: false,
    court_type: null,
    verified: null,
    duration: null,
  };
  const match = transformDbMatch(row, "viewer");
  expect(match?.player2.id).toBe("u-ada");

  // `withRosterProfiles` resolves each seat through `canonicalRosterIds`:
  // a claimed player's login id lands on her roster profile.
  const canonical = canonicalRosterIds([
    { player_id: "p-ada", user_id: "u-ada" },
    { player_id: "p-bea", user_id: null },
  ]);
  const resolved = seats(
    { name: "Bea Lindqvist", profileId: canonical.get("p-bea") ?? null },
    { name: "Ada Okafor", profileId: canonical.get("u-ada") ?? null },
  );
  expect(playedByRosterPlayer(resolved, "p-ada")).toBe(true);
});

test("a claimed player's photo, stored by login, reaches the pill", async () => {
  const { withRosterProfiles } = createLoader().load(
    "src/lib/data/matches-page-server.ts",
  ) as {
    withRosterProfiles: (
      ...args: unknown[]
    ) => Promise<Parameters<typeof rosterPlayerChoices>[0]>;
  };
  const supabase = {
    rpc: async () => ({
      data: [
        { player_id: "p-ada", user_id: "u-ada" },
        { player_id: "p-bea", user_id: null },
      ],
      error: null,
    }),
  };
  const list = await withRosterProfiles(
    supabase,
    "program",
    Promise.resolve([
      {
        id: "m-1",
        player1: { name: "Ada Okafor", id: "p-ada" },
        player2: { name: "Bea Lindqvist", id: "p-bea" },
      },
    ]),
    undefined,
    Promise.resolve(new Map([["u-ada", "https://photos.test/ada.jpg"]])),
  );
  expect(
    [...rosterPlayerChoices(list)].map(({ id, photoUrl }) => [
      id,
      photoUrl ?? null,
    ]),
  ).toEqual([
    ["p-ada", "https://photos.test/ada.jpg"],
    ["p-bea", null],
  ]);
});

test("the column names never drop over the first row once the card scrolls", () => {
  // The card becomes the scroll box at one width; there the page's header
  // offset must go, or it pushes the names down inside the card.
  for (const [scope, overflow] of [
    ["personal", LIST_CARD_OVERFLOW],
    ["team", TEAM_LIST_CARD_OVERFLOW],
  ] as const)
    expect(listHeaderTop(scope).split(" ")).toContain(
      overflow.replace("overflow-x-auto", "top-0"),
    );
});
