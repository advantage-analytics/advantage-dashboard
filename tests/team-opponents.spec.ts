import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  groupTeamOpponents,
  type TeamOpponentMatchInput,
  type TeamOpponentProgram,
  type TeamOpponentRosterPlayer,
} from "@/lib/data/team-opponents";

/**
 * The team Opponents page's grouping, with no database behind it.
 *
 * Imports the pure module only. What these pin is what a team adds to the
 * personal grouping and can get wrong silently: a roster player's record that
 * does not add up to the row's, an old typed school outliving the program
 * somebody later picked, a match credited to nobody being counted as played,
 * and an edit affordance on a match the viewer did not record.
 */

const SEASON = "2026–27";

const WON = { player1: [6, 6], player2: [3, 4] };
const LOST = { player1: [4, 2], player2: [6, 6] };

const ROSTER: TeamOpponentRosterPlayer[] = [
  { playerId: "p-ada", userId: "u-ada", name: "Ada Okafor", photoUrl: "a.png" },
  { playerId: "p-bea", userId: null, name: "Bea Lindqvist", photoUrl: null },
  { playerId: "p-cy", userId: null, name: "Cy Abara", photoUrl: null },
];

const STATE: TeamOpponentProgram = {
  id: "prog-state",
  schoolName: "State University",
  shortCode: "STU",
  crestUrl: "https://example.test/state.png",
  conference: "Big Sky",
  division: "D1",
};

let nextId = 0;

function match(
  overrides: Partial<TeamOpponentMatchInput> = {},
): TeamOpponentMatchInput {
  nextId += 1;
  return {
    id: `m${nextId}`,
    date: "2026-09-01",
    player1_id: "p-ada",
    player1_name: "Ada Okafor",
    player2_name: "Ana Castillo",
    created_by: "coach",
    opponent_player_id: null,
    opponent_hand: null,
    opponent_backhand: null,
    score: WON,
    values: null,
    opponent_program: null,
    opponent_school: null,
    ...overrides,
  };
}

test.describe("who on the roster faced them", () => {
  test("two roster players against one opponent are one row with two entries that sum to it", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ player1_id: "p-ada", date: "2026-09-10", score: WON }),
        match({ player1_id: "p-ada", date: "2026-09-03", score: LOST }),
        match({
          player1_id: "p-bea",
          date: "2026-09-05",
          score: WON,
          player2_name: "  ana   CASTILLO ",
          values: { total_points_won_pct: 55 },
        }),
      ],
      ROSTER,
      SEASON,
    );

    expect(opponents).toHaveLength(1);
    const [row] = opponents;
    expect(row.key).toBe("name:ana castillo");
    expect(row.facedBy.map((f) => f.playerId)).toEqual(["p-ada", "p-bea"]);

    const sum = (pick: (f: (typeof row.facedBy)[number]) => number) =>
      row.facedBy.reduce((total, f) => total + pick(f), 0);
    expect(sum((f) => f.played)).toBe(row.played);
    expect(sum((f) => f.wins)).toBe(row.wins);
    expect(sum((f) => f.losses)).toBe(row.losses);
    expect(sum((f) => f.analyzed)).toBe(row.analyzed);
    expect([row.played, row.wins, row.losses, row.analyzed]).toEqual([
      3, 2, 1, 1,
    ]);

    const [ada, bea] = row.facedBy;
    expect(ada).toMatchObject({
      name: "Ada Okafor",
      firstName: "Ada",
      photoUrl: "a.png",
      wins: 1,
      losses: 1,
      played: 2,
      form: ["loss", "win"],
    });
    expect(bea).toMatchObject({ firstName: "Bea", photoUrl: null, wins: 1 });
    expect(bea.measures.map((m) => m.value)).toEqual([55, null, null, null]);
    expect(bea.recent.every((r) => r.rosterPlayerId === "p-bea")).toBe(true);
  });

  test("the row's recent matches say which roster player played each", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ id: "new", player1_id: "p-bea", date: "2026-09-10" }),
        match({ id: "old", player1_id: "p-ada", date: "2026-09-01" }),
      ],
      ROSTER,
      SEASON,
    );

    expect(opponents[0].recent.map((r) => [r.id, r.rosterPlayerId])).toEqual([
      ["new", "p-bea"],
      ["old", "p-ada"],
    ]);
    expect(opponents[0].matchIds).toEqual(["new", "old"]);
  });

  test("entries are ordered by most matches, then name", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ player1_id: "p-cy" }),
        match({ player1_id: "p-bea" }),
        match({ player1_id: "p-ada" }),
        match({ player1_id: "p-bea" }),
      ],
      ROSTER,
      SEASON,
    );

    expect(opponents[0].facedBy.map((f) => f.name)).toEqual([
      "Bea Lindqvist",
      "Ada Okafor",
      "Cy Abara",
    ]);
  });

  test("a claimed player's older rows, recorded under their login, are theirs", () => {
    const { opponents, totals } = groupTeamOpponents(
      [
        match({ player1_id: "u-ada", date: "2025-03-01" }),
        match({ player1_id: "p-ada", date: "2026-09-01" }),
      ],
      ROSTER,
      SEASON,
    );

    expect(totals.unattributed).toBe(0);
    expect(opponents[0].facedBy).toHaveLength(1);
    expect(opponents[0].facedBy[0]).toMatchObject({
      playerId: "p-ada",
      played: 2,
    });
  });
});

