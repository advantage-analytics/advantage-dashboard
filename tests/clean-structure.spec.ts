import { expect, test } from "@playwright/test";

import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import {
  filledEndings,
  toLabelPoints,
  toMatchPoints,
  withMovedScores,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { enteredMatchScore } from "@/components/dashboard/matches/match-detail/film/entered-score";
import type { SetScore } from "@/lib/data/types";
import {
  addShotRows,
  boundaryRows,
  callAndCombineRows,
  moveLeftoverRows,
  callShotRows,
  combinedByLet,
  answerLastShotRows,
  checkPointRows,
  combineGameRows,
  deleteShotRows,
  endPointRows,
  hitterRows,
  insertPointRows,
  movePointRows,
  netShotRows,
  ordinaryGameRows,
  patchPointRows,
  patchShotRows,
  placeShotRows,
  restoreShotRows,
  settleGameRows,
  carryServerRows,
  settleServeOrderRows,
  settleServerRows,
  settleSetRows,
  shiftRows,
  splitRows,
  startGameRows,
  switchGameServerRows,
  tiebreakRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import {
  GAME_RIGHT_KEY,
  neededMoves,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-games";
import { cleanHints } from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { roomMarks } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import {
  answersOf,
  askedWords,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-question";
import { structureMoves } from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { gameMoves } from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { pointResultLabel } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { gameOverflow } from "@/lib/services/labels/game-shift";
import { ADD_SHOT_AT_START } from "@/lib/services/labels/operations";
import {
  applyPointCombine,
  planPointCombine,
} from "@/lib/services/labels/point-combine";
import { overflowBandQuestions } from "@/lib/services/labels/overflow-questions";
import { gameKey, labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

function shot(
  id: string,
  n: number,
  isPlayer1: boolean,
  shotType: string,
  result: string,
  videoTime: number,
): MatchShot {
  return {
    id,
    shotNumber: n,
    isPlayer1,
    shotType,
    spinType: "Topspin",
    zone: null,
    result,
    videoTime,
    bounceVideoTime: null,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
  };
}

/** One point of a game Lee (player1) serves: an ace at `t` seconds. */
function ace(
  id: string,
  game: number,
  t: number,
  leeServes = true,
): MatchPoint {
  return pt({
    id,
    gameNumber: game,
    serverIsPlayer1: leeServes,
    wonByPlayer1: leeServes,
    resultType: "Ace",
    videoTime: t,
    shots: [shot(`${id}-s1`, 1, leeServes, "First Serve", "In", t)],
  });
}

/**
 * Two rallies the analysis read as one point: Lee serves and wins with a
 * forehand, then Lee serves again and Kai's return goes out.
 */
const merged = pt({
  id: "m",
  videoTime: 10,
  resultType: "Forehand Error",
  wonByPlayer1: true,
  shots: [
    shot("m1", 1, true, "First Serve", "In", 10),
    shot("m2", 2, false, "Forehand", "In", 11),
    shot("m3", 3, true, "Forehand", "In", 12),
    shot("m4", 4, true, "First Serve", "In", 30),
    shot("m5", 5, false, "Backhand", "Out", 31),
  ],
});

const live = (rows: LabelPoint[] | { error: string }) => {
  if ("error" in rows) throw new Error(rows.error);
  return rows;
};

test.describe("Check match: splitting a point", () => {
  test("the shot and the rest become a new point, each ending read again", () => {
    const seeded = toLabelPoints([merged]);
    const rows = live(splitRows(seeded, "m", "m4", "new"));
    expect(rows.map((p) => p.id)).toEqual(["m", "new"]);
    expect(rows[0].shots.map((s) => s.id)).toEqual(["m1", "m2", "m3"]);
    expect(rows[0].winner).toBe("p1");
    expect(rows[0].ending).toBe("winner");
    expect(rows[1].shots.map((s) => s.id)).toEqual(["m4", "m5"]);
    expect(rows[1].status).toBe("added");
    expect(rows[1].ending).toBe("service_winner");
    expect(rows[1].winner).toBe("p1");
  });

  test("refused at the first shot: nothing would stay behind", () => {
    const seeded = toLabelPoints([merged]);
    expect(splitRows(seeded, "m", "m1", "new")).toHaveProperty("error");
  });

  test("the film reads two points, renumbered, the new one at its own time", () => {
    const source = [merged, ace("b", 1, 60)];
    const seeded = toLabelPoints(source);
    const rows = live(splitRows(seeded, "m", "m4", "new"));
    const back = toMatchPoints(rows, seeded, source);
    expect(back.map((p) => [p.id, p.pointNumber])).toEqual([
      ["m", 1],
      ["new", 2],
      ["b", 3],
    ]);
    expect(back[1].videoTime).toBe(30);
    expect(back[1].shots?.map((s) => s.id)).toEqual(["m4", "m5"]);
    expect(back[1].saved).toBe(false);
  });
});

test.describe("Check match: adding a shot", () => {
  test("a missed return goes in after the serve, hit by the receiver", () => {
    const seeded = toLabelPoints([ace("a", 1, 5)]);
    const rows = live(addShotRows(seeded, "a", "a-s1", "added"));
    const added = rows[0].shots.find((s) => s.id === "added");
    expect(added?.hitter).toBe("p2");
    expect(added?.status).toBe("added");
    expect(rows[0].shots.map((s) => s.id)).toEqual(["a-s1", "added"]);
    expect(rows[0].status).toBe("edited");
  });

  test("before the first shot: the server's", () => {
    const seeded = toLabelPoints([ace("a", 1, 5)]);
    const rows = live(addShotRows(seeded, "a", ADD_SHOT_AT_START, "added"));
    expect(rows[0].shots[0].id).toBe("added");
    expect(rows[0].shots[0].hitter).toBe("p1");
  });

  test("the film draws the added stroke from its row", () => {
    const source = [ace("a", 1, 5)];
    const seeded = toLabelPoints(source);
    const rows = live(addShotRows(seeded, "a", "a-s1", "added"));
    const [back] = toMatchPoints(rows, seeded, source);
    expect(back.shots?.map((s) => [s.id, s.isPlayer1])).toEqual([
      ["a-s1", true],
      ["added", false],
    ]);
  });
});

test.describe("Check match: deleting a shot", () => {
  test("the shot leaves the rally, kept as deleted, and the ending is read again", () => {
    const seeded = toLabelPoints([merged]);
    const rows = deleteShotRows(seeded, "m5");
    const gone = rows[0].shots.find((s) => s.id === "m5");
    expect(gone?.status).toBe("deleted");
    expect(gone?.statusBeforeDelete).toBe("kept");
    // The rally now ends on Lee's forehand, which was in: a winner.
    expect(rows[0].ending).not.toEqual(seeded[0].ending);
    expect(seeded[0].shots.find((s) => s.id === "m5")?.status).toBe("kept");
  });

  test("the film no longer draws it", () => {
    const source = [merged];
    const seeded = toLabelPoints(source);
    const [back] = toMatchPoints(deleteShotRows(seeded, "m5"), seeded, source);
    expect(back.shots?.map((s) => s.id)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

test.describe("Check match: games", () => {
  /** Lee holds game 1 at love, and the analysis put a fifth point in it. */
  const source = [
    ace("g1a", 1, 1),
    ace("g1b", 1, 2),
    ace("g1c", 1, 3),
    ace("g1d", 1, 4),
    ace("g1e", 1, 5, false),
    ace("g2a", 2, 6, false),
  ];

  test("the leftover point moves on into the next game", () => {
    const seeded = toLabelPoints(source);
    const rows = live(shiftRows(seeded, false, "g1e"));
    expect(rows.find((p) => p.id === "g1e")?.gameNumber).toBe(2);
    const back = toMatchPoints(rows, seeded, source);
    expect(back.find((p) => p.id === "g1e")?.gameNumber).toBe(2);
  });

  test("dragging game 2's band up a point moves that point into it", () => {
    const seeded = toLabelPoints(source);
    const rows = live(
      boundaryRows(seeded, { setNumber: 1, gameNumber: 2 }, "g1e"),
    );
    const moved = rows.find((p) => p.id === "g1e");
    expect(moved?.gameNumber).toBe(2);
    expect(moved?.gameStartLocked).toBe(true);
  });
  test("the ⋯ menu's Move to game: a game's last point on, never a game's only point", () => {
    const rows = toLabelPoints(source);
    const calls: [unknown, string][] = [];
    const session = {
      rows,
      moveGameBoundary: (game: unknown, before: string) =>
        calls.push([game, before]),
    };
    const at = (id: string) =>
      gameMoves(
        rows.find((p) => p.id === id)!,
        session,
      );
    const last = at("g1e");
    expect(last.map((m) => m.label)).toEqual(["Move to game 2"]);
    last[0].run();
    expect(calls).toEqual([[{ setNumber: 1, gameNumber: 2 }, "g1e"]]);
    // Mid-game: nothing to move. Game 2's only point stays where it is.
    expect(at("g1c")).toEqual([]);
    expect(at("g2a")).toEqual([]);
    // The match's first point has no game before it.
    expect(at("g1a")).toEqual([]);
  });
});

test.describe("Check match: a game start taken away, and a game's only point moved", () => {
  /** Lee's game 1, one stray point filed as game 2, then Kai's game 3. */
  const source = [
    ace("a1", 1, 1),
    ace("a2", 1, 2),
    ace("lone", 2, 3, false),
    ace("c1", 3, 4, false),
    ace("c2", 3, 5, false),
  ];
  const settled = (rows: LabelPoint[]) =>
    settleServeOrderRows(settleServerRows(settleGameRows(rows, false)));
  const gamesOf = (rows: LabelPoint[]) =>
    labelScores(live(rows), false).games.map((g) => [
      g.gameInSet,
      live(rows)
        .filter((p) => gameKey(p) === gameKey(g))
        .map((p) => p.id),
    ]);

  test("a game's only point moves up: its game is gone and the next is game 2", () => {
    const rows = movePointRows(toLabelPoints(source), "lone", {
      setNumber: 1,
      gameNumber: 1,
    });
    if ("error" in rows) throw new Error(rows.error);
    const moved = rows.find((p) => p.id === "lone");
    // It is Lee's game now, so Lee served it.
    expect(moved?.server).toBe("p1");
    expect(gamesOf(rows)).toEqual([
      [1, ["a1", "a2", "lone"]],
      [2, ["c1", "c2"]],
    ]);
    // The rules every edit runs do not put the game back.
    expect(gamesOf(settled(rows))).toEqual(gamesOf(rows));
  });

  test("it moves down: it starts the game below, and holds that game's lock", () => {
    const seeded = toLabelPoints(source).map((p) =>
      p.id === "c1" ? { ...p, gameStartLocked: true } : p,
    );
    const rows = movePointRows(seeded, "lone", { setNumber: 1, gameNumber: 3 });
    if ("error" in rows) throw new Error(rows.error);
    expect(gamesOf(rows)).toEqual([
      [1, ["a1", "a2"]],
      [2, ["lone", "c1", "c2"]],
    ]);
    expect(rows.find((p) => p.id === "lone")?.gameStartLocked).toBe(true);
    expect(rows.find((p) => p.id === "c1")?.gameStartLocked).toBe(false);
    expect(gamesOf(settled(rows))).toEqual(gamesOf(rows));
  });

  test("combine with the game above: the two are one, and the count closes up", () => {
    const rows = combineGameRows(
      toLabelPoints(source),
      { setNumber: 1, gameNumber: 3 },
      "above",
      false,
    );
    if ("error" in rows) throw new Error(rows.error);
    expect(gamesOf(rows)).toEqual([
      [1, ["a1", "a2"]],
      [2, ["lone", "c1", "c2"]],
    ]);
  });

  test("the saved match carries the moved point in its new game", () => {
    const seeded = toLabelPoints(source);
    const rows = movePointRows(seeded, "lone", { setNumber: 1, gameNumber: 1 });
    if ("error" in rows) throw new Error(rows.error);
    const back = toMatchPoints(rows, seeded, source);
    expect(back.find((p) => p.id === "lone")?.gameNumber).toBe(
      back.find((p) => p.id === "a1")?.gameNumber,
    );
  });

  test("the menu: a lone point moves either way; a game's edge combines", () => {
    const rows = toLabelPoints(source);
    const calls: unknown[][] = [];
    const session = {
      rows,
      moveGameBoundary: () => {},
      combineGames: (...args: unknown[]) => calls.push(["combine", ...args]),
      movePointToGame: (...args: unknown[]) => calls.push(["move", ...args]),
    };
    const at = (id: string) =>
      gameMoves(
        rows.find((p) => p.id === id)!,
        session,
      );
    const lone = at("lone");
    expect(lone.map((m) => m.label)).toEqual([
      "Move to game 1",
      "Move to game 3",
    ]);
    expect(lone[0].description).toBe(
      "Game 2 has no other point, so it is removed and the games after it move up",
    );
    lone[1].run();
    // A game's first point takes its start away; its last joins the next.
    const first = at("c1").map((m) => m.label);
    expect(first).toContain("Combine with game above");
    expect(first).not.toContain("Combine with game below");
    const last = at("a2");
    expect(last.map((m) => m.label)).toContain("Combine with game below");
    last.find((m) => m.label === "Combine with game below")!.run();
    expect(calls).toEqual([
      ["move", "lone", { setNumber: 1, gameNumber: 3 }],
      ["combine", { setNumber: 1, gameNumber: 1 }, "below"],
    ]);
    // Mid-game there is no start to take away.
    expect(at("c2").map((m) => m.label)).not.toContain(
      "Combine with game above",
    );
  });
});

test.describe("Check match: the net clicked on the court", () => {
  /** Lee serves, a five-ball rally, then Lee's next serve filed in the same point. */
  const long = pt({
    id: "n",
    gameNumber: 1,
    serverIsPlayer1: true,
    wonByPlayer1: true,
    resultType: "Forehand Winner",
    videoTime: 10,
    shots: [
      shot("n1", 1, true, "First Serve", "In", 10),
      shot("n2", 2, false, "Backhand", "In", 11),
      shot("n3", 3, true, "Forehand", "In", 12),
      shot("n4", 4, false, "Backhand", "In", 13),
      shot("n5", 5, true, "Forehand", "In", 14),
      shot("n6", 6, false, "Backhand", "In", 15),
    ],
  });
  const liveIds = (p: LabelPoint) =>
    p.shots.filter((s) => s.status !== "deleted").map((s) => s.id);

  test("the shot is called Net on the net line, and the point ends there", () => {
    const rows = netShotRows(toLabelPoints([long]), "n3", 1.5, "new");
    if ("error" in rows) throw new Error(rows.error);
    const hit = rows[0].shots.find((s) => s.id === "n3");
    expect(hit?.result).toBe("net");
    expect([hit?.landingX, hit?.landingY]).toEqual([1.5, 11.885]);
    // Every ball after it goes, however many: the click says where it ended.
    expect(liveIds(rows[0])).toEqual(["n1", "n2", "n3"]);
    // Lee netted it, so the point is Kai's.
    expect(rows[0].winner).toBe("p2");
  });

  test("a first serve into the net is a fault, and its second serve stays", () => {
    const fault = pt({
      id: "f",
      gameNumber: 1,
      serverIsPlayer1: true,
      wonByPlayer1: true,
      resultType: "Service Winner",
      videoTime: 20,
      shots: [
        shot("f1", 1, true, "First Serve", "In", 20),
        shot("f2", 2, true, "Second Serve", "In", 24),
        shot("f3", 3, false, "Backhand", "Out", 25),
      ],
    });
    const rows = netShotRows(toLabelPoints([fault]), "f1", 0, "new");
    if ("error" in rows) throw new Error(rows.error);
    expect(rows).toHaveLength(1);
    expect(rows[0].shots.find((s) => s.id === "f1")?.result).toBe("net");
    expect(liveIds(rows[0])).toEqual(["f1", "f2", "f3"]);
  });
});

test.describe("Check match: a move that switches a point's players says so", () => {
  /** Lee's game 1, one point Kai served filed as game 2, then Kai's game 3. */
  const source = [
    ace("s1", 1, 1),
    ace("s2", 1, 2),
    ace("stray", 2, 3, false),
    ace("t1", 3, 4, false),
    ace("t2", 3, 5, false),
  ];
  const names = { p1: "Lee", p2: "Kai" };
  const moves = (id: string) => {
    const rows = toLabelPoints(source);
    return gameMoves(
      rows.find((p) => p.id === id)!,
      {
        rows,
        moveGameBoundary: () => {},
        combineGames: () => {},
        movePointToGame: () => {},
        adScoring: false,
        startScore: null,
      },
      names,
    );
  };
  const described = (id: string, label: string) =>
    moves(id).find((m) => m.label === label)?.description;

  test("into the other player's game: the menu names the server and the switch", () => {
    expect(described("stray", "Move to game 1")).toBe(
      "Game 2 has no other point, so it is removed and the games after it move up. Lee serves that game, so this point’s players switch",
    );
  });

  test("into a game the same player serves: nothing more to say", () => {
    expect(described("stray", "Move to game 3")).toBe(
      "Game 2 has no other point, so it is removed and the games after it move up",
    );
  });

  test("what it says is what the move does", () => {
    const rows = movePointRows(toLabelPoints(source), "stray", {
      setNumber: 1,
      gameNumber: 1,
    });
    if ("error" in rows) throw new Error(rows.error);
    const moved = rows.find((p) => p.id === "stray")!;
    // Kai served and won it; in Lee's game it is Lee's serve and Lee's point.
    expect([moved.server, moved.winner]).toEqual(["p1", "p1"]);
    expect(moved.shots[0].hitter).toBe("p1");
  });

  test("the menu's tag is on exactly the moves that change whose point it is", () => {
    const tag = (id: string, label: string) =>
      moves(id).find((m) => m.label === label)?.tag;
    expect(tag("stray", "Move to game 1")).toBe("players switch");
    expect(tag("stray", "Move to game 3")).toBeUndefined();
    expect(tag("s2", "Combine with game below")).toBe("players switch");
    expect(tag("t1", "Combine with game above")).toBeUndefined();
  });

  test("a combine carries its direction, for the menu's paired row", () => {
    const way = (id: string, label: string) =>
      moves(id).find((m) => m.label === label)?.combines;
    expect(way("s2", "Combine with game below")).toBe("below");
    expect(way("t1", "Combine with game above")).toBe("above");
    expect(way("stray", "Move to game 1")).toBeUndefined();
  });

  test("combining games counts the points whose players switch", () => {
    // Game 2's one point joins Lee's game 1.
    expect(described("s2", "Combine with game below")).toBe(
      "Game 2’s points join this game. 1 point’s players switch to follow this game’s server",
    );
    // Game 3 joins game 2: both Kai's, so no one switches.
    expect(described("t1", "Combine with game above")).toBe(
      "This game’s points join game 2",
    );
  });
});

test.describe("Check match: a checked point says how it ended", () => {
  /** A rally the analysis could not name: Lee nets the last ball. */
  const unnamed = (last: string) =>
    pt({
      id: "u",
      gameNumber: 1,
      serverIsPlayer1: true,
      wonByPlayer1: false,
      resultType: null as unknown as string,
      videoTime: 10,
      shots: [
        shot("u1", 1, true, "First Serve", "In", 10),
        shot("u2", 2, false, "Backhand", "In", 11),
        shot("u3", 3, true, "Forehand", last, 12),
      ],
    });

  test("ticking a point with no ending reads it off its strokes", () => {
    const seeded = toLabelPoints([unnamed("Net")]);
    expect(seeded[0].ending).toBeNull();
    const rows = checkPointRows(seeded, "u", "now");
    if ("error" in rows) throw new Error(rows.error);
    expect(rows[0].checkedAt).toBe("now");
    expect(rows[0].ending).toBe("error");
    // Lee netted it: the point is Kai's, as the analysis had it.
    expect(rows[0].winner).toBe("p2");
  });

  test("a point that already says how it ended is ticked as it is", () => {
    const seeded = toLabelPoints([
      { ...unnamed("Net"), resultType: "Forehand Unforced Error" },
    ]);
    const rows = checkPointRows(seeded, "u", "now");
    if ("error" in rows) throw new Error(rows.error);
    expect(rows[0]).toEqual({ ...seeded[0], checkedAt: "now" });
  });

  test("a last ball in that would overturn the winner is asked about first", () => {
    const seeded = toLabelPoints([unnamed("In")]);
    const refused = checkPointRows(seeded, "u", "now");
    expect(refused).toMatchObject({ asks: true });
    for (const [answer, ending, winner] of [
      ["in", "winner", "p1"],
      ["out", "error", "p2"],
      ["net", "error", "p2"],
    ] as const) {
      const rows = checkPointRows(
        answerLastShotRows(seeded, "u", "u3", answer),
        "u",
        "now",
      );
      if ("error" in rows) throw new Error(rows.error);
      expect(rows[0]).toMatchObject({ checkedAt: "now", ending, winner });
    }
  });

  test("a point short of a second serve is refused, with nothing to ask", () => {
    const fault = {
      ...unnamed("In"),
      shots: [shot("u1", 1, true, "First Serve", "Out", 10)],
    };
    expect(checkPointRows(toLabelPoints([fault]), "u", "now")).toMatchObject({
      asks: false,
    });
  });

  test("a point with no shot on the video is checked with its winner alone", () => {
    const bare = { ...unnamed("In"), shots: [] };
    const seeded = toLabelPoints([bare]);
    const rows = checkPointRows(seeded, "u", "now");
    if ("error" in rows) throw new Error(rows.error);
    expect(rows[0]).toEqual({ ...seeded[0], checkedAt: "now" });
    // Saved so, it opens checked, with nothing said to have been filled in.
    const source = [{ ...bare, cleaned: true }];
    const again = toLabelPoints(source);
    expect(again[0].checkedAt).not.toBeNull();
    expect(filledEndings(again, source)).toEqual([]);
  });

  test("a point checked before has its ending filled in, and the film says so", () => {
    const source = [{ ...unnamed("Net"), cleaned: true }];
    const seeded = toLabelPoints(source);
    expect(seeded[0]).toMatchObject({ ending: "error", winner: "p2" });
    expect(seeded[0].checkedAt).not.toBeNull();
    expect(filledEndings(seeded, source)).toEqual(["u"]);
    expect(toMatchPoints(seeded, seeded, source)[0].resultType).toBe(
      "Forehand Error",
    );
  });

  test("one whose shots disagree with its winner is to check again", () => {
    for (const last of ["In", ""]) {
      const source = [{ ...unnamed(last), cleaned: true }];
      const seeded = toLabelPoints(source);
      expect(seeded[0].checkedAt).toBeNull();
      expect(seeded[0].ending).toBeNull();
      expect(filledEndings(seeded, source)).toEqual([]);
      expect(toMatchPoints(seeded, seeded, source)[0]).toBe(source[0]);
    }
    const [lost] = toLabelPoints([
      { ...unnamed("Net"), wonByPlayer1: true, cleaned: true },
    ]);
    expect(lost.checkedAt).toBeNull();
    expect(lost.winner).toBe("p1");
  });

  test("unticking never asks for anything", () => {
    const seeded = toLabelPoints([unnamed("Net")]);
    const rows = checkPointRows(seeded, "u", null);
    if ("error" in rows) throw new Error(rows.error);
    expect(rows[0].checkedAt).toBeNull();
    expect(rows[0].ending).toBeNull();
  });
});

test.describe("Check match: the net clicked on a second serve", () => {
  test("it is a double fault, and every ball filed after it goes", () => {
    const dbl = pt({
      id: "d",
      gameNumber: 1,
      serverIsPlayer1: true,
      wonByPlayer1: true,
      resultType: "Forehand Winner",
      videoTime: 30,
      shots: [
        shot("d1", 1, true, "First Serve", "Out", 30),
        shot("d2", 2, true, "Second Serve", "In", 34),
        shot("d3", 3, false, "Backhand", "In", 35),
        shot("d4", 4, true, "Forehand", "In", 36),
        shot("d5", 5, false, "Backhand", "In", 37),
        shot("d6", 6, true, "Forehand", "In", 38),
      ],
    });
    const rows = netShotRows(toLabelPoints([dbl]), "d2", 0, "new");
    if ("error" in rows) throw new Error(rows.error);
    expect(rows[0].shots.find((s) => s.id === "d2")?.result).toBe("net");
    expect(
      rows[0].shots.filter((s) => s.status !== "deleted").map((s) => s.id),
    ).toEqual(["d1", "d2"]);
    // Lee double faulted: the point is Kai's.
    expect(rows[0].winner).toBe("p2");
  });
});

test.describe("Check match: a ball taken out of the air", () => {
  /** Kai's backhand lands at Lee's feet; Lee's forehand goes back deep. */
  const point = pt({
    id: "v",
    gameNumber: 1,
    serverIsPlayer1: true,
    wonByPlayer1: true,
    resultType: "Forehand Winner",
    videoTime: 10,
    shots: [
      shot("v1", 1, true, "First Serve", "In", 10),
      {
        ...shot("v2", 2, false, "Backhand", "In", 11),
        contactX: 1,
        contactY: 23,
        landingX: 0,
        landingY: 5,
      },
      {
        ...shot("v3", 3, true, "Forehand", "In", 12),
        contactX: 2,
        contactY: 3,
        landingX: 0,
        landingY: 20,
      },
    ],
  });
  const ends = (rows: LabelPoint[], id: string) => {
    const s = rows[0].shots.find((x) => x.id === id)!;
    return {
      contact: [s.contactX, s.contactY],
      landing: [s.landingX, s.landingY],
    };
  };
  const volleyed = () =>
    patchShotRows(toLabelPoints([point]), "v3", { stroke: "forehand_volley" });

  test("made a volley, the ball before it lands where the volley met it", () => {
    const rows = volleyed();
    expect(ends(rows, "v2").landing).toEqual([2, 3]);
    // The volley's own ends are as they were.
    expect(ends(rows, "v3")).toEqual({ contact: [2, 3], landing: [0, 20] });
  });

  test("the volley's hit moved on the court takes that landing with it", () => {
    const rows = placeShotRows(volleyed(), "v3", "contact", { x: 1, y: 4 });
    expect(ends(rows, "v3").contact).toEqual([1, 4]);
    expect(ends(rows, "v2").landing).toEqual([1, 4]);
  });

  test("and the landing moved takes the volley's hit with it", () => {
    const rows = placeShotRows(volleyed(), "v2", "landing", { x: 0.5, y: 6 });
    expect(ends(rows, "v2").landing).toEqual([0.5, 6]);
    expect(ends(rows, "v3").contact).toEqual([0.5, 6]);
  });

  /** v3 read as a volley by the analysis, met away from v2's bounce. */
  const seededVolley = () =>
    toLabelPoints([
      {
        ...point,
        shots: point.shots!.map((s) =>
          s.id === "v3" ? { ...s, shotType: "Volley" } : s,
        ),
      },
    ]);

  test("a volley the analysis had apart joins the landing placed before it", () => {
    const before = seededVolley();
    expect(ends(before, "v2").landing).not.toEqual(ends(before, "v3").contact);
    const rows = placeShotRows(before, "v2", "landing", { x: 0.5, y: 6 });
    expect(ends(rows, "v3").contact).toEqual([0.5, 6]);
    // Where the volley itself went is untouched.
    expect(ends(rows, "v3").landing).toEqual([0, 20]);
  });

  test("and the landing joins the volley's hit placed after it", () => {
    const rows = placeShotRows(seededVolley(), "v3", "contact", { x: 1, y: 4 });
    expect(ends(rows, "v2").landing).toEqual([1, 4]);
  });

  test("a hit dragged over the net turns the volley after it, spot and all", () => {
    const rows = placeShotRows(seededVolley(), "v2", "contact", { x: 1, y: 1 });
    // Its own hit about the middle, not dropped onto v2's bounce.
    expect(ends(rows, "v3").contact).toEqual([-2, 20.77]);
  });

  test("a direction picked leaves a volley's measured hit alone", () => {
    const rows = patchShotRows(seededVolley(), "v2", {
      landing_x: 1,
      landing_y: 5,
    });
    expect(ends(rows, "v3").contact).toEqual([2, 3]);
  });

  test("a groundstroke's ends are its own", () => {
    const rows = placeShotRows(toLabelPoints([point]), "v3", "contact", {
      x: 1,
      y: 4,
    });
    expect(ends(rows, "v2").landing).toEqual([0, 5]);
  });
});

test.describe("Check match: a combined point's film", () => {
  /** One rally the analysis cut in two: 10 s to 15 s, then 20 s to 28 s. */
  const halves = [
    { ...ace("h1", 1, 10), duration: 5 },
    { ...ace("h2", 1, 20), duration: 8 },
    { ...ace("h3", 1, 40), duration: 4 },
  ];
  const combined = (pointId: string, direction: "above" | "below") => {
    const seeded = toLabelPoints(halves);
    const plan = planPointCombine(seeded, pointId, direction);
    if ("error" in plan) throw new Error(plan.error);
    return toMatchPoints(applyPointCombine(seeded, plan.write), seeded, halves);
  };

  test("it runs from the first point's start to the second point's end", () => {
    for (const back of [combined("h1", "below"), combined("h2", "above")]) {
      expect(back.map((p) => p.shots?.length)).toEqual([2, 1]);
      expect([back[0].videoTime, back[0].duration]).toEqual([10, 18]);
      // The point after them is as it was.
      expect([back[1].videoTime, back[1].duration]).toEqual([40, 4]);
    }
  });
});

test.describe("Check match: a point's length follows its shots", () => {
  /** Emon v Sivertsen, point 51: a fault, then a serve the analysis saw nobody return. */
  const lone = pt({
    id: "l",
    resultType: "Service Winner",
    rallyLength: 1,
    videoTime: 10,
    duration: 8,
    shots: [
      { ...shot("l1", 0, true, "First Serve", "Net", 10) },
      shot("l2", 1, true, "Second Serve", "In", 14),
    ],
  });
  const rally = pt({
    id: "r",
    resultType: "Forehand Error",
    rallyLength: 2,
    videoTime: 20,
    duration: 8,
    shots: [
      shot("r1", 1, false, "Backhand", "In", 20),
      shot("r2", 2, true, "Forehand", "In", 21),
    ],
  });
  const label = (p: MatchPoint) => pointResultLabel(p, { isDerived: true });

  test("untouched, a serve nobody returned is still an ace", () => {
    const seeded = toLabelPoints([lone]);
    const [back] = toMatchPoints(
      seeded.map((r) => ({ ...r, checkedAt: "now" })),
      seeded,
      [lone],
    );
    expect(back.rallyLength).toBe(1);
    expect(label(back)).toBe("Ace");
  });

  test("called not a point, it says so and not ace", () => {
    const seeded = toLabelPoints([lone]);
    const [back] = toMatchPoints(
      seeded.map((r) => ({ ...r, ending: "not_a_point" as const })),
      seeded,
      [lone],
    );
    expect(label(back)).toBe("Not a point");
  });

  test("a missed return added after the serve: two shots, a service winner", () => {
    const seeded = toLabelPoints([lone]);
    const added = addShotRows(seeded, "l", "l2", "new");
    if ("error" in added) throw new Error(added.error);
    const out = callShotRows(added, "new", { result: "out" });
    const [back] = toMatchPoints(out, seeded, [lone]);
    // The fault is not counted, as a save does not count it.
    expect(back.shots).toHaveLength(3);
    expect(back.rallyLength).toBe(2);
    expect(label(back)).toBe("Service Winner");
  });

  test("a lone serve combined with its rally counts both", () => {
    const seeded = toLabelPoints([lone, rally]);
    const plan = planPointCombine(seeded, "l", "below");
    if ("error" in plan) throw new Error(plan.error);
    const [back] = toMatchPoints(
      applyPointCombine(seeded, plan.write),
      seeded,
      [lone, rally],
    );
    expect(back.rallyLength).toBe(3);
    expect(label(back)).not.toBe("Ace");
  });
});

test.describe("Check match: a ball placed on the court", () => {
  /** Lee serves; the third ball is a measured forehand, in, then two more. */
  const rally = pt({
    id: "r",
    gameNumber: 1,
    serverIsPlayer1: true,
    wonByPlayer1: true,
    resultType: "Forehand Winner",
    videoTime: 10,
    shots: [
      shot("r1", 1, true, "First Serve", "In", 10),
      shot("r2", 2, false, "Backhand", "In", 11),
      {
        ...shot("r3", 3, true, "Forehand", "In", 12),
        contactX: 1,
        contactY: -0.3,
        landingX: 0,
        landingY: 20,
      },
      shot("r4", 4, false, "Backhand", "In", 13),
      shot("r5", 5, true, "Forehand", "In", 14),
    ],
  });
  const liveShots = (rows: LabelPoint[]) =>
    rows[0].shots.filter((s) => s.status !== "deleted").map((s) => s.id);

  test("placed out, it is called out and the balls after it go, as a call does", () => {
    const rows = placeShotRows(toLabelPoints([rally]), "r3", "landing", {
      x: 8,
      y: 20,
    });
    const placed = rows[0].shots.find((s) => s.id === "r3");
    expect(placed?.result).toBe("out");
    expect([placed?.landingX, placed?.landingY]).toEqual([8, 20]);
    expect(liveShots(rows)).toEqual(["r1", "r2", "r3"]);
    // Lee missed, so the point is Kai's.
    expect(rows[0].winner).toBe("p2");
  });

  test("placed back in, the balls after it come back", () => {
    const out = placeShotRows(toLabelPoints([rally]), "r3", "landing", {
      x: 8,
      y: 20,
    });
    const back = placeShotRows(out, "r3", "landing", { x: 0, y: 20 });
    expect(back[0].shots.find((s) => s.id === "r3")?.result).toBe("in");
    expect(liveShots(back)).toEqual(["r1", "r2", "r3", "r4", "r5"]);
  });

  test("moved within the court, nothing else changes", () => {
    const rows = placeShotRows(toLabelPoints([rally]), "r3", "landing", {
      x: 2,
      y: 19,
    });
    expect(liveShots(rows)).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(rows[0].winner).toBe("p1");
  });
});

test.describe("Check match: game won, asked on the bands (variant D)", () => {
  const source = [
    ace("q1", 1, 1),
    ace("q2", 1, 2),
    ace("q3", 1, 3),
    ace("q4", 1, 4),
    ace("q5", 1, 5, false),
    ace("q6", 2, 6, false),
  ];

  function ask(serveSides: Record<string, "deuce" | "ad"> = {}) {
    const rows = toLabelPoints(source);
    const scores = labelScores(rows, false);
    return overflowBandQuestions(
      gameOverflow(rows, false),
      scores.games,
      rows,
      serveSides,
    );
  }

  test("game 1 has one point too many; game 2 offers to take it", () => {
    const q = ask();
    const g1 = q.get(gameKey({ setNumber: 1, gameNumber: 1 }));
    const g2 = q.get(gameKey({ setNumber: 1, gameNumber: 2 }));
    expect(g1?.text).toBe("One point too many");
    expect(g1?.actions).toEqual([
      { kind: "recheck", label: "Recheck", pointId: "q1" },
    ]);
    expect(g2?.text).toBe("Point 5 may start here");
    expect(g2?.actions).toEqual([
      { kind: "move", label: "Move it here", fromPointId: "q5" },
    ]);
  });

  test("the room's list prints no point numbers, so its questions name none", () => {
    const rows = toLabelPoints(source);
    const q = overflowBandQuestions(
      gameOverflow(rows, false),
      labelScores(rows, false).games,
      rows,
      {},
      false,
    );
    const g1 = q.get(gameKey({ setNumber: 1, gameNumber: 1 }));
    const g2 = q.get(gameKey({ setNumber: 1, gameNumber: 2 }));
    expect(g2?.text).toBe("Starts a point earlier?");
    for (const text of [g1?.text, g1?.title, g2?.text, g2?.title]) {
      expect(text).not.toMatch(/[Pp]oints? \d/);
    }
    expect(g1?.title).toBe("Game 1 was won before its last point.");
    expect(g2?.title).toBe(
      "Game 1 was won before its last point.\nYes moves it here.",
    );
  });

  test("an ad-side leftover cannot open game 2: only Recheck", () => {
    const q = ask({ q5: "ad" });
    expect(q.get(gameKey({ setNumber: 1, gameNumber: 2 }))).toBeUndefined();
    const g1 = q.get(gameKey({ setNumber: 1, gameNumber: 1 }));
    expect(g1?.actions.map((a) => a.kind)).toEqual(["recheck"]);
    expect(g1?.title).toMatch(/ad side/);
  });

  test("a leftover called not a point asks nothing", () => {
    const rows = toLabelPoints(source).map((p) =>
      p.id === "q5" ? { ...p, ending: "not_a_point" as const } : p,
    );
    const scores = labelScores(rows, false);
    const q = overflowBandQuestions(
      gameOverflow(rows, false),
      scores.games,
      rows,
    );
    expect(q.size).toBe(0);
  });
});

test("compare mode: rows the film has no score for are scored from themselves", () => {
  const film = (id: string, setNumber: number, server: boolean) =>
    ({
      id,
      setNumber,
      gameNumber: setNumber,
      serverIsPlayer1: server,
      setScore: "0-0",
      gameScore: "0-0",
      pointScore: "0-0",
    }) as Parameters<typeof withMovedScores>[0][number];
  const row = (id: string, set: number, winner: "p1" | "p2") => ({
    id,
    status: "unchanged" as const,
    setNumber: set,
    gameNumber: set,
    server: set === 1 ? ("p1" as const) : ("p2" as const),
    winner,
    ending: "winner" as const,
  });
  const scores = labelScores(
    [
      row("a", 1, "p1"),
      row("b", 1, "p1"),
      row("c", 2, "p2"),
      row("d", 2, "p1"),
    ],
    true,
  );
  const read = withMovedScores(
    [
      film("a", 1, true),
      film("b", 1, true),
      film("c", 2, false),
      film("d", 2, false),
    ],
    null,
    scores,
  );
  expect(read.map((p) => p.pointScore)).toEqual(["0-0", "15-0", "0-0", "15-0"]);
  // The server's count first: player 2 serves the second set, a set down.
  expect(read.map((p) => p.setScore)).toEqual(["0-0", "0-0", "0-1", "0-1"]);
  // Raw game 2 is the second set's first.
  expect(read.map((p) => p.gameNumber)).toEqual([1, 1, 1, 1]);
});

test("a match checked before shows the games as counted now", () => {
  const row = (id: string, game: number, winner: "p1" | "p2") => ({
    id,
    status: "unchanged" as const,
    setNumber: 1,
    gameNumber: game,
    server: "p1" as const,
    winner,
    ending: "winner" as const,
  });
  const scores = labelScores([row("a", 1, "p1"), row("b", 2, "p2")], true);
  const film = ["a", "b"].map(
    (id, i) =>
      ({
        id,
        setNumber: 1,
        gameNumber: i + 1,
        serverIsPlayer1: true,
        gameScore: "0-0",
        gameScoreRaw: "0-0",
        pointScoreRaw: "0-0",
      }) as Parameters<typeof withMovedScores>[0][number],
  );
  const games = (recount: boolean) =>
    withMovedScores(film, scores, scores, recount).map((p) => p.gameScore);
  // Nothing moved: the analysis's own reading stands.
  expect(games(false)).toEqual(["0-0", "0-0"]);
  // A saved check's count is counted again.
  expect(games(true)).toEqual(["0-0", "1-0"]);
});

test.describe("the point ended here", () => {
  const rally = () =>
    toLabelPoints([
      pt({
        id: "m",
        resultType: "Forehand Winner",
        wonByPlayer1: true,
        shots: [
          shot("m1", 1, true, "First Serve", "In", 10),
          shot("m2", 2, false, "Forehand", "In", 11),
          shot("m3", 3, true, "Forehand", "In", 12),
          shot("m4", 4, false, "Backhand", "In", 13),
        ],
      }),
    ]);
  const ended = (rows: LabelPoint[], id: string) => {
    const next = endPointRows(rows, "m", id, "new");
    if ("error" in next) throw new Error(next.error);
    return next;
  };

  test("calls the ball out, deletes what follows and settles who won", () => {
    const [m, ...rest] = ended(rally(), "m2");
    expect(rest).toEqual([]);
    expect(m.shots.map((s) => [s.result, s.status])).toEqual([
      ["in", "kept"],
      ["out", "edited"],
      ["in", "deleted"],
      ["in", "deleted"],
    ]);
    // m2 was player 2's: a service winner, player 1's, as a missed return is.
    expect(m.winner).toBe("p1");
    expect(m.ending).toBe("service_winner");
  });

  test("a deleted shot goes back as it was", () => {
    const [m] = restoreShotRows(ended(rally(), "m2"), "m3");
    expect(m.shots[2].status).toBe("kept");
  });

  test("a serve after it starts a point of its own", () => {
    const rows = rally();
    rows[0].shots[2] = { ...rows[0].shots[2], stroke: "first_serve" };
    const next = ended(rows, "m2");
    expect(
      next.map((p) =>
        p.shots.filter((s) => s.status !== "deleted").map((s) => s.id),
      ),
    ).toEqual([
      ["m1", "m2"],
      ["m3", "m4"],
    ]);
  });
});

test.describe("a call takes the dead balls after it", () => {
  const rally = (n: number) =>
    toLabelPoints([
      pt({
        id: "m",
        resultType: "Forehand Winner",
        wonByPlayer1: n % 2 === 1,
        shots: Array.from({ length: n }, (_, i) =>
          shot(
            `m${i + 1}`,
            i + 1,
            i % 2 === 0,
            i === 0 ? "First Serve" : "Forehand",
            "In",
            10 + i,
          ),
        ),
      }),
    ]);
  const call = (rows: LabelPoint[], id: string, result: "in" | "out" | "net") =>
    callShotRows(rows, id, { result, result_called: true });
  const live = (rows: LabelPoint[]) =>
    rows[0].shots.filter((s) => s.status !== "deleted").map((s) => s.id);

  test("one or two go; called in again, they come back", () => {
    const out = call(rally(5), "m3", "out");
    expect(live(out)).toEqual(["m1", "m2", "m3"]);
    expect([out[0].winner, out[0].ending]).toEqual(["p2", "error"]);
    const net = call(out, "m3", "net");
    expect(live(net)).toEqual(["m1", "m2", "m3"]);
    expect(live(call(net, "m3", "in"))).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });

  test("three or more stay", () => {
    expect(live(call(rally(6), "m3", "out"))).toHaveLength(6);
  });

  test("a shot deleted by hand stays deleted", () => {
    const cut = deleteShotRows(rally(4), "m4");
    const round = call(call(cut, "m3", "out"), "m3", "in");
    expect(live(round)).toEqual(["m1", "m2", "m3"]);
  });
});

test("deleting a shot the cleaner added takes it out whole, nothing left greyed", () => {
  const rows = toLabelPoints([
    pt({
      id: "p1",
      shots: [
        shot("s1", 1, true, "First Serve", "In", 10),
        shot("s2", 2, false, "Backhand", "In", 12),
      ],
    }),
  ]);
  const added = addShotRows(rows, "p1", "s2", "new");
  if ("error" in added) throw new Error(added.error);
  expect(added[0].shots.map((s) => s.id)).toEqual(["s1", "s2", "new"]);
  const after = deleteShotRows(added, "new");
  expect(after[0].shots.map((s) => s.id)).toEqual(["s1", "s2"]);
  // One the analysis read stays, marked, to be put back.
  const cut = deleteShotRows(rows, "s2");
  expect(cut[0].shots.map((s) => s.status)).toEqual(["kept", "deleted"]);
});

test.describe("games put their own boundaries right, once checked", () => {
  // Game 1 runs a point long (p1 wins four, then a fifth filed with them);
  // game 2 is p2's serve.
  const game = (checked: boolean) => {
    const rows = toLabelPoints(
      [1, 2, 3, 4, 5, 6, 7].map((n) =>
        pt({
          id: `q${n}`,
          pointNumber: n,
          videoTime: n * 10,
          setNumber: 1,
          gameNumber: n <= 5 ? 1 : 2,
          serverIsPlayer1: n <= 5,
          wonByPlayer1: true,
          resultType: "Ace",
          shots: [],
        }),
      ),
    );
    return rows.map((p) => (checked ? { ...p, checkedAt: "now" } : p));
  };
  const games = (rows: LabelPoint[]) => rows.map((p) => p.gameNumber);

  test("unchecked, a game that runs long is left for the cleaner", () => {
    const rows = game(false);
    expect(settleGameRows(rows, true)).toBe(rows);
  });

  test("checked, its extra point moves on to the next game", () => {
    const after = settleGameRows(game(true), true);
    expect(games(after)).toEqual([1, 1, 1, 1, 2, 2, 2]);
  });

  test("a game the cleaner said is right keeps its count", () => {
    const rows = game(true).map((p) =>
      p.id === "q1" ? { ...p, dismissed: [GAME_RIGHT_KEY] } : p,
    );
    expect(games(settleGameRows(rows, true))).toEqual([1, 1, 1, 1, 1, 2, 2]);
  });
});

test.describe("one player serves a game", () => {
  const served = (n: number, serverIsPlayer1: boolean, serveByP1 = true) =>
    pt({
      id: `v${n}`,
      pointNumber: n,
      videoTime: n * 10,
      setNumber: 1,
      gameNumber: 1,
      serverIsPlayer1,
      wonByPlayer1: true,
      resultType: "Forehand Winner",
      shots: [
        shot(`v${n}a`, 1, serveByP1, "First Serve", "In", n * 10),
        shot(`v${n}b`, 2, !serveByP1, "Backhand", "In", n * 10 + 1),
        shot(`v${n}c`, 3, serveByP1, "Forehand", "In", n * 10 + 2),
      ],
    });

  test("a point filed under the other server takes the game's", () => {
    const rows = toLabelPoints([
      served(1, true),
      served(2, true),
      served(3, false),
      served(4, true),
    ]);
    const after = settleServerRows(rows);
    expect(after.map((p) => p.server)).toEqual(["p1", "p1", "p1", "p1"]);
    // Its strokes already had p1 serving, so nobody changes hands.
    expect(after[2].winner).toBe("p1");
    expect(after[2].shots.map((s) => s.hitter)).toEqual(["p1", "p2", "p1"]);
  });

  test("a point hit the other way round changes hands whole", () => {
    const rows = toLabelPoints([
      served(1, true),
      served(2, true),
      served(3, true, false),
      served(4, true),
    ]);
    const after = settleServerRows(rows);
    expect(after[2].shots.map((s) => s.hitter)).toEqual(["p1", "p2", "p1"]);
    expect(after[2].winner).toBe("p2");
    // The rest of the game is as it was.
    expect(after[0]).toBe(rows[0]);
  });

  test("a serve given to the other player carries its point and its game", () => {
    // Two points of p1's game. The cleaner says point 1's serve was p2's.
    const rows = toLabelPoints([served(1, true), served(2, true)]);
    const after = hitterRows(rows, "v1a", "p2");
    // The whole game is p2's to serve, and both points changed hands.
    expect(after.map((p) => p.server)).toEqual(["p2", "p2"]);
    expect(after[0].shots.map((s) => s.hitter)).toEqual(["p2", "p1", "p2"]);
    expect(after[0].winner).toBe("p2");
    expect(after[1].shots.map((s) => s.hitter)).toEqual(["p2", "p1", "p2"]);
  });

  test("any other shot given to the other player is only itself", () => {
    const rows = toLabelPoints([served(1, true)]);
    const after = hitterRows(rows, "v1c", "p2");
    expect(after[0].shots.map((s) => s.hitter)).toEqual(["p1", "p2", "p2"]);
    expect(after[0].server).toBe("p1");
  });

  test("half a game each is two games in one: left for the cleaner", () => {
    const rows = toLabelPoints([
      served(1, true),
      served(2, true),
      served(3, false, false),
      served(4, false, false),
    ]);
    expect(settleServerRows(rows)).toBe(rows);
  });
});

test.describe("who serves, game to game and through a tiebreak", () => {
  // One point: a serve and a return, hit by whoever is given.
  const point = (
    id: string,
    game: number,
    serverIsPlayer1: boolean,
    serveByP1: boolean,
  ) =>
    pt({
      id,
      pointNumber: 1,
      videoTime: 10,
      setNumber: 1,
      gameNumber: game,
      serverIsPlayer1,
      wonByPlayer1: true,
      resultType: "Ace",
      shots: [shot(`${id}s`, 1, serveByP1, "First Serve", "In", 10)],
    });

  test("two games in a row under one server: the serves say which is wrong", () => {
    // Game 2 is filed under p1 like game 1, but every serve in it is p2's.
    const rows = toLabelPoints([
      point("a1", 1, true, true),
      point("a2", 1, true, true),
      point("b1", 2, true, false),
      point("b2", 2, true, false),
    ]);
    const after = settleServeOrderRows(rows);
    expect(after.map((p) => p.server)).toEqual(["p1", "p1", "p2", "p2"]);
    // Nobody's strokes changed hands.
    expect(after[2].shots[0].hitter).toBe("p2");
  });

  test("a tiebreak is served one, then two each", () => {
    // Game 13, the servers stored as if it were an ordinary game.
    const tiebreak = (checked: boolean) =>
      toLabelPoints(
        [true, false, false, true, true].map((byP1, i) =>
          point(`t${i + 1}`, 13, true, byP1),
        ),
      ).map((p) => (checked ? { ...p, checkedAt: "now" } : p));
    expect(tiebreak(false)[0].gameType).toBe("tiebreak");
    const after = settleServeOrderRows(tiebreak(false));
    // The serves already follow the order, so only `server` is written.
    expect(after.map((p) => p.server)).toEqual(["p1", "p2", "p2", "p1", "p1"]);
    expect(after.map((p) => p.shots[0].hitter)).toEqual([
      "p1",
      "p2",
      "p2",
      "p1",
      "p1",
    ]);
  });

  test("a tiebreak whose strokes would change hands waits until it is checked", () => {
    // Point 2's serve is filed as p1's: the order wants p2 there.
    const rows = (checked: boolean) =>
      toLabelPoints(
        [true, true, false, true, true].map((byP1, i) =>
          point(`u${i + 1}`, 13, true, byP1),
        ),
      ).map((p) => (checked ? { ...p, checkedAt: "now" } : p));
    const unchecked = rows(false);
    expect(settleServeOrderRows(unchecked)).toBe(unchecked);
    const after = settleServeOrderRows(rows(true));
    expect(after.map((p) => p.server)).toEqual(["p1", "p2", "p2", "p1", "p1"]);
    // Point 2 changed hands; the others were hit as the order says.
    expect(after.map((p) => p.shots[0].hitter)).toEqual([
      "p1",
      "p2",
      "p2",
      "p1",
      "p1",
    ]);
  });
});

test.describe("a game started at a point", () => {
  // Six points the analysis filed as one game, all under p1.
  const rows = () =>
    toLabelPoints(
      [1, 2, 3, 4, 5, 6].map((n) =>
        pt({
          id: `w${n}`,
          pointNumber: n,
          videoTime: n * 10,
          setNumber: 1,
          gameNumber: 1,
          serverIsPlayer1: true,
          wonByPlayer1: true,
          resultType: "Ace",
          shots: [],
        }),
      ),
    );

  test("it and the points after it become a new game, the other player's", () => {
    const after = startGameRows(rows(), "w5");
    if ("error" in after) throw new Error(after.error);
    const games = after.map((p) => p.gameNumber);
    expect(new Set(games.slice(0, 4)).size).toBe(1);
    expect(games[4]).toBe(games[5]);
    expect(games[4]).not.toBe(games[0]);
    expect(after.slice(4).map((p) => p.server)).toEqual(["p2", "p2"]);
  });

  test("the menu offers it mid-game, not on a game's first point", () => {
    const session = {
      rows: rows(),
      moveGameBoundary: () => {},
      startGame: () => {},
    };
    const labels = (id: string) =>
      gameMoves(
        session.rows.find((p) => p.id === id)!,
        session,
      ).map((m) => m.label);
    expect(labels("w3")).toContain("Start a game here");
    expect(labels("w1")).not.toContain("Start a game here");
  });
});

test.describe("a tiebreak the analysis read as games", () => {
  // Set 1 at 6–6 is not needed for the fold itself: three "games" of two
  // points each, the serve changing hands, as the analysis cuts a tiebreak.
  const cut = () =>
    toLabelPoints(
      [1, 2, 3, 4, 5, 6].map((n) =>
        pt({
          id: `x${n}`,
          pointNumber: n,
          videoTime: n * 10,
          setNumber: 1,
          gameNumber: 6 + Math.ceil(n / 2),
          pointScore: "0-0",
          serverIsPlayer1: Math.ceil(n / 2) % 2 === 1,
          wonByPlayer1: n % 2 === 1,
          resultType: "Ace",
          shots: [],
        }),
      ),
    );

  test("the game and the rest of its set become one tiebreak, served 1-2-2", () => {
    const after = tiebreakRows(cut(), "x1", "tiebreak");
    if ("error" in after) throw new Error(after.error);
    expect(new Set(after.map((p) => p.gameNumber)).size).toBe(1);
    expect(after.every((p) => p.gameType === "tiebreak")).toBe(true);
    expect(after.map((p) => p.server)).toEqual([
      "p1",
      "p2",
      "p2",
      "p1",
      "p1",
      "p2",
    ]);
    // And back: one player serves an ordinary game.
    const back = ordinaryGameRows(after, "x1");
    if ("error" in back) throw new Error(back.error);
    expect(back.every((p) => p.gameType === "game")).toBe(true);
    expect(new Set(back.map((p) => p.server)).size).toBe(1);
  });

  test("the menu says which: a tiebreak, a match tiebreak, or back", () => {
    const rows = cut();
    const session = {
      rows,
      makeTiebreak: () => {},
      makeOrdinaryGame: () => {},
    };
    const labels = (r: LabelPoint[], id: string) =>
      structureMoves(
        r.find((p) => p.id === id)!,
        { ...session, rows: r },
      ).map((m) => m.label);
    // Game 7 is the set's first on these rows: a deciding set's tiebreak.
    expect(labels(rows, "x1")).toContain("Make it a match tiebreak");
    expect(labels(rows, "x3")).toContain("Make it a tiebreak");
    const folded = tiebreakRows(rows, "x1", "tiebreak");
    if ("error" in folded) throw new Error(folded.error);
    expect(labels(folded, "x1")).toContain("Make it an ordinary game");
  });

  test("a saved tiebreak reads as one again: its points are counted, not 15s", () => {
    const [a, b] = toLabelPoints([
      pt({
        id: "s1",
        setNumber: 2,
        gameNumber: 5,
        pointScore: "3-2",
        shots: [],
      }),
      pt({
        id: "s2",
        setNumber: 3,
        gameNumber: 1,
        pointScore: "7-5",
        shots: [],
      }),
    ]);
    expect(a.gameType).toBe("tiebreak");
    expect(b.gameType).toBe("match_tiebreak");
    const [c] = toLabelPoints([
      pt({
        id: "s3",
        setNumber: 1,
        gameNumber: 2,
        pointScore: "40-AD",
        shots: [],
      }),
    ]);
    expect(c.gameType).toBe("game");
  });
});

test.describe("a point the analysis never saw", () => {
  const two = () =>
    toLabelPoints([
      pt({
        id: "m1",
        pointNumber: 1,
        shots: [
          shot("m1a", 1, true, "First Serve", "In", 10),
          shot("m1b", 2, false, "Backhand", "In", 12),
        ],
      }),
      pt({
        id: "m2",
        pointNumber: 2,
        shots: [shot("m2a", 1, true, "First Serve", "In", 30)],
      }),
    ]);

  test("is added between its neighbours, with its serve, halfway across the gap", () => {
    const after = insertPointRows(two(), "m1", "after", "new", "new-serve");
    if ("error" in after) throw new Error(after.error);
    expect(after.map((p) => p.id)).toEqual(["m1", "new", "m2"]);
    expect(after.map((p) => p.pointIndex)).toEqual([0, 1, 2]);
    const made = after[1];
    expect(made).toMatchObject({
      status: "added",
      setNumber: 1,
      gameNumber: 1,
      server: "p1",
      winner: null,
    });
    expect(made.shots).toHaveLength(1);
    expect(made.shots[0]).toMatchObject({
      hitter: "p1",
      stroke: "first_serve",
      // The first point ends at 12 and the next starts at 30.
      videoTime: 21,
    });
    // Above the first point: a few seconds before it.
    const above = insertPointRows(two(), "m1", "before", "n2", "n2s");
    if ("error" in above) throw new Error(above.error);
    expect(above[0].id).toBe("n2");
    expect(above[0].shots[0].videoTime).toBe(7);
  });

  test("an added point called not a point is simply gone, as an added shot is", () => {
    const added = insertPointRows(two(), "m1", "after", "new", "new-serve");
    if ("error" in added) throw new Error(added.error);
    const gone = patchPointRows(added, "new", { ending: "not_a_point" });
    expect(gone.map((p) => p.id)).toEqual(["m1", "m2"]);
    expect(gone.map((p) => p.pointIndex)).toEqual([0, 1]);
    // A point of the analysis's stays, greyed, to be counted again.
    const kept = patchPointRows(added, "m2", { ending: "not_a_point" });
    expect(kept.map((p) => p.id)).toEqual(["m1", "new", "m2"]);
    expect(kept[2].ending).toBe("not_a_point");
    // So does an added point called a let: only "not a point" removes it.
    const let_ = patchPointRows(added, "new", { ending: "let_replayed" });
    expect(let_.map((p) => p.id)).toEqual(["m1", "new", "m2"]);
  });

  test("the menu offers it on any point", () => {
    const rows = two();
    const labels = structureMoves(rows[0], {
      rows,
      insertPoint: () => {},
    }).map((m) => m.label);
    expect(labels).toEqual(["Add a point above", "Add a point below"]);
  });
});

test.describe("a game given to the other player", () => {
  const game = () =>
    toLabelPoints(
      [1, 2].map((n) =>
        pt({
          id: `y${n}`,
          pointNumber: n,
          videoTime: n * 10,
          serverIsPlayer1: true,
          wonByPlayer1: true,
          resultType: "Forehand Winner",
          shots: [
            shot(`y${n}a`, 1, true, "First Serve", "In", n * 10),
            shot(`y${n}b`, 2, false, "Backhand", "In", n * 10 + 1),
            shot(`y${n}c`, 3, true, "Forehand", "In", n * 10 + 2),
          ],
        }),
      ),
    );

  test("every point takes the new server, and changes hands with it", () => {
    const after = switchGameServerRows(game(), "y2");
    if ("error" in after) throw new Error(after.error);
    expect(after.map((p) => p.server)).toEqual(["p2", "p2"]);
    expect(after[0].shots.map((s) => s.hitter)).toEqual(["p2", "p1", "p2"]);
    expect(after[0].winner).toBe("p2");
    // Twice is where it began.
    const back = switchGameServerRows(after, "y1");
    if ("error" in back) throw new Error(back.error);
    expect(back.map((p) => p.server)).toEqual(["p1", "p1"]);
    expect(back[0].winner).toBe("p1");
  });

  test("the menu names who it goes to", () => {
    const rows = game();
    const moves = structureMoves(
      rows[0],
      { rows, switchGameServer: () => {} },
      { p1: "Lee", p2: "Kim" },
    );
    expect(moves).toContainEqual(
      expect.objectContaining({
        label: "Switch server to Kim",
        description: "Kim serves this game",
      }),
    );
  });
});

test.describe("Check match: a shot that may have ended the point", () => {
  const LONG = { contactX: 0, contactY: 0, landingX: 0, landingY: 26 };
  /** A rally of `types`, whose shots all read in but `long`, past the baseline. */
  const rally = (types: string[], long: number) =>
    toLabelPoints([
      pt({
        id: "e",
        pointNumber: 1,
        setNumber: 1,
        gameNumber: 1,
        videoTime: 10,
        shots: types.map((type, i) => ({
          ...shot(`e${i}`, i + 1, i % 2 === 0, type, "In", 10 + i),
          ...(i === long ? LONG : {}),
          ...(i === long ? { result: "Out" } : {}),
        })),
      }),
    ]);
  const ask = (rows: LabelPoint[]) => {
    const ended: unknown[] = [];
    const hint = cleanHints(
      rows[0],
      roomMarks(rows),
      { p1: "Lee", p2: "Kim" },
      {
        calls: {},
        onPatchPoint: () => {},
        onPatchShot: () => {},
        operations: {},
        onEndPointAt: (...args: unknown[]) => ended.push(args),
        onCallShot: () => {},
        onSettlePoint: () => {},
      } as unknown as Parameters<typeof cleanHints>[3],
    ).find((h) => h.code === "shot_after_point_end");
    if (!hint) return null;
    hint.actions[0].run();
    return {
      label: askedWords(hint.label, { p1: "Lee", p2: "Kim" }),
      yes: answersOf(hint).map((a) => a.words),
      detail: hint.detail,
      ended,
    };
  };

  test("reads out, nobody called it: was it out?", () => {
    const rows = rally(["First Serve", "Backhand", "Forehand", "Backhand"], 2);
    expect(ask(rows)).toEqual({
      label: "Was this shot out?",
      yes: ["Yes, end point"],
      detail:
        "It looks out, but another shot follows. Yes ends the point here and removes it.",
      ended: [["e", "e2"]],
    });
  });

  test("called out by the player, with shots left: what of them", () => {
    const rows = callShotRows(
      rally(["First Serve", ...Array(5).fill("Forehand")], -1),
      "e1",
      { result: "out", result_called: true },
    );
    expect(ask(rows)).toMatchObject({
      label: "Remove the next 4 shots?",
      yes: ["Yes"],
      detail:
        "You called this out, so the point is over, but 4 more shots follow.",
    });
  });

  test("called in the net, with a serve among them: a new point", () => {
    const rows = callShotRows(
      rally(
        ["First Serve", "Backhand", "Forehand", "First Serve", "Backhand"],
        -1,
      ),
      "e1",
      { result: "net", result_called: true },
    );
    const asked = ask(rows);
    expect(asked).toMatchObject({
      label: "New point at the next serve?",
      yes: ["Yes"],
    });
    expect(asked!.detail).toContain("You called this in the net");
  });
});

test.describe("a serve called a let takes in the point it was replayed as", () => {
  /** A serve from `x`, and the return of it. */
  const served = (id: string, x: number, at: number, p1 = true) =>
    pt({
      id,
      resultType: "Forehand Error",
      wonByPlayer1: p1,
      videoTime: at,
      shots: [
        {
          ...shot(`${id}s1`, 1, p1, "First Serve", "In", at),
          contactX: x,
          contactY: 0,
        },
        shot(`${id}s2`, 2, !p1, "Forehand", "Out", at + 1),
      ],
    });
  const LET = { result: "let", result_called: true } as const;
  const rowsOf = (...points: ReturnType<typeof served>[]) =>
    toLabelPoints(points);
  const live = (rows: LabelPoint[]) =>
    rows
      .filter((p) => p.status !== "deleted")
      .map((p) =>
        p.shots.filter((s) => s.status !== "deleted").map((s) => s.id),
      );

  test("same side, same server: one point, the swing at the let gone", () => {
    const before = rowsOf(served("a", 1, 10), served("b", 1, 30));
    const after = callAndCombineRows(before, "as1", LET);
    expect(live(after)).toEqual([["as1", "bs1", "bs2"]]);
    expect(after[0].shots[0].result).toBe("let");
    expect([after[0].winner, after[0].ending]).toEqual([
      before[1].winner,
      before[1].ending,
    ]);
    expect(combinedByLet(before, after)).toBe(true);
  });

  test("the other side is the next point: both stay", () => {
    const before = rowsOf(served("a", 1, 10), served("b", -1, 30));
    const after = callAndCombineRows(before, "as1", LET);
    expect(live(after)).toHaveLength(2);
    expect(combinedByLet(before, after)).toBe(false);
  });

  test("another call, another server or no known side combines nothing", () => {
    const same = rowsOf(served("a", 1, 10), served("b", 1, 30));
    expect(
      live(
        callAndCombineRows(same, "as1", { result: "out", result_called: true }),
      ),
    ).toHaveLength(2);
    const other = rowsOf(served("a", 1, 10), served("b", 1, 30, false));
    expect(live(callAndCombineRows(other, "as1", LET))).toHaveLength(2);
    const middle = rowsOf(served("a", 0, 10), served("b", 0, 30));
    expect(live(callAndCombineRows(middle, "as1", LET))).toHaveLength(2);
  });

  test("a let replayed inside its own point leaves the next alone", () => {
    const a = served("a", 1, 10);
    const again = {
      ...a,
      shots: [
        ...a.shots!,
        shot("as3", 3, true, "First Serve", "In", 20),
        shot("as4", 4, false, "Forehand", "Out", 21),
      ],
    };
    const before = rowsOf(again, served("b", 1, 30));
    expect(live(callAndCombineRows(before, "as1", LET))).toHaveLength(2);
  });

  test("it stays checked only when both were; by hand it says nothing", () => {
    const tick = (rows: LabelPoint[], ...ids: string[]) =>
      rows.map((p) =>
        ids.includes(p.id) ? { ...p, checkedAt: "2026-12-23" } : p,
      );
    const before = rowsOf(served("a", 1, 10), served("b", 1, 30));
    expect(
      callAndCombineRows(tick(before, "a"), "as1", LET)[0].checkedAt,
    ).toBeNull();
    expect(
      callAndCombineRows(tick(before, "a", "b"), "as1", LET)[0].checkedAt,
    ).not.toBeNull();
    const plan = planPointCombine(before, "a", "below");
    if ("error" in plan) throw new Error(plan.error);
    expect(combinedByLet(before, applyPointCombine(before, plan.write))).toBe(
      false,
    );
  });
});

test.describe("the serve after a let is the same serve again", () => {
  const point = (...serves: [string, string][]) =>
    toLabelPoints([
      pt({
        id: "m",
        resultType: "Forehand Error",
        wonByPlayer1: true,
        shots: [
          ...serves.map(([type, result], i) =>
            shot(`s${i + 1}`, i + 1, true, type, result, 10 + i * 10),
          ),
          shot("r", 9, false, "Forehand", "Out", 90),
        ],
      }),
    ]);
  const strokes = (rows: LabelPoint[]) => rows[0].shots.map((s) => s.stroke);
  const LET = { result: "let", result_called: true } as const;

  test("a second serve after a first serve's let becomes a first", () => {
    const rows = point(["First Serve", "Net"], ["Second Serve", "In"]);
    expect(strokes(callAndCombineRows(rows, "s1", LET))).toEqual([
      "first_serve",
      "first_serve",
      "forehand",
    ]);
  });

  test("a first serve after a second serve's let becomes a second", () => {
    const rows = point(
      ["First Serve", "Net"],
      ["Second Serve", "In"],
      ["First Serve", "In"],
    );
    expect(strokes(callAndCombineRows(rows, "s2", LET))).toEqual([
      "first_serve",
      "second_serve",
      "second_serve",
      "forehand",
    ]);
  });

  test("a second serve after a miss stays one", () => {
    const rows = point(
      ["First Serve", "In"],
      ["First Serve", "Out"],
      ["Second Serve", "In"],
    );
    expect(strokes(callAndCombineRows(rows, "s1", LET))).toEqual(strokes(rows));
  });
});

test.describe("a game won before its end", () => {
  const game = (n: number, wins: string, from = 0) =>
    [...wins].map((w, i) =>
      pt({
        id: `g${n}p${i + 1}`,
        gameNumber: n,
        pointNumber: from + i + 1,
        videoTime: (from + i) * 20,
        serverIsPlayer1: n % 2 === 1,
        wonByPlayer1: w === "1",
        shots: [
          shot(
            `g${n}s${i + 1}`,
            1,
            n % 2 === 1,
            "First Serve",
            "In",
            (from + i) * 20,
          ),
        ],
      }),
    );
  const asks = (first: string, second: string) => {
    const rows = toLabelPoints([
      ...game(1, first),
      ...game(2, second, first.length),
    ]);
    const { games } = labelScores(rows, true);
    const over = gameOverflow(rows, true);
    const asked = overflowBandQuestions(over, games, rows, {}, false);
    return neededMoves(asked, games).has(
      gameKey({ setNumber: 1, gameNumber: 2 }),
    );
  };

  test("a next game that adds up does not ask for its last points", () => {
    expect(asks("212121111222", "2222")).toBe(false);
  });

  test("a next game that is short a point does", () => {
    expect(asks("11112", "222")).toBe(true);
  });

  test("yes moves the points on past a dragged start", () => {
    const rows = toLabelPoints([...game(1, "11112"), ...game(2, "222", 5)]).map(
      (p) => (p.id.endsWith("p1") ? { ...p, gameStartLocked: true } : p),
    );
    const moved = moveLeftoverRows(rows, true, "g1p5");
    if ("error" in moved) throw new Error(moved.error);
    expect(moved.map((p) => p.gameNumber)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });
});

test.describe("a set that is over hands its extra games to the next one", () => {
  // Every game four points to love: [set, game number, who won it].
  const match = (games: [number, number, 1 | 2][]) => {
    let n = 0;
    return toLabelPoints(
      games.flatMap(([setNumber, gameNumber, winner], g) =>
        [1, 2, 3, 4].map(() => {
          n += 1;
          return pt({
            id: `w${n}`,
            pointNumber: n,
            videoTime: n * 10,
            setNumber,
            gameNumber,
            serverIsPlayer1: g % 2 === 1,
            wonByPlayer1: winner === 1,
            resultType: "Ace",
            shots: [],
          });
        }),
      ),
    );
  };
  const sets = (rows: LabelPoint[]) =>
    labelScores(rows, true).games.map((g) => g.setNumber);
  const first: (1 | 2)[] = [2, 2, 1, 2, 2, 2, 2];
  const record = { player1: [1, 6, 3], player2: [6, 0, 6] };

  test("1\u20136 with an eighth game in set 1: the eighth opens set 2", () => {
    const rows = match([
      ...first.map((w, i) => [1, i + 1, w] as [number, number, 1 | 2]),
      [1, 23, 1],
      ...[9, 10, 11, 12, 13].map((g) => [2, g, 1] as [number, number, 1 | 2]),
    ]);
    const after = settleSetRows(rows, true, record);
    expect(sets(after)).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    // Settled: nothing more to move, and the same rows come back.
    expect(settleSetRows(after, true, record)).toBe(after);
  });

  test("games numbered from 1 in each set never merge", () => {
    const rows = match([
      ...first.map((w, i) => [1, i + 1, w] as [number, number, 1 | 2]),
      [1, 8, 1],
      ...[1, 2, 3, 4, 8].map((g) => [2, g, 1] as [number, number, 1 | 2]),
    ]);
    const after = settleSetRows(rows, true, record);
    expect(sets(after)).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
  });

  test("no score entered, or no next set in it: left alone", () => {
    const rows = match([
      ...first.map((w, i) => [1, i + 1, w] as [number, number, 1 | 2]),
      [1, 8, 1],
    ]);
    expect(settleSetRows(rows, true, null)).toBe(rows);
    expect(settleSetRows(rows, true, { player1: [1], player2: [6] })).toBe(
      rows,
    );
  });

  test("a wrong winner earlier in the set holds it until it is put right", () => {
    const wrong: (1 | 2)[] = [2, 1, 1, 2, 2, 2, 2];
    const rows = match([
      ...wrong.map((w, i) => [1, i + 1, w] as [number, number, 1 | 2]),
      [1, 8, 1],
    ]);
    expect(settleSetRows(rows, true, record)).toBe(rows);
  });

  test("a set short of a game never takes one from a match tiebreak", () => {
    const won = (set: number, from: number, by: (1 | 2)[]) =>
      by.map((w, i) => [set, from + i, w] as [number, number, 1 | 2]);
    // 6-4, 3-6, 1-0 (10-8), the tiebreak still cut into games, and two games
    // of set 2 made one.
    const rows = match([
      ...won(1, 1, [1, 2, 1, 2, 1, 2, 1, 2, 1, 1]),
      ...won(2, 11, [2, 1, 2, 1, 2, 1, 2, 2, 2]),
      ...won(3, 20, [1, 2, 1]),
    ]).map((p) =>
      p.setNumber === 2 && p.gameNumber === 12 ? { ...p, gameNumber: 11 } : p,
    );
    const sets = (last: Partial<SetScore>) =>
      enteredMatchScore([
        { player1: 6, player2: 4 },
        { player1: 3, player2: 6 },
        { player1: 1, player2: 0, ...last },
      ]);
    const tiebreak = sets({ player1Tiebreak: 10, player2Tiebreak: 8 });
    expect(settleSetRows(rows, true, tiebreak)).toBe(rows);
    // Without the count it is a set of games, and the join runs.
    expect(settleSetRows(rows, true, sets({}))).not.toBe(rows);
  });
});

test.describe("Check match: the server carried on from a checked game", () => {
  /** Games filed under `servers`, four aces each, every serve theirs. */
  const games = (...servers: ("p1" | "p2")[]) =>
    toLabelPoints(
      servers.flatMap((server, g) =>
        [1, 2, 3, 4].map((n) => ({
          ...ace(`g${g + 1}${n}`, g + 1, g * 4 + n, server === "p1"),
          serverIsPlayer1: server === "p1",
        })),
      ),
    );
  const check = (rows: LabelPoint[], ...ids: string[]) =>
    rows.map((p) =>
      ids.includes(p.id) ? { ...p, checkedAt: "2026-12-24T00:00:00Z" } : p,
    );
  const servers = (rows: LabelPoint[]) =>
    rows.filter((_, i) => i % 4 === 0).map((p) => p.server);
  const FIRST = ["g11", "g12", "g13", "g14"];
  const carry = (before: LabelPoint[], after: LabelPoint[]) =>
    carryServerRows(before, after, true);

  test("the next game goes to the other player, and those after it follow", () => {
    const before = check(games("p1", "p1", "p2", "p1"), "g11");
    const after = carry(before, check(before, ...FIRST));
    expect(servers(after)).toEqual(["p1", "p2", "p1", "p2"]);
    // Whoever served it hit the serve, too.
    expect(after.find((p) => p.id === "g21")?.shots[0].hitter).toBe("p2");
  });

  test("not before every point of the game is checked", () => {
    const before = games("p1", "p1");
    const after = check(before, "g11");
    expect(carry(before, after)).toBe(after);
  });

  test("once: a server given back after stays, and so does a checked point's", () => {
    const done = check(games("p1", "p1"), ...FIRST);
    expect(carry(done, done)).toBe(done);
    const before = check(games("p1", "p1"), "g21");
    const after = check(before, ...FIRST);
    expect(carry(before, after)).toBe(after);
  });

  test("not from a game cut in two: both halves have its server, rightly", () => {
    const cut = games("p1", "p2", "p1", "p2").map((p) => ({
      ...p,
      // Game 1's last two points filed as a game of their own.
      gameNumber: ["g11", "g12"].includes(p.id) ? 1 : p.gameNumber! + 1,
    }));
    const after = check(cut, "g11", "g12");
    expect(carry(cut, after)).toBe(after);
  });

  test("a server the cleaner picked stands, and the games after it", () => {
    const picked = switchGameServerRows(games("p1", "p2", "p1"), "g21");
    if ("error" in picked) throw new Error(picked.error);
    const after = check(picked, ...FIRST);
    expect(servers(carry(picked, after))).toEqual(["p1", "p1", "p1"]);
  });

  test("a checked game given its other server carries that on", () => {
    const before = check(games("p1", "p2", "p1"), ...FIRST);
    const after = switchGameServerRows(before, "g11");
    if ("error" in after) throw new Error(after.error);
    expect(servers(carry(before, after))).toEqual(["p2", "p1", "p2"]);
  });
});
