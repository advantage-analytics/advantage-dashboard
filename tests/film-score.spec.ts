import { expect, test } from "@playwright/test";

import {
  absolutize,
  boardAt,
  footLine,
  initialSurname,
  pointWithWinner,
  gamesYouFirst,
  readGameScore,
  readPointScore,
  setTrackTone,
} from "@/components/dashboard/matches/match-detail/film/film-score";

import { pt } from "./fixtures/film-point";

/**
 * Scores are stored server-first and the board is drawn you-first. Both
 * re-orientations happen here and nowhere else; getting either wrong prints
 * the opponent's 40 in your row with nothing looking broken (guardrails §4).
 */

test.describe("absolutize", () => {
  test("server-first → player1/player2", () => {
    expect(absolutize("30-40", true)).toEqual({ player1: "30", player2: "40" });
    expect(absolutize("30-40", false)).toEqual({
      player1: "40",
      player2: "30",
    });
    expect(absolutize(null, true)).toBeNull();
    expect(absolutize("garbage", true)).toBeNull();
  });
});

test("initialSurname", () => {
  expect(initialSurname("Giacomo Revelli")).toBe("G. Revelli");
  expect(initialSurname("Timofey  Stepanov")).toBe("T. Stepanov");
  expect(initialSurname("Cher")).toBe("Cher");
});

test.describe("boardAt", () => {
  const sides = {
    youIsPlayer1: false,
    youName: "Timofey Stepanov",
    oppName: "Giacomo Revelli",
    sets: [
      { player1: 6, player2: 4, player1Tiebreak: null, player2Tiebreak: null },
      { player1: 6, player2: 4, player1Tiebreak: null, player2Tiebreak: null },
    ],
  };

  test("settled sets from the entered score, the live set from game_score, board cells you-first, point line server-first", () => {
    const point = pt({
      id: "p",
      setNumber: 2,
      serverIsPlayer1: true,
      gameScore: "3-5",
      pointScore: "30-40",
    });
    const board = boardAt(point, sides, {
      hasGameScore: true,
      hasPointScore: true,
    });
    expect(board.liveSet).toBe(1);
    expect(board.rows[0]).toEqual({
      name: "T. Stepanov",
      serving: false,
      sets: [6, 5],
      game: "40",
    });
    expect(board.rows[1]).toEqual({
      name: "G. Revelli",
      serving: true,
      sets: [4, 3],
      game: "30",
    });
    // Revelli (player1) serves at 30-40: the line reads the server's 30 first
    // even though the opponent's row is on top.
    expect(board.pointLine).toBe("30\u201340");
  });

  test("the advantage prints as Ad, though the row stores AD", () => {
    const point = pt({
      id: "p",
      setNumber: 1,
      serverIsPlayer1: true,
      pointScore: "AD-40",
    });
    const board = boardAt(point, sides, {
      hasGameScore: false,
      hasPointScore: true,
    });
    expect(board.rows[1].game).toBe("Ad");
    expect(board.pointLine).toBe("Ad\u201340");
    expect(readPointScore(point)).toBe("AD-40");
  });

  test("a match with no score columns leaves the cells blank, never 0-0", () => {
    const point = pt({ id: "p", setNumber: 1, serverIsPlayer1: false });
    const board = boardAt(point, sides, {
      hasGameScore: false,
      hasPointScore: false,
    });
    expect(board.rows[0].sets).toEqual([null]);
    expect(board.rows[0].game).toBeNull();
    expect(board.rows[0].serving).toBe(true);
    expect(board.pointLine).toBeNull();
  });

  test("a point the score stream never read (score_frozen) leaves its live cells blank, never the defaulted 0-0", () => {
    // The loader defaults a null column to "0-0"; the raw fields keep the null.
    const point = pt({
      id: "p",
      setNumber: 1,
      serverIsPlayer1: true,
      gameScore: "0-0",
      pointScore: "0-0",
      gameScoreRaw: null,
      pointScoreRaw: null,
      scoreFrozen: true,
    });
    const board = boardAt(point, sides, {
      hasGameScore: true,
      hasPointScore: true,
    });
    expect(board.rows[0].sets).toEqual([null]);
    expect(board.rows[1].sets).toEqual([null]);
    expect(board.rows[0].game).toBeNull();
    expect(board.pointLine).toBeNull();
  });

  test("carries the game number the foot line names between points", () => {
    const point = pt({ id: "p", setNumber: 2, gameNumber: 7 });
    const board = boardAt(point, sides, {
      hasGameScore: true,
      hasPointScore: true,
    });
    expect(board.liveSet + 1).toBe(2);
    expect(board.gameNumber).toBe(7);
  });
});

