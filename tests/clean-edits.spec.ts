import { expect, test } from "@playwright/test";

import type { MatchShot } from "@/lib/data/match-points-server";
import { applyLabelShotPatch } from "@/lib/services/labels/edit";
import { endingPatchForShotChange } from "@/lib/services/labels/ending-derived";
import { applyLabelPointPatch } from "@/lib/services/labels/edit";
import {
  shotDepth,
  shotDirection,
  courtClickEnd,
  hitterAtTop,
  serveHitterPatch,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-edits";
import {
  readsAsAdScoring,
  serveSidesOf,
  toLabelPoints,
  toMatchPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { labelScores } from "@/lib/services/labels/score";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import {
  fromCourtPercent,
  toCourtPercent,
} from "@/components/dashboard/matches/match-detail/film/film-court";

import { pt } from "./fixtures/film-point";

function shot(
  n: number,
  isPlayer1: boolean,
  shotType: string,
  result: string,
  extra: Partial<MatchShot> = {},
): MatchShot {
  return {
    id: `s${n}`,
    shotNumber: n,
    isPlayer1,
    shotType,
    spinType: "Topspin",
    zone: null,
    result,
    videoTime: null,
    bounceVideoTime: null,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
    ...extra,
  } as MatchShot;
}

/** Lee (player1) serves; a three-shot rally Lee finishes with a backhand. */
const point = pt({
  id: "p1",
  shots: [
    shot(1, true, "First Serve", "In"),
    shot(2, false, "Forehand", "In"),
    shot(3, true, "Backhand", "In"),
  ],
  wonByPlayer1: true,
  resultType: "Backhand Winner",
});

test.describe("toLabelPoints / toMatchPoints", () => {
  test("seeds the console's rows from the match's points", () => {
    const [row] = toLabelPoints([point]);
    expect(row.server).toBe("p1");
    expect(row.winner).toBe("p1");
    expect(row.ending).toBe("winner");
    expect(row.endedBy).toBe("p1");
    expect(row.status).toBe("unchanged");
    expect(row.shots.map((s) => [s.hitter, s.stroke, s.result])).toEqual([
      ["p1", "first_serve", "in"],
      ["p2", "forehand", "in"],
      ["p1", "backhand", "in"],
    ]);
  });

  test("an untouched row reads back as the very same point", () => {
    const seeded = toLabelPoints([point]);
    const [back] = toMatchPoints(seeded, seeded, [point]);
    expect(back).toBe(point);
  });

  test("calling the last ball out hands the point over, as the console does", () => {
    const seeded = toLabelPoints([point]);
    const before = seeded[0];
    const after = {
      ...before,
      shots: before.shots.map((s) =>
        s.id === "s3" ? applyLabelShotPatch(s, { result: "out" }) : s,
      ),
    };
    const ending = endingPatchForShotChange(before, after, false);
    expect(ending).not.toBeNull();
    const settled = applyLabelPointPatch(after, ending!);
    const [back] = toMatchPoints([settled], seeded, [point]);
    expect(back.wonByPlayer1).toBe(false);
    expect(back.resultType).toMatch(/Backhand .*Error/);
    expect(back.shots?.[2].result).toBe("Out");
  });

  test("a stroke deleted off the end takes its film with it, as the console does", () => {
    // Strokes at 100, 102 and 110 s; the analysis ran the point to 114 s.
    const timed = pt({
      id: "p1",
      videoTime: 100,
      duration: 14,
      shots: [
        shot(1, true, "First Serve", "In", { videoTime: 100 }),
        shot(2, false, "Forehand", "In", { videoTime: 102 }),
        shot(3, true, "Backhand", "In", { videoTime: 110 }),
      ],
      wonByPlayer1: true,
      resultType: "Backhand Winner",
    });
    const seeded = toLabelPoints([timed]);
    const without = (ids: string[]) => ({
      ...seeded[0],
      shots: seeded[0].shots.map((s) =>
        ids.includes(s.id) ? { ...s, status: "deleted" as const } : s,
      ),
    });
    // The last stroke gone: the point ends 3 s after the one before it.
    const [cut] = toMatchPoints([without(["s3"])], seeded, [timed]);
    expect([cut.videoTime, cut.duration]).toEqual([100, 5]);
    // A stroke gone from the middle leaves the point's end where it was.
    const [middle] = toMatchPoints([without(["s2"])], seeded, [timed]);
    expect([middle.videoTime, middle.duration]).toEqual([100, 14]);
    // A stroke the site had already taken out changes nothing: an edit
    // elsewhere on the point leaves its end where it was.
    const removed = seeded.map((p) => ({
      ...p,
      shots: p.shots.map((s) =>
        s.id === "s3" ? { ...s, status: "deleted" as const } : s,
      ),
    }));
    const edited = {
      ...removed[0],
      shots: removed[0].shots.map((s) =>
        s.id === "s2" ? { ...s, spin: "backspin" as const } : s,
      ),
    };
    const [same] = toMatchPoints([edited], removed, [timed]);
    expect(same.duration).toBe(14);
    // Never longer than the point ran before.
    const short = { ...timed, duration: 3 };
    const [capped] = toMatchPoints([without(["s3"])], seeded, [short]);
    expect(capped.duration).toBe(3);
  });

  test("ad scoring is read off a game longer than seven points", () => {
    const long = Array.from({ length: 8 }, (_, i) =>
      pt({ id: `a${i}`, setNumber: 1, gameNumber: 1 }),
    );
    expect(readsAsAdScoring(long)).toBe(true);
    expect(readsAsAdScoring(long.slice(0, 7))).toBe(false);
  });
});

test.describe("serve sides", () => {
  // Lee serves from the near end (label y 1 m from the near baseline): his
  // right, deuce, is +x when hitting up the court.
  const served = (id: string, x: number, winner = true) =>
    pt({
      id,
      wonByPlayer1: winner,
      resultType: "Ace",
      shots: [shot(1, true, "First Serve", "In", { contactX: x, contactY: 1 })],
    });

  test("the opening serve's contact gives its side; the centre mark says nothing", () => {
    const rows = toLabelPoints([
      served("a", 2),
      served("b", -2),
      served("c", 0.05),
    ]);
    expect(serveSidesOf(rows)).toEqual({ a: "deuce", b: "ad" });
  });

  test("a game opening on an ad-side serve is flagged Wrong side for the score", () => {
    const rows = toLabelPoints([served("a", -2), served("b", -2)]);
    const marks = withLiveScoreMarks(
      {
        points: {},
        shots: {},
        suggestions: [],
        serveSides: serveSidesOf(rows),
      },
      rows,
      false,
      labelScores(rows, false),
    );
    expect(marks.points.a?.map((m) => m.code)).toContain("score_side_mismatch");
  });
});

test.describe("direction and depth", () => {
  test("serves read T / Body / Wide and in the box or long", () => {
    const serve = (x: number, y: number) =>
      shot(1, true, "First Serve", "In", { landingX: x, landingY: y });
    expect(shotDirection(serve(0.5, 16))).toBe("T");
    expect(shotDirection(serve(2, 16))).toBe("Body");
    expect(shotDirection(serve(3.5, 16))).toBe("Wide");
    expect(shotDepth(serve(0, 16))).toBe("In the box");
    expect(shotDepth(serve(0, 20))).toBe("Long");
  });
  test("rally balls read down the line, cross court, middle; short, mid, deep", () => {
    const ball = (cx: number, lx: number, ly: number) =>
      shot(2, false, "Forehand", "In", {
        contactX: cx,
        contactY: 22,
        landingX: lx,
        landingY: ly,
      });
    expect(shotDirection(ball(3, 3.5, 3))).toBe("Down the line");
    expect(shotDirection(ball(3, -3.5, 3))).toBe("Cross court");
    expect(shotDirection(ball(3, 0.4, 3))).toBe("Middle");
    expect(shotDepth(ball(3, 0, 8))).toBe("Short");
    expect(shotDepth(ball(3, 0, 4))).toBe("Mid");
    expect(shotDepth(ball(3, 0, 1))).toBe("Deep");
  });
});

test.describe("fromCourtPercent", () => {
  test("inverts toCourtPercent on both ends", () => {
    for (const youLow of [true, false]) {
      for (const [x, y] of [
        [0, 0],
        [-4.1, 11.885],
        [3.2, 20.5],
      ]) {
        const pct = toCourtPercent(x, y, youLow);
        const back = fromCourtPercent(pct.x, pct.y, youLow);
        expect(back.x).toBeCloseTo(x, 1);
        expect(back.y).toBeCloseTo(y, 1);
      }
    }
  });
});

test.describe("the court's click: the hit on the hitter's half, the landing across", () => {
  // Drawn with y under the net at the top.
  const topOf = (_x: number, y: number) => y < 11.885;
  const at = (id: string, isPlayer1: boolean, y: number | null) => ({
    id,
    isPlayer1,
    contactX: y === null ? null : 0,
    contactY: y,
  });

  test("the hitter stands where the shot was hit", () => {
    expect(hitterAtTop(at("a", true, 1), [], topOf)).toBe(true);
    expect(hitterAtTop(at("a", true, 22), [], topOf)).toBe(false);
  });

  test("a shot with no hit yet reads the point's other shots", () => {
    const added = at("new", true, null);
    // Their own other hit, at the top.
    expect(hitterAtTop(added, [at("a", true, 2)], topOf)).toBe(true);
    // Only the other player's, at the top: this hitter is at the bottom.
    expect(hitterAtTop(added, [at("b", false, 2)], topOf)).toBe(false);
    expect(hitterAtTop(added, [added], topOf)).toBeNull();
  });

  test("the hitter's half places the hit, the other the landing", () => {
    expect(courtClickEnd(true, true, false, "landing")).toBe("contact");
    expect(courtClickEnd(false, true, false, "landing")).toBe("landing");
    expect(courtClickEnd(false, false, false, "landing")).toBe("contact");
    // Shift: a ball into the net lands on the hitter's own side.
    expect(courtClickEnd(true, true, true, "landing")).toBe("landing");
    // Nobody placed: what the room asked for.
    expect(courtClickEnd(true, null, false, "contact")).toBe("contact");
  });
});

test("a shot made a serve is the server's", () => {
  // Added after the first serve, so given to the receiver; now a second serve.
  expect(serveHitterPatch("second_serve", "p2", "p1")).toEqual({
    hitter: "p1",
  });
  // Already the server's, or not a serve: nothing more to write.
  expect(serveHitterPatch("second_serve", "p1", "p1")).toEqual({});
  expect(serveHitterPatch("forehand", "p2", "p1")).toEqual({});
  expect(serveHitterPatch("first_serve", "p2", null)).toEqual({});
});
