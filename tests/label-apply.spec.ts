import { expect, test } from "@playwright/test";

import {
  HAND_LABELLED_FLAG,
  LET_REPLAYED_FLAG,
  OFF_VIDEO_FLAG,
  buildAppliedRows,
  isLetPointRow,
  countedServeIndex,
  expectedStats,
  LET_RESULT,
  letsAndDroppedLines,
  pointInsertRow,
  pointScoreOf,
  servedAgainAfterIn,
  resultTypeOf,
  shotResultOf,
  shotTypeOf,
  spinTypeOf,
  vendorShotFacts,
  type AppliedPointRow,
} from "@/lib/services/labels/apply";
import {
  labelShotResult,
  labelSpin,
  labelStroke,
} from "@/lib/services/labels/seed";
import type {
  LabelPoint,
  LabelShot,
  LabelSide,
  LabelStroke,
} from "@/lib/services/labels/session";
import { labelPoint, labelShot } from "./fixtures/label-session";

/**
 * The inverse of the label seed: a completed session's rows back into
 * `points` / `shots` insert rows (scripts/label-apply.ts). Anonymised: the
 * sides are p1 and p2 and nothing here names a player.
 */

test.describe("vocabulary: the seed's mappings, inverted", () => {
  test("result_type from the ending and the last stroke's side", () => {
    expect(resultTypeOf("ace", "first_serve")).toBe("Ace");
    expect(resultTypeOf("double_fault", "second_serve")).toBe("Double Fault");
    expect(resultTypeOf("service_winner", "backhand")).toBe("Service Winner");
    expect(resultTypeOf("winner", "forehand")).toBe("Forehand Winner");
    expect(resultTypeOf("winner", "backhand")).toBe("Backhand Winner");
    expect(resultTypeOf("winner", "overhead")).toBe("Overhead Winner");
    // A volley names no side.
    expect(resultTypeOf("winner", "forehand_volley")).toBe("Winner");
    expect(resultTypeOf("winner", "backhand_volley")).toBe("Winner");
    expect(resultTypeOf("let_replayed", "first_serve")).toBeNull();
    expect(resultTypeOf("not_a_point", null)).toBeNull();
    expect(resultTypeOf(null, "forehand")).toBeNull();
  });

  test("an error's result_type carries the labeller's forced/unforced mark", () => {
    // [last stroke, error kind, result_type]. An unmarked error (null) is
    // still unforced — what every reader counted before the split; a volley
    // names no side, as for a winner. The SQL twin is
    // self_review_result_type() (migration 20261028025013).
    const table: [LabelStroke | null, "forced" | "unforced" | null, string][] =
      [
        ["forehand", "forced", "Forehand Forced Error"],
        ["forehand", "unforced", "Forehand Unforced Error"],
        ["forehand", null, "Forehand Unforced Error"],
        ["backhand", "forced", "Backhand Forced Error"],
        ["backhand", "unforced", "Backhand Unforced Error"],
        ["backhand", null, "Backhand Unforced Error"],
        ["overhead", "forced", "Overhead Forced Error"],
        ["overhead", null, "Overhead Unforced Error"],
        ["forehand_volley", "forced", "Forced Error"],
        ["forehand_volley", "unforced", "Unforced Error"],
        ["backhand_volley", "forced", "Forced Error"],
        ["backhand_volley", null, "Unforced Error"],
        [null, "forced", "Forced Error"],
        [null, null, "Unforced Error"],
      ];
    for (const [stroke, kind, expected] of table) {
      expect(resultTypeOf("error", stroke, kind), `${stroke} ${kind}`).toBe(
        expected,
      );
    }
    // The third argument defaults to unmarked.
    expect(resultTypeOf("error", "forehand")).toBe("Forehand Unforced Error");
    // The mark changes nothing but an error.
    expect(resultTypeOf("winner", "forehand", "forced")).toBe(
      "Forehand Winner",
    );
    expect(resultTypeOf("ace", "first_serve", "forced")).toBe("Ace");
  });

  test("shot_type, result and spin round-trip through the seed's mappings", () => {
    const strokes: LabelStroke[] = [
      "first_serve",
      "second_serve",
      "forehand",
      "backhand",
      "overhead",
    ];
    for (const stroke of strokes) {
      expect(labelStroke(shotTypeOf(stroke), null)).toBe(stroke);
    }
    // Volleys are filed as a bare `Volley`, as the derivation files them.
    expect(shotTypeOf("forehand_volley")).toBe("Volley");
    expect(labelStroke(shotTypeOf("backhand_volley"), "backhand")).toBe(
      "backhand_volley",
    );
    expect(shotTypeOf(null)).toBeNull();

    for (const result of ["in", "out", "net"] as const) {
      expect(labelShotResult(shotResultOf(result))).toBe(result);
    }
    expect(shotResultOf("let")).toBe(LET_RESULT);
    expect(shotResultOf(null)).toBeNull();

    for (const spin of ["topspin", "flat", "backspin", "sidespin"] as const) {
      expect(labelSpin(spinTypeOf(spin))).toBe(spin);
    }
    expect(spinTypeOf("topspin")).toBe("Topspin");
    // Whatever else a browser sends is not kept.
    expect(spinTypeOf("x".repeat(1000) as never)).toBeNull();
    expect(spinTypeOf({ length: 3 } as never)).toBeNull();
    expect(spinTypeOf(null)).toBeNull();
  });

  test("the scoreboard's call becomes a server-first point_score", () => {
    expect(pointScoreOf("0–0")).toBe("0-0");
    expect(pointScoreOf("30–15")).toBe("30-15");
    expect(pointScoreOf("Ad–40")).toBe("AD-40");
    expect(pointScoreOf("40–Ad")).toBe("40-AD");
    expect(pointScoreOf("3–2")).toBe("3-2");
    // A tiebreak's call is player 1 first; with player 2 serving it is
    // written server-first, the column's order.
    expect(pointScoreOf("1–0", true)).toBe("0-1");
    expect(pointScoreOf("5–3", true)).toBe("3-5");
    expect(pointScoreOf("4–4", true)).toBe("4-4");
    expect(pointScoreOf("5–3", false)).toBe("5-3");
    // A point past the end of its game has no honest starting score.
    expect(pointScoreOf("Game–30")).toBeNull();
    expect(pointScoreOf(null)).toBeNull();
  });
});

