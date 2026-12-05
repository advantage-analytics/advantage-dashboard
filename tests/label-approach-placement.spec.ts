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
import {
  approachPlacementMissing,
  mustBePlaced,
  placementMissing,
  returnInLandingOut,
} from "@/lib/services/labels/marks-state";
import type { LabelShot } from "@/lib/services/labels/session";
import {
  placementKey,
  returnLandingKey,
} from "@/lib/services/labels/suggestions";
import { POINT_1_SHOTS } from "./fixtures/label-session";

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
