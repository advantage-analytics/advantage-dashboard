import { expect, test } from "@playwright/test";

import {
  NET_OVERHEAD_DEPTH_M,
  NET_ZONE_DEPTH_M,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import {
  DRAWN_IN_DEPTH_M,
  DRAWN_IN_RUN_IN_M,
} from "@/components/dashboard/matches/match-detail/match-filters/net-game";
import {
  APPROACH_DRAWN_IN_DEPTH_M,
  APPROACH_DRAWN_IN_RUN_IN_M,
  APPROACH_NET_OVERHEAD_DEPTH_M,
  APPROACH_NET_ZONE_DEPTH_M,
} from "@/lib/services/labels/approach-shot";
import { hintLabel, markHover } from "@/lib/services/labels/marks-copy";
import type { LabelMarks } from "@/lib/services/labels/marks";
import {
  approachPlacementMissing,
  mustBePlaced,
  placementMissing,
  pointEndedEarly,
  returnInLandingOut,
  reviewFlag,
  reviewItemQuestion,
} from "@/lib/services/labels/marks-state";
import { reviewStep } from "@/lib/services/labels/review-step";
import { completeWarnings } from "@/lib/services/labels/session-status";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import {
  placementKey,
  returnLandingKey,
} from "@/lib/services/labels/suggestions";
import { labelPoint, POINT_1_SHOTS } from "./fixtures/label-session";

/**
 * The two "Shot placement" flags that keep the match report's charts whole:
 * an approach shot with no placement (the Approaches card's "not drawn: no
 * landing recorded") and a return in play whose landing reads outside the
 * court. Both stay open through a check (`mustBePlaced`).
 *
 * The frame is metres: p1 at the near baseline (y ≈ 0), p2 at the far one
 * (y ≈ 23.77), the net at 11.885.
 */

const NAMES = { p1: "Lee", p2: "Vargas" };

function stroke(
  id: string,
  hitter: "p1" | "p2",
  contactY: number,
  landing: { x: number; y: number } | null,
  over: Partial<LabelShot> = {},
): LabelShot {
  return {
    ...POINT_1_SHOTS[0],
    id,
    hitter,
    status: "kept",
    stroke: "forehand",
    result: null,
    unclear: [],
    siteRemoval: null,
    siteRemovalRestoredAt: null,
    contactX: 0,
    contactY,
    landingX: landing?.x ?? null,
    landingY: landing?.y ?? null,
    ...over,
  };
}

const point = (list: LabelShot[], dismissed: string[] = []) => ({
  shots: list.map((shot, i) => ({ ...shot, videoTime: i + 1 })),
  dismissed,
});

const serve = () =>
  stroke(
    "s",
    "p1",
    0,
    { x: -2, y: 16 },
    { stroke: "first_serve", result: "in" },
  );
const ret = (landing = { x: 0, y: 3 }, over: Partial<LabelShot> = {}) =>
  stroke("r", "p2", 23.5, landing, over);

test("the ported net rules are the Approaches card's own", () => {
  expect(APPROACH_NET_ZONE_DEPTH_M).toBe(NET_ZONE_DEPTH_M);
  expect(APPROACH_NET_OVERHEAD_DEPTH_M).toBe(NET_OVERHEAD_DEPTH_M);
  expect(APPROACH_DRAWN_IN_DEPTH_M).toBe(DRAWN_IN_DEPTH_M);
  expect(APPROACH_DRAWN_IN_RUN_IN_M).toBe(DRAWN_IN_RUN_IN_M);
});

test.describe("approachPlacementMissing", () => {
  // p1 approaches with "a", meets the reply with a volley "v".
  const rally = (approachLanding: { x: number; y: number } | null) => [
    serve(),
    ret(),
    stroke("a", "p1", 2, approachLanding),
    stroke("b", "p2", 23, { x: 1, y: 4 }),
    stroke("v", "p1", 9, { x: 2, y: 20 }, { stroke: "forehand_volley" }),
    stroke("w", "p2", 22, { x: 0, y: 13 }, { result: "out" }),
  ];

  test("an approach shot with no landing is asked as an approach", () => {
    const mark = approachPlacementMissing(point(rally(null)), true);
    expect(mark).toEqual({
      code: "placement_missing",
      tier: "hint",
      scope: "shot",
      params: { shotId: "a", stroke: "approach", missing: "landing" },
    });
    expect(mustBePlaced(mark!)).toBe(true);
    expect(markHover(mark!, NAMES)).toContain("Approaches chart");
    expect(hintLabel(mark!)).toBe("No landing");
    // The general placement question leaves it to this one.
    expect(placementMissing(point(rally(null)), true)).toBeNull();
  });

  test("placed, or dismissed as not on the video, it is not asked", () => {
    expect(
      approachPlacementMissing(point(rally({ x: 1, y: 20 })), true),
    ).toBeNull();
    expect(
      approachPlacementMissing(point(rally(null), [placementKey("a")]), true),
    ).toBeNull();
  });

  test("an approach past the first four strokes is still asked", () => {
    const long = [
      serve(),
      ret(),
      stroke("c", "p1", 1, { x: 0, y: 20 }),
      stroke("d", "p2", 23, { x: 0, y: 2 }),
      stroke("a", "p1", 1, null),
      stroke("b", "p2", 23, { x: 1, y: 4 }),
      stroke("v", "p1", 9, { x: 2, y: 20 }, { stroke: "backhand_volley" }),
      stroke("w", "p2", 22, { x: 0, y: 13 }, { result: "out" }),
    ];
    expect(approachPlacementMissing(point(long), true)?.params.shotId).toBe(
      "a",
    );
  });

  test("drawn in: the short ball the side ran onto is the one asked", () => {
    const drawn = [
      serve(),
      ret(),
      stroke("c", "p1", 1, { x: 0, y: 20 }),
      // Dies short on p1's half, 1.9 m from the net.
      stroke("d", "p2", 23, { x: 0, y: 10 }),
      // p1 runs onto it 1 m from the bounce: drawn in.
      stroke("n", "p1", 9, null),
      stroke("w", "p2", 23, { x: 0, y: 5 }, { result: "in" }),
      stroke("x", "p1", 9, { x: 0, y: 30 }, { result: "out" }),
    ];
    expect(approachPlacementMissing(point(drawn), true)?.params).toEqual({
      shotId: "n",
      stroke: "approach",
      missing: "landing",
    });
  });

  test("no landing is asked where the reply was volleyed", () => {
    const volleyed = rally(null);
    volleyed[3] = { ...volleyed[3], stroke: "forehand_volley" };
    // p2 came in too; p1's approach ball never bounced.
    expect(approachPlacementMissing(point(volleyed), true)).toBeNull();
  });
});

test.describe("returnInLandingOut", () => {
  const played = (r: LabelShot, next: Partial<LabelShot> = {}) => [
    serve(),
    r,
    stroke("n", "p1", 0, { x: 0, y: 20 }, next),
    // Play went on: with one or two strokes after it the return is "Did the
    // point end here?"'s to ask first.
    stroke("m", "p2", 23, { x: 0, y: 3 }),
    stroke("o", "p1", 0, { x: 0, y: 20 }),
    stroke("q", "p2", 23, { x: 0, y: 13 }, { result: "net" }),
  ];

  test("a return played on whose landing reads long is flagged", () => {
    const mark = returnInLandingOut(point(played(ret({ x: 0, y: -2 }))), true);
    expect(mark).toEqual({
      code: "return_in_landing_out",
      tier: "hint",
      scope: "shot",
      params: { shotId: "r", landing: "out" },
    });
    expect(mustBePlaced(mark!)).toBe(true);
    expect(hintLabel(mark!)).toBe("Return in, landing outside the court");
    expect(markHover(mark!, NAMES)).toContain("outside the court");
  });

  test("a landing on the returner's own side reads net", () => {
    expect(
      returnInLandingOut(point(played(ret({ x: 0, y: 14 }))), true)?.params,
    ).toEqual({ shotId: "r", landing: "net" });
  });

  test("not asked: in, called out, volleyed back, the last ball, or dismissed", () => {
    expect(returnInLandingOut(point(played(ret())), true)).toBeNull();
    expect(
      returnInLandingOut(
        point(played(ret({ x: 0, y: -2 }, { result: "out" }))),
        true,
      ),
    ).toBeNull();
    expect(
      returnInLandingOut(
        point(played(ret({ x: 0, y: -2 }), { stroke: "forehand_volley" })),
        true,
      ),
    ).toBeNull();
    expect(
      returnInLandingOut(
        point([serve(), ret({ x: 0, y: -2 }, { result: "in" })]),
        true,
      ),
    ).toBeNull();
    expect(
      returnInLandingOut(
        point(played(ret({ x: 0, y: -2 })), [returnLandingKey("r")]),
        true,
      ),
    ).toBeNull();
  });
});

test.describe("a check does not close them", () => {
  const MARKS: LabelMarks = {
    points: {},
    shots: {},
    suggestions: [],
    serveSides: {},
  };
  const CHECKED_AT = "2026-12-04T00:00:00.000Z";
  const timed = (list: LabelShot[]) =>
    list.map((shot, i) => ({ ...shot, videoTime: i + 1 }));
  // p1's approach "a" has no landing; the point is otherwise whole.
  const approachGap = (over: Partial<LabelPoint> = {}) =>
    labelPoint("pa", 0, {
      winner: "p1",
      ending: "error",
      endedBy: "p2",
      shots: timed([
        serve(),
        ret(),
        stroke("c", "p1", 1, { x: 0, y: 20 }),
        stroke("d", "p2", 23, { x: 0, y: 2 }),
        stroke("a", "p1", 1, null),
        stroke("b", "p2", 23, { x: 1, y: 4 }),
        stroke("v", "p1", 9, { x: 2, y: 20 }, { stroke: "forehand_volley" }),
        stroke("w", "p2", 22, { x: 0, y: 13 }, { result: "net" }),
      ]),
      ...over,
    });
  // The return's landing reads long, and four strokes follow it.
  const returnOut = (over: Partial<LabelPoint> = {}) =>
    labelPoint("pr", 1, {
      winner: "p1",
      ending: "error",
      endedBy: "p2",
      shots: timed([
        serve(),
        ret({ x: 0, y: -2 }),
        stroke("c", "p1", 1, { x: 0, y: 20 }),
        stroke("d", "p2", 23, { x: 0, y: 2 }),
        stroke("e", "p1", 1, { x: 0, y: 20 }),
        stroke("w", "p2", 22, { x: 0, y: 13 }, { result: "net" }),
      ]),
      ...over,
    });
  const open = (p: LabelPoint) =>
    reviewFlag(p, MARKS, [p])
      ?.items.flatMap((item) => item.members)
      .filter((member) => member.state === "open")
      .map((member) => member.mark.code) ?? [];

  test("the flag stays open on a checked point until dismissed by its stroke", () => {
    expect(open(approachGap({ checkedAt: CHECKED_AT }))).toEqual([
      "placement_missing",
    ]);
    expect(
      open(
        approachGap({ checkedAt: CHECKED_AT, dismissed: [placementKey("a")] }),
      ),
    ).toEqual([]);
    expect(open(returnOut({ checkedAt: CHECKED_AT }))).toEqual([
      "return_in_landing_out",
    ]);
    expect(
      open(
        returnOut({
          checkedAt: CHECKED_AT,
          dismissed: [returnLandingKey("r")],
        }),
      ),
    ).toEqual([]);
    // Grey, under "Shot placement": never the score's.
    const flag = reviewFlag(returnOut(), MARKS, [returnOut()]);
    expect(flag?.tone).toBe("data");
    expect(flag?.items.map((item) => item.id)).toEqual([7]);
  });

  test("the review step offers Dismiss, never Looks right", () => {
    for (const p of [approachGap(), returnOut()]) {
      const ids = reviewStep(p, MARKS, [p], NAMES, true)?.answers.map(
        (answer) => answer.id,
      );
      expect(ids).toContain("dismiss");
      expect(ids).not.toContain("looks-right");
    }
  });

  test("Mark complete names the points left, checked or not", () => {
    const lines = (points: LabelPoint[]) =>
      completeWarnings({
        points,
        adScoring: true,
        marks: MARKS,
        finalScore: null,
        videoEndsEarly: null,
        matchScore: null,
      }).filter((w) => w.includes("approach shot") || w.includes("return in"));
    expect(
      lines([
        approachGap({ checkedAt: CHECKED_AT }),
        returnOut({ checkedAt: CHECKED_AT }),
      ]),
    ).toEqual([
      "1 point with an approach shot that has no placement, not drawn on the Approaches chart",
      "1 point with a return in play landing outside the court",
    ]);
    expect(
      lines([
        approachGap({ dismissed: [placementKey("a")] }),
        returnOut({ dismissed: [returnLandingKey("r")] }),
      ]),
    ).toEqual([]);
  });

  test("the item is asked as the gap that has to be placed", () => {
    // The last stroke's contact is missing too: asked, but a check closes it.
    const p = approachGap();
    p.shots[7] = { ...p.shots[7], contactX: null, contactY: null };
    p.shots[4] = { ...p.shots[4], landingX: null, landingY: null };
    const item = reviewFlag(p, MARKS, [p])?.items.find((i) => i.id === 7);
    expect(item?.members.map((m) => m.mark.code)).toEqual([
      "placement_missing",
      "placement_missing",
    ]);
    expect(reviewItemQuestion(item!)).toBe("Shot placement");
  });
});

test.describe("the serve and the return as approach shots", () => {
  test("a serve followed in with no landing is asked as an approach", () => {
    const sv = [
      stroke("s", "p1", 0, null, { stroke: "first_serve", result: "in" }),
      ret(),
      stroke("v", "p1", 9, { x: 2, y: 20 }, { stroke: "forehand_volley" }),
      stroke("w", "p2", 22, { x: 0, y: 13 }, { result: "net" }),
    ];
    expect(approachPlacementMissing(point(sv), true)?.params).toEqual({
      shotId: "s",
      stroke: "approach",
      missing: "landing",
    });
    expect(placementMissing(point(sv), true)).toBeNull();
  });

  test("a return followed in with no landing is asked as an approach", () => {
    const chip = [
      serve(),
      stroke("r", "p2", 23.5, null),
      stroke("n", "p1", 0, { x: 0, y: 20 }),
      stroke("v", "p2", 14, { x: 2, y: 3 }, { stroke: "backhand_volley" }),
      stroke("w", "p1", 1, { x: 0, y: 10 }, { result: "net" }),
    ];
    expect(approachPlacementMissing(point(chip), true)?.params.shotId).toBe(
      "r",
    );
    expect(placementMissing(point(chip), true)).toBeNull();
  });
});

test("one bounce, one question: “Did the point end here?” stands for the return flag", () => {
  // One stroke after a return reading long: the point-ended question asks.
  const short = point([
    serve(),
    ret({ x: 0, y: -2 }),
    stroke("n", "p1", 0, { x: 0, y: 20 }),
  ]);
  expect(pointEndedEarly(short, true)?.params.shotId).toBe("r");
  expect(returnInLandingOut(short, true)).toBeNull();
  // A check closes that question, not the landing: then this one is asked.
  expect(
    returnInLandingOut(
      { ...short, checkedAt: "2026-12-04T00:00:00.000Z" },
      true,
    )?.params,
  ).toEqual({ shotId: "r", landing: "out" });
});