// ── A small session: one full game served by p1, then one point of game 2 ──

let clock = 100;
let id = 0;
function shot(
  pointId: string,
  hitter: LabelSide,
  stroke: LabelStroke,
  result: LabelShot["result"],
  fields: Partial<LabelShot> = {},
): LabelShot {
  clock += 1;
  id += 1;
  return labelShot(`s-${id}`, pointId, {
    eventId: 1000 + id,
    hitter,
    stroke,
    result,
    videoTime: clock,
    ...fields,
  });
}

function pt(
  index: number,
  winner: LabelSide | null,
  ending: LabelPoint["ending"],
  build: (pointId: string) => LabelShot[],
  fields: Partial<LabelPoint> = {},
): LabelPoint {
  const pointId = `p-${index}`;
  return labelPoint(pointId, index, {
    winner,
    ending,
    shots: build(pointId),
    ...fields,
  });
}

function session(): LabelPoint[] {
  clock = 100;
  id = 0;
  return [
    // 0–0: an ace.
    pt(0, "p1", "ace", (p) => [shot(p, "p1", "first_serve", "in")]),
    // 15–0: a double fault.
    pt(1, "p2", "double_fault", (p) => [
      shot(p, "p1", "first_serve", "out"),
      shot(p, "p1", "second_serve", "net"),
    ]),
    // 15–15: a let, the serve replayed, then a forehand winner.
    pt(2, "p1", "winner", (p) => [
      shot(p, "p1", "first_serve", "let"),
      shot(p, "p1", "first_serve", "in"),
      shot(p, "p2", "backhand", "in"),
      shot(p, "p1", "forehand", "in"),
    ]),
    // A tombstone: never written.
    pt(
      3,
      "p2",
      "winner",
      (p) => [shot(p, "p2", "forehand", "in", { status: "deleted" })],
      { status: "deleted", statusBeforeDelete: "unchanged" },
    ),
    // A replayed let as its own row: written flagged, counted as nothing.
    pt(4, null, "let_replayed", (p) => [shot(p, "p1", "first_serve", "let")]),
    // 30–15: an error, around a ghost, a deleted stroke and a restored ghost.
    pt(5, "p2", "error", (p) => [
      shot(p, "p1", "first_serve", "out"),
      shot(p, "p2", "forehand", null, { siteRemoval: "hit_after_fault" }),
      shot(p, "p1", "second_serve", "in"),
      shot(p, "p2", "forehand", "in", {
        siteRemoval: "hit_after_fault",
        siteRemovalRestoredAt: "2026-10-01T00:00:00Z",
      }),
      shot(p, "p1", "forehand", "in", {
        status: "deleted",
        statusBeforeDelete: "kept",
      }),
      shot(p, "p1", "backhand", "out"),
    ]),
    // 30–30: a return volley winner.
    pt(6, "p2", "winner", (p) => [
      shot(p, "p1", "first_serve", "in"),
      shot(p, "p2", "forehand_volley", "in"),
    ]),
    // 30–40, break point: the return missed.
    pt(7, "p1", "service_winner", (p) => [
      shot(p, "p1", "first_serve", "in", { landingX: 0.4, landingY: 18 }),
      shot(p, "p2", "backhand", "out"),
    ]),
    // 40–40: an ace.
    pt(8, "p1", "ace", (p) => [shot(p, "p1", "first_serve", "in")]),
    // Ad–40: game p1.
    pt(9, "p1", "winner", (p) => [
      shot(p, "p1", "first_serve", "in"),
      shot(p, "p2", "forehand", "in", { contactX: 2, landingX: -3 }),
      shot(p, "p1", "overhead", "in"),
    ]),
    // Game 2, served by p2.
    pt(
      10,
      "p2",
      "ace",
      (p) => [shot(p, "p2", "first_serve", "in", { landingX: -3.1 })],
      { gameNumber: 2, server: "p2" },
    ),
  ];
}