test.describe("setTrackTone", () => {
  test("won only where the column is strictly ahead", () => {
    expect(setTrackTone(6, 4)).toBe("won");
    expect(setTrackTone(4, 6)).toBe("lost");
    // A tie is not a win, and neither is a blank column or the set in play.
    expect(setTrackTone(5, 5)).toBe("lost");
    expect(setTrackTone(null, null)).toBe("lost");
    expect(setTrackTone(null, 3)).toBe("lost");
    expect(setTrackTone(3, null)).toBe("won");
  });
});

test.describe("pointWithWinner", () => {
  test("the point's name gains who took it", () => {
    expect(pointWithWinner("Forehand Error", "Vargas")).toBe(
      "Forehand Error · Vargas",
    );
    expect(pointWithWinner("  Ace ", "Lee")).toBe("Ace · Lee");
  });
  test("no point or no winner leaves the name as it came", () => {
    expect(pointWithWinner(null, "Lee")).toBeNull();
    expect(pointWithWinner("  ", "Lee")).toBe("  ");
    expect(pointWithWinner("Ace", null)).toBe("Ace");
  });
  test("footLine still adds Saved after the winner", () => {
    const state = { set: 1, game: 6, serverName: "Lee" };
    expect(footLine(pointWithWinner("Ace", "Lee"), true, state)).toBe(
      "Ace · Lee · Saved",
    );
  });
});

test.describe("footLine", () => {
  const state = { set: 2, game: 7, serverName: "Reid" };

  test("the point's name, gaining · saved when it is bookmarked", () => {
    expect(footLine("Forehand Winner", false, state)).toBe("Forehand Winner");
    expect(footLine("Forehand Winner", true, state)).toBe(
      "Forehand Winner · Saved",
    );
  });

  test("falls back to the game state, never to an empty string", () => {
    const fallback = "Set 2 · Game 7 · Reid serving";
    expect(footLine(null, false, state)).toBe(fallback);
    expect(footLine("   ", false, state)).toBe(fallback);
    // Saved is about a point; with no point there is nothing to append to.
    expect(footLine(null, true, state)).toBe(fallback);
  });
});

test.describe("readGameScore / readPointScore", () => {
  test("the raw column wins where the loader carried one, null included", () => {
    expect(
      readPointScore({ pointScore: "0-0", pointScoreRaw: null }),
    ).toBeNull();
    expect(readGameScore({ gameScore: "0-0", gameScoreRaw: null })).toBeNull();
    expect(readPointScore({ pointScore: "0-0", pointScoreRaw: "0-0" })).toBe(
      "0-0",
    );
  });

  test("a point built without the raw fields keeps its defaulted string", () => {
    expect(readPointScore({ pointScore: "15-30" })).toBe("15-30");
    expect(readGameScore({ gameScore: "2-1" })).toBe("2-1");
  });
});

test("the tracker's games read you-first, whoever serves", () => {
  // Sample match, the break that puts you 3–1 up: the opponent serves at
  // "1-2", server-first, which beside your name reads as you trailing.
  const served = { gameScore: "1-2", serverIsPlayer1: false };
  expect(gamesYouFirst(served, true)).toBe("2–1");
  expect(gamesYouFirst(served, false)).toBe("1–2");
  expect(gamesYouFirst({ ...served, serverIsPlayer1: true }, true)).toBe("1–2");
  expect(gamesYouFirst({ ...served, gameScoreRaw: null }, true)).toBeNull();
});
