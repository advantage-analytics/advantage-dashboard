import { expect, test } from "@playwright/test";

import {
  EMPTY_MATCH_FILTERS,
  MATCH_FILTER_KEYS,
  activeFilterCount,
  applyMatchFilters,
  buildFilterContext,
  filtersEqual,
  isPressurePoint,
  matchFiltersQuery,
  optionAvailability,
  parseMatchFilters,
  pointResultLabel,
  serializeMatchFilters,
  shotMatchesCustom,
  shotMatchesThen,
  shotStrokeOf,
  toggleMatchFilter,
  lastShotMatchesSequence,
  thenWhenApplies,
  type MatchFilterContext,
  type MatchFilters,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import type { Match } from "@/lib/data/types";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";

import { pt } from "./fixtures/film-point";

/*
 * The seats in every case: player1 = "you" (Alex), player2 = the opponent
 * (Rudy), unless a case flips `youIsPlayer1` on purpose.
 */
const CTX: MatchFilterContext = {
  youIsPlayer1: true,
  hands: { player1: "right", player2: "right" },
};
const FLIPPED: MatchFilterContext = { ...CTX, youIsPlayer1: false };
/** An Advantage Intelligence (video-derived) match. */
const DERIVED: MatchFilterContext = { ...CTX, isDerived: true };

/** Where a player stands behind each baseline, in the stored frame. */
const LOW_END_Y = -0.5;
const HIGH_END_Y = 24.3;

let seq = 0;
function shot(overrides: Partial<MatchShot>): MatchShot {
  seq += 1;
  return {
    id: `s${seq}`,
    shotNumber: 3,
    isPlayer1: true,
    shotType: "Forehand",
    spinType: null,
    zone: null,
    result: "In",
    videoTime: null,
    bounceVideoTime: null,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
    ...overrides,
  };
}

/** A shot struck from `half` as the hitter at `end` faces the net. */
function from(
  end: "low" | "high",
  half: "deuce" | "ad",
  overrides: Partial<MatchShot> = {},
): MatchShot {
  const facing = end === "low" ? 1 : -1;
  return shot({
    contactX: (half === "deuce" ? 2 : -2) * facing,
    contactY: end === "low" ? LOW_END_Y : HIGH_END_Y,
    ...overrides,
  });
}

function ids(points: MatchPoint[]): string[] {
  return points.map((p) => p.id);
}

function f(patch: Partial<MatchFilters>): MatchFilters {
  return { ...EMPTY_MATCH_FILTERS, ...patch };
}

function run(
  points: MatchPoint[],
  patch: Partial<MatchFilters>,
  ctx: MatchFilterContext = CTX,
): string[] {
  return ids(applyMatchFilters(points, f(patch), ctx));
}

/* ── Combination rule ───────────────────────────────────────────────────── */

test("no active filter returns the same array", () => {
  const points = [pt({ id: "a" })];
  expect(applyMatchFilters(points, EMPTY_MATCH_FILTERS, CTX)).toBe(points);
});

test("OR within a group, AND across groups and sections", () => {
  const points = [
    pt({ id: "wide-1st", firstShotZone: "Wide", firstShotType: "First Serve" }),
    pt({ id: "t-2nd", firstShotZone: "T", firstShotType: "Second Serve" }),
    pt({
      id: "body-2nd",
      firstShotZone: "Body",
      firstShotType: "Second Serve",
    }),
    pt({
      id: "wide-2nd-set2",
      setNumber: 2,
      firstShotZone: "Wide",
      firstShotType: "Second Serve",
    }),
  ];
  // OR within Serve › Zone.
  expect(run(points, { serveZone: ["Wide", "T"] })).toEqual([
    "wide-1st",
    "t-2nd",
    "wide-2nd-set2",
  ]);
  // AND with Serve › Type.
  expect(
    run(points, { serveZone: ["Wide", "T"], serveType: ["second"] }),
  ).toEqual(["t-2nd", "wide-2nd-set2"]);
  // AND across sections (Score › Sets).
  expect(
    run(points, { serveZone: ["Wide", "T"], serveType: ["second"], sets: [2] }),
  ).toEqual(["wide-2nd-set2"]);
});

/* ── Serve / Return shared fields ───────────────────────────────────────── */

test("Serve.Player and Return.Player are ONE field: returner = you ⇔ server = opponent", () => {
  const points = [
    pt({ id: "p1-serves", serverIsPlayer1: true }),
    pt({ id: "p2-serves", serverIsPlayer1: false }),
  ];
  // You are player1: "you returning" is the opponent serving — player2's serve.
  expect(run(points, { server: "opponent" })).toEqual(["p2-serves"]);
  expect(run(points, { server: "you" })).toEqual(["p1-serves"]);
  // Same filter, other seat: you are player2, so you return player1's serve.
  expect(run(points, { server: "opponent" }, FLIPPED)).toEqual(["p1-serves"]);
  expect(run(points, { server: "you" }, FLIPPED)).toEqual(["p2-serves"]);
});

test("Serve.Side and Return.Side are ONE field: the point's service court", () => {
  const points = [
    pt({ id: "0-0", pointScore: "0-0", gameNumber: 1 }),
    pt({ id: "15-0", pointScore: "15-0", gameNumber: 1 }),
    pt({ id: "AD-40", pointScore: "AD-40", gameNumber: 1 }),
    pt({ id: "40-40", pointScore: "40-40", gameNumber: 1 }),
  ];
  expect(run(points, { court: "deuce" })).toEqual(["0-0", "40-40"]);
  expect(run(points, { court: "ad" })).toEqual(["15-0", "AD-40"]);
});

test("serve spin, zone and return type/spin/zone read the role-picked shots", () => {
  const points = [
    pt({
      id: "kick",
      firstShotSpin: "topspin",
      secondShotType: "Backhand",
      secondShotSpin: "backspin",
      secondShotZone: "Crosscourt",
    }),
    pt({
      id: "slice",
      firstShotSpin: "Sidespin",
      secondShotType: "Forehand",
      secondShotSpin: "Topspin",
      secondShotZone: "Down the Line",
    }),
    pt({ id: "flat", firstShotSpin: "Flat", secondShotZone: "Middle" }),
  ];
  expect(run(points, { serveSpin: ["Kick"] })).toEqual(["kick"]);
  expect(run(points, { serveSpin: ["Slice"] })).toEqual(["slice"]);
  expect(run(points, { returnSpin: ["Slice"] })).toEqual(["kick"]);
  expect(run(points, { returnType: ["Forehand"] })).toEqual(["slice"]);
  expect(run(points, { returnZone: ["Middle", "Crosscourt"] })).toEqual([
    "kick",
    "flat",
  ]);
});

test("return contact: the viewer's contact bands, either end", () => {
  // Default bands: inside | 0–5 ft (1.524 m) behind | past that.
  // Low end: baseline at y = 0, behind = −y. High end: behind = y − 23.77.
  const points = [
    pt({ id: "far", secondShotContactY: 25.5 }),
    pt({ id: "near-high", secondShotContactY: 24.3 }),
    pt({ id: "near-low", secondShotContactY: -1.0 }),
    pt({ id: "inside", secondShotContactY: 2 }),
    pt({ id: "unmeasured", secondShotContactY: null }),
  ];
  expect(run(points, { returnContact: ["far"] })).toEqual(["far"]);
  expect(run(points, { returnContact: ["near"] })).toEqual([
    "near-high",
    "near-low",
  ]);
  expect(run(points, { returnContact: ["inside", "near", "far"] })).toEqual([
    "far",
    "near-high",
    "near-low",
    "inside",
  ]);
  // The viewer's own dividers move the edge: at 0 / 3 ft, 1.0 m behind is far.
  const tight = {
    ...CTX,
    bands: { ...DEFAULT_BANDS, contactDividersFt: [0, 3] as [number, number] },
  };
  expect(run(points, { returnContact: ["far"] }, tight)).toEqual([
    "far",
    "near-low",
  ]);
});

test("return landed in: the viewer's depth bands, in balls only", () => {
  // Thirds of 11.885 m from the net. A return struck from the low end
  // (contact y < net) travels toward y = 23.77.
  const at = (id: string, landingY: number, result = "In", landingX = 0) =>
    pt({
      id,
      secondShotContactY: -0.5,
      secondShotLandingX: landingX,
      secondShotLandingY: landingY,
      secondShotResult: result,
    });
  const points = [
    at("deep", 22),
    at("mid", 18),
    at("short", 13),
    at("long", 24.5),
    at("wide", 22, "In", 4.5),
    at("netted", 13, "Net"),
    at("out-call", 22, "Out"),
  ];
  expect(run(points, { returnLanded: ["deep"] })).toEqual(["deep"]);
  expect(run(points, { returnLanded: ["mid", "short"] })).toEqual([
    "mid",
    "short",
  ]);
  // No depth bands set: nothing can match.
  const none = {
    ...CTX,
    bands: { ...DEFAULT_BANDS, depthScheme: "none" as const },
  };
  expect(run(points, { returnLanded: ["deep"] }, none)).toEqual([]);
});

test("Custom › Contact and Landed in test the one shot, by its own end", () => {
  const points = [
    pt({
      id: "far-end",
      shots: [shot({ shotNumber: 3, contactY: 25, landingX: 0, landingY: 2 })],
    }),
    pt({
      id: "inside",
      shots: [shot({ shotNumber: 3, contactY: 3, landingX: 0, landingY: 18 })],
    }),
  ];
  // Far end: 1.23 m behind (near), landed 9.885 m past the net (deep).
  expect(run(points, { customContact: ["near"] })).toEqual(["far-end"]);
  expect(run(points, { customLanded: ["deep"] })).toEqual(["far-end"]);
  // Low end, struck inside, landed 6.1 m past the net (mid).
  expect(run(points, { customContact: ["inside"] })).toEqual(["inside"]);
  expect(run(points, { customLanded: ["mid"] })).toEqual(["inside"]);
  // Both on ONE shot: never a contact from one and a landing from another.
  expect(
    run(points, { customContact: ["inside"], customLanded: ["deep"] }),
  ).toEqual([]);
});

/* ── Score ──────────────────────────────────────────────────────────────── */

test("Pressure = the raw score alone: 30-30, 30-40, 40-30, deuce and every advantage", () => {
  const points = [
    pt({ id: "30-30", pointScoreRaw: "30-30" }),
    pt({ id: "30-40", pointScoreRaw: "30-40" }),
    pt({ id: "40-30", pointScoreRaw: "40-30" }),
    pt({ id: "40-40", pointScoreRaw: "40 - 40" }),
    pt({ id: "ad-in", pointScoreRaw: "AD-40" }),
    pt({ id: "ad-out", pointScoreRaw: " 40 - ad " }),
    // A break point AT a pressure score is one, by its score.
    pt({ id: "bp-30-40", pointScoreRaw: "30-40", isBreakPoint: true }),
    // A break, set or match point at any other score is not.
    pt({ id: "bp", pointScoreRaw: "15-40", isBreakPoint: true }),
    pt({ id: "sp", pointScoreRaw: "40-15", isSetPoint: true }),
    pt({ id: "mp", pointScoreRaw: "40-0", isMatchPoint: true }),
    pt({ id: "calm", pointScoreRaw: "15-30" }),
    // A null raw score is unknown — the defaulted `pointScore` must not help,
    // and neither do the point's flags.
    pt({ id: "unknown", pointScoreRaw: null, pointScore: "0-0" }),
    pt({ id: "unknown-mp", pointScoreRaw: null, isMatchPoint: true }),
    // No tiebreak point: 3-3 is not 30-30, and a 6-6 game is the tiebreak
    // whatever its count reads, set point or not.
    pt({ id: "tb", pointScoreRaw: "3-3", gameScore: "6-6" }),
    pt({
      id: "tb-sp",
      pointScoreRaw: "6-5",
      gameScore: "6-6",
      isSetPoint: true,
    }),
    pt({ id: "tb-40-40", pointScoreRaw: "40-40", gameScore: "6 - 6" }),
  ];
  expect(run(points, { scoreType: ["pressure"] })).toEqual([
    "30-30",
    "30-40",
    "40-30",
    "40-40",
    "ad-in",
    "ad-out",
    "bp-30-40",
  ]);
  for (const point of points) {
    expect(isPressurePoint(point), point.id).toBe(
      run([point], { scoreType: ["pressure"] }).length === 1,
    );
  }
  // Break, set and match points are their own options, at whatever score.
  expect(run(points, { scoreType: ["breakpoint"] })).toEqual([
    "bp-30-40",
    "bp",
  ]);
  expect(run(points, { scoreType: ["pressure", "matchPoint"] })).toEqual([
    "30-30",
    "30-40",
    "40-30",
    "40-40",
    "ad-in",
    "ad-out",
    "bp-30-40",
    "mp",
    "unknown-mp",
  ]);
  expect(run(points, { scoreType: ["setPoint", "matchPoint"] })).toEqual([
    "sp",
    "mp",
    "unknown-mp",
    "tb-sp",
  ]);
});

test("Points grid matches the raw score server-first, with AD normalised to Ad", () => {
  const points = [
    pt({ id: "AD-40", pointScoreRaw: "AD-40" }),
    pt({ id: "40-ad", pointScoreRaw: " 40 - ad " }),
    pt({ id: "30-15", pointScoreRaw: "30-15" }),
    pt({ id: "15-30", pointScoreRaw: "15-30" }),
  ];
  expect(run(points, { scorePoints: ["Ad-40"] })).toEqual(["AD-40"]);
  expect(run(points, { scorePoints: ["40-Ad"] })).toEqual(["40-ad"]);
  // Server-first: 30-15 is not 15-30.
  expect(run(points, { scorePoints: ["30-15"] })).toEqual(["30-15"]);
  expect(run(points, { scorePoints: ["Ad-40", "15-30"] })).toEqual([
    "AD-40",
    "15-30",
  ]);
});

test("null and tiebreak scores never match the Points grid", () => {
  const points = [
    pt({ id: "real-0-0", pointScoreRaw: "0-0" }),
    pt({ id: "null", pointScoreRaw: null, pointScore: "0-0" }),
    pt({ id: "legacy-undefined", pointScore: "0-0" }),
    pt({ id: "tb-5-1", pointScoreRaw: "5-1", gameScore: "6-6" }),
    pt({ id: "tb-0-0", pointScoreRaw: "0-0", gameScore: "6-6" }),
    pt({ id: "0-AD", pointScoreRaw: "0-AD" }),
  ];
  expect(run(points, { scorePoints: ["0-0"] })).toEqual(["real-0-0"]);
  expect(
    run(points, {
      scorePoints: ["0-0", "15-0", "0-15", "40-0", "0-40", "Ad-40", "40-Ad"],
    }),
  ).toEqual(["real-0-0"]);
});

test("Sets filter by set number", () => {
  const points = [
    pt({ id: "s1", setNumber: 1 }),
    pt({ id: "s2", setNumber: 2 }),
    pt({ id: "s3", setNumber: 3 }),
  ];
  expect(run(points, { sets: [1, 3] })).toEqual(["s1", "s3"]);
});

/* ── Result ─────────────────────────────────────────────────────────────── */

/** Serve by player1 (you), return by player2, then alternating. */
function rally(
  lastType: string,
  count: number,
  lastResult: string,
): MatchShot[] {
  const shots: MatchShot[] = [];
  for (let n = 1; n <= count; n += 1) {
    const isLast = n === count;
    shots.push(
      shot({
        shotNumber: n,
        isPlayer1: n % 2 === 1,
        shotType:
          n === 1
            ? "First Serve"
            : isLast
              ? lastType
              : n % 2
                ? "Forehand"
                : "Backhand",
        result: isLast ? lastResult : "In",
      }),
    );
  }
  return shots;
}

test("Won/Lost are from YOUR side (youIsPlayer1), whatever Hit by says", () => {
  // Both points end on Rudy's racket, so Hit by "opponent" admits them and
  // the outcome alone decides — it never flips to Rudy's point of view.
  const points = [
    pt({
      id: "p1-won",
      wonByPlayer1: true,
      player: "player2",
      lastShotType: "Backhand",
    }),
    pt({
      id: "p2-won",
      wonByPlayer1: false,
      player: "player2",
      lastShotType: "Forehand",
    }),
  ];
  expect(run(points, { resultOutcome: ["won"] })).toEqual(["p1-won"]);
  expect(run(points, { resultOutcome: ["lost"] })).toEqual(["p2-won"]);
  expect(run(points, { resultOutcome: ["won"] }, FLIPPED)).toEqual(["p2-won"]);
  expect(run(points, { resultOutcome: ["lost"] }, FLIPPED)).toEqual(["p1-won"]);
  expect(
    run(points, { resultPlayer: "opponent", resultOutcome: ["won"] }),
  ).toEqual(["p1-won"]);
  expect(
    run(points, { resultPlayer: "opponent", resultOutcome: ["lost"] }),
  ).toEqual(["p2-won"]);
  expect(
    run(points, { resultPlayer: "opponent", resultOutcome: ["won"] }, FLIPPED),
  ).toEqual([]);
  expect(
    run(points, { resultPlayer: "you", resultOutcome: ["won"] }, FLIPPED),
  ).toEqual(["p2-won"]);
});

test("Hit by alone is the last shot's hitter; with Shot, Ending or Missed it is that group's own attribution", () => {
  const points = [
    // Your service winner: the last row is Rudy's return into the net.
    pt({
      id: "you-service-winner",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: true,
      shots: rally("Forehand", 2, "Net"),
    }),
    // Rudy's backhand winner on shot 4.
    pt({
      id: "rudy-bh-winner",
      resultType: "Backhand Winner",
      wonByPlayer1: false,
      shots: rally("Backhand", 4, "In"),
    }),
    // Your forehand on shot 5, from the loader's last-shot fields alone.
    pt({
      id: "you-fh-no-rows",
      resultType: "Forehand Winner",
      player: "player1",
      lastShotType: "Forehand",
    }),
    // No shot rows and no last shot type: nobody to attribute it to.
    pt({ id: "no-final-shot", resultType: "" }),
  ];
  // Alone: whoever struck the last ball — the missed return is Rudy's.
  expect(run(points, { resultPlayer: "you" })).toEqual(["you-fh-no-rows"]);
  expect(run(points, { resultPlayer: "opponent" })).toEqual([
    "you-service-winner",
    "rudy-bh-winner",
  ]);
  expect(run(points, { resultPlayer: "you" }, FLIPPED)).toEqual([
    "you-service-winner",
    "rudy-bh-winner",
  ]);
  // With Ending picked, a service winner is the server's — yours.
  expect(
    run(points, { resultPlayer: "you", resultEnding: ["winner"] }),
  ).toEqual(["you-service-winner", "you-fh-no-rows"]);
  expect(
    run(points, { resultPlayer: "opponent", resultEnding: ["winner"] }),
  ).toEqual(["rudy-bh-winner"]);
  // With Shot picked, the final shot's hitter still has to be that player.
  expect(run(points, { resultPlayer: "you", resultShot: ["Return"] })).toEqual(
    [],
  );
  expect(
    run(points, { resultPlayer: "opponent", resultShot: ["Return"] }),
  ).toEqual(["you-service-winner"]);
});

test("Winner = the POV player hit a winner, ace or service winner", () => {
  const points = [
    // Your forehand winner on shot 5.
    pt({
      id: "you-fh-winner",
      resultType: "Forehand Winner",
      wonByPlayer1: true,
      shots: rally("Forehand", 5, "In"),
    }),
    // Rudy's backhand winner on shot 4.
    pt({
      id: "rudy-bh-winner",
      resultType: "Backhand Winner",
      wonByPlayer1: false,
      shots: rally("Backhand", 4, "In"),
    }),
    // Rudy serving an ace.
    pt({
      id: "rudy-ace",
      resultType: "Ace",
      serverIsPlayer1: false,
      wonByPlayer1: false,
      shots: [
        shot({ shotNumber: 1, isPlayer1: false, shotType: "First Serve" }),
      ],
    }),
    // Your service winner: the last row is Rudy's return into the net, but
    // the winner is the server's.
    pt({
      id: "you-service-winner",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: true,
      shots: rally("Forehand", 2, "Net"),
    }),
    pt({ id: "error", resultType: "Forehand Unforced Error" }),
  ];
  expect(run(points, { resultEnding: ["winner"] })).toEqual([
    "you-fh-winner",
    "rudy-bh-winner",
    "rudy-ace",
    "you-service-winner",
  ]);
  expect(
    run(points, { resultPlayer: "you", resultEnding: ["winner"] }),
  ).toEqual(["you-fh-winner", "you-service-winner"]);
  expect(
    run(points, { resultPlayer: "opponent", resultEnding: ["winner"] }),
  ).toEqual(["rudy-bh-winner", "rudy-ace"]);
});

test("a service winner's missed return is the returner's error and still the server's winner", () => {
  const points = [
    // Your service winner: the last row is Rudy's return into the net.
    pt({
      id: "missed-return",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: true,
      shots: rally("Forehand", 2, "Net"),
    }),
    // A serve no one touched has no miss to attribute.
    pt({
      id: "untouched",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: true,
      shots: [
        shot({ shotNumber: 1, isPlayer1: true, shotType: "First Serve" }),
      ],
    }),
    // The return landed.
    pt({
      id: "return-in",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: true,
      shots: rally("Forehand", 2, "In"),
    }),
    // The label says the server's, but the server lost: not a missed return.
    pt({
      id: "server-lost",
      resultType: "Service Winner",
      serverIsPlayer1: true,
      wonByPlayer1: false,
      shots: rally("Forehand", 2, "Out"),
    }),
  ];
  expect(
    run(points, { resultPlayer: "opponent", resultEnding: ["error"] }),
  ).toEqual(["missed-return"]);
  expect(run(points, { resultPlayer: "you", resultEnding: ["error"] })).toEqual(
    [],
  );
  expect(
    run(points, { resultPlayer: "you", resultEnding: ["winner"] }),
  ).toContain("missed-return");
});

test("Error = the POV player made the error, incl. double faults and a null result type ending Out/Net", () => {
  const points = [
    // Rudy's forehand into the net on shot 4.
    pt({
      id: "rudy-ue",
      resultType: "Forehand Unforced Error",
      wonByPlayer1: true,
      shots: rally("Forehand", 4, "Net"),
    }),
    // Your forced error on shot 3.
    pt({
      id: "you-fe",
      resultType: "Backhand Forced Error",
      wonByPlayer1: false,
      shots: rally("Backhand", 3, "Out"),
    }),
    // Your double fault — the server's even when the last stored row is the
    // returner's (as ~80 live rows are).
    pt({
      id: "you-df",
      resultType: "Double Fault",
      serverIsPlayer1: true,
      wonByPlayer1: false,
      shots: [
        shot({
          shotNumber: 1,
          isPlayer1: true,
          shotType: "Second Serve",
          result: "Out",
        }),
        shot({
          shotNumber: 2,
          isPlayer1: false,
          shotType: "Forehand",
          result: "In",
        }),
      ],
    }),
    // No result type: Rudy's last shot went out — his error.
    pt({
      id: "null-rudy-out",
      resultType: "",
      wonByPlayer1: true,
      shots: rally("Backhand", 6, "Out"),
    }),
    // No result type and the last shot was In: no error to attribute.
    pt({
      id: "null-in",
      resultType: "",
      shots: rally("Forehand", 5, "In"),
    }),
    pt({
      id: "winner",
      resultType: "Forehand Winner",
      shots: rally("Forehand", 3, "In"),
    }),
  ];
  expect(run(points, { resultEnding: ["error"] })).toEqual([
    "rudy-ue",
    "you-fe",
    "you-df",
    "null-rudy-out",
  ]);
  expect(run(points, { resultPlayer: "you", resultEnding: ["error"] })).toEqual(
    ["you-fe", "you-df"],
  );
  expect(
    run(points, { resultPlayer: "opponent", resultEnding: ["error"] }),
  ).toEqual(["rudy-ue", "null-rudy-out"]);
});

test("Result › Shot: Serve = shot 1, Return = shot 2, else the stroke — by the POV player", () => {
  const points = [
    pt({
      id: "ace",
      resultType: "Ace",
      shots: [
        shot({ shotNumber: 0, isPlayer1: true, shotType: "Feed" }),
        shot({ shotNumber: 1, isPlayer1: true, shotType: "First Serve" }),
      ],
    }),
    pt({ id: "rudy-return", shots: rally("Backhand", 2, "Out") }),
    pt({ id: "you-volley", shots: rally("Forehand Volley", 5, "In") }),
    pt({ id: "rudy-overhead", shots: rally("Overhead", 4, "In") }),
    pt({ id: "you-fh", shots: rally("Forehand", 3, "In") }),
    pt({ id: "rudy-bh", shots: rally("Backhand", 6, "Net") }),
  ];
  expect(run(points, { resultShot: ["Serve"] })).toEqual(["ace"]);
  expect(run(points, { resultShot: ["Return"] })).toEqual(["rudy-return"]);
  expect(run(points, { resultShot: ["Volley"] })).toEqual(["you-volley"]);
  expect(run(points, { resultShot: ["Overhead"] })).toEqual(["rudy-overhead"]);
  // "Forehand Volley" is a volley, not a forehand.
  expect(run(points, { resultShot: ["Forehand"] })).toEqual(["you-fh"]);
  expect(
    run(points, {
      resultShot: ["Backhand", "Return"],
      resultPlayer: "opponent",
    }),
  ).toEqual(["rudy-return", "rudy-bh"]);
  expect(
    run(points, { resultShot: ["Backhand", "Return"], resultPlayer: "you" }),
  ).toEqual([]);
});

/* ── Custom: the same-shot rule ─────────────────────────────────────────── */

/**
 * Rudy (player2) at the high end hits shot 4 down the line and shot 6
 * crosscourt; you (player1) hit shot 5 crosscourt.
 */
function rudyPoint(): MatchPoint {
  return pt({
    id: "rudy",
    shots: [
      from("low", "deuce", {
        shotNumber: 1,
        isPlayer1: true,
        shotType: "First Serve",
      }),
      from("high", "deuce", {
        shotNumber: 2,
        isPlayer1: false,
        shotType: "Forehand",
        zone: "Middle",
      }),
      from("low", "deuce", {
        shotNumber: 3,
        isPlayer1: true,
        shotType: "Forehand",
        zone: "Middle",
      }),
      from("high", "deuce", {
        shotNumber: 4,
        isPlayer1: false,
        shotType: "Forehand",
        zone: "Down the Line",
      }),
      from("low", "deuce", {
        shotNumber: 5,
        isPlayer1: true,
        shotType: "Forehand",
        zone: "Crosscourt",
      }),
      from("high", "deuce", {
        shotNumber: 6,
        isPlayer1: false,
        shotType: "Forehand",
        zone: "Crosscourt",
      }),
    ],
  });
}

test("Custom: Rudy + Crosscourt + shot 4 does NOT match when shot 4 is his DTL and shot 6 his crosscourt", () => {
  const points = [rudyPoint()];
  expect(
    run(points, {
      customPlayer: "opponent",
      customDirection: ["Crosscourt"],
      customRallyShot: [4],
    }),
  ).toEqual([]);
});

test("Custom: one shot satisfying every chosen group matches", () => {
  const points = [rudyPoint()];
  expect(
    run(points, {
      customPlayer: "opponent",
      customDirection: ["Crosscourt"],
      customRallyShot: [6],
    }),
  ).toEqual(["rudy"]);
  // OR within Rally Shot: 4 or 6 — shot 6 carries it.
  expect(
    run(points, {
      customPlayer: "opponent",
      customDirection: ["Crosscourt"],
      customRallyShot: [4, 6],
    }),
  ).toEqual(["rudy"]);
  expect(
    run(points, {
      customPlayer: "opponent",
      customDirection: ["Down the Line"],
    }),
  ).toEqual(["rudy"]);
  // Shot 5 is crosscourt, but it is yours, not Rudy's.
  expect(
    run(points, {
      customPlayer: "opponent",
      customDirection: ["Crosscourt"],
      customRallyShot: [5],
    }),
  ).toEqual([]);
  // Side: every shot here is from the hitter's deuce half.
  expect(run(points, { customPlayer: "you", customSide: ["ad"] })).toEqual([]);
  expect(run(points, { customPlayer: "you", customSide: ["deuce"] })).toEqual([
    "rudy",
  ]);
});

test("Custom: shot numbers of 0 never match", () => {
  const points = [
    pt({
      id: "feed-only",
      shots: [
        from("low", "deuce", {
          shotNumber: 0,
          isPlayer1: true,
          shotType: "Feed",
        }),
      ],
    }),
  ];
  expect(run(points, { customPlayer: "you" })).toEqual([]);
  expect(run(points, { customSide: ["deuce"] })).toEqual([]);
});

test("Custom Direction: a right-hander's forehand crosscourt from the ad half is Inside Out", () => {
  const points = [
    pt({
      id: "inside-out",
      shots: [
        from("low", "ad", {
          shotNumber: 3,
          isPlayer1: true,
          shotType: "Forehand",
          zone: "Crosscourt",
        }),
      ],
    }),
    pt({
      id: "plain-cc",
      shots: [
        from("low", "deuce", {
          shotNumber: 3,
          isPlayer1: true,
          shotType: "Forehand",
          zone: "Crosscourt",
        }),
      ],
    }),
    pt({
      id: "inside-in",
      shots: [
        from("high", "ad", {
          shotNumber: 3,
          isPlayer1: true,
          shotType: "Forehand",
          zone: "Down the Line",
        }),
      ],
    }),
  ];
  expect(run(points, { customDirection: ["Inside Out"] })).toEqual([
    "inside-out",
  ]);
  expect(run(points, { customDirection: ["Crosscourt"] })).toEqual([
    "plain-cc",
  ]);
  expect(run(points, { customDirection: ["Inside In"] })).toEqual([
    "inside-in",
  ]);
  // With no known hand there is no Inside-*: the ad-half forehand stays plain.
  const noHands: MatchFilterContext = {
    ...CTX,
    hands: { player1: null, player2: null },
  };
  expect(run(points, { customDirection: ["Crosscourt"] }, noHands)).toEqual([
    "inside-out",
    "plain-cc",
  ]);
});

/* ── Custom › Stroke and the Custom → Then sequence ─────────────────────── */

/** You serve, Rudy returns, then you: forehand crosscourt, Rudy, backhand DTL. */
function sequencePoint(id = "seq"): MatchPoint {
  return pt({
    id,
    shots: [
      from("low", "deuce", {
        shotNumber: 0,
        isPlayer1: true,
        shotType: "Feed",
      }),
      from("low", "deuce", {
        shotNumber: 1,
        isPlayer1: true,
        shotType: "First Serve",
        zone: "Crosscourt",
      }),
      from("high", "deuce", {
        shotNumber: 2,
        isPlayer1: false,
        shotType: "Backhand",
        zone: "Middle",
      }),
      from("low", "deuce", {
        shotNumber: 3,
        isPlayer1: true,
        shotType: "Forehand",
        zone: "Crosscourt",
      }),
      from("high", "deuce", {
        shotNumber: 4,
        isPlayer1: false,
        shotType: "Forehand Volley",
        zone: "Middle",
      }),
      // From the backhand half: a plain down-the-line backhand, not the
      // Inside In one a backhand from the forehand half would be.
      from("low", "ad", {
        shotNumber: 5,
        isPlayer1: true,
        shotType: "Backhand",
        zone: "Down the Line",
      }),
    ],
  });
}

test("Custom › Stroke: matches the rally stroke case-insensitively; serves and feeds never match", () => {
  const points = [sequencePoint()];
  expect(run(points, { customStroke: ["Forehand"] })).toEqual(["seq"]);
  // "Forehand Volley" is a volley — the Result › Shot classifier's order.
  expect(
    run(points, { customStroke: ["Volley"], customPlayer: "opponent" }),
  ).toEqual(["seq"]);
  expect(
    run(points, { customStroke: ["Forehand"], customPlayer: "opponent" }),
  ).toEqual([]);
  expect(run(points, { customStroke: ["Overhead"] })).toEqual([]);
  // Same shot: your forehand is shot 3, so shot 5 with Forehand is none.
  expect(
    run(points, { customStroke: ["Forehand"], customRallyShot: [5] }),
  ).toEqual([]);
  expect(
    run(points, { customStroke: ["Backhand"], customRallyShot: [5] }),
  ).toEqual(["seq"]);
  const lowerCase = pt({
    id: "lc",
    shots: [shot({ shotNumber: 3, shotType: "backhand slice" })],
  });
  expect(run([lowerCase], { customStroke: ["Backhand"] })).toEqual(["lc"]);
  // A serve row and a feed row are no stroke at all, whatever else they say.
  const serveOnly = pt({
    id: "serve-only",
    shots: [
      shot({ shotNumber: 1, shotType: "First Serve" }),
      shot({ shotNumber: 1, shotType: "Second Serve" }),
      shot({ shotNumber: 0, shotType: "Feed" }),
    ],
  });
  for (const stroke of [
    "Forehand",
    "Backhand",
    "Volley",
    "Overhead",
  ] as const) {
    expect(run([serveOnly], { customStroke: [stroke] })).toEqual([]);
  }
  expect(shotStrokeOf({ shotType: "First Serve" })).toBeNull();
  expect(shotStrokeOf({ shotType: "Feed" })).toBeNull();
  expect(shotStrokeOf({ shotType: "OVERHEAD" })).toBe("Overhead");
});

test("Custom → Then: a Custom shot followed by a LATER Then shot in the same point matches", () => {
  const points = [sequencePoint()];
  // Your forehand crosscourt within the first 7 shots, then a down-the-line shot.
  expect(
    run(points, {
      server: "you",
      customPlayer: "you",
      customStroke: ["Forehand"],
      customDirection: ["Crosscourt"],
      customRallyShot: [1, 2, 3, 4, 5, 6, 7],
      thenDirection: ["Down the Line"],
    }),
  ).toEqual(["seq"]);
  // B before A does not match: the DTL backhand (5) is not after itself, and
  // nothing crosscourt by you comes after it.
  expect(
    run(points, {
      customDirection: ["Down the Line"],
      thenStroke: ["Forehand"],
      thenDirection: ["Crosscourt"],
    }),
  ).toEqual([]);
  // One shot is never both steps: shot 3 alone satisfies each.
  expect(run(points, { customRallyShot: [3], thenRallyShot: [3] })).toEqual([]);
  expect(run(points, { customRallyShot: [3], thenRallyShot: [4, 5] })).toEqual([
    "seq",
  ]);
  // Then's player resolves through youIsPlayer1, like Custom's.
  expect(
    run(points, {
      customRallyShot: [2],
      thenPlayer: "you",
      thenStroke: ["Backhand"],
    }),
  ).toEqual(["seq"]);
  expect(
    run(
      points,
      { customRallyShot: [2], thenPlayer: "you", thenStroke: ["Backhand"] },
      FLIPPED,
    ),
  ).toEqual([]);
  // Shot numbers below 1 never match a step: your deuce-side feed (shot 0)
  // would otherwise be a Custom shot before the serve.
  expect(
    run(points, {
      customPlayer: "you",
      customSide: ["deuce"],
      thenRallyShot: [1],
    }),
  ).toEqual([]);
  expect(
    run(points, {
      customPlayer: "you",
      customSide: ["deuce"],
      thenRallyShot: [3],
    }),
  ).toEqual(["seq"]);
});

test("Custom → Then: the two shots must be in the SAME point", () => {
  const a = pt({
    id: "a",
    shots: [shot({ shotNumber: 3, shotType: "Forehand", zone: "Crosscourt" })],
  });
  const b = pt({
    id: "b",
    shots: [
      shot({ shotNumber: 5, shotType: "Backhand", zone: "Down the Line" }),
    ],
  });
  expect(
    run([a, b], { customStroke: ["Forehand"], thenStroke: ["Backhand"] }),
  ).toEqual([]);
});

test("Then alone acts as a single-shot rule, exactly like Custom", () => {
  const points = [sequencePoint(), rudyPoint()];
  const cases: Partial<MatchFilters>[] = [
    { customStroke: ["Backhand"], customDirection: ["Down the Line"] },
    { customPlayer: "opponent", customDirection: ["Crosscourt"] },
    { customRallyShot: [6] },
    { customSide: ["ad"] },
  ];
  for (const c of cases) {
    const asThen: Partial<MatchFilters> = {
      thenPlayer: c.customPlayer ?? null,
      thenSide: c.customSide ?? [],
      thenStroke: c.customStroke ?? [],
      thenDirection: c.customDirection ?? [],
      thenRallyShot: c.customRallyShot ?? [],
    };
    expect(run(points, asThen)).toEqual(run(points, c));
  }
  expect(run(points, { thenRallyShot: [6] })).toEqual(["rudy"]);
  // Availability of a Then option is the Custom option's.
  const av = optionAvailability(points, CTX);
  expect([...av.thenStroke]).toEqual([...av.customStroke]);
  expect([...av.thenRallyShot]).toEqual([...av.customRallyShot]);
  expect(av.customStroke.has("Overhead")).toBe(false);
  expect(av.customStroke.has("Volley")).toBe(true);
});

/** A rally by shot number: odd is yours (you serve), even the opponent's. */
function strokes(id: string, types: readonly string[]): MatchPoint {
  return pt({
    id,
    shots: types.map((shotType, i) =>
      shot({ shotNumber: i + 1, isPlayer1: i % 2 === 0, shotType }),
    ),
  });
}

test("Then › Next shot: the next one by the player it names, else the very next", () => {
  const FH = "Forehand";
  const BH = "Backhand";
  const points = [
    // Your backhand (3), then your forehand next (5).
    strokes("next", ["First Serve", FH, BH, BH, FH]),
    // Your backhand (3), a backhand (5), and only then the forehand (7).
    strokes("later", ["First Serve", BH, BH, BH, BH, BH, FH]),
    // Your backhand (3), then the opponent's forehand next (4).
    strokes("reply", ["First Serve", BH, BH, FH, BH]),
  ];
  const mine = {
    customPlayer: "you",
    customStroke: [BH],
    thenPlayer: "you",
    thenStroke: [FH],
  } satisfies Partial<MatchFilters>;
  expect(run(points, mine)).toEqual(["next", "later"]);
  // Shot 3 then shot 5 — but a backhand at 5 followed by a forehand at 7 is
  // the next shot too, after the second backhand.
  expect(run(points, { ...mine, thenWhen: "next" })).toEqual(["next", "later"]);
  // Pinned to the first backhand, 5 is its next and 7 is not.
  expect(
    run(points, { ...mine, customRallyShot: [3], thenWhen: "next" }),
  ).toEqual(["next"]);
  // Another player's next shot is the very next one.
  expect(
    run(points, {
      ...mine,
      customRallyShot: [3],
      thenPlayer: "opponent",
      thenWhen: "next",
    }),
  ).toEqual(["reply"]);
  // Nobody named: the very next shot, whoever struck it.
  expect(
    run(points, {
      ...mine,
      customRallyShot: [3],
      thenPlayer: null,
      thenWhen: "next",
    }),
  ).toEqual(["reply"]);
  // The player's next ROW, not shot + 2: two of yours in a row (a stroke the
  // tracker missed between them) still reads the second as the next.
  const gap = pt({
    id: "gap",
    shots: [
      shot({ shotNumber: 3, shotType: BH }),
      shot({ shotNumber: 4, shotType: FH }),
    ],
  });
  expect(run([gap], { ...mine, thenWhen: "next" })).toEqual(["gap"]);
});

test("Then › Next shot means nothing without both steps, and is not counted", () => {
  const points = [strokes("a", ["First Serve", "Backhand", "Forehand"])];
  for (const alone of [
    f({ thenWhen: "next" }),
    f({ thenWhen: "next", thenStroke: ["Forehand"] }),
    f({ thenWhen: "next", customStroke: ["Backhand"] }),
  ]) {
    expect(thenWhenApplies(alone)).toBe(false);
    expect(activeFilterCount(alone)).toBe(
      activeFilterCount({ ...alone, thenWhen: null }),
    );
    expect(run(points, alone)).toEqual(["a"]);
  }
  expect(
    activeFilterCount(
      f({
        thenWhen: "next",
        customStroke: ["Backhand"],
        thenStroke: ["Forehand"],
      }),
    ),
  ).toBe(3);
  expect([...optionAvailability(points, CTX).thenWhen]).toEqual(["next"]);
  expect(optionAvailability([pt({ id: "bare" })], CTX).thenWhen.size).toBe(0);
});

test("Then › Next shot: a shot host draws only the Custom shot it follows", () => {
  const point = strokes("p", [
    "First Serve",
    "Forehand",
    "Backhand",
    "Backhand",
    "Backhand",
    "Backhand",
    "Forehand",
  ]);
  const filters = f({
    customPlayer: "you",
    customStroke: ["Backhand"],
    thenPlayer: "you",
    thenStroke: ["Forehand"],
    thenWhen: "next",
  });
  expect(
    point
      .shots!.filter((s) => shotMatchesCustom(s, filters, CTX, point))
      .map((s) => s.shotNumber),
  ).toEqual([5]);
});

test("Then › Next shot: the errors cut's last shot is the Then step", () => {
  const point = strokes("p", [
    "First Serve",
    "Forehand",
    "Backhand",
    "Backhand",
    "Forehand",
  ]);
  const last = point.shots!.at(-1)!;
  const filters = f({
    customPlayer: "you",
    customStroke: ["Backhand"],
    thenPlayer: "you",
    thenStroke: ["Forehand"],
  });
  const next = { ...filters, thenWhen: "next" as const };
  expect(lastShotMatchesSequence(last, next, CTX, point)).toBe(true);
  // Not the next one after a Custom shot; not the Then step.
  expect(
    lastShotMatchesSequence(
      last,
      { ...next, customRallyShot: [1] },
      CTX,
      point,
    ),
  ).toBe(false);
  expect(
    lastShotMatchesSequence(
      last,
      { ...next, thenStroke: ["Volley"] },
      CTX,
      point,
    ),
  ).toBe(false);
  // Any later shot: the drawn shot is the Custom one, as before.
  expect(lastShotMatchesSequence(last, filters, CTX, point)).toBe(false);
});

test("Next shot with nothing to follow equals no choice; applied, it does not", () => {
  const both = f({ customStroke: ["Backhand"], thenStroke: ["Forehand"] });
  expect(filtersEqual(f({ thenWhen: "next" }), EMPTY_MATCH_FILTERS)).toBe(true);
  expect(filtersEqual({ ...both, thenWhen: "next" }, both)).toBe(false);
});

test("Custom and Then › Spin and Direction › Middle", () => {
  const points = [
    pt({
      id: "slice",
      shots: [
        shot({ shotNumber: 3, shotType: "Backhand", spinType: "backspin" }),
      ],
    }),
    pt({
      id: "middle",
      shots: [shot({ shotNumber: 4, spinType: "Topspin", zone: "Middle" })],
    }),
    // A kick serve's topspin is no rally shot's.
    pt({
      id: "serve",
      shots: [
        shot({ shotNumber: 1, shotType: "First Serve", spinType: "Topspin" }),
      ],
    }),
  ];
  expect(run(points, { customSpin: ["Slice"] })).toEqual(["slice"]);
  expect(run(points, { thenSpin: ["Topspin"] })).toEqual(["middle"]);
  expect(run(points, { customDirection: ["Middle"] })).toEqual(["middle"]);
  expect(run(points, { thenDirection: ["Middle"] })).toEqual(["middle"]);
});

test("Score › Tiebreak: a 6-6 game, or one counted 1, 2, 3", () => {
  const at = (
    id: string,
    gameNumber: number,
    gameScore: string,
    pointScoreRaw: string | null,
  ) => pt({ id, setNumber: 3, gameNumber, gameScore, pointScoreRaw });
  const points = [
    at("game", 1, "0-0", "15-40"),
    at("adv", 1, "0-0", "AD-40"),
    at("unscored", 2, "1-0", null),
    at("tb-first", 13, "6-6", "0-0"),
    at("tb-third", 13, "6-6", "1-1"),
    // A match tiebreak: recorded at 0-0, its first point's count a game's.
    at("mtb-first", 14, "0-0", "0-0"),
    at("mtb-tenth", 14, "0-0", "9-8"),
  ];
  expect(run(points, { scoreType: ["tiebreak"] })).toEqual([
    "tb-first",
    "tb-third",
    "mtb-first",
    "mtb-tenth",
  ]);
  expect(
    optionAvailability(points.slice(0, 3), CTX).scoreType.has("tiebreak"),
  ).toBe(false);
});

test("Result › Missed: long and wide read off the landing, at either end", () => {
  const miss = (
    id: string,
    landing: {
      contactY?: number;
      landingX: number | null;
      landingY: number | null;
    },
    over: Partial<MatchShot> = {},
  ) =>
    pt({
      id,
      shots: [
        shot({
          shotNumber: 3,
          contactY: -0.5,
          result: "Out",
          ...landing,
          ...over,
        }),
      ],
    });
  const points = [
    miss("long", { landingX: 0, landingY: 24.5 }),
    miss("wide", { landingX: -4.6, landingY: 20 }),
    miss("both", { landingX: 4.6, landingY: 24.5 }),
    // From the other end, long is below zero.
    miss("far-long", { contactY: 24, landingX: 1, landingY: -0.8 }),
    miss("unmeasured", { landingX: null, landingY: null }),
    // On the hitter's own side, or in by its landing: out, no way to say how.
    miss("own-side", { landingX: 5, landingY: 6 }),
    miss("reads-in", { landingX: 0, landingY: 20 }),
    // A fault misses its box, not the court.
    miss(
      "serve",
      { landingX: 0, landingY: 24.5 },
      { shotNumber: 1, shotType: "Second Serve" },
    ),
    miss("in", { landingX: 0, landingY: 24.5 }, { result: "In" }),
  ];
  expect(run(points, { resultMissed: ["Long"] })).toEqual([
    "long",
    "both",
    "far-long",
  ]);
  expect(run(points, { resultMissed: ["Wide"] })).toEqual(["wide", "both"]);
  expect(run(points, { resultMissed: ["Out"] })).toEqual(
    points.map((p) => p.id).filter((id) => id !== "in"),
  );
});

test("Result › Ending: unforced and forced only where errors are judged", () => {
  const points = [
    pt({
      id: "unforced",
      resultType: "Forehand Unforced Error",
      shots: rally("Forehand", 3, "Out"),
    }),
    pt({
      id: "forced",
      resultType: "Backhand Forced Error",
      shots: rally("Backhand", 4, "Net"),
    }),
    pt({ id: "winner" }),
  ];
  const judged = { ...CTX, errorSplitJudged: true };
  expect(run(points, { resultEnding: ["unforced"] }, judged)).toEqual([
    "unforced",
  ]);
  expect(run(points, { resultEnding: ["forced"] }, judged)).toEqual(["forced"]);
  expect(
    run(points, { resultEnding: ["forced"], resultPlayer: "you" }, judged),
  ).toEqual([]);
  expect(run(points, { resultEnding: ["unforced", "forced"] })).toEqual([]);
  expect([...optionAvailability(points, CTX).resultEnding]).toEqual([
    "winner",
    "error",
  ]);
});

test("the added options round-trip through ?f=", () => {
  const filters = f({
    scoreType: ["tiebreak"],
    resultEnding: ["unforced", "forced"],
    resultMissed: ["Long", "Wide"],
    customSpin: ["Slice"],
    customDirection: ["Middle"],
    thenWhen: "next",
    thenSpin: ["Topspin"],
    thenDirection: ["Middle"],
  });
  expect(
    filtersEqual(parseMatchFilters(serializeMatchFilters(filters)), filters),
  ).toBe(true);
});

test("shotMatchesCustom / shotMatchesThen share one per-shot test", () => {
  const s = shot({ shotNumber: 3, shotType: "Forehand", zone: "Crosscourt" });
  const fc = f({ customStroke: ["Forehand"], customRallyShot: [3] });
  const ft = f({ thenStroke: ["Forehand"], thenRallyShot: [3] });
  const point = pt({ id: "one", shots: [s] });
  expect(shotMatchesCustom(s, fc, CTX, point)).toBe(true);
  expect(shotMatchesThen(s, ft, CTX)).toBe(true);
  expect(shotMatchesCustom(s, ft, CTX, point)).toBe(true); // Custom empty: no constraint
  expect(shotMatchesThen(s, f({ thenStroke: ["Backhand"] }), CTX)).toBe(false);
});

test("buildFilterContext: the match row's hand first, else inferred from forehands", () => {
  // Player2's forehands all from the ad half at the high end → a left-hander.
  const lefty = Array.from({ length: 12 }, (_, i) =>
    pt({
      id: `l${i}`,
      shots: [
        from("high", "ad", {
          shotNumber: 3,
          isPlayer1: false,
          shotType: "Forehand",
        }),
      ],
    }),
  );
  const match = {
    player1: { hand: "Right" },
    player2: { hand: null },
  } as unknown as Pick<
    Match,
    "player1" | "player2" | "sourceProvider" | "errorSplitJudged"
  >;
  expect(buildFilterContext(match, lefty, true)).toEqual({
    youIsPlayer1: true,
    hands: { player1: "right", player2: "left" },
    isDerived: false,
    errorSplitJudged: false,
  });
  // The same row from Advantage Intelligence is a derived match.
  expect(
    buildFilterContext({ ...match, sourceProvider: "splitstep" }, lefty, true),
  ).toEqual({
    youIsPlayer1: true,
    hands: { player1: "right", player2: "left" },
    isDerived: true,
    errorSplitJudged: false,
  });
  // The loader's judgement rides through unchanged.
  expect(
    buildFilterContext({ ...match, errorSplitJudged: true }, lefty, true)
      .errorSplitJudged,
  ).toBe(true);
});

/* ── Serve › Result, Return › Result, Result › Missed / Rally length ────── */

test("Serve › Result is ONE option per point: result type first, then the return's result", () => {
  const points = [
    pt({ id: "ace", resultType: "Ace", rallyLength: 1 }),
    pt({ id: "sw", resultType: "Service Winner", rallyLength: 1 }),
    pt({ id: "re", resultType: "Forehand Error", secondShotResult: "Net" }),
    pt({ id: "ip", resultType: "Forehand Winner", secondShotResult: "In" }),
    pt({ id: "df", resultType: "Double Fault", rallyLength: 0 }),
    // Neither a serve result type nor a recorded return.
    pt({ id: "none", resultType: "Forehand Winner" }),
  ];
  expect(run(points, { serveResult: ["ace"] })).toEqual(["ace"]);
  expect(run(points, { serveResult: ["service-winner"] })).toEqual(["sw"]);
  expect(run(points, { serveResult: ["return-error"] })).toEqual(["re"]);
  expect(run(points, { serveResult: ["in-play"] })).toEqual(["ip"]);
  expect(run(points, { serveResult: ["double-fault"] })).toEqual(["df"]);
  // "none" matches no option, so every option together leaves it out.
  expect(
    run(points, {
      serveResult: [
        "ace",
        "service-winner",
        "return-error",
        "in-play",
        "double-fault",
      ],
    }),
  ).toEqual(["ace", "sw", "re", "ip", "df"]);

  // The chain: a service winner whose return row reads Out is a service
  // winner only, never a return error as well.
  const swOut = [
    pt({
      id: "sw-out",
      resultType: "Service Winner",
      secondShotResult: "Out",
    }),
  ];
  expect(run(swOut, { serveResult: ["service-winner"] })).toEqual(["sw-out"]);
  for (const other of [
    "ace",
    "return-error",
    "in-play",
    "double-fault",
  ] as const) {
    expect(run(swOut, { serveResult: [other] })).toEqual([]);
  }
});

test("Serve › Result on a derived match: Ace = an unreturned serve the server won, never the result type", () => {
  // The same six points as above. "ace" and "sw" are both one-shot rallies
  // won by the server (the fixture's default winner and server are both
  // player1); "df" is a zero-shot rally, the rest four-shot rallies.
  const points = [
    pt({ id: "ace", resultType: "Ace", rallyLength: 1 }),
    pt({ id: "sw", resultType: "Service Winner", rallyLength: 1 }),
    pt({ id: "re", resultType: "Forehand Error", secondShotResult: "Net" }),
    pt({ id: "ip", resultType: "Forehand Winner", secondShotResult: "In" }),
    pt({ id: "df", resultType: "Double Fault", rallyLength: 0 }),
    pt({ id: "none", resultType: "Forehand Winner" }),
  ];
  expect(run(points, { serveResult: ["ace"] }, DERIVED)).toEqual(["ace", "sw"]);
  expect(run(points, { serveResult: ["service-winner"] }, DERIVED)).toEqual([]);
  expect(run(points, { serveResult: ["double-fault"] }, DERIVED)).toEqual([
    "df",
  ]);

  // A service winner with a stroke after the serve — the derivation's missed
  // return (0.8.3) — is not an unreturned serve, so it is no ace: it is the
  // "Service winner" answer, the only one a derived match gives.
  const withStroke = [
    ...points,
    pt({ id: "sw-2", resultType: "Service Winner", rallyLength: 2 }),
  ];
  expect(run(withStroke, { serveResult: ["service-winner"] }, DERIVED)).toEqual(
    ["sw-2"],
  );
  expect(run(withStroke, { serveResult: ["ace"] }, DERIVED)).not.toContain(
    "sw-2",
  );
});

test("Return › Result: winner = isReturnWinner, error = return Out/Net, in play = landed otherwise", () => {
  const points = [
    // A two-shot rally ended by the returner's backhand winner.
    pt({
      id: "ret-winner",
      resultType: "Backhand Winner",
      secondShotResult: "In",
      rallyLength: 2,
    }),
    // The return landed and the rally went on to six shots.
    pt({
      id: "ret-in",
      resultType: "Forehand Winner",
      secondShotResult: "In",
      rallyLength: 6,
    }),
    pt({
      id: "ret-out",
      resultType: "Backhand Error",
      secondShotResult: "Out",
      rallyLength: 2,
    }),
    pt({ id: "ret-none", resultType: "Forehand Winner", rallyLength: 4 }),
  ];
  expect(run(points, { returnResult: ["winner"] })).toEqual(["ret-winner"]);
  expect(run(points, { returnResult: ["in-play"] })).toEqual(["ret-in"]);
  expect(run(points, { returnResult: ["error"] })).toEqual(["ret-out"]);
  expect(
    run(points, { returnResult: ["winner", "error", "in-play"] }),
  ).not.toContain("ret-none");
});

test("Result › Missed reads the LAST shot row, by the Result player when one is set", () => {
  const points = [
    // Your forehand, the last row, went out (lower-case on purpose).
    pt({ id: "you-out", shots: rally("Forehand", 5, "out") }),
    // The opponent's backhand, the last row, found the net.
    pt({ id: "opp-net", shots: rally("Backhand", 4, "Net") }),
    // An earlier row was Out, but the last row landed.
    pt({
      id: "last-in",
      shots: [
        shot({ shotNumber: 1, shotType: "First Serve", result: "Out" }),
        shot({ shotNumber: 2, isPlayer1: false, result: "In" }),
      ],
    }),
    // No shot rows at all — no last shot to read.
    pt({ id: "no-rows", lastShotType: "Forehand" }),
  ];
  expect(run(points, { resultMissed: ["Out"] })).toEqual(["you-out"]);
  expect(run(points, { resultMissed: ["Net"] })).toEqual(["opp-net"]);
  expect(run(points, { resultMissed: ["Out", "Net"] })).toEqual([
    "you-out",
    "opp-net",
  ]);
  expect(
    run(points, { resultPlayer: "you", resultMissed: ["Out", "Net"] }),
  ).toEqual(["you-out"]);
  expect(
    run(points, { resultPlayer: "opponent", resultMissed: ["Out", "Net"] }),
  ).toEqual(["opp-net"]);
  // Seats follow youIsPlayer1.
  expect(
    run(points, { resultPlayer: "you", resultMissed: ["Out", "Net"] }, FLIPPED),
  ).toEqual(["opp-net"]);
});

test("Result › Rally length uses the rally-length card's bands: 1–4, 5–8, 9+", () => {
  const lengths = [0, 1, 4, 5, 8, 9, 11];
  const points = lengths.map((n) => pt({ id: `r${n}`, rallyLength: n }));
  expect(run(points, { resultRallyLength: ["short"] })).toEqual(["r1", "r4"]);
  expect(run(points, { resultRallyLength: ["medium"] })).toEqual(["r5", "r8"]);
  expect(run(points, { resultRallyLength: ["long"] })).toEqual(["r9", "r11"]);
  // 0 = no shot count recorded: in no band.
  expect(
    run(points, { resultRallyLength: ["short", "medium", "long"] }),
  ).not.toContain("r0");
});

/* ── Option availability ────────────────────────────────────────────────── */

test("optionAvailability reports options with zero points across the WHOLE match", () => {
  const points = [
    pt({
      id: "a",
      setNumber: 1,
      pointScoreRaw: "30-30",
      firstShotZone: "Wide",
    }),
    pt({ id: "b", setNumber: 1, pointScoreRaw: "40-15", firstShotZone: "T" }),
  ];
  const av = optionAvailability(points, CTX);
  // No Ad scores anywhere in the match → hidden.
  expect(av.scorePoints.has("Ad-40")).toBe(false);
  expect(av.scorePoints.has("40-Ad")).toBe(false);
  expect(av.scorePoints.has("30-30")).toBe(true);
  expect(av.scorePoints.has("40-15")).toBe(true);
  expect([...av.sets]).toEqual([1]);
  expect(av.serveZone.has("Body")).toBe(false);
  expect(av.serveZone.has("Wide")).toBe(true);
  expect(av.scoreType.has("pressure")).toBe(true);
  expect(av.scoreType.has("breakpoint")).toBe(false);
  expect(av.customRallyShot.size).toBe(0);

  // Whole match, not the selection: nothing in the result depends on filters.
  const again = optionAvailability(points, CTX);
  expect([...again.serveZone]).toEqual([...av.serveZone]);
});

test("optionAvailability hides Serve › Result's Ace when the match has none", () => {
  const points = [
    pt({ id: "sw", resultType: "Service Winner", rallyLength: 1 }),
    pt({ id: "df", resultType: "Double Fault", rallyLength: 0 }),
  ];
  const av = optionAvailability(points, CTX);
  expect(av.serveResult.has("ace")).toBe(false);
  expect(av.serveResult.has("service-winner")).toBe(true);
  expect(av.serveResult.has("double-fault")).toBe(true);

  // On a derived match the one-shot service winner IS an ace, so Ace shows
  // and Service Winner has nothing left.
  const derived = optionAvailability(points, DERIVED);
  expect(derived.serveResult.has("ace")).toBe(true);
  expect(derived.serveResult.has("service-winner")).toBe(false);
});

/* ── Counting, equality, URL ────────────────────────────────────────────── */

const EVERYTHING: MatchFilters = {
  sets: [1, 3],
  scoreType: ["pressure", "breakpoint", "setPoint", "matchPoint"],
  scorePoints: ["30-30", "Ad-40", "40-Ad", "0-0"],
  server: "opponent",
  court: "ad",
  serveType: ["first", "second"],
  serveSpin: ["Flat", "Slice", "Kick"],
  serveZone: ["Wide", "Body", "T"],
  serveResult: [
    "ace",
    "service-winner",
    "return-error",
    "in-play",
    "double-fault",
  ],
  returnType: ["Forehand", "Backhand"],
  returnSpin: ["Topspin", "Slice"],
  returnZone: ["Down the Line", "Middle", "Crosscourt"],
  returnContact: ["inside", "near", "far"],
  returnLanded: ["deep", "mid", "short"],
  returnResult: ["winner", "error", "in-play"],
  resultOutcome: ["won", "lost"],
  resultPlayer: "you",
  resultShot: ["Serve", "Return", "Forehand", "Backhand", "Volley", "Overhead"],
  resultEnding: ["winner", "error"],
  resultMissed: ["Out", "Net"],
  resultRallyLength: ["short", "medium", "long"],
  netCameIn: "you",
  netHow: ["approach", "serve-volley", "drawn-in"],
  customPlayer: "opponent",
  customSide: ["deuce", "ad"],
  customStroke: ["Forehand", "Backhand", "Volley", "Overhead"],
  customSpin: ["Topspin"],
  customDirection: ["Crosscourt", "Down the Line", "Inside Out", "Inside In"],
  customContact: ["inside"],
  customLanded: ["short"],
  customRallyShot: [1, 4, 12],
  thenWhen: "next",
  thenPlayer: "you",
  thenSide: ["ad"],
  thenStroke: ["Backhand", "Overhead"],
  thenSpin: ["Slice"],
  thenDirection: ["Down the Line", "Inside In"],
  thenContact: ["far"],
  thenLanded: ["deep", "mid"],
  thenRallyShot: [2, 7],
};

/**
 * `serializeMatchFilters(EVERYTHING)` as it was BEFORE Custom › Stroke and
 * Then existed — a link already out in the world.
 */
const PRE_THEN_EVERYTHING =
  "s.1.3_st.p.bp.sp.mp_sc.0-0.30-30.Ad-40.40-Ad_sv.o_ct.a_vt.1.2_vs.f.s.k_vz.w.b.t_vr.a.sw.re.ip.df_rt.fh.bh_rs.ts.sl_rz.dl.m.cc_rc.i.m.n_rr.w.e.ip_xo.w.l_xp.y_xs.sv.rt.fh.bh.vo.oh_xe.wn.er_xm.o.n_xr.s.m.l_cp.o_cs.d.a_cd.cc.dl.io.ii_cr.1.4.12";

test("serialize/parse round-trips a filter with every field set", () => {
  // Every group is set, so every field is exercised.
  for (const key of MATCH_FILTER_KEYS) {
    const v = EVERYTHING[key];
    expect(Array.isArray(v) ? v.length > 0 : v !== null).toBe(true);
  }
  const text = serializeMatchFilters(EVERYTHING);
  // URL-safe through URLSearchParams unchanged.
  expect(new URLSearchParams({ f: text }).toString()).toBe(`f=${text}`);
  const back = parseMatchFilters(text);
  expect(filtersEqual(back, EVERYTHING)).toBe(true);
  expect(serializeMatchFilters(back)).toBe(text);
});

test("an older ?f= string parses exactly as before and re-serializes unchanged", () => {
  const back = parseMatchFilters(PRE_THEN_EVERYTHING);
  expect(
    filtersEqual(
      back,
      f({
        ...EVERYTHING,
        customStroke: [],
        customSpin: [],
        thenWhen: null,
        thenSpin: [],
        thenPlayer: null,
        thenSide: [],
        thenStroke: [],
        thenDirection: [],
        thenRallyShot: [],
        returnLanded: [],
        customContact: [],
        customLanded: [],
        thenContact: [],
        thenLanded: [],
        netCameIn: null,
        netHow: [],
      }),
    ),
  ).toBe(true);
  // Return › Contact's fixed buckets (`rc.i.m.n`) read as the contact bands
  // nearest their meaning, and re-serialize in the band form.
  expect(serializeMatchFilters(back)).toBe(
    PRE_THEN_EVERYTHING.replace("_rc.i.m.n_", "_rc.i.nr.fr_"),
  );
});

test("Custom › Stroke and Then use their own short codes and round-trip", () => {
  const filters = f({
    customStroke: ["Overhead", "Forehand"],
    customRallyShot: [3],
    thenPlayer: "opponent",
    thenSide: ["deuce"],
    thenStroke: ["Volley"],
    thenDirection: ["Inside Out"],
    thenRallyShot: [9, 5],
  });
  const text = serializeMatchFilters(filters);
  expect(text).toBe("ck.fh.oh_cr.3_tp.o_ts.d_tk.vo_td.io_tr.5.9");
  expect(filtersEqual(parseMatchFilters(text), filters)).toBe(true);
  // The full every-field string carries the new groups after the old ones.
  expect(serializeMatchFilters(EVERYTHING)).toBe(
    PRE_THEN_EVERYTHING.replace("_rc.i.m.n_", "_rc.i.nr.fr_rl.d.m.s_")
      .replace("_cd.", "_ck.fh.bh.vo.oh_cq.ts_cd.")
      .replace("_cr.", "_cn.i_cl.s_cr.")
      // Net sits between Result and Custom (`np` Came in, `ne` How).
      .replace("_cp.", "_np.y_ne.a.sv.d_cp.") +
      "_tw.n_tp.y_ts.a_tk.bh.oh_tq.sl_td.dl.ii_tn.fr_tl.d.m_tr.2.7",
  );
  // matchFiltersQuery carries the same value as ?f=.
  expect(matchFiltersQuery("tab=film", filters)).toBe(`tab=film&f=${text}`);
});

test("serialization is deterministic and empty filters serialize to ''", () => {
  expect(serializeMatchFilters(EMPTY_MATCH_FILTERS)).toBe("");
  const a = f({ serveZone: ["T", "Wide"], sets: [3, 1], server: "you" });
  const b = f({ server: "you", sets: [1, 3], serveZone: ["Wide", "T"] });
  expect(serializeMatchFilters(a)).toBe(serializeMatchFilters(b));
  expect(serializeMatchFilters(a)).toBe("s.1.3_sv.y_vz.w.t");
});

test("parse of garbage is EMPTY and never throws", () => {
  for (const junk of [
    "",
    "garbage",
    "%%%;;==",
    "zz.1.2_qq",
    "s.0.abc.-1",
    "sv.maybe",
    "____....",
    "st",
    null,
    undefined,
    42,
    {},
  ]) {
    expect(filtersEqual(parseMatchFilters(junk), EMPTY_MATCH_FILTERS)).toBe(
      true,
    );
  }
  // Valid parts of a partly bad string survive.
  expect(
    filtersEqual(
      parseMatchFilters("zz.9_sv.o.y_vz.w.nope_s.2.2"),
      f({ server: "opponent", serveZone: ["Wide"], sets: [2] }),
    ),
  ).toBe(true);
});

test("an older link's Winner/Error under Outcome (xo.wn, xo.er) parse as Ending; serialize writes xe", () => {
  expect(parseMatchFilters("xo.w.wn")).toEqual(
    f({ resultOutcome: ["won"], resultEnding: ["winner"] }),
  );
  expect(parseMatchFilters("xo.er")).toEqual(f({ resultEnding: ["error"] }));
  // A moved token joins what the new group already holds, once.
  expect(parseMatchFilters("xe.wn_xo.wn.er")).toEqual(
    f({ resultEnding: ["winner", "error"] }),
  );
  // …and in either order: a legacy token moved in earlier is never overwritten.
  expect(parseMatchFilters("xo.wn_xe.er").resultEnding).toEqual([
    "winner",
    "error",
  ]);
  expect(
    serializeMatchFilters(
      f({ resultOutcome: ["won"], resultEnding: ["winner", "error"] }),
    ),
  ).toBe("xo.w_xe.wn.er");
  expect(serializeMatchFilters(parseMatchFilters("xo.w.wn"))).toBe(
    "xo.w_xe.wn",
  );
});

test("activeFilterCount counts chosen options; filtersEqual ignores order", () => {
  expect(activeFilterCount(EMPTY_MATCH_FILTERS)).toBe(0);
  expect(
    activeFilterCount(
      f({ serveZone: ["Wide", "T"], server: "you", sets: [1] }),
    ),
  ).toBe(4);
  expect(
    filtersEqual(
      f({ serveZone: ["Wide", "T"] }),
      f({ serveZone: ["T", "Wide"] }),
    ),
  ).toBe(true);
  expect(
    filtersEqual(f({ serveZone: ["Wide"] }), f({ serveZone: ["Wide", "T"] })),
  ).toBe(false);
  expect(filtersEqual(f({ server: "you" }), f({ server: "opponent" }))).toBe(
    false,
  );
});

test("toggleMatchFilter adds/removes list options and sets/clears single choices", () => {
  const one = toggleMatchFilter(EMPTY_MATCH_FILTERS, "serveZone", "T");
  expect(one.serveZone).toEqual(["T"]);
  expect(toggleMatchFilter(one, "serveZone", "T").serveZone).toEqual([]);
  const you = toggleMatchFilter(EMPTY_MATCH_FILTERS, "server", "you");
  expect(you.server).toBe("you");
  expect(toggleMatchFilter(you, "server", "opponent").server).toBe("opponent");
  expect(toggleMatchFilter(you, "server", "you").server).toBeNull();
  // EMPTY is never mutated.
  expect(activeFilterCount(EMPTY_MATCH_FILTERS)).toBe(0);
});

test.describe("pointResultLabel drops an error's kind until the split is judged", () => {
  const label = (resultType: string, errorSplitJudged?: boolean) =>
    pointResultLabel(pt({ id: "label", resultType }), {
      isDerived: false,
      errorSplitJudged,
    });

  test("unjudged: the kind goes from the label", () => {
    expect(label("Backhand Unforced Error", false)).toBe("Backhand Error");
    expect(label("Forehand Forced Error", false)).toBe("Forehand Error");
    expect(label("Unforced Error", false)).toBe("Error");
    expect(label("Forced Error", false)).toBe("Error");
    // Absent reads as not judged.
    expect(label("Backhand Unforced Error")).toBe("Backhand Error");
  });

  test("unjudged: nothing else is renamed", () => {
    for (const rt of [
      "Forehand Winner",
      "Double Fault",
      "Ace",
      "Service Winner",
    ])
      expect(label(rt, false)).toBe(rt);
    expect(label("", false)).toBe("Point");
  });

  test("judged: the stored result type, as today", () => {
    expect(label("Backhand Unforced Error", true)).toBe(
      "Backhand Unforced Error",
    );
    expect(label("Forehand Forced Error", true)).toBe("Forehand Forced Error");
  });

  test("the stored result type is untouched", () => {
    const point = pt({ id: "kept", resultType: "Backhand Unforced Error" });
    pointResultLabel(point, { isDerived: false, errorSplitJudged: false });
    expect(point.resultType).toBe("Backhand Unforced Error");
  });
});