function build(points = session()) {
  return buildAppliedRows({ points, adScoring: true, bestOf: 3 });
}

/** The rows that are points: a replayed let (`isLetPointRow`) left out. */
function counted(built: { points: AppliedPointRow[] }): AppliedPointRow[] {
  return built.points.filter((p) => !isLetPointRow(p));
}

test.describe("buildAppliedRows", () => {
  test("skips tombstones and not_a_point rows; a replayed let is written flagged", () => {
    const built = build();
    const { points, problems, warnings } = built;
    expect(problems).toEqual([]);
    expect(warnings).toEqual([]);
    expect(points.map((p) => p.pointIndex)).toEqual([
      0, 1, 2, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(points.map((p) => p.point_number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(counted(built).map((p) => p.pointIndex)).toEqual([
      0, 1, 2, 5, 6, 7, 8, 9, 10,
    ]);

    const notAPoint = session().map((p) =>
      p.pointIndex === 0 ? { ...p, ending: "not_a_point" as const } : p,
    );
    expect(build(notAPoint).points.map((p) => p.pointIndex)).not.toContain(0);
  });

  test("maps every ending to its result_type", () => {
    expect(counted(build()).map((p) => p.result_type)).toEqual([
      "Ace",
      "Double Fault",
      "Forehand Winner",
      "Backhand Unforced Error",
      "Winner",
      "Service Winner",
      "Ace",
      "Overhead Winner",
      "Ace",
    ]);
  });

  test("scores each point from the scoreboard, server-first", () => {
    const points = counted(build());
    expect(points.map((p) => p.point_score)).toEqual([
      "0-0",
      "15-0",
      "15-15",
      "30-15",
      "30-30",
      "30-40",
      "40-40",
      "AD-40",
      "0-0",
    ]);
    // Game 2 is served by p2, who has won no game: server-first 0-1.
    const last = points.at(-1)!;
    expect(last.server_is_player1).toBe(false);
    expect(last.game_score).toBe("0-1");
    expect(last.set_score).toBe("0-0");
    expect(points[0].game_score).toBe("0-0");
  });

  test("30–40 on p1's serve is p2's break point, and nothing else is", () => {
    const { points } = build();
    expect(
      points.filter((p) => p.is_break_point).map((p) => p.point_score),
    ).toEqual(["30-40"]);
  });

  test("a let serve is written at shot 0 as Let: it neither counts nor shifts the serve", () => {
    const point = build().points[2];
    expect(
      point.shots.map((s) => [s.shot_number, s.shot_type, s.result, s.zone]),
    ).toEqual([
      [0, "First Serve", "Let", null],
      [1, "First Serve", "In", point.shots[1].zone],
      [2, "Backhand", "In", point.shots[2].zone],
      [3, "Forehand", "In", point.shots[3].zone],
    ]);
    expect(point.rally_length).toBe(3);
    // The clip window still opens on the let.
    expect(point.video_time).toBe(104);
    expect(point.duration).toBe(3);
  });

  test("a deleted stroke and an unrestored ghost are left out; a restored one is kept", () => {
    const point = counted(build())[3];
    expect(
      point.shots.map((s) => [s.shot_number, s.shot_type, s.result]),
    ).toEqual([
      [0, "First Serve", "Out"],
      [1, "Second Serve", "In"],
      [2, "Forehand", "In"],
      [3, "Backhand", "Out"],
    ]);
    expect(point.rally_length).toBe(3);
    expect(point.won_by_player1).toBe(false);
  });

  test("a double fault numbers its faulted first serve 0", () => {
    const point = build().points[1];
    expect(point.shots.map((s) => s.shot_number)).toEqual([0, 1]);
    expect(point.rally_length).toBe(1);
    expect(point.won_by_player1).toBe(false);
  });

  test("rows are derived, flagged hand_labelled, and oriented p1 = player1", () => {
    const points = counted(build());
    for (const point of points) {
      expect(point.flags).toEqual([HAND_LABELLED_FLAG]);
      expect(point.derived).toBe(true);
      for (const s of point.shots) expect(s.derived).toBe(true);
    }
    const rally = points[2];
    expect(rally.shots.map((s) => s.is_player1)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(rally.server_is_player1).toBe(true);
    expect(rally.won_by_player1).toBe(true);
  });

  test("zones: a serve by landing, a rally ball by direction", () => {
    const points = counted(build());
    expect(points[5].shots[0].zone).toBe("T");
    expect(points[8].shots[0].zone).toBe("Wide");
    // Struck from +x, landing on -x: crosscourt.
    expect(points[7].shots[1].zone).toBe("Crosscourt");
  });

  test("a stroke before an air stroke publishes a placement but no landing: it never bounced", () => {
    const rows = (next: "forehand_volley" | "forehand") =>
      build([
        pt(0, "p1", "winner", (p) => [
          shot(p, "p1", "first_serve", "in", {
            contactX: 1,
            contactY: 0,
            landingX: -1,
            landingY: 16,
          }),
          shot(p, "p2", "backhand", null, { contactX: -2, contactY: 23 }),
          shot(p, "p1", next, "in", {
            contactX: 1,
            contactY: 6,
            landingX: 2,
            landingY: 20,
          }),
        ]),
      ]).points[0].shots[1];
    expect(rows("forehand_volley")).toMatchObject({
      landing_x: null,
      landing_y: null,
      zone: "Middle",
      // Played on, whatever its filled landing would call: never a derived out.
      result: "In",
    });
    // Stored at the volley's contact it is the same ball; stored elsewhere it
    // is a bounce.
    const stored = (landingX: number, landingY: number) =>
      build([
        pt(0, "p1", "winner", (p) => [
          shot(p, "p1", "first_serve", "in", {
            contactX: 1,
            contactY: 0,
            landingX: -1,
            landingY: 16,
          }),
          shot(p, "p2", "backhand", "in", {
            contactX: -2,
            contactY: 23,
            landingX,
            landingY,
          }),
          shot(p, "p1", "forehand_volley", "in", {
            contactX: 1,
            contactY: 6,
            landingX: 2,
            landingY: 20,
          }),
        ]),
      ]).points[0].shots[1];
    expect(stored(1, 6)).toMatchObject({
      landing_x: null,
      landing_y: null,
      zone: "Middle",
    });
    expect(stored(3, 4)).toMatchObject({ landing_x: 3, landing_y: 4 });
    expect(rows("forehand")).toMatchObject({
      landing_x: null,
      landing_y: null,
      zone: null,
    });
  });

  test("an in serve landing outside the box is written in, its landing only when placed by hand", () => {
    // Hit from behind the baseline on +x; the far service box ends 6.4 m
    // past the net, so y 23 is long and +x is the wrong box.
    type Place = { x: number; y: number };
    const served = (at: Place, seeded: Place | null) =>
      build([
        pt(0, "p1", "ace", (p) => [
          shot(p, "p1", "first_serve", "in", {
            contactX: 1,
            contactY: 0,
            landingX: at.x,
            landingY: at.y,
            seed: (seeded && {
              landing_x: seeded.x,
              landing_y: seeded.y,
            }) as LabelShot["seed"],
          }),
        ]),
      ]).points[0].shots[0];
    const long = { x: -1, y: 23 };
    const none = { result: "In", landing_x: null, landing_y: null, zone: null };
    // Still where the seed put it: long, wrong box, and short of the net.
    for (const at of [long, { x: 1, y: 16 }, { x: -1, y: 8 }]) {
      expect(served(at, at)).toMatchObject({ ...none, contact_x: 1 });
    }
    // A float that came back from JSON a hair off is still untouched.
    expect(served(long, { x: -1 + 1e-9, y: 23 })).toMatchObject(none);
    // Moved by the labeller on either axis, or on an added stroke: theirs.
    for (const seeded of [{ x: -2, y: 23 }, { x: -1, y: 22 }, null]) {
      const kept = served(long, seeded);
      expect(kept).toMatchObject({
        result: "In",
        landing_x: -1,
        landing_y: 23,
      });
      expect(kept.zone).not.toBeNull();
    }
    // In the box, untouched or not, it goes out with its zone.
    const inBox = { x: -1, y: 16 };
    const kept = served(inBox, inBox);
    expect(kept.landing_y).toBe(16);
    expect(kept.zone).not.toBeNull();
  });

  test("a serve called in but hit again keeps its untouched landing: it goes out as a fault", () => {
    const at = { landingX: -1, landingY: 23, contactX: 1, contactY: 0 };
    const [first] = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "in", {
          ...at,
          seed: { landing_x: -1, landing_y: 23 } as LabelShot["seed"],
        }),
        shot(p, "p1", "second_serve", "in"),
      ]),
    ]).points[0].shots;
    expect(first).toMatchObject({ result: null, landing_x: -1, landing_y: 23 });
  });

  test("an empty result the next stroke played is written In", () => {
    // An added stroke, then an overhead off it: the ball was in play.
    const point = build([
      pt(0, "p1", "error", (p) => [
        shot(p, "p1", "first_serve", null),
        shot(p, "p2", "backhand", null),
        shot(p, "p1", "overhead", "out"),
      ]),
    ]).points[0];
    expect(point.shots.map((s) => s.result)).toEqual(["In", "In", "Out"]);
    // A first serve before a second serve is no ball in play: left empty.
    const fault = build([
      pt(0, "p2", "error", (p) => [
        shot(p, "p1", "first_serve", null),
        shot(p, "p1", "second_serve", "in"),
        shot(p, "p2", "forehand", "out"),
      ]),
    ]).points[0];
    expect(fault.shots.map((s) => s.result)).toEqual([null, "In", "Out"]);
    // A double fault with a dead ball left after it: the empty second serve
    // is no ball in play.
    const double = build([
      pt(0, "p2", "double_fault", (p) => [
        shot(p, "p1", "first_serve", "out"),
        shot(p, "p1", "second_serve", null),
        shot(p, "p2", "forehand", null),
        shot(p, "p1", "backhand", null),
      ]),
    ]).points[0];
    // Neither the serve nor the first dead ball is filled.
    expect(double.shots.map((s) => s.result)).toEqual([
      "Out",
      null,
      null,
      null,
    ]);
  });

  test("a point with no winner is a problem, not a row", () => {
    const points = session().map((p) =>
      p.pointIndex === 6 ? { ...p, winner: null } : p,
    );
    const built = build(points);
    expect(built.problems).toEqual(["point 7: no winner"]);
    expect(built.points.map((p) => p.pointIndex)).not.toContain(6);
  });

  test("forced errors are counted apart; unmarked errors stay unforced", () => {
    const base = build().points;
    const error = base.find((p) => p.result_type?.endsWith("Unforced Error"))!;
    // As the build writes them: the mark is in the result_type string, which
    // is what calculate_match_stats reads; `errorKind` rides beside it.
    const copy = (errorKind: AppliedPointRow["errorKind"]) => ({
      ...error,
      errorKind,
      result_type: resultTypeOf("error", "forehand", errorKind),
    });
    expect(copy("forced").result_type).toBe("Forehand Forced Error");
    const stats = expectedStats([copy("forced"), copy(null), copy(null)]);
    const forced = stats.p1.forcedErrors + stats.p2.forcedErrors;
    const unforced = stats.p1.unforcedErrors + stats.p2.unforcedErrors;
    expect(forced).toBe(1);
    expect(unforced).toBe(2);
  });

  test("the insert row carries only columns", () => {
    const row = pointInsertRow("m-1", build().points[0]);
    expect(row.match_id).toBe("m-1");
    expect(Object.keys(row)).not.toContain("shots");
    expect(Object.keys(row)).not.toContain("labelPointId");
    expect(Object.keys(row)).not.toContain("pointIndex");
    expect(Object.keys(row)).not.toContain("errorKind");
  });

  test("the preview counts aces, double faults and winners per side", () => {
    const stats = expectedStats(build().points);
    expect(stats.points).toBe(9);
    expect(stats.games).toBe(2);
    expect(stats.p1.aces).toBe(2);
    expect(stats.p2.aces).toBe(1);
    expect(stats.p1.doubleFaults).toBe(1);
    expect(stats.p1.serviceWinners).toBe(1);
    expect(stats.p1.winners).toBe(2);
    expect(stats.p2.winners).toBe(1);
    expect(stats.p1.unforcedErrors).toBe(1);
    expect(stats.p1.forcedErrors).toBe(0);
    expect(stats.p1.pointsWon + stats.p2.pointsWon).toBe(9);
    expect(stats.p1.serviceGames).toBe(1);
    expect(stats.p2.serviceGames).toBe(1);
    expect(stats.p1.breakPointsFaced).toBe(1);
    expect(stats.p2.breakPointsWon).toBe(0);
  });
});