test.describe("where the opponent plays", () => {
  test("a program on the latest match wins over an older typed school", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ date: "2026-09-10", opponent_program: STATE }),
        match({ date: "2026-08-20", opponent_school: "State Univ." }),
      ],
      ROSTER,
      SEASON,
    );

    expect(opponents[0].program).toEqual(STATE);
    expect(opponents[0].school).toBeNull();
  });

  test("a program outranks a typed school even when the school is newer", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ date: "2026-09-10", opponent_school: "State Univ." }),
        match({ date: "2026-08-20", opponent_program: STATE }),
      ],
      ROSTER,
      SEASON,
    );

    expect(opponents[0].program?.id).toBe("prog-state");
    expect(opponents[0].school).toBeNull();
  });

  test("unattached only when no match names a program or school", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ date: "2026-09-10", opponent_unattached: true }),
        match({ date: "2026-08-20" }),
      ],
      ROSTER,
      SEASON,
    );
    expect(opponents[0].unattached).toBe(true);

    const named = groupTeamOpponents(
      [
        match({ date: "2026-09-10", opponent_unattached: true }),
        match({ date: "2026-08-20", opponent_school: "State Univ." }),
      ],
      ROSTER,
      SEASON,
    ).opponents[0];
    expect(named.school).toBe("State Univ.");
    expect(named.unattached).toBe(false);
  });

  test("with no program, the most recent typed school; with neither, null", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ date: "2026-09-10" }),
        match({ date: "2026-09-05", opponent_school: "  Tech   College " }),
        match({ date: "2026-08-01", opponent_school: "Old Tech" }),
        match({ player2_name: "Dee Marsh", date: "2026-07-01" }),
      ],
      ROSTER,
      SEASON,
    );

    const [ana, dee] = opponents;
    expect(ana.program).toBeNull();
    expect(ana.school).toBe("Tech College");
    expect(dee.program).toBeNull();
    expect(dee.school).toBeNull();
  });

  test("totals count each program and each typed school once", () => {
    const { totals } = groupTeamOpponents(
      [
        match({ player2_name: "Ana Castillo", opponent_program: STATE }),
        match({ player2_name: "Bo Reyes", opponent_program: STATE }),
        match({ player2_name: "Cat Lowe", opponent_school: "Tech College" }),
        match({ player2_name: "Dee Marsh", opponent_school: "tech  college" }),
        match({ player2_name: "Eli Stone" }),
      ],
      ROSTER,
      SEASON,
    );

    expect(totals).toEqual({
      opponents: 5,
      programs: 2,
      matches: 5,
      analyzed: 0,
      unattributed: 0,
    });
  });
});

test.describe("a match nobody on the roster played", () => {
  test("an unknown player1_id is excluded and counted", () => {
    const { opponents, totals } = groupTeamOpponents(
      [
        match({ id: "ours", player1_id: "p-ada" }),
        match({ id: "stranger", player1_id: "p-archived" }),
        match({ id: "nobody", player1_id: null }),
      ],
      ROSTER,
      SEASON,
    );

    expect(totals.unattributed).toBe(2);
    expect(totals.matches).toBe(1);
    expect(opponents).toHaveLength(1);
    expect(opponents[0].played).toBe(1);
    expect(opponents[0].matchIds).toEqual(["ours"]);
  });

  test("an opponent met only in unattributed matches is not listed", () => {
    const { opponents, totals } = groupTeamOpponents(
      [match({ player1_id: "p-archived", player2_name: "Dee Marsh" })],
      ROSTER,
      SEASON,
    );

    expect(opponents).toEqual([]);
    expect(totals).toMatchObject({ opponents: 0, matches: 0, unattributed: 1 });
  });
});

