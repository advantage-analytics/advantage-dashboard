import { expect, test } from "@playwright/test";
import { gameBandModel } from "@/components/admin/labels/label-game-band";
import { nowPlayingReadout } from "@/components/admin/labels/label-now-playing";
import { scoreStopLabel } from "@/lib/services/labels/flag-nav";
import { pointPlace } from "@/lib/services/labels/point-place";
import { labelScores } from "@/lib/services/labels/score";
import { completeWarnings } from "@/lib/services/labels/session-status";
import { labelMatchSummary } from "@/lib/services/labels/match-summary";
import { sessionScoreMismatch } from "@/lib/services/labels/set-scores";
import type {
  LabelPoint,
  LabelSession,
  LabelStartScore,
} from "@/lib/services/labels/session";
import { labelPoint } from "./fixtures/label-session";

// A video that starts with sets already won: its opening set reads as the one
// after them. The rows, and what a publish writes, keep their stored number.

/** Love games, one entry each: the set the rows store. */
const rowsOf = (sets: readonly number[]): LabelPoint[] =>
  sets.flatMap((setNumber, g) =>
    [0, 1, 2, 3].map((i) =>
      labelPoint(
        `aaaaaaaa-aaaa-4aaa-8aaa-${String(g * 4 + i + 1).padStart(12, "0")}`,
        g * 4 + i,
        {
          setNumber,
          gameNumber: g + 1,
          server: g % 2 === 0 ? "p1" : "p2",
          winner: "p1",
          ending: "winner",
        },
      ),
    ),
  );
const start = (p1: number, p2: number): LabelStartScore => ({
  sets: [p1, p2],
  games: [0, 0],
  points: [0, 0],
  server: "p1",
});
const summaryOf = (points: LabelPoint[], from: LabelStartScore | null) =>
  labelMatchSummary(
    {
      points,
      adScoring: true,
      startScore: from,
      finalScore: null,
      matchScore: { player1: [6], player2: [3] },
      bestOf: 3,
      videoEndsEarly: null,
      player1Name: "Lee",
      player2Name: "Ruiz",
    } as unknown as LabelSession,
    null,
  );
const labels = (rows: LabelPoint[], from: LabelStartScore | null) =>
  labelScores(rows, true, from).games.map(
    (band) => gameBandModel(band, rows).setLabel,
  );

test("the band names the match's set, not the video's", () => {
  const rows = rowsOf([1, 1, 2]);
  expect(labels(rows, null)).toEqual(["Set 1", "Set 1", "Set 2"]);
  expect(labels(rows, start(0, 0))).toEqual(["Set 1", "Set 1", "Set 2"]);
  expect(labels(rows, start(1, 0))).toEqual(["Set 2", "Set 2", "Set 3"]);
  expect(labels(rows, start(1, 1))).toEqual(["Set 3", "Set 3", "Set 4"]);
  // The stored number is what every edit and the publish go by.
  expect(
    labelScores(rows, true, start(1, 0)).games.map((band) => band.setNumber),
  ).toEqual([1, 1, 2]);
});

test("a practice copy of set 2 already stores 2, and is not counted twice", () => {
  expect(labels(rowsOf([2, 2]), start(1, 0))).toEqual(["Set 2", "Set 2"]);
});

test("the readout, the flags and the publish list name the same set", () => {
  const rows = rowsOf([1, 1]);
  const from = start(1, 0);
  const scores = labelScores(rows, true, from);
  const readout = nowPlayingReadout(
    rows,
    { id: rows[0].id, point: 1 },
    { p1: "Lee", p2: "Ruiz" },
    scores,
  );
  expect(readout.subtitle).toBe("Set 2 · Game 1 · Lee serves");
  expect(pointPlace(rows, true, from, rows[0].id)).toBe(
    "the point at 0–0 in Set 2, Game 1",
  );
  const score = { player1: [6], player2: [3] };
  const mismatch = sessionScoreMismatch({
    points: rows,
    games: scores.games,
    finalScore: null,
    matchScore: score,
    videoEndsEarly: null,
    startScore: from,
  });
  // Still held against the record's own set.
  expect(mismatch?.setNumber).toBe(1);
  expect(scoreStopLabel(mismatch!)).toBe("Set 2 ends 2–0, record 6–3");
  expect(
    completeWarnings({
      points: rows,
      adScoring: true,
      marks: null,
      finalScore: null,
      matchScore: score,
      videoEndsEarly: null,
      startScore: from,
    }).filter((line) => line.startsWith("Set ")),
  ).toEqual(["Set 2 labelled 2–0, the match record says 6–3"]);
});

test("the match dialog names the same set", () => {
  expect(summaryOf(rowsOf([1, 1]), start(1, 0)).scoreOff).toBe(
    "Set 2 is labelled 2–0, entered 6–3.",
  );
});

test("a deleted point is not one of the points changed by hand", () => {
  const rows = rowsOf([1]).map((point, i) => ({
    ...point,
    status: i === 0 ? ("deleted" as const) : ("edited" as const),
  }));
  expect(summaryOf(rows, null).live).toMatchObject({ points: 3, changed: 3 });
});