test.describe("a point with no ending stored", () => {
  const withPoint = (index: number, patch: Partial<LabelPoint>) =>
    session().map((p) => (p.pointIndex === index ? { ...p, ...patch } : p));

  test("the strokes decide it, as the console's Make it … would", () => {
    const built = build(withPoint(9, { ending: null, endedBy: null }));
    expect(built.problems).toEqual([]);
    expect(built.warnings).toEqual([
      "point 10: ending taken from its strokes (winner by p1)",
    ]);
    const point = built.points.find((p) => p.pointIndex === 9)!;
    expect(point.result_type).toBe("Overhead Winner");
    expect(point.flags).toEqual([HAND_LABELLED_FLAG]);
  });

  test("a stored ending that cannot be true of its winner is warned about", () => {
    expect(
      build(withPoint(9, { winner: "p2", endedBy: "p1" })).warnings,
    ).toContain("point 10: winner by p1, won by p2");
  });

  test("strokes that name the other winner are refused, never flipped", () => {
    const built = build(withPoint(9, { ending: null, winner: "p2" }));
    expect(built.problems).toContain(
      "point 10: no ending, and the strokes say p1 won",
    );
  });

  test("no stroke at all: off the video, written as score only", () => {
    const built = build(withPoint(0, { ending: null, shots: [] }));
    expect(built.problems).toEqual([]);
    expect(built.warnings).toEqual([
      "point 1: not on the video — published as score only",
    ]);
    const point = built.points[0];
    expect(point.won_by_player1).toBe(true);
    expect(point.server_is_player1).toBe(true);
    expect(point.point_score).toBe("0-0");
    expect(point.result_type).toBeNull();
    // Null, not 0: AVG(rally_length) in calculate_match_stats skips it.
    expect(point.rally_length).toBeNull();
    expect(point.video_time).toBeNull();
    expect(point.duration).toBeNull();
    expect(point.shots).toEqual([]);
    expect(point.flags).toEqual([HAND_LABELLED_FLAG, OFF_VIDEO_FLAG]);
    // It still counts in the score: the next point is 15–0.
    expect(built.points[1].point_score).toBe("15-0");
  });

  test("strokes that settle nothing are refused", () => {
    clock = 500;
    const built = build(
      withPoint(0, {
        ending: null,
        shots: [shot("p-0", "p1", "first_serve", "out")],
      }),
    );
    expect(built.problems).toEqual([
      "point 1: no ending, and its strokes don't settle one",
    ]);
  });
});