test.describe("which matches the viewer may edit", () => {
  const inputs = () => [
    match({ id: "mine-new", date: "2026-09-10", created_by: "viewer" }),
    match({ id: "theirs", date: "2026-09-05", created_by: "coach" }),
    match({ id: "mine-old", date: "2026-09-01", created_by: "viewer" }),
    match({ id: "orphan", date: "2026-08-01", created_by: null }),
  ];

  test("editableMatchIds follows created_by", () => {
    const { opponents } = groupTeamOpponents(
      inputs(),
      ROSTER,
      SEASON,
      "viewer",
    );

    expect(opponents[0].matchIds).toEqual([
      "mine-new",
      "theirs",
      "mine-old",
      "orphan",
    ]);
    expect(opponents[0].editableMatchIds).toEqual(["mine-new", "mine-old"]);
  });

  test("a different viewer gets a different set, and no viewer gets none", () => {
    expect(
      groupTeamOpponents(inputs(), ROSTER, SEASON, "coach").opponents[0]
        .editableMatchIds,
    ).toEqual(["theirs"]);
    expect(
      groupTeamOpponents(inputs(), ROSTER, SEASON).opponents[0]
        .editableMatchIds,
    ).toEqual([]);
  });
});

test("rows sort by last match, newest first", () => {
  const { opponents } = groupTeamOpponents(
    [
      match({ player2_name: "Older One", date: "2026-08-01" }),
      match({ player2_name: "Newer One", date: "2026-09-20" }),
    ],
    ROSTER,
    SEASON,
  );

  expect(opponents.map((o) => o.name)).toEqual(["Newer One", "Older One"]);
});

