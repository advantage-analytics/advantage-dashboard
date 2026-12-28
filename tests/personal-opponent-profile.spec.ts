import { expect, test } from "@playwright/test";

import { opponentFirstName } from "@/lib/data/opponent-name";
import { opponentProfileId } from "@/lib/data/opponent-profile";
import {
  loadPersonalOpponentRows,
  personalOpponentMatchesCut,
  personalOpponentProfileFrom,
} from "@/lib/data/personal-opponent-profile-server";
import {
  UNKNOWN_OPPONENT_NAME,
  personalOpponentKey,
} from "@/lib/data/personal-opponents";
import { loadSidesSeason } from "@/lib/data/scouted-player-server";

import { fakeClient, type Row } from "./fixtures/season-fake-client";

/**
 * A personal opponent's profile (`personal-opponent-profile-server.ts`), over a
 * fake client. What it pins: the figures are the OPPONENT's, from the seat
 * across from the viewer's, whichever seat that is. A wrong seat would show
 * the viewer's own numbers under the opponent's name with nothing looking off.
 */

const VIEWER = "u-me";
const MY_IDS = [VIEWER, "p-me"];

function matchRow(overrides: Row): Row {
  return {
    program_id: null,
    player1_id: VIEWER,
    player2_id: null,
    player1_name: "Mel Ito",
    player2_name: "Ana Castillo",
    score: { player1: [6, 6], player2: [3, 4] },
    date: "2026-09-14T00:00:00+00:00",
    tournament_name: null,
    match_type: "singles",
    scouting: false,
    source_provider: "swing-vision",
    created_by: VIEWER,
    opponent_player_id: null,
    opponent_hand: null,
    opponent_backhand: null,
    ...overrides,
  };
}

const MATCHES: Row[] = [
  // The viewer in seat two, losing 3-6 4-6: Ana is seat one, and won.
  matchRow({
    id: "m-2",
    player1_id: null,
    player2_id: "p-me",
    player1_name: "ANA  castillo",
    player2_name: "Mel Ito",
    date: "2026-09-21T00:00:00+00:00",
    opponent_hand: "left",
  }),
  // The viewer in seat one, winning: Ana is seat two, and lost.
  matchRow({ id: "m-1", opponent_backhand: "one-handed" }),
  matchRow({ id: "m-3", player2_name: "Cleo Marsh" }),
  matchRow({ id: "m-practice", match_type: "Practice" }),
  matchRow({ id: "m-team", program_id: "prog-1" }),
];

const STATS: Row[] = ["m-1", "m-2"].flatMap((match_id) => [
  { match_id, is_player1: true, winners: 11, total_points: 100 },
  { match_id, is_player1: false, winners: 22, total_points: 100 },
]);

const POINTS: Row[] = ["m-1", "m-2"].map((match_id) => ({
  id: `${match_id}-p1`,
  match_id,
  point_number: 1,
  set_number: 1,
  game_number: 1,
  set_score: "0-0",
  game_score: "0-0",
  point_score: "0-0",
  result_type: "Winner",
  flags: null,
  won_by_player1: true,
  server_is_player1: true,
  rally_length: 3,
  video_time: 10,
}));

const TABLES = {
  matches: MATCHES,
  match_stats_with_percentages: STATS,
  points: POINTS,
  shots: [],
};

const ANA = opponentProfileId({
  key: personalOpponentKey({
    isUserPlayer1: true,
    player1_name: "Mel Ito",
    player2_name: "Ana Castillo",
    opponent_player_id: null,
  })!,
});

test("every match is read from the seat across from the viewer's", async () => {
  const { client } = fakeClient(TABLES);
  const rows = await loadPersonalOpponentRows(client, VIEWER, MY_IDS);
  const profile = personalOpponentProfileFrom(rows, ANA)!;

  // Practice and the team upload are not here; Ana's two spellings are one.
  expect(profile.sides.map((s) => [s.match.id, s.isPlayer1])).toEqual([
    ["m-2", true],
    ["m-1", false],
  ]);
  // Her record, not the viewer's: she won m-2 from seat one and lost m-1.
  expect(profile).toMatchObject({
    wins: 1,
    losses: 1,
    hand: "left",
    backhand: "one-handed",
    opponentsCount: 1,
    school: null,
  });
  expect(profile.form.map((bar) => [bar.match.id, bar.result])).toEqual([
    ["m-1", "loss"],
    ["m-2", "win"],
  ]);
  expect(profile.form[0].match.person).toBe("vs Mel Ito");

  const season = await loadSidesSeason(client, profile.sides);
  const winners = Object.fromEntries(
    season.perMatch.map((m) => [m.matchId, m.youStats?.winners]),
  );
  expect(winners).toEqual({ "m-2": 11, "m-1": 22 });
});

test("the Matches cut is exactly the profile's matches", async () => {
  const { client } = fakeClient(TABLES);
  const rows = await loadPersonalOpponentRows(client, VIEWER, MY_IDS);
  expect(personalOpponentMatchesCut(rows, ANA)?.matchIds).toEqual([
    "m-2",
    "m-1",
  ]);
  expect(personalOpponentMatchesCut(rows, "o-nobody")).toBeNull();
  expect(personalOpponentProfileFrom(rows, "o-nobody")).toBeNull();
});

test("a nameless group is addressed as this opponent", () => {
  expect(opponentFirstName(UNKNOWN_OPPONENT_NAME)).toBe("this opponent");
  expect(opponentFirstName("Solberg, Marit")).toBe("Solberg");
});