test.describe("lets kept, strokes before the serve dropped", () => {
  test("the build counts live let serves on applied points only", () => {
    // The applied point's let, and the replayed let point's own serve.
    expect(build().letsKept).toBe(2);
    expect(build().letPointsKept).toBe(1);
    const lines = letsAndDroppedLines({
      letsKept: 1,
      letPointsKept: 3,
      droppedBeforeServe: 2,
    });
    expect(lines[0]).toContain("lets kept: 1");
    expect(lines[1]).toContain("let points kept: 3");
    expect(lines[2]).toContain("strokes before the serve dropped: 2");
  });

  test("a tombstoned let and a let on a deleted point are not counted", () => {
    clock = 100;
    id = 0;
    const points = [
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "let", { status: "deleted" }),
        shot(p, "p1", "first_serve", "in"),
      ]),
      pt(
        1,
        "p1",
        "ace",
        (p) => [
          shot(p, "p1", "first_serve", "let"),
          shot(p, "p1", "first_serve", "in"),
        ],
        { status: "deleted" },
      ),
    ];
    expect(build(points).letsKept).toBe(0);
  });

  test("strokes played on after a let are dropped; the let and the replay stay", () => {
    clock = 100;
    id = 0;
    const built = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "let"),
        shot(p, "p2", "backhand", "in"),
        shot(p, "p1", "forehand", "in"),
        shot(p, "p1", "first_serve", "in"),
      ]),
    ]);
    const point = built.points[0];
    expect(
      point.shots.map((s) => [s.shot_number, s.shot_type, s.result]),
    ).toEqual([
      [0, "First Serve", "Let"],
      [1, "First Serve", "In"],
    ]);
    expect(point.rally_length).toBe(1);
    expect(built.droppedBeforeServe).toBe(2);
    expect(built.letsKept).toBe(1);
    // The clip still opens on the let.
    expect(point.video_time).toBe(101);
  });

  test("the preview counts the serve after a let, not the let", () => {
    clock = 100;
    id = 0;
    const built = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "let"),
        shot(p, "p1", "first_serve", "in"),
      ]),
    ]);
    const stats = expectedStats(built.points);
    expect(stats.p1.firstServes).toBe(1);
    expect(stats.p1.firstServesIn).toBe(1);
  });

  test("a serve called in and then served again is published as a let, or as a fault before a second serve", () => {
    clock = 100;
    id = 0;
    const replayed = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "in"),
        shot(p, "p2", "backhand", "in"),
        shot(p, "p1", "first_serve", "in"),
      ]),
    ]);
    expect(
      replayed.points[0].shots.map((s) => [s.shot_number, s.result, s.zone]),
    ).toEqual([
      [0, "Let", null],
      [1, "In", replayed.points[0].shots[1].zone],
    ]);
    expect(replayed.warnings.join()).toContain("published as a let");
    // One point, one first serve: the preview counts it once.
    const stats = expectedStats(replayed.points);
    expect([stats.p1.firstServes, stats.p1.firstServesIn]).toEqual([1, 1]);

    clock = 100;
    id = 0;
    const faulted = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "in"),
        shot(p, "p2", "backhand", "in"),
        shot(p, "p1", "second_serve", "in"),
      ]),
    ]);
    expect(
      faulted.points[0].shots.map((s) => [
        s.shot_number,
        s.shot_type,
        s.result,
      ]),
    ).toEqual([
      [0, "First Serve", null],
      [1, "Second Serve", "In"],
    ]);
    expect(faulted.warnings.join()).toContain("published as a fault");
    const faultStats = expectedStats(faulted.points);
    expect([faultStats.p1.firstServes, faultStats.p1.firstServesIn]).toEqual([
      1, 0,
    ]);

    expect(
      servedAgainAfterIn({ stroke: "first_serve", result: "out" }, [
        { stroke: "second_serve" },
      ]),
    ).toBeNull();
    expect(
      servedAgainAfterIn({ stroke: "first_serve", result: "in" }, [
        { stroke: "forehand" },
      ]),
    ).toBeNull();
    expect(
      servedAgainAfterIn({ stroke: "second_serve", result: "in" }, [
        { stroke: "second_serve" },
      ]),
    ).toBe("let");
    // The next serve decides: a first serve again means the first was a let,
    // even when that one faulted and a second serve came after.
    expect(
      servedAgainAfterIn({ stroke: "first_serve", result: "in" }, [
        { stroke: "first_serve" },
        { stroke: "second_serve" },
      ]),
    ).toBe("let");
  });

  test("a swing at a fault is dropped; the fault stays at shot 0", () => {
    clock = 100;
    id = 0;
    const built = build([
      pt(0, "p1", "ace", (p) => [
        shot(p, "p1", "first_serve", "out"),
        shot(p, "p2", "forehand", "out"),
        shot(p, "p1", "second_serve", "in"),
      ]),
    ]);
    expect(
      built.points[0].shots.map((s) => [s.shot_number, s.shot_type]),
    ).toEqual([
      [0, "First Serve"],
      [1, "Second Serve"],
    ]);
    expect(built.droppedBeforeServe).toBe(1);
  });
});