test.describe("a scouting match", () => {
  /** Film of two outside players: no roster seat, both seats are people. */
  function film(
    overrides: Partial<TeamOpponentMatchInput> = {},
  ): TeamOpponentMatchInput {
    return match({
      scouting: true,
      player1_id: null,
      player1_name: "Zoe Quinn",
      player2_name: "Ana Castillo",
      score: WON,
      values: { total_points_won_pct: 71 },
      ...overrides,
    });
  }

  const MEETINGS = () => [
    match({ player1_id: "p-ada", date: "2026-09-10", score: WON }),
    match({ player1_id: "p-bea", date: "2026-09-03", score: LOST }),
    match({ player1_id: "nobody", player2_name: "Ghost", date: "2026-09-02" }),
  ];

  /** Everything a record or a head-to-head is drawn from, per opponent. */
  function records(
    opponents: ReturnType<typeof groupTeamOpponents>["opponents"],
  ) {
    return opponents
      .filter((o) => !o.scoutingOnly)
      .map((o) => ({
        key: o.key,
        played: o.played,
        analyzed: o.analyzed,
        wins: o.wins,
        losses: o.losses,
        playedThisSeason: o.playedThisSeason,
        form: o.form,
        lastMatch: o.lastMatch,
        recent: o.recent,
        measures: o.measures,
        facedBy: o.facedBy,
        matchIds: o.matchIds,
      }));
  }

  test("adds both of its seats, and changes no record, head-to-head or footnote count", () => {
    const meetings = MEETINGS();
    const without = groupTeamOpponents(meetings, ROSTER, SEASON, "coach");
    const scouting = film({
      id: "film-1",
      date: "2026-09-20",
      scouted_player1_id: "sp-zoe",
      player1_program: STATE,
      player1_hand: "left",
    });
    const withFilm = groupTeamOpponents(
      [...meetings, scouting],
      ROSTER,
      SEASON,
      "coach",
    );

    // Both players appear: Ana, already faced, and Zoe, seen only on film.
    expect(withFilm.opponents.map((o) => o.name).sort()).toEqual([
      "Ana Castillo",
      "Zoe Quinn",
    ]);

    // Every record is equal with and without the film.
    expect(records(withFilm.opponents)).toEqual(records(without.opponents));
    expect(withFilm.totals.matches).toBe(without.totals.matches);
    expect(withFilm.totals.analyzed).toBe(without.totals.analyzed);
    expect(withFilm.totals.unattributed).toBe(without.totals.unattributed);
    expect(withFilm.totals.unattributed).toBe(1);

    const zoe = withFilm.opponents.find((o) => o.name === "Zoe Quinn")!;
    expect(zoe).toMatchObject({
      // Keyed by the team's own `scouted_players` row, which is also the id
      // the scouting profile opens on. `opponentPlayerId` is a
      // `program_players` id, and film never carries one.
      key: "scouted:sp-zoe",
      opponentPlayerId: null,
      scoutedPlayerId: "sp-zoe",
      scoutingOnly: true,
      scoutingMatchIds: ["film-1"],
      scoutingSeats: { "film-1": 1 },
      played: 0,
      analyzed: 0,
      wins: 0,
      losses: 0,
      playedThisSeason: 0,
      form: [],
      recent: [],
      facedBy: [],
      matchIds: [],
      editableMatchIds: [],
      hand: "left",
      program: STATE,
      school: null,
      lastMatch: { id: "film-1", date: "2026-09-20", won: null, sets: [] },
    });
    expect(zoe.measures.every((m) => m.value === null)).toBe(true);
  });

  test("an opponent also faced in a real match is not scouting-only, and carries the film's id", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ player1_id: "p-ada", date: "2026-09-10" }),
        film({ id: "film-a", date: "2026-09-20" }),
        film({ id: "film-b", date: "2026-09-25", player1_name: "Yara Ito" }),
      ],
      ROSTER,
      SEASON,
    );
    const ana = opponents.find((o) => o.name === "Ana Castillo")!;
    expect(ana.scoutingOnly).toBe(false);
    expect(ana.played).toBe(1);
    expect(ana.scoutingMatchIds).toEqual(["film-b", "film-a"]);
    // Ana sat in seat two of both films.
    expect(ana.scoutingSeats).toEqual({ "film-a": 2, "film-b": 2 });
    expect(ana.matchIds).toHaveLength(1);
  });

  test("film fills how a faced player plays, and never overrides a meeting", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ player1_id: "p-ada", opponent_hand: "right" }),
        film({
          id: "film-a",
          opponent_hand: "left",
          opponent_backhand: "one-handed",
        }),
      ],
      ROSTER,
      SEASON,
    );
    expect(opponents.find((o) => o.name === "Ana Castillo")).toMatchObject({
      hand: "right",
      backhand: "one-handed",
    });
  });

  // A meeting's opponent is a `program_players` row and a film seat a
  // `scouted_players` row: no id joins them, so school plus name does.
  const TECH: TeamOpponentProgram = {
    ...STATE,
    id: "prog-tech",
    schoolName: "Tech Institute",
    shortCode: "TEC",
  };

  test("a player faced and scouted is ONE row, joined by school and name", () => {
    const { opponents, totals } = groupTeamOpponents(
      [
        match({
          id: "met",
          opponent_player_id: "pp-zoe",
          player2_name: "Zoe  QUINN",
          opponent_program: STATE,
        }),
        film({
          id: "film-z",
          scouted_player1_id: "sp-zoe",
          player1_program: STATE,
          player2_name: "Ana Castillo",
        }),
      ],
      ROSTER,
      SEASON,
    );
    const zoes = opponents.filter(
      (o) => o.name.toLowerCase().replace(/\s+/g, " ") === "zoe quinn",
    );
    expect(zoes).toHaveLength(1);
    expect(zoes[0]).toMatchObject({
      // The meeting's key and id are kept: the record is the meeting's.
      key: "id:pp-zoe",
      opponentPlayerId: "pp-zoe",
      // And the profile link has the film's own id to open.
      scoutedPlayerId: "sp-zoe",
      scoutingOnly: false,
      played: 1,
      matchIds: ["met"],
      scoutingMatchIds: ["film-z"],
      scoutingSeats: { "film-z": 1 },
    });
    expect(totals.opponents).toBe(2);
    expect(opponents.find((o) => o.name === "Ana Castillo")!.scoutingOnly).toBe(
      true,
    );
  });

  test("a typed school joins the directory school of the same name", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({
          player2_name: "Zoe Quinn",
          opponent_school: " state  UNIVERSITY",
        }),
        film({ scouted_player1_id: "sp-zoe", player1_program: STATE }),
      ],
      ROSTER,
      SEASON,
    );
    const zoe = opponents.filter((o) => o.name === "Zoe Quinn");
    expect(zoe).toHaveLength(1);
    expect(zoe[0].scoutingOnly).toBe(false);
    expect(zoe[0].scoutedPlayerId).toBe("sp-zoe");
  });

  test("two people who share a name at different known schools do NOT merge", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({
          id: "met",
          opponent_player_id: "pp-zoe",
          player2_name: "Zoe Quinn",
          opponent_program: STATE,
        }),
        film({
          id: "film-z",
          scouted_player1_id: "sp-zoe",
          player1_program: TECH,
        }),
        // A name-only seat at a third, typed school: a third person.
        film({
          id: "film-y",
          player1_name: "zoe quinn",
          scouted_player1_id: null,
          player1_school: "Harbor College",
          player2_name: "Cara Ellis",
        }),
      ],
      ROSTER,
      SEASON,
    );
    const zoes = opponents.filter((o) => o.name.toLowerCase() === "zoe quinn");
    expect(
      zoes.map((o) => [o.key, o.scoutingOnly, o.program?.id ?? o.school]),
    ).toEqual(
      expect.arrayContaining([
        ["id:pp-zoe", false, "prog-state"],
        ["scouted:sp-zoe", true, "prog-tech"],
        ["film:zoe quinn|school:harbor college", true, "Harbor College"],
      ]),
    );
    expect(zoes).toHaveLength(3);
    // No two rows share a key, so the table and the drawer can tell them apart.
    expect(new Set(opponents.map((o) => o.key)).size).toBe(opponents.length);
    const faced = zoes.find((o) => !o.scoutingOnly)!;
    expect(faced.scoutingMatchIds).toEqual([]);
    expect(faced.scoutedPlayerId).toBeNull();
  });

  test("where one side names no school, the name joins them only when it points at one row", () => {
    // One candidate: the film names no school, the meeting does.
    const one = groupTeamOpponents(
      [
        match({ player2_name: "Zoe Quinn", opponent_program: STATE }),
        film({ scouted_player1_id: "sp-zoe" }),
      ],
      ROSTER,
      SEASON,
    ).opponents.filter((o) => o.name === "Zoe Quinn");
    expect(one).toHaveLength(1);
    expect(one[0].scoutedPlayerId).toBe("sp-zoe");

    // And the other way round: the meeting names no school.
    const other = groupTeamOpponents(
      [
        match({ player2_name: "Zoe Quinn" }),
        film({ scouted_player1_id: "sp-zoe", player1_program: TECH }),
      ],
      ROSTER,
      SEASON,
    ).opponents.filter((o) => o.name === "Zoe Quinn");
    expect(other).toHaveLength(1);
    expect(other[0].scoutingMatchIds).toHaveLength(1);

    // Two candidates and no school on the film: nobody is guessed at.
    const two = groupTeamOpponents(
      [
        match({
          opponent_player_id: "pp-zoe-state",
          player2_name: "Zoe Quinn",
          opponent_program: STATE,
        }),
        match({
          opponent_player_id: "pp-zoe-tech",
          player2_name: "Zoe Quinn",
          opponent_program: TECH,
        }),
        film({ scouted_player1_id: "sp-zoe" }),
      ],
      ROSTER,
      SEASON,
    ).opponents.filter((o) => o.name === "Zoe Quinn");
    expect(two.map((o) => o.scoutingOnly).sort()).toEqual([false, false, true]);
    expect(
      two
        .filter((o) => !o.scoutingOnly)
        .every((o) => o.scoutedPlayerId === null),
    ).toBe(true);
  });

  test("two scouted people of one name never both join a faced row that names no school", () => {
    // The meeting names no school, so each film group, judged alone, sees
    // "the single such row". Two `scouted_players` ids are two people.
    const { opponents } = groupTeamOpponents(
      [
        match({ id: "met", player2_name: "Zoe Quinn" }),
        film({
          id: "film-state",
          date: "2026-09-20",
          scouted_player1_id: "sp-zoe-state",
          player1_program: STATE,
        }),
        film({
          id: "film-tech",
          date: "2026-09-25",
          scouted_player1_id: "sp-zoe-tech",
          player1_program: TECH,
          player2_name: "Cara Ellis",
        }),
      ],
      ROSTER,
      SEASON,
    );
    const zoes = opponents.filter((o) => o.name === "Zoe Quinn");
    expect(zoes).toHaveLength(3);
    const faced = zoes.find((o) => !o.scoutingOnly)!;
    // Neither is picked: the faced row carries no film and no profile id.
    expect(faced.scoutingMatchIds).toEqual([]);
    expect(faced.scoutingSeats).toEqual({});
    expect(faced.scoutedPlayerId).toBeNull();
    expect(faced.played).toBe(1);
    // Each keeps a row of their own, with their own film and school.
    expect(
      zoes
        .filter((o) => o.scoutingOnly)
        .map((o) => [
          o.key,
          o.scoutedPlayerId,
          o.program?.id,
          o.scoutingMatchIds,
        ]),
    ).toEqual(
      expect.arrayContaining([
        ["scouted:sp-zoe-state", "sp-zoe-state", "prog-state", ["film-state"]],
        ["scouted:sp-zoe-tech", "sp-zoe-tech", "prog-tech", ["film-tech"]],
      ]),
    );
    expect(new Set(opponents.map((o) => o.key)).size).toBe(opponents.length);

    // A scouted id and a name-only seat at ANOTHER known school are two
    // people as well; the same two at one school (or one naming none) are not.
    const split = groupTeamOpponents(
      [
        match({ player2_name: "Zoe Quinn" }),
        film({ scouted_player1_id: "sp-zoe", player1_program: STATE }),
        film({
          scouted_player1_id: null,
          player1_school: "Harbor College",
          player2_name: "Cara Ellis",
        }),
      ],
      ROSTER,
      SEASON,
    ).opponents.filter((o) => o.name === "Zoe Quinn");
    expect(split.map((o) => o.scoutingOnly).sort()).toEqual([
      false,
      true,
      true,
    ]);

    const joined = groupTeamOpponents(
      [
        match({ player2_name: "Zoe Quinn" }),
        film({
          id: "f-id",
          scouted_player1_id: "sp-zoe",
          player1_program: STATE,
        }),
        film({
          id: "f-name",
          scouted_player1_id: null,
          player2_name: "Cara Ellis",
        }),
      ],
      ROSTER,
      SEASON,
    ).opponents.filter((o) => o.name === "Zoe Quinn");
    expect(joined).toHaveLength(1);
    expect(joined[0].scoutingMatchIds.sort()).toEqual(["f-id", "f-name"]);
    expect(joined[0].scoutedPlayerId).toBe("sp-zoe");
  });

  test("the same scouted id on several films is one person, whatever is typed", () => {
    const { opponents } = groupTeamOpponents(
      [
        film({ id: "f1", date: "2026-09-20", scouted_player1_id: "sp-zoe" }),
        film({
          id: "f2",
          date: "2026-09-25",
          player1_name: "Bea Dorn",
          player2_name: "Z. Quinn",
          scouted_player2_id: "sp-zoe",
        }),
      ],
      ROSTER,
      SEASON,
    );
    const zoe = opponents.find((o) => o.key === "scouted:sp-zoe")!;
    expect(zoe.scoutingMatchIds).toEqual(["f2", "f1"]);
    expect(zoe.scoutingSeats).toEqual({ f1: 1, f2: 2 });
    expect(zoe.name).toBe("Z. Quinn");
  });

  test("a name-only seat still appears, keyed by name and school with no player id", () => {
    const { opponents } = groupTeamOpponents(
      [
        film({
          player1_name: "  zoe   QUINN ",
          scouted_player1_id: null,
          player1_school: "Harbor  College",
        }),
      ],
      ROSTER,
      SEASON,
    );
    // `film:`, never `name:` — a faced row's key, which another Zoe Quinn at
    // another school may hold on the same page.
    const zoe = opponents.find(
      (o) => o.key === "film:zoe quinn|school:harbor college",
    )!;
    expect(zoe.opponentPlayerId).toBeNull();
    expect(zoe.scoutedPlayerId).toBeNull();
    expect(zoe.name).toBe("zoe QUINN");
    expect(zoe.school).toBe("Harbor College");
    expect(zoe.scoutingOnly).toBe(true);
  });

  /** The film rows named Zoe Quinn: key, and the films on each. */
  function zoes(inputs: TeamOpponentMatchInput[]) {
    return Object.fromEntries(
      groupTeamOpponents(inputs, ROSTER, SEASON)
        .opponents.filter((o) => o.name === "Zoe Quinn")
        .map((o) => [o.key, [...o.scoutingMatchIds].sort()]),
    );
  }

  test("a name-only player at two known schools is two people", () => {
    expect(
      zoes([
        film({ id: "s1", player1_program: STATE }),
        film({ id: "s2", player1_school: "state  UNIVERSITY" }),
        film({ id: "t1", player1_program: TECH }),
        film({ id: "n1" }),
      ]),
    ).toEqual({
      // Typed and picked, it is one school.
      "film:zoe quinn|id:prog-state": ["s1", "s2"],
      "film:zoe quinn|id:prog-tech": ["t1"],
      "film:zoe quinn": ["n1"],
    });
  });

  test("a name-only seat folds into the one recorded player at its school", () => {
    expect(
      zoes([
        film({
          id: "rec",
          scouted_player1_id: "sp-state",
          player1_program: STATE,
        }),
        film({ id: "s1", player1_program: STATE }),
        film({ id: "s2", player1_school: "State University" }),
        film({ id: "t1", player1_program: TECH }),
        film({ id: "n1" }),
      ]),
    ).toEqual({
      "scouted:sp-state": ["rec", "s1", "s2"],
      "film:zoe quinn|id:prog-tech": ["t1"],
      "film:zoe quinn": ["n1"],
    });

    // Two recorded players fit: neither is picked.
    expect(
      zoes([
        film({ id: "a", scouted_player1_id: "sp-a", player1_program: STATE }),
        film({ id: "b", scouted_player1_id: "sp-b", player1_program: STATE }),
        film({ id: "s1", player1_program: STATE }),
      ]),
    ).toEqual({
      "scouted:sp-a": ["a"],
      "scouted:sp-b": ["b"],
      "film:zoe quinn|id:prog-state": ["s1"],
    });
  });

  test("a seat at the workspace's own program is not an opponent", () => {
    const inputs = [
      film({ id: "f1", player1_program: STATE }),
      film({
        id: "f2",
        player2_name: "Cara Ellis",
        opponent_program: STATE,
        scouted_player2_id: "sp-cara",
        player1_program: TECH,
      }),
    ];
    const names = (own: string | null) =>
      groupTeamOpponents(inputs, ROSTER, SEASON, null, own)
        .opponents.map((o) => `${o.name} ${o.program?.id ?? "-"}`)
        .sort();
    expect(names(STATE.id)).toEqual(["Ana Castillo -", "Zoe Quinn prog-tech"]);
    expect(names(null)).toHaveLength(4);
    expect(readFileSync("src/lib/data/opponents-load.ts", "utf8")).toContain(
      "groupTeamOpponents(inputs, roster, season, viewerId, programId)",
    );
  });

  test("only film is still a list, and a seat naming nobody is left out", () => {
    const { opponents, totals } = groupTeamOpponents(
      [film({ player1_name: "  " })],
      ROSTER,
      SEASON,
    );
    expect(opponents.map((o) => o.name)).toEqual(["Ana Castillo"]);
    expect(totals).toEqual({
      opponents: 1,
      programs: 0,
      matches: 0,
      analyzed: 0,
      unattributed: 0,
    });
  });

  test("seat two is read from scouted_player2_id, never from opponent_player_id", () => {
    // `opponent_player_id` is a played match's column and null on every
    // scouting row (`matches_scouting_shape`); one that arrives anyway is a
    // `program_players` id and keys nothing here.
    const { opponents } = groupTeamOpponents(
      [
        film({
          opponent_player_id: "pp-stale",
          scouted_player2_id: "sp-ana",
        }),
      ],
      ROSTER,
      SEASON,
    );
    const ana = opponents.find((o) => o.name === "Ana Castillo")!;
    expect(ana).toMatchObject({
      key: "scouted:sp-ana",
      opponentPlayerId: null,
      scoutedPlayerId: "sp-ana",
    });
  });

  test("scouting-only rows sort among the rest by last match", () => {
    const { opponents } = groupTeamOpponents(
      [
        match({ player2_name: "Bea Dorn", date: "2026-09-10" }),
        film({ date: "2026-09-15", player2_name: "Cara Ellis" }),
        match({ player2_name: "Dina Frost", date: "2026-09-01" }),
      ],
      ROSTER,
      SEASON,
    );
    expect(opponents.map((o) => o.name)).toEqual([
      "Cara Ellis",
      "Zoe Quinn",
      "Bea Dorn",
      "Dina Frost",
    ]);
  });
});
