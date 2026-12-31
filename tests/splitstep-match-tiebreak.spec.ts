import { expect, test } from "@playwright/test";
import {
  buildSplitStepJobRequest,
  matchTiebreakPoints,
  type JobRequestInput,
} from "../src/lib/services/splitstep/job-request";

// SplitStep "Set Scores": a tiebreak played instead of a set is sent as its
// points, as the last entry — never as a one-game set like [1, 0].

const base: JobRequestInput = {
  matchId: "m1",
  videoUrl: "https://example.invalid/v.mp4",
  webhookUrl: "https://example.invalid/hook",
  customer: { id: "u1", type: "individual" },
  player1Name: "Ava",
  player2Name: "Riley",
  initialTopPlayerIsPlayer1: true,
  startTimeSeconds: 0,
  endTimeSeconds: 3600,
  player1Scores: [6, 3, 1],
  player2Scores: [2, 6, 0],
  player1Tiebreaks: [null, null, 10],
  player2Tiebreaks: [null, null, 8],
  adScoring: false,
  fixedCamera: true,
};

function sent(input: Partial<JobRequestInput>) {
  const r = buildSplitStepJobRequest({ ...base, ...input });
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r.request.SetGameScores;
}

test("a match tiebreak is sent as its points, not 1-0", () => {
  expect(sent({})).toEqual([
    [6, 2],
    [3, 6],
    [10, 8],
  ]);
});

test("the points follow the top player like every other set", () => {
  expect(sent({ initialTopPlayerIsPlayer1: false })).toEqual([
    [2, 6],
    [6, 3],
    [8, 10],
  ]);
});

test("an extended match tiebreak keeps its real points", () => {
  expect(
    sent({
      player1Tiebreaks: [null, null, 13],
      player2Tiebreaks: [null, null, 11],
    }).at(-1),
  ).toEqual([13, 11]);
});

test("a regular 7-6 set still sends its games", () => {
  expect(
    sent({
      player1Scores: [7, 6],
      player2Scores: [6, 4],
      player1Tiebreaks: [7, null],
      player2Tiebreaks: [3, null],
    }),
  ).toEqual([
    [7, 6],
    [6, 4],
  ]);
});

test("a 1-0 with no points, or zero-fill, still sends its games", () => {
  expect(
    sent({ player1Tiebreaks: undefined, player2Tiebreaks: undefined }).at(-1),
  ).toEqual([1, 0]);
  expect(
    sent({ player1Tiebreaks: [0, 0, 0], player2Tiebreaks: [0, 0, 0] }).at(-1),
  ).toEqual([1, 0]);
});

test("points that contradict who took the 1-0 are not trusted", () => {
  expect(matchTiebreakPoints([1, 0], 5, 10)).toBeNull();
  expect(matchTiebreakPoints([0, 1], 8, 10)).toEqual([8, 10]);
  expect(matchTiebreakPoints([6, 4], 10, 8)).toBeNull();
});

test("only the last set is ever read as a tiebreak", () => {
  // A 1-0 earlier in the list is a set stopped one game in.
  expect(
    sent({
      player1Scores: [1, 6],
      player2Scores: [0, 4],
      player1Tiebreaks: [10, null],
      player2Tiebreaks: [8, null],
    }),
  ).toEqual([
    [1, 0],
    [6, 4],
  ]);
});