test.describe("a replayed let point", () => {
  /** p1 serves 15–0, the point is played and replayed as a let, then an ace. */
  function letSession(): LabelPoint[] {
    clock = 100;
    id = 0;
    return [
      pt(0, "p1", "ace", (p) => [shot(p, "p1", "first_serve", "in")]),
      // Played out, then called a let: a winner the labeller seeded stays a
      // label, never a point.
      pt(1, "p2", "let_replayed", (p) => [
        shot(p, "p1", "first_serve", "in", { landingX: 0.3, landingY: 18 }),
        shot(p, "p2", "forehand", "in"),
        shot(p, "p1", "backhand", "out"),
      ]),
      pt(2, "p1", "ace", (p) => [shot(p, "p1", "first_serve", "in")]),
    ];
  }

  test("is written whole, flagged, with its strokes and no pressure", () => {
    const built = build(letSession());
    expect(built.problems).toEqual([]);
    expect(built.points.map((p) => p.point_number)).toEqual([1, 2, 3]);
    const let_ = built.points[1];
    expect(isLetPointRow(let_)).toBe(true);
    expect(let_.flags).toEqual([HAND_LABELLED_FLAG, LET_REPLAYED_FLAG]);
    expect(let_.result_type).toBe(LET_RESULT);
    expect(
      let_.is_break_point || let_.is_set_point || let_.is_match_point,
    ).toBe(false);
    expect(let_.rally_length).toBeNull();
    expect(let_.errorKind).toBeNull();
    // NOT NULL, a placeholder: the server, whatever the label's winner.
    expect(let_.server_is_player1).toBe(true);
    expect(let_.won_by_player1).toBe(true);
    expect(
      let_.shots.map((s) => [s.shot_number, s.shot_type, s.result]),
    ).toEqual([
      [1, "First Serve", "In"],
      [2, "Forehand", "In"],
      [3, "Backhand", "Out"],
    ]);
    expect(let_.video_time).toBe(102);
    expect(let_.duration).toBe(2);
  });

  test("moves no score: it and the point that replays it start at 15–0", () => {
    const { points } = build(letSession());
    expect(points.map((p) => p.point_score)).toEqual(["0-0", "15-0", "15-0"]);
    expect(points.map((p) => p.game_score)).toEqual(["0-0", "0-0", "0-0"]);
  });

  test("the preview counts nothing of it but its written shots", () => {
    const withLet = expectedStats(build(letSession()).points);
    const without = expectedStats(
      build(letSession().filter((p) => p.ending !== "let_replayed")).points,
    );
    expect(withLet.points).toBe(2);
    expect(withLet.shots).toBe(without.shots + 3);
    expect(withLet.p1).toEqual(without.p1);
    expect(withLet.p2).toEqual(without.p2);
    expect(withLet.games).toBe(without.games);
  });

  test("a let with no server is a problem, not a row", () => {
    const points = letSession().map((p) =>
      p.pointIndex === 1 ? { ...p, server: null } : p,
    );
    const built = build(points);
    expect(built.problems).toEqual(["point 2 (a let): no server"]);
    expect(built.points.some(isLetPointRow)).toBe(false);
  });

  test("its insert row carries the flag and no extra columns", () => {
    const row = pointInsertRow("m-1", build(letSession()).points[1]);
    expect(row.flags).toEqual([HAND_LABELLED_FLAG, LET_REPLAYED_FLAG]);
    expect(row.result_type).toBe("Let");
    expect(Object.keys(row)).not.toContain("labelPointId");
  });
});

