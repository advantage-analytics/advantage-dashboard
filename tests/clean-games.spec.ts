import { expect, test } from "@playwright/test";

import {
  gameGuide,
  GAME_RIGHT_KEY,
  guideWords,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-games";
import {
  cleaningComplete,
  cleaningLeft,
  unreadScores,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { nextAfterCheck } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

/** What the score still says is wrong, as something to do. */

const NAMES = { p1: "Lee", p2: "Kim" };

/** One set, a string of winners per game: "1112" is p1, p1, p1, p2. */
function set(games: string[], checked: number[] = []): LabelPoint[] {
  let n = 0;
  const rows = toLabelPoints(
    games.flatMap((winners, g) =>
      [...winners].map((w) => {
        n += 1;
        return pt({
          id: `g${g + 1}p${n}`,
          pointNumber: n,
          videoTime: n * 10,
          setNumber: 1,
          gameNumber: g + 1,
          serverIsPlayer1: g % 2 === 0,
          wonByPlayer1: w === "1",
          resultType: "Ace",
          shots: [],
        });
      }),
    ),
  );
  return rows.map((p) =>
    checked.includes(p.gameNumber!) ? { ...p, checkedAt: "now" } : p,
  );
}
const input = (rows: LabelPoint[]) => ({
  rows,
  scores: labelScores(rows, true, null),
  adScoring: true,
  startScore: null,
  marks: { points: {}, shots: {} } as unknown as LabelMarks,
  calls: {},
});
const score = (p1: number, p2: number) => ({ player1: [p1], player2: [p2] });
const guideOf = (
  rows: LabelPoint[],
  entered = score(3, 1),
  open: string | null = null,
) => gameGuide(input(rows), entered, open);

test("a point too many called not a point, or a let, answers the game", () => {
  // Game 1 is won on its fourth point and carries a fifth row.
  const rows = set(["11111", "2222", "1111", "1111"]);
  expect(guideOf(rows).issues.map((g) => [g.gameInSet, g.text])).toEqual([
    [1, "1 point past Game–0"],
  ]);
  for (const ending of ["not_a_point", "let_replayed"] as const) {
    const answered = rows.map((p, i) => (i === 4 ? { ...p, ending } : p));
    expect(guideOf(answered).issues).toEqual([]);
  }
  // A row with no winner yet (a point just added) is still one too many.
  const unsettled = rows.map((p, i) => (i === 4 ? { ...p, winner: null } : p));
  expect(guideOf(unsettled).issues.map((g) => g.text)).toEqual([
    "1 point past Game–0",
  ]);
  // And that row, with no winner, called a let or not a point: answered.
  for (const ending of ["not_a_point", "let_replayed"] as const) {
    const called = unsettled.map((p, i) => (i === 4 ? { ...p, ending } : p));
    expect(guideOf(called).issues).toEqual([]);
  }
  // Two too many, one of them answered: one is still asked.
  const two = set(["111111", "2222", "1111", "1111"]).map((p, i) =>
    i === 5 ? { ...p, ending: "not_a_point" as const } : p,
  );
  expect(guideOf(two).issues.map((g) => g.text)).toEqual([
    "1 point past Game–0",
  ]);
});

test("a game short of points, or with too many, is asked on the game", () => {
  const guide = guideOf(set(["1111", "112", "111122", "2222"]));
  expect(guide.issues.map((g) => [g.gameInSet, g.text])).toEqual([
    [2, "Not finished at 15–30"],
    [3, "2 points past Game–0"],
  ]);
  expect(guide.short).toBeNull();
  expect(guideWords(0, guide, NAMES)).toBe("2 games don’t add up");
  expect(guideWords(3, guide, NAMES)).toBe("3 points, 2 games to check");
});

test("neither ticking its points nor a dragged start quiets it", () => {
  const rows = set(["1111", "112", "1111", "1111"], [2]).map((p) =>
    p.gameNumber === 2 ? { ...p, gameStartLocked: true } : p,
  );
  expect(guideOf(rows).issues).toHaveLength(1);
  const right = rows.map((p) =>
    p.id === "g2p5" ? { ...p, dismissed: [GAME_RIGHT_KEY] } : p,
  );
  expect(guideOf(right).issues).toHaveLength(0);
});

test("every game adds up and the set does not: who is short, and where to look", () => {
  const rows = set(["1111", "1111", "1111", "1111"], [1, 3]);
  const guide = guideOf(rows);
  expect(guide.short).toMatchObject({ side: "p2", by: 1 });
  expect(guide.short!.games.map((g) => g.gameInSet)).toEqual([2, 4]);
  expect(guideWords(0, guide, NAMES)).toBe(
    "Kim is 1 game short. Check game 2 or 4",
  );
  // Checked through, a game stays listed until it is left.
  const part = rows.map((p) =>
    p.id === "g2p5" ? { ...p, checkedAt: "now" } : p,
  );
  const listed = (open: string | null) =>
    guideOf(part, score(3, 1), open).short!.games.map((g) => g.gameInSet);
  expect(listed("g2p5")).toEqual([2, 4]);
  expect(listed(null)).toEqual([4]);
});

test("the set right, or out by more than a winner: no game is named", () => {
  expect(guideOf(set(["1111", "2222", "1111", "1111"])).short).toBeNull();
  const missing = guideOf(set(["1111", "1111"]), score(3, 1));
  expect(missing.short).toBeNull();
  expect(missing.mismatch).not.toBeNull();
});

test("⌘↩ reads a game in question through, then goes on", () => {
  const rows = set(["1111", "1111", "1111", "1111"], [1, 3]);
  const next = (id: string, from = rows) =>
    nextAfterCheck(input(from), score(3, 1), NAMES, id);
  expect(next("g2p5")).toBe("g2p6");
  const nearly = rows.map((p) =>
    ["g2p5", "g2p6", "g2p7"].includes(p.id) ? { ...p, checkedAt: "now" } : p,
  );
  expect(next("g2p8", nearly)).toBe("g4p13");
  // Nothing left: it stays.
  const done = set(["1111", "2222", "1111", "1111"]);
  expect(next("g2p5", done)).toBeNull();
});

test("the server's own reading of whether anything is left to check", () => {
  // Three games, the last one a point short of finished.
  const open = set(["1111", "2222", "111"]);
  const read = (rows: LabelPoint[], entered: ReturnType<typeof score> | null) =>
    cleaningComplete({
      rows,
      seeded: rows,
      adScoring: true,
      startScore: null,
      calls: {},
      matchScore: entered,
    });
  expect(read(open, score(3, 0))).toBe(false);
  // Every game adds up and matches the entered score: nothing to ask.
  const done = set(["1111", "2222", "1111"], [1, 2, 3]);
  expect(read(done, score(2, 1))).toBe(true);
});

test("a winner the analysis guessed keeps a match from reading as cleaned until its point is checked", () => {
  const done = set(["1111", "2222", "1111"], [1, 2, 3]);
  const source = done.map((p) => ({
    id: p.id,
    winnerGuessed: p.id === "g2p5",
  })) as unknown as Parameters<typeof cleaningComplete>[0]["source"];
  const read = (rows: LabelPoint[]) =>
    cleaningComplete({
      rows,
      seeded: rows,
      adScoring: true,
      startScore: null,
      calls: {},
      matchScore: score(2, 1),
      source,
    });
  // Every game adds up, but nobody has vouched for point 5's winner.
  const unvouched = done.map((p) =>
    p.id === "g2p5" ? { ...p, checkedAt: null } : p,
  );
  expect(read(unvouched)).toBe(false);
  // Checked, it is vouched for: nothing is left.
  expect(read(done)).toBe(true);
});

test("how much is left to check is one number, and zero exactly when nothing is", () => {
  const read = (
    rows: LabelPoint[],
    entered: ReturnType<typeof score> | null,
    source?: Parameters<typeof cleaningLeft>[0]["source"],
  ) => {
    const input = {
      rows,
      seeded: rows,
      adScoring: true,
      startScore: null,
      calls: {},
      matchScore: entered,
      source,
    };
    return [cleaningLeft(input), cleaningComplete(input)] as const;
  };
  // Nothing to ask: zero, and complete.
  const done = set(["1111", "2222", "1111"], [1, 2, 3]);
  expect(read(done, score(2, 1))).toEqual([0, true]);
  // A game a point short of finished: one thing to check.
  const open = set(["1111", "2222", "111"]);
  const [left, complete] = read(open, score(3, 0));
  expect(complete).toBe(false);
  expect(left).toBeGreaterThanOrEqual(1);
  // A guessed winner nobody has vouched for adds a point to the count.
  const source = done.map((p) => ({
    id: p.id,
    winnerGuessed: p.id === "g2p5",
  })) as unknown as Parameters<typeof cleaningLeft>[0]["source"];
  const unvouched = done.map((p) =>
    p.id === "g2p5" ? { ...p, checkedAt: null } : p,
  );
  expect(read(unvouched, score(2, 1), source)).toEqual([1, false]);
});

test.describe("a set whose score the analysis lost is said once", () => {
  const lost = (rows: LabelPoint[], games: number[]) =>
    rows.map((p) => ({
      id: p.id,
      scoreFrozen: games.includes(p.gameNumber!),
      winnerGuessed: games.includes(p.gameNumber!),
    }));

  test("over its first game, counting the winners still estimated", () => {
    const rows = set(["1111", "2222"]);
    const { byGame, pointIds } = unreadScores(rows, lost(rows, [1, 2]));
    expect([...byGame]).toEqual([["1·1", { set: 1, whole: true, left: 8 }]]);
    expect(pointIds.size).toBe(8);
    // Ticked points come off it; it stays over the game it started on.
    const some = set(["1111", "2222"], [1]);
    expect([...unreadScores(some, lost(some, [1, 2])).byGame]).toEqual([
      ["1·1", { set: 1, whole: true, left: 4 }],
    ]);
  });

  test("a point the player adds does not make the set part of one", () => {
    const rows = set(["1111", "2222"]);
    const added = { ...rows[7], id: "new", pointIndex: 8 };
    expect([
      ...unreadScores([...rows, added], lost(rows, [1, 2])).byGame,
    ]).toEqual([["1·1", { set: 1, whole: true, left: 8 }]]);
  });

  test("a stretch of a set is not called the set", () => {
    const rows = set(["1111", "2222", "1111"]);
    expect([...unreadScores(rows, lost(rows, [2, 3])).byGame]).toEqual([
      ["1·2", { set: 1, whole: false, left: 8 }],
    ]);
  });

  test("nothing once all are checked, or where the score was read", () => {
    const done = set(["1111", "2222"], [1, 2]);
    expect(unreadScores(done, lost(done, [1, 2])).byGame.size).toBe(0);
    const read = set(["1111"]);
    expect(unreadScores(read, lost(read, [])).byGame.size).toBe(0);
  });

  test("its points are still to check", () => {
    const rows = set(["1111", "2222", "1111", "1111"]);
    const left = (source?: unknown) =>
      cleaningLeft({
        rows,
        seeded: rows,
        adScoring: true,
        startScore: null,
        calls: {},
        matchScore: score(3, 1),
        source: source as never,
      });
    expect(left(lost(rows, [1]))).toBe(left() + 4);
  });
});

test("a game goes to its last point's winner, and is still asked about", () => {
  // Game 2 stops at 15–40: Kim won its last point, so 1–1 before game 3.
  const rows = set(["1111", "1222", "1111"]);
  const { games } = labelScores(rows, true, null);
  expect(games.map((g) => g.gamesBefore)).toEqual(["0–0", "1–0", "1–1"]);
  expect(guideOf(rows, score(2, 1)).issues.map((g) => g.gameInSet)).toEqual([
    2,
  ]);
  // Answered "It's right": the set adds up, so nothing is left to ask.
  const right = rows.map((p) =>
    p.gameNumber === 2 ? { ...p, dismissed: [GAME_RIGHT_KEY] } : p,
  );
  expect(guideOf(right, score(2, 1))).toEqual({
    issues: [],
    short: null,
    mismatch: null,
  });
});
