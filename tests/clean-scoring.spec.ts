import { expect, test } from "@playwright/test";

import { gameGuide } from "@/components/dashboard/matches/match-detail/film/clean/clean-games";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import {
  asksAboutAd,
  gamesPastDeuce,
  NO_AD_KEY,
  pointsMoved,
  recountRows,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-scoring";
import { scoringWords } from "@/components/dashboard/matches/match-detail/film/clean/clean-scoring-strip";
import {
  onlyRecounted,
  readHistory,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import {
  ownerCorrectedScoring,
  withCorrectedScoring,
} from "@/lib/services/labels/ad-scoring";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";
import type { MatchShot } from "@/lib/data/match-points-server";

import { pt } from "./fixtures/film-point";

/** A match filed as no-ad and played with ad, put right in Check match. */

/** One set, a string of winners per game. */
function set(games: string[], shots: MatchShot[] = []): LabelPoint[] {
  let n = 0;
  return toLabelPoints(
    games.flatMap((winners, g) =>
      [...winners].map((w) => {
        n += 1;
        return pt({
          id: `p${n}`,
          pointNumber: n,
          videoTime: n * 10,
          setNumber: 1,
          gameNumber: g + 1,
          serverIsPlayer1: g % 2 === 0,
          wonByPlayer1: w === "1",
          resultType: "Ace",
          shots: shots.map((s) => ({ ...s, id: `${s.id}-${n}` })),
        });
      }),
    ),
  );
}
const SCORE = { player1: [6], player2: [3] };
const wrong = (rows: LabelPoint[], adScoring: boolean) =>
  gameGuide(
    {
      rows,
      scores: labelScores(rows, adScoring, null),
      adScoring,
      startScore: null,
    },
    SCORE,
    null,
  ).issues.length;
const games = (rows: LabelPoint[]) => rows.map((p) => p.gameNumber);

/** 40–40, then ad and game. */
const DEUCE = "11122211";
const HOLD = "1111";

test("asks once two games go on past 40–40, and never on ad", () => {
  const one = set([DEUCE, HOLD, HOLD]);
  const two = set([DEUCE, HOLD, DEUCE]);
  expect(gamesPastDeuce(one, null)).toBe(1);
  expect(asksAboutAd(one, false, null)).toBe(false);
  expect(asksAboutAd(two, false, null)).toBe(true);
  expect(asksAboutAd(two, true, null)).toBe(false);
});

test("a point too many after 40–15 says nothing about ad", () => {
  const rows = set(["111211", "11111", "111211"]);
  expect(gamesPastDeuce(rows, null)).toBe(0);
});

test("No answers it", () => {
  const rows = set([DEUCE, HOLD, DEUCE]).map((p, i) =>
    i === 0 ? { ...p, dismissed: [...p.dismissed, NO_AD_KEY] } : p,
  );
  expect(asksAboutAd(rows, false, null)).toBe(false);
});

test("right as they are, ad games are only counted again", () => {
  const rows = set([DEUCE, HOLD, DEUCE]);
  expect(wrong(rows, false)).toBe(2);
  const after = recountRows(rows, true, SCORE, null);
  expect(after).toBe(rows);
  expect(wrong(after, true)).toBe(0);
});

test("a game's leftover points go to the next game where that adds up", () => {
  // Game 1's last two points are the first two of game 2.
  const rows = set([`${DEUCE}22`, "22", HOLD]);
  const after = recountRows(rows, true, SCORE, null);
  expect(wrong(after, true)).toBe(0);
  expect(pointsMoved(rows, after)).toBe(2);
  expect(games(after)).toEqual(games(set([DEUCE, "2222", HOLD])));
});

test("a move that would run on down the set is not made", () => {
  // Every game from here on would hand its own last two to the next.
  const chain = [`${HOLD}22`, HOLD, HOLD, HOLD, HOLD, HOLD, "22"];
  const rows = set(chain);
  const after = recountRows(rows, true, SCORE, null);
  expect(pointsMoved(rows, after)).toBeLessThanOrEqual(4);
});

test("a history kept before steps held their scoring still opens", () => {
  const rows = set([HOLD]);
  expect(readHistory({ past: [rows], now: rows, future: [] }, false)).toEqual({
    past: [{ rows, adScoring: false }],
    now: { rows, adScoring: false },
    future: [],
  });
  const now = { past: [], now: { rows, adScoring: true }, future: [] };
  expect(readHistory(now, false)).toBe(now);
});

test("edits kept before Edit match changed the scoring are counted the new way", () => {
  const rows = set([`${DEUCE}22`, "22", HOLD]);
  const checked = rows.map((p, i) =>
    i === 0 ? { ...p, checkedAt: "now" } : p,
  );
  const step = (r: LabelPoint[]) => ({ rows: r, adScoring: false });
  const back = readHistory(
    { past: [step(rows)], now: step(checked), future: [] },
    true,
    false,
  );
  expect(back.now.adScoring).toBe(true);
  expect(back.past[0].adScoring).toBe(true);
  // The cleaner's tick is still there, and the games add up.
  expect(back.now.rows[0].checkedAt).toBe("now");
  expect(wrong(back.now.rows, true)).toBe(0);
});

test("another save's server, hitter, game or tick is not the scoring's doing", () => {
  const stroke: MatchShot = {
    id: "s1",
    shotNumber: 1,
    isPlayer1: true,
    shotType: "First Serve",
    spinType: "Topspin",
    zone: null,
    result: "In",
    videoTime: 10,
    bounceVideoTime: null,
    contactX: 1,
    contactY: 0.5,
    landingX: -2,
    landingY: 17,
  };
  const before = set([`${DEUCE}22`, "22", HOLD], [stroke]);
  const now = recountRows(before, true, null, null);
  expect(games(now)).not.toEqual(games(before));
  expect(onlyRecounted(before, now, true, null)).toBe(true);
  const other = (side: LabelPoint["server"]) =>
    side === "p1" ? ("p2" as const) : ("p1" as const);
  const last = now.length - 1;
  type Patch = (p: LabelPoint) => Partial<LabelPoint>;
  const fixed = (patch: Patch) =>
    now.map((p, i) => (i === last ? { ...p, ...patch(p) } : p));
  expect(now[last].shots.length).toBeGreaterThan(0);
  const patches: Patch[] = [
    (p) => ({ server: other(p.server) }),
    (p) => ({
      shots: p.shots.map((s) => ({ ...s, hitter: other(s.hitter) })),
    }),
    (p) => ({ gameNumber: (p.gameNumber ?? 0) + 1 }),
    () => ({ checkedAt: "now" }),
  ];
  for (const patch of patches) {
    expect(onlyRecounted(before, fixed(patch), true, null)).toBe(false);
  }
});

test("a change of scoring says what it did", () => {
  expect(scoringWords(true, 0)).toBe("Counted with ad scoring.");
  expect(scoringWords(true, 1)).toBe("Counted with ad scoring. 1 point moved.");
  expect(scoringWords(false, 5)).toBe(
    "Counted with no-ad scoring. 5 points moved.",
  );
});

test("a rebuild counts with the owner's correction, and not the format as uploaded", () => {
  const uploaded = { best_of: 3, ad_scoring: false };
  expect(ownerCorrectedScoring(uploaded)).toBeNull();
  expect(ownerCorrectedScoring(null)).toBeNull();
  const fixed = withCorrectedScoring(uploaded, true);
  expect(fixed).toEqual({
    ...uploaded,
    ad_scoring: true,
    scoring_corrected: true,
  });
  expect(ownerCorrectedScoring(fixed)).toBe(true);
});