test.describe("vendorShotFacts", () => {
  test("speed in mph, bounce on the fitted clock plus the trim offset", () => {
    const raw = (eventId: number, frame: number, time: number, extra = {}) => ({
      event_id: eventId,
      pred_rally_id: 1,
      pred_rally_stroke_number: eventId,
      pred_player_id: "a",
      frame,
      time,
      ...extra,
    });
    const facts = vendorShotFacts(
      [
        raw(1, 0, 0, { speed_kmh: 100 }),
        raw(2, 30, 1, { bounce_frame: 45 }),
        raw(3, 60, 2),
        null,
      ],
      10,
    );
    expect(facts.get(1)?.speedMph).toBeCloseTo(62.1371, 3);
    expect(facts.get(1)?.bounceVideoTime).toBeNull();
    expect(facts.get(2)?.speedMph).toBeNull();
    expect(facts.get(2)?.bounceVideoTime).toBeCloseTo(11.5, 6);
  });

  test("the built shots read them by event_id", () => {
    const points = session();
    const eventId = points[0].shots[0].eventId!;
    const vendor = new Map([
      [eventId, { speedMph: 110, bounceVideoTime: 101.5 }],
    ]);
    const built = buildAppliedRows({
      points,
      adScoring: true,
      bestOf: 3,
      vendor,
    });
    const [ace] = built.points[0].shots;
    expect(ace.speed_mph).toBe(110);
    expect(ace.bounce_video_time).toBe(101.5);
    const other: AppliedPointRow = built.points[1];
    expect(other.shots[0].speed_mph).toBeNull();
  });
});

test("games publish numbered in play order, whatever their label keys", () => {
  // Game 2 stored under key 7 — a game the console started mid-match takes
  // the session's highest number plus one. Published, it is game 2.
  const points = session().map((p) =>
    p.gameNumber === 2 ? { ...p, gameNumber: 7 } : p,
  );
  const games = new Set(build(points).points.map((row) => row.game_number));
  expect([...games]).toEqual([1, 2]);
});

// ── A video that starts mid-match ────────────────────────────────────────────

test.describe("buildAppliedRows with a start score", () => {
  /** The video opens a set up, 5–0 in games, p1 serving at 15–0. */
  const start = {
    sets: [1, 0] as [number, number],
    games: [5, 0] as [number, number],
    points: [1, 0] as [number, number],
    server: "p1" as const,
  };
  /** The fixture less its last game-1 point: from 15–0, AD–40 settles it. */
  const fromStart = () => session().filter((p) => p.pointIndex !== 9);

  test("point, game and set scores are counted from the start", () => {
    const built = buildAppliedRows({
      points: fromStart(),
      adScoring: true,
      bestOf: 3,
      start,
    });
    const { problems, warnings } = built;
    const points = counted(built);
    expect(problems).toEqual([]);
    expect(warnings).toEqual([]);
    expect(points.map((p) => p.point_score)).toEqual([
      "15-0",
      "30-0",
      "30-15",
      "40-15",
      "40-30",
      "40-40",
      "AD-40",
      "0-0",
    ]);
    // p1 serves game 1 five games up, a set up; game 2 is p2's, server-first.
    expect(points.slice(0, 7).map((p) => p.game_score)).toEqual(
      Array(7).fill("5-0"),
    );
    expect(points.slice(0, 7).map((p) => p.set_score)).toEqual(
      Array(7).fill("1-0"),
    );
    expect(points[7].game_score).toBe("0-6");
    expect(points[7].set_score).toBe("0-1");
  });

  test("the pressure flags read the start: set and match points at 5–0 and a set up, no break point", () => {
    const points = counted(
      buildAppliedRows({
        points: fromStart(),
        adScoring: true,
        bestOf: 3,
        start,
      }),
    );
    const pressure = points.map((p) => [
      p.point_score,
      p.is_break_point,
      p.is_set_point,
      p.is_match_point,
    ]);
    expect(pressure).toEqual([
      ["15-0", false, false, false],
      ["30-0", false, false, false],
      ["30-15", false, false, false],
      ["40-15", false, true, true],
      ["40-30", false, true, true],
      ["40-40", false, false, false],
      ["AD-40", false, true, true],
      ["0-0", false, false, false],
    ]);
    // The same rows from the beginning of the match: nothing is at stake.
    const plain = buildAppliedRows({
      points: fromStart(),
      adScoring: true,
      bestOf: 3,
    }).points;
    expect(plain.some((p) => p.is_set_point || p.is_match_point)).toBe(false);
  });

  test("null is the beginning of the match: the fixture builds as it always did", () => {
    expect(
      buildAppliedRows({
        points: session(),
        adScoring: true,
        bestOf: 3,
        start: null,
      }),
    ).toEqual(build());
  });
});

test.describe("a serve typed on the receiver", () => {
  // p1 serves; p2's overhead, three strokes in, was left typed as a serve.
  const point = () =>
    pt(0, "p1", "winner", (p) => [
      shot(p, "p1", "first_serve", "in"),
      shot(p, "p2", "forehand", "in"),
      shot(p, "p1", "forehand", "in"),
      shot(p, "p2", "second_serve", "in"),
      shot(p, "p1", "overhead", "in"),
    ]);

  test("the rally is numbered from the server's serve, and the confirm names the stroke", () => {
    const { points, problems, warnings } = build([point()]);
    expect(problems).toEqual([]);
    expect(warnings).toEqual([
      "point 1: stroke 4 is a serve by p2, but p1 is serving",
    ]);
    expect(points[0].shots.map((s) => s.shot_number)).toEqual([1, 2, 3, 4, 5]);
    expect(points[0].rally_length).toBe(5);
  });

  test("countedServeIndex: the server's last serve; any last serve when the server hit none; -1 with none", () => {
    const strokes = (...rows: [LabelSide, LabelStroke][]) =>
      rows.map(([hitter, stroke]) => ({ hitter, stroke }));
    expect(
      countedServeIndex(
        strokes(
          ["p1", "first_serve"],
          ["p1", "second_serve"],
          ["p2", "backhand"],
          ["p2", "second_serve"],
        ),
        "p1",
      ),
    ).toBe(1);
    // The point's server is what is wrong: its serve still opens the rally.
    expect(
      countedServeIndex(
        strokes(["p2", "first_serve"], ["p1", "forehand"]),
        "p1",
      ),
    ).toBe(0);
    // A second serve typed on the wrong hitter is still the service: the
    // faulted first serve is never the counted one.
    expect(
      countedServeIndex(
        strokes(
          ["p1", "first_serve"],
          ["p2", "second_serve"],
          ["p2", "backhand"],
        ),
        "p1",
      ),
    ).toBe(1);
    expect(countedServeIndex(strokes(["p1", "forehand"]), "p1")).toBe(-1);
  });
});
