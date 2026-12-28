import { expect, test } from "@playwright/test";

import { hintLabel, markHover } from "@/lib/services/labels/marks-copy";
import {
  endingStale,
  firstServeAfterLet,
  hitBeforeServe,
  groundstrokeAtNet,
  lastLandingMissing,
  lastShotUnresolved,
  placementMissing,
  pointEndedEarly,
  secondServeAsFirst,
  serveAfterServeIn,
  servesFromBothSides,
  thinTracking,
} from "@/lib/services/labels/marks-state";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import { POINT_1_SHOTS } from "./fixtures/label-session";

/**
 * The hints read off the labelled rows (marks-state.ts): "Point ended here" —
 * the second-to-last stroke, when its ball was out —
 * then "Ending looks stale", "Second serve?", "No landing on the last shot"
 * (with its counted twin "Ending can't be read") and "Serve after a serve in
 * play". The well draws the ones about a stroke under it and asks the rest
 * as the court panel's current item (label-black-marks.spec.ts); these
 * read the rows.
 */

const NAMES = { p1: "Lee", p2: "Vargas" };

/** A stroke hit from the near baseline; `landing` decides in, out or net. */
function stroke(
  id: string,
  landing: { x: number; y: number } | null,
  over: Partial<LabelShot> = {},
): LabelShot {
  return {
    ...POINT_1_SHOTS[0],
    id,
    status: "kept",
    stroke: "forehand",
    unclear: [],
    siteRemoval: null,
    siteRemovalRestoredAt: null,
    contactX: 0,
    contactY: 0,
    landingX: landing?.x ?? null,
    landingY: landing?.y ?? null,
    ...over,
  };
}

const IN = { x: 0, y: 20 };
const LONG = { x: 0, y: 25 };
const NETTED = { x: 0, y: 8 };

test.describe("pointEndedEarly", () => {
  test("an out ball with one stroke after it; with more after it, play went on", () => {
    const one = pointEndedEarly(
      { shots: [stroke("a", IN), stroke("b", LONG), stroke("c", IN)] },
      true,
    );
    expect(one).toEqual({
      code: "shot_after_point_end",
      tier: "hint",
      scope: "point",
      params: { shotId: "b", after: ["c"] },
    });
    expect(hintLabel(one!)).toBe("Did the point end here? 1 shot follows");
    expect(markHover(one!, NAMES)).toBe(
      "This shot reads as out, but one more follows. Remove it, split it into a new point, or fix the landing.",
    );

    const three = pointEndedEarly(
      {
        shots: [
          stroke("a", LONG),
          stroke("b", IN),
          stroke("c", IN),
          stroke("d", IN),
        ],
      },
      true,
    );
    expect(three).toBeNull();
  });

  test("settled once the labeller calls the ball after it, even as the analysis had it", () => {
    const shots = (over: object) => [
      stroke("a", IN),
      stroke("b", LONG),
      stroke("c", IN, over),
    ];
    expect(pointEndedEarly({ shots: shots({}) }, true)).not.toBeNull();
    expect(
      pointEndedEarly({ shots: shots({ resultCalled: true }) }, true),
    ).toBeNull();
  });

  test("a miss the labeller called, anywhere, with any number of strokes after it", () => {
    // Marked out by the labeller (the stored call left its seed): three
    // strokes after it are more than the edit removes on its own.
    const called = { status: "edited", result: "out" } as const;
    const seed = { ...POINT_1_SHOTS[0].seed!, result: "in" as const };
    const three = pointEndedEarly(
      {
        shots: [
          stroke("a", IN),
          stroke("b", LONG, { ...called, seed }),
          stroke("c", IN),
          stroke("d", IN),
          stroke("e", IN),
        ],
      },
      true,
    );
    expect(three?.params).toEqual({ shotId: "b", after: ["c", "d", "e"] });
    expect(hintLabel(three!)).toBe("Did the point end here? 3 shots follow");
    expect(markHover(three!, NAMES)).toBe(
      "Marked as a miss, but 3 shots follow. Remove them, split them into a new point, or change the result.",
    );
    // Deleting one of them by hand leaves the question on the rest.
    expect(
      pointEndedEarly(
        {
          shots: [
            stroke("a", IN),
            stroke("b", LONG, { ...called, seed }),
            stroke("c", IN, { status: "deleted", statusBeforeDelete: "kept" }),
            stroke("d", IN),
            stroke("e", IN),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "b", after: ["d", "e"] });
    // Once the called miss is dismissed, the end of the rally is still read:
    // an out read on the second-to-last stroke asks as it always did.
    expect(
      pointEndedEarly(
        {
          dismissed: ["point_ended:b"],
          shots: [
            stroke("a", IN),
            stroke("b", LONG, { ...called, seed }),
            stroke("c", IN),
            stroke("d", LONG),
            stroke("e", IN),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "d", after: ["e"] });
    // A net call counts where a net read never does.
    expect(
      pointEndedEarly(
        {
          shots: [
            stroke("a", IN, { result: "net", resultCalled: true }),
            stroke("b", IN),
            stroke("c", IN),
            stroke("d", IN),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "a", after: ["b", "c", "d"] });
    // Not a first serve's fault, not the last stroke, and not once a stroke
    // after it has been looked at.
    expect(
      pointEndedEarly(
        {
          shots: [
            stroke("a", LONG, {
              stroke: "first_serve",
              result: "out",
              resultCalled: true,
            }),
            stroke("b", IN, { stroke: "second_serve" }),
            stroke("c", IN),
            stroke("d", IN, { result: "out", resultCalled: true }),
          ],
        },
        true,
      ),
    ).toBeNull();
    expect(
      pointEndedEarly(
        {
          shots: [
            stroke("a", IN, { result: "out", resultCalled: true }),
            stroke("b", IN),
            stroke("c", IN, { status: "edited" }),
            stroke("d", IN),
          ],
        },
        true,
      ),
    ).toBeNull();
  });

  test("only the second-to-last stroke: an earlier out read is the point still going", () => {
    const hint = pointEndedEarly(
      {
        shots: [
          stroke("a", LONG),
          stroke("b", IN),
          stroke("c", LONG),
          stroke("d", IN),
        ],
      },
      true,
    );
    expect(hint?.params).toEqual({ shotId: "c", after: ["d"] });
  });

  test("never a net read: the vendor's bounce on the hitter's own side is usually the incoming one", () => {
    expect(
      pointEndedEarly(
        { shots: [stroke("a", IN), stroke("b", NETTED), stroke("c", IN)] },
        true,
      ),
    ).toBeNull();
  });

  test("the result is the coordinates' when all four are placed, the stored one until then", () => {
    // Placed in, stored out: the coordinates win.
    expect(
      pointEndedEarly(
        { shots: [stroke("a", IN, { result: "out" }), stroke("b", IN)] },
        true,
      ),
    ).toBeNull();
    // No landing, stored out: the stored result stands.
    expect(
      pointEndedEarly(
        { shots: [stroke("a", null, { result: "out" }), stroke("b", IN)] },
        true,
      )?.params,
    ).toEqual({ shotId: "a", after: ["b"] });
    expect(
      pointEndedEarly(
        { shots: [stroke("a", null, { result: "net" }), stroke("b", IN)] },
        true,
      ),
    ).toBeNull();
    expect(
      pointEndedEarly(
        { shots: [stroke("a", null, { result: null }), stroke("b", IN)] },
        true,
      ),
    ).toBeNull();
  });

  test("a second serve out is a double fault: the stroke after it was hit after the point ended", () => {
    const serves = (second: { x: number; y: number }) => [
      stroke("a", LONG, { stroke: "first_serve" }),
      stroke("b", second, { stroke: "second_serve" }),
    ];
    expect(
      pointEndedEarly({ shots: [...serves(LONG), stroke("c", IN)] }, true)
        ?.params,
    ).toEqual({ shotId: "b", after: ["c"] });
    // Netted, or with a rally after it: not asked.
    expect(
      pointEndedEarly({ shots: [...serves(NETTED), stroke("c", IN)] }, true),
    ).toBeNull();
    expect(
      pointEndedEarly(
        {
          shots: [
            ...serves(LONG),
            stroke("c", IN),
            stroke("d", IN),
            stroke("e", IN),
          ],
        },
        true,
      ),
    ).toBeNull();
  });

  test("nothing when the out ball is the last stroke, is a serve, or there is none", () => {
    expect(
      pointEndedEarly({ shots: [stroke("a", IN), stroke("b", LONG)] }, true),
    ).toBeNull();
    // A serve that misses is a fault, and the stroke after it another matter.
    expect(
      pointEndedEarly(
        {
          shots: [
            stroke("a", LONG, { stroke: "first_serve" }),
            stroke("b", IN),
          ],
        },
        true,
      ),
    ).toBeNull();
    expect(pointEndedEarly({ shots: [stroke("a", LONG)] }, true)).toBeNull();
    expect(pointEndedEarly({ shots: [] }, true)).toBeNull();
  });

  test("strokes are read in video order, and only live ones", () => {
    const a = stroke("a", IN, { videoTime: 1 });
    const b = stroke("b", LONG, { videoTime: 2 });
    const c = stroke("c", IN, { videoTime: 3 });
    expect(pointEndedEarly({ shots: [c, a, b] }, true)?.params).toEqual({
      shotId: "b",
      after: ["c"],
    });
    // Deleting the extra stroke clears it.
    expect(
      pointEndedEarly({ shots: [a, b, { ...c, status: "deleted" }] }, true),
    ).toBeNull();
    // A ghost is no stroke with marks on, and a stroke without.
    const ghost = stroke("g", IN, {
      videoTime: 2.5,
      siteRemoval: "hit_after_fault",
    });
    expect(pointEndedEarly({ shots: [a, b, ghost, c] }, true)?.params).toEqual({
      shotId: "b",
      after: ["c"],
    });
    expect(pointEndedEarly({ shots: [a, b, ghost] }, true)).toBeNull();
    expect(pointEndedEarly({ shots: [a, b, ghost] }, false)?.params).toEqual({
      shotId: "b",
      after: ["g"],
    });
  });
});

// ── The two other hints read off the rows ──────────────────────────────────

/** Lee's serve from the near baseline; `result` as stored. */
const serve = (
  id: string,
  result: LabelShot["result"],
  over: Partial<LabelShot> = {},
) => stroke(id, null, { hitter: "p1", stroke: "first_serve", result, ...over });

test.describe("endingStale", () => {
  const rally = [
    serve("a", "in", { videoTime: 1 }),
    stroke("b", null, { hitter: "p2", result: "out", videoTime: 2 }),
  ];

  test("the stored ending or ended-by differs from what the strokes derive, or none is stored", () => {
    // Vargas's return out, right after the serve: Lee's service winner.
    const derived = {
      code: "ending_stale",
      tier: "hint",
      scope: "point",
      params: { ending: "service_winner", endedBy: "p2", winner: "p1" },
    };
    expect(
      endingStale(
        { ending: "winner", endedBy: "p1", winner: "p1", shots: rally },
        true,
      ),
    ).toEqual(derived);
    expect(
      endingStale(
        { ending: "service_winner", endedBy: "p1", winner: "p1", shots: rally },
        true,
      ),
    ).toEqual(derived);
    expect(
      endingStale(
        { ending: null, endedBy: null, winner: null, shots: rally },
        true,
      ),
    ).toEqual(derived);
    // What the rows already say is no hint.
    expect(
      endingStale(
        { ending: "service_winner", endedBy: "p2", winner: "p1", shots: rally },
        true,
      ),
    ).toBeNull();
    expect(
      markHover(
        endingStale(
          { ending: null, endedBy: null, winner: null, shots: rally },
          true,
        )!,
        NAMES,
      ),
    ).toBe(
      "The shots add up to a service winner by Lee. Change the ending, or dismiss if the shots are wrong.",
    );
  });

  test("nothing for a let or a non-point, and nothing while the rows say nothing", () => {
    for (const held of ["let_replayed", "not_a_point"] as const) {
      expect(
        endingStale(
          { ending: held, endedBy: null, winner: null, shots: rally },
          true,
        ),
      ).toBeNull();
    }
    expect(
      endingStale(
        { ending: null, endedBy: null, winner: null, shots: [] },
        true,
      ),
    ).toBeNull();
    expect(
      endingStale(
        {
          ending: null,
          endedBy: null,
          winner: null,
          shots: [serve("a", "out")],
        },
        true,
      ),
    ).toBeNull();
  });

  test("a ghost is no stroke with marks on, and a stroke without", () => {
    // Two faulted serves around the site's removed swings: a double fault,
    // not a winner by the ghost's hitter.
    const rows = [
      serve("a", "out", { videoTime: 1 }),
      stroke("g1", null, {
        hitter: "p2",
        result: null,
        videoTime: 2,
        siteRemoval: "hit_after_fault",
      }),
      serve("b", "out", { videoTime: 3 }),
      stroke("g2", null, {
        hitter: "p2",
        result: null,
        videoTime: 4,
        siteRemoval: "hit_after_fault",
      }),
    ];
    const stale = {
      ending: "winner" as const,
      endedBy: "p2" as const,
      winner: "p2" as const,
      shots: rows,
    };
    expect(endingStale(stale, true)?.params).toEqual({
      ending: "double_fault",
      endedBy: "p1",
      winner: "p2",
    });
    expect(endingStale(stale, false)).toBeNull();
  });
});

test.describe("secondServeAsFirst", () => {
  test("a first serve after a faulted serve, with the action's shot", () => {
    const rows = [
      serve("a", "out", { videoTime: 1 }),
      serve("b", "in", { videoTime: 2 }),
      stroke("c", null, { hitter: "p2", videoTime: 3 }),
    ];
    expect(secondServeAsFirst({ shots: rows }, true)).toEqual({
      code: "second_serve_as_first",
      tier: "hint",
      scope: "shot",
      params: { shotId: "b" },
    });
    expect(markHover(secondServeAsFirst({ shots: rows }, true)!, NAMES)).toBe(
      "Follows a faulted serve, so it is the second serve.",
    );
    // Typed right, or after a serve that was in (a replayed serve, another
    // mark's business), or faulted but alone: nothing.
    expect(
      secondServeAsFirst(
        { shots: [rows[0], { ...rows[1], stroke: "second_serve" }, rows[2]] },
        true,
      ),
    ).toBeNull();
    expect(
      secondServeAsFirst({ shots: [serve("a", "in"), serve("b", "in")] }, true),
    ).toBeNull();
    expect(secondServeAsFirst({ shots: [serve("a", "out")] }, true)).toBeNull();
  });

  test("a let is replayed: the first serve after it stays a first serve", () => {
    // A let alone before a first serve: nothing to retype.
    expect(
      secondServeAsFirst(
        {
          shots: [
            serve("a", "let", { videoTime: 1 }),
            serve("b", "in", { videoTime: 2 }),
          ],
        },
        true,
      ),
    ).toBeNull();
    // A let between a fault and a serve typed first neither faults nor clears
    // the fault: that serve is still the second.
    expect(
      secondServeAsFirst(
        {
          shots: [
            serve("a", "out", { videoTime: 1 }),
            serve("b", "let", { videoTime: 2, stroke: "second_serve" }),
            serve("c", "in", { videoTime: 3 }),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "c" });
  });

  test("the earlier serve must be live: not a tombstone, nor a ghost with marks on", () => {
    const faulted = serve("a", "out", { videoTime: 1 });
    const next = serve("b", "in", { videoTime: 2 });
    expect(
      secondServeAsFirst(
        { shots: [{ ...faulted, status: "deleted" }, next] },
        true,
      ),
    ).toBeNull();
    const ghosted = { ...faulted, siteRemoval: "hit_after_fault" as const };
    expect(secondServeAsFirst({ shots: [ghosted, next] }, true)).toBeNull();
    expect(
      secondServeAsFirst({ shots: [ghosted, next] }, false)?.params,
    ).toEqual({
      shotId: "b",
    });
  });
});

// ── The last stroke's landing ──────────────────────────────────────────────

test.describe("lastLandingMissing and lastShotUnresolved", () => {
  const MISSING = {
    code: "last_landing_missing",
    tier: "hint",
    scope: "point",
    params: {},
  };
  const UNRESOLVED = {
    code: "last_shot_unresolved",
    tier: "count",
    scope: "point",
    params: {},
  };

  test("the last live stroke has no landing: the hint; no result either: the counted mark too", () => {
    const open = {
      shots: [
        stroke("a", IN, { videoTime: 1 }),
        stroke("b", null, { result: null, videoTime: 2 }),
      ],
    };
    expect(lastLandingMissing(open, true)).toEqual(MISSING);
    expect(lastShotUnresolved(open, true)).toEqual(UNRESOLVED);
    expect(markHover(lastLandingMissing(open, true)!, NAMES)).toBe(
      "Place the last bounce to settle Out, Net or In.",
    );
    expect(markHover(lastShotUnresolved(open, true)!, NAMES)).toBe(
      "The last shot has no landing and no result, so the ending is unknown.",
    );
    // A stored result settles the ending but not the landing.
    const stored = {
      shots: [open.shots[0], { ...open.shots[1], result: "out" as const }],
    };
    expect(lastLandingMissing(stored, true)).toEqual(MISSING);
    expect(lastShotUnresolved(stored, true)).toBeNull();
  });

  test("gone once the landing is placed, or marked unclear; half a landing is none", () => {
    const placed = {
      shots: [stroke("a", IN), stroke("b", LONG, { result: null })],
    };
    expect(lastLandingMissing(placed, true)).toBeNull();
    expect(lastShotUnresolved(placed, true)).toBeNull();
    for (const unclear of [
      ["landing_x"],
      ["landing_y"],
      ["result", "landing_x"],
    ]) {
      const named = {
        shots: [stroke("a", IN), stroke("b", null, { result: null, unclear })],
      };
      expect(lastLandingMissing(named, true)).toBeNull();
      expect(lastShotUnresolved(named, true)).toBeNull();
    }
    // Another field unclear says nothing about the landing.
    const other = {
      shots: [
        stroke("a", IN),
        stroke("b", null, { result: null, unclear: ["spin"] }),
      ],
    };
    expect(lastLandingMissing(other, true)).toEqual(MISSING);
    const half = {
      shots: [
        stroke("a", IN),
        stroke("b", null, { landingX: 0.5, result: null }),
      ],
    };
    expect(lastLandingMissing(half, true)).toEqual(MISSING);
    expect(lastShotUnresolved(half, true)).toEqual(UNRESOLVED);
  });

  test("a last ball the labeller called says how it ended, landing or none", () => {
    for (const result of ["in", "out", "net"] as const) {
      const last = stroke("b", null, { result, videoTime: 2 });
      const asked = (over: object) =>
        lastLandingMissing(
          { shots: [stroke("a", IN, { videoTime: 1 }), { ...last, ...over }] },
          true,
        );
      expect(asked({})).toEqual(MISSING);
      expect(asked({ status: "edited", resultCalled: true })).toBeNull();
    }
  });

  test("the last LIVE stroke, in video order; a point with none says nothing", () => {
    const a = stroke("a", null, { result: null, videoTime: 1 });
    const b = stroke("b", LONG, { videoTime: 2 });
    expect(lastLandingMissing({ shots: [b, a] }, true)).toBeNull();
    expect(
      lastLandingMissing({ shots: [b, { ...a, videoTime: 3 }] }, true),
    ).toEqual(MISSING);
    // A tombstone after the placed stroke is not the last stroke; a ghost is
    // one only with marks off.
    expect(
      lastLandingMissing(
        { shots: [b, { ...a, videoTime: 3, status: "deleted" }] },
        true,
      ),
    ).toBeNull();
    const ghost = {
      ...a,
      videoTime: 3,
      siteRemoval: "hit_after_fault" as const,
    };
    expect(lastLandingMissing({ shots: [b, ghost] }, true)).toBeNull();
    expect(lastLandingMissing({ shots: [b, ghost] }, false)).toEqual(MISSING);
    expect(lastLandingMissing({ shots: [] }, true)).toBeNull();
    expect(lastShotUnresolved({ shots: [] }, true)).toBeNull();
  });
});

// ── A serve after a serve in play ──────────────────────────────────────────

test.describe("serveAfterServeIn", () => {
  test("a live serve right after a serve whose result is in, with the second serve's id", () => {
    const rows = [
      serve("a", "in", { videoTime: 1 }),
      serve("b", "in", { videoTime: 2 }),
      stroke("c", IN, { hitter: "p2", videoTime: 3 }),
    ];
    expect(serveAfterServeIn({ shots: rows }, true)).toEqual({
      code: "serve_after_serve_in",
      tier: "hint",
      scope: "shot",
      params: { shotId: "b" },
    });
    expect(markHover(serveAfterServeIn({ shots: rows }, true)!, NAMES)).toBe(
      "A let that was played, or two points in one rally.",
    );
    // However the two are typed.
    expect(
      serveAfterServeIn(
        { shots: [rows[0], { ...rows[1], stroke: "second_serve" }, rows[2]] },
        true,
      )?.params,
    ).toEqual({ shotId: "b" });
    // Two points in one rally: the second's serve, after a rally ball.
    const twoPoints = [
      serve("a", "in", { videoTime: 1 }),
      stroke("b", IN, { hitter: "p2", videoTime: 2 }),
      serve("c", "in", { videoTime: 3 }),
      serve("d", "in", { videoTime: 4 }),
    ];
    expect(serveAfterServeIn({ shots: twoPoints }, true)?.params).toEqual({
      shotId: "d",
    });
  });

  test("nothing after a faulted serve, an unresolved one, or a rally ball; the pair must be live", () => {
    expect(
      serveAfterServeIn({ shots: [serve("a", "out"), serve("b", "in")] }, true),
    ).toBeNull();
    expect(
      serveAfterServeIn({ shots: [serve("a", null), serve("b", "in")] }, true),
    ).toBeNull();
    expect(
      serveAfterServeIn(
        {
          shots: [
            serve("a", "in", { videoTime: 1 }),
            stroke("b", IN, { hitter: "p2", videoTime: 2 }),
            serve("c", "in", { videoTime: 3 }),
          ],
        },
        true,
      ),
    ).toBeNull();
    const first = serve("a", "in", { videoTime: 1 });
    const second = serve("b", "in", { videoTime: 2 });
    expect(
      serveAfterServeIn(
        { shots: [{ ...first, status: "deleted" }, second] },
        true,
      ),
    ).toBeNull();
    const ghosted = { ...first, siteRemoval: "hit_after_fault" as const };
    expect(serveAfterServeIn({ shots: [ghosted, second] }, true)).toBeNull();
    expect(
      serveAfterServeIn({ shots: [ghosted, second] }, false)?.params,
    ).toEqual({ shotId: "b" });
  });
  test("a let is not in: a serve after a let raises nothing, a serve after one called in still does", () => {
    const afterLet = [
      serve("a", "let", { videoTime: 1 }),
      serve("b", "in", { videoTime: 2 }),
      stroke("c", IN, { hitter: "p2", videoTime: 3 }),
    ];
    expect(serveAfterServeIn({ shots: afterLet }, true)).toBeNull();
    // Let, then first serve out, then second serve in: nothing either.
    expect(
      serveAfterServeIn(
        {
          shots: [
            serve("a", "let", { videoTime: 1 }),
            serve("b", "out", { videoTime: 2 }),
            serve("c", "in", { videoTime: 3, stroke: "second_serve" }),
          ],
        },
        true,
      ),
    ).toBeNull();
    // A serve called in, then another: still the mark, let or no let before.
    expect(
      serveAfterServeIn(
        {
          shots: [
            serve("a", "let", { videoTime: 1 }),
            serve("b", "in", { videoTime: 2 }),
            serve("c", "in", { videoTime: 3 }),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "c" });
  });
});

test.describe("placementMissing", () => {
  const SERVE = { stroke: "first_serve", result: "in" } as const;
  const shots = (...list: LabelShot[]) => ({
    shots: list.map((shot, i) => ({ ...shot, videoTime: i + 1 })),
  });
  const asked = (
    shotId: string,
    stroke: "serve" | "return" | "shot",
    missing: "contact" | "landing" | "both" = "landing",
  ) => ({
    code: "placement_missing",
    tier: "hint",
    scope: "shot",
    params: { shotId, stroke, missing },
  });

  test("a serve in play with no landing, its return placed", () => {
    expect(
      placementMissing(
        shots(stroke("s", null, SERVE), stroke("r", IN), stroke("n", IN)),
        true,
      ),
    ).toEqual(asked("s", "serve"));
  });

  test("the serve first, then its return once the serve is placed", () => {
    const point = shots(
      stroke("s", null, SERVE),
      stroke("r", null, { result: "in" }),
      stroke("n", IN),
    );
    expect(placementMissing(point, true)?.params.shotId).toBe("s");
    point.shots[0] = { ...point.shots[0], landingX: 0, landingY: 5 };
    expect(placementMissing(point, true)).toEqual(asked("r", "return"));
  });

  test("the serve that counts, not the fault before it", () => {
    expect(
      placementMissing(
        shots(
          stroke("f", null, { stroke: "first_serve", result: "out" }),
          stroke("s", IN, { stroke: "second_serve", result: "in" }),
          stroke("r", IN),
          stroke("n", IN),
        ),
        true,
      ),
    ).toBeNull();
  });

  test("a return with no contact is asked even as the last stroke", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", IN, SERVE),
          stroke("r", IN, { contactX: null, contactY: null, result: "out" }),
        ),
        true,
      ),
    ).toEqual(asked("r", "return", "contact"));
  });

  test("the words name what is missing: the contact, the landing or both", () => {
    const words = (missing: "contact" | "landing" | "both") => {
      const mark = asked("r", "return", missing) as Parameters<
        typeof hintLabel
      >[0];
      return [hintLabel(mark), markHover(mark, { p1: "Quan", p2: "Kim" })];
    };
    expect(words("contact")).toEqual([
      "No contact point",
      "This return has no contact point, so its direction can’t be read. Place it, or dismiss if the video doesn’t show it.",
    ]);
    expect(words("landing")).toEqual([
      "No landing",
      "This return has no landing, so return placement skips it. Place it, or dismiss if the video doesn’t show it.",
    ]);
    expect(words("both")).toEqual([
      "No contact point or landing",
      "This return has no contact point or landing, so return placement skips it. Place them, or dismiss if the video doesn’t show them.",
    ]);
  });

  test("the last stroke's landing is its own hint, so not asked here", () => {
    expect(placementMissing(shots(stroke("s", null, SERVE)), true)).toBeNull();
    expect(
      placementMissing(
        shots(stroke("s", IN, SERVE), stroke("r", null, { result: "in" })),
        true,
      ),
    ).toBeNull();
  });

  test("a ball smashed back never bounced either", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", IN, SERVE),
          stroke("r", IN),
          stroke("l", null, { result: "in" }),
          stroke("o", IN, { stroke: "overhead" }),
        ),
        true,
      ),
    ).toBeNull();
  });

  test("a dismissed stroke is passed over for the next gap, and only that one", () => {
    const point = shots(
      stroke("s", null, SERVE),
      stroke("r", null, { result: "in" }),
      stroke("n", IN),
    );
    expect(
      placementMissing({ ...point, dismissed: ["placement:s"] }, true),
    ).toEqual(asked("r", "return"));
    expect(
      placementMissing(
        { ...point, dismissed: ["placement:s", "placement:r"] },
        true,
      ),
    ).toBeNull();
  });

  test("a point ending on a let: the ball before it is still asked", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", IN, SERVE),
          stroke("r", null, { result: "in" }),
          stroke("l", IN, { stroke: "first_serve", result: "let" }),
        ),
        true,
      ),
    ).toEqual(asked("r", "return"));
  });

  test("a return volleyed back never bounced", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", IN, SERVE),
          stroke("r", null, { result: "in" }),
          stroke("v", IN, { stroke: "forehand_volley" }),
        ),
        true,
      ),
    ).toBeNull();
  });

  test("called unclear, or a point that was not played: nothing to ask", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", null, { ...SERVE, unclear: ["landing_x"] }),
          stroke("r", IN),
          stroke("n", IN),
        ),
        true,
      ),
    ).toBeNull();
    expect(
      placementMissing(
        {
          ending: "not_a_point",
          ...shots(stroke("s", null, SERVE), stroke("r", IN)),
        },
        true,
      ),
    ).toBeNull();
  });

  test("a faulted serve with no landing is not asked, a double fault included", () => {
    expect(
      placementMissing(
        shots(
          stroke("f", null, { stroke: "first_serve", result: "out" }),
          stroke("d", null, { stroke: "second_serve", result: "net" }),
        ),
        true,
      ),
    ).toBeNull();
  });

  test("a contact is asked on any of them, a fault included", () => {
    expect(
      placementMissing(
        shots(
          stroke("f", null, {
            stroke: "first_serve",
            result: "out",
            contactX: null,
            contactY: null,
          }),
          stroke("s", IN, { stroke: "second_serve", result: "in" }),
          stroke("r", IN),
        ),
        true,
      ),
    ).toEqual(asked("f", "shot", "contact"));
  });

  test("the first four strokes and the last two, not the middle", () => {
    const rally = (gap: number) =>
      shots(
        stroke("0", IN, SERVE),
        ...[1, 2, 3, 4, 5, 6, 7].map((i) =>
          stroke(String(i), i === gap ? null : IN, { result: "in" }),
        ),
      );
    expect(placementMissing(rally(3), true)).toEqual(asked("3", "shot"));
    expect(placementMissing(rally(4), true)).toBeNull();
    expect(placementMissing(rally(5), true)).toBeNull();
    expect(placementMissing(rally(6), true)).toEqual(asked("6", "shot"));
    // The last stroke's landing is "No landing on the last shot".
    expect(placementMissing(rally(7), true)).toBeNull();
  });

  test("a short rally: every stroke is in the window, and the first gap is asked", () => {
    expect(
      placementMissing(
        shots(
          stroke("s", IN, SERVE),
          stroke("r", IN),
          stroke("t", null, { result: "in" }),
          stroke("u", null, { result: "in" }),
          stroke("n", IN),
        ),
        true,
      ),
    ).toEqual(asked("t", "shot"));
  });

  test("the hover says which stroke, and that the stats lose it", () => {
    const names = { p1: "Ann", p2: "Bea" };
    expect(markHover(asked("s", "serve") as never, names)).toContain(
      "serve placement skips it",
    );
    expect(markHover(asked("r", "return") as never, names)).toContain(
      "return placement skips it",
    );
    expect(markHover(asked("t", "shot") as never, names)).toContain(
      "This shot has no",
    );
  });
});

test.describe("thinTracking", () => {
  const SEED = (landing: number | null) => ({
    hitter: "p1" as const,
    stroke: "first_serve" as const,
    result: "in" as const,
    spin: null,
    contact_x: 0,
    contact_y: 0,
    landing_x: landing,
    landing_y: landing,
    video_time: 1,
  });
  const match = (total: number, missing: number): LabelPoint[] =>
    Array.from({ length: total }, (_, i) => {
      const seeded = i < missing ? null : 5;
      return {
        status: "unchanged",
        ending: "winner",
        // Placed since: the note still reads the seed.
        shots: [
          stroke("s", IN, {
            stroke: "first_serve",
            result: "in",
            seed: SEED(seeded),
          }),
        ],
      } as unknown as LabelPoint;
    });

  test("a fifth of the serves is thin, and placing them keeps the note", () => {
    expect(thinTracking(match(100, 20), true)).toEqual({
      missing: 20,
      serves: 100,
    });
  });

  test("an ordinary share, or too few serves to say, is nothing", () => {
    expect(thinTracking(match(100, 19), true)).toBeNull();
    expect(thinTracking(match(19, 10), true)).toBeNull();
  });
});

test.describe("servesFromBothSides", () => {
  const serve = (
    id: string,
    contactX: number | null,
    over: Partial<LabelShot> = {},
  ) =>
    stroke(
      id,
      { x: 0, y: 14 },
      {
        stroke: "first_serve",
        hitter: "p1",
        contactX,
        result: "out",
        ...over,
      },
    );

  test("one player serving from the deuce side, then from the ad side: split at the later serve", () => {
    const hint = servesFromBothSides(
      {
        shots: [
          serve("a", 1.25),
          serve("b", -0.7, { stroke: "second_serve" }),
          stroke("c", IN, { hitter: "p2" }),
        ],
      },
      true,
    );
    expect(hint).toEqual({
      code: "serves_from_both_sides",
      tier: "hint",
      scope: "shot",
      params: { shotId: "b" },
    });
    expect(hintLabel(hint!)).toBe("Serves from both sides");
    expect(markHover(hint!, NAMES)).toBe(
      "The server changes sides mid-point. Usually that’s two points: split at the second.",
    );
    // With a rally between them too.
    expect(
      servesFromBothSides(
        {
          shots: [
            serve("a", 1.25, { result: "in" }),
            stroke("b", IN, { hitter: "p2" }),
            serve("c", -0.7),
          ],
        },
        true,
      )?.params,
    ).toEqual({ shotId: "c" });
  });

  test("nothing from the same side, near the centre mark, unplaced, by two players, or where the serve-after-a-serve-in hint asks", () => {
    const none = (shots: LabelShot[]) =>
      expect(servesFromBothSides({ shots }, true)).toBeNull();
    none([serve("a", 1.25), serve("b", 0.7, { stroke: "second_serve" })]);
    // Within the dead zone the side is not read.
    none([serve("a", 1.25), serve("b", -0.05)]);
    none([serve("a", 0.05), serve("b", -0.7)]);
    none([serve("a", null), serve("b", -0.7)]);
    none([serve("a", 1.25), serve("b", -0.7, { hitter: "p2" })]);
    // A deleted serve is no serve of the point.
    none([serve("a", 1.25), serve("b", -0.7, { status: "deleted" })]);
    // Straight after a serve stored in: that hint asks, with the same split.
    const shots = [serve("a", 1.25, { result: "in" }), serve("b", -0.7)];
    expect(serveAfterServeIn({ shots }, true)?.params).toEqual({ shotId: "b" });
    none(shots);
  });
});

test.describe("groundstrokeAtNet", () => {
  const NET = 11.885;
  /** A vendor stroke, unchanged from its seed, hit `depth` m from the net. */
  const hit = (
    id: string,
    kind: LabelShot["stroke"],
    depth: number,
    over: Partial<LabelShot> = {},
  ): LabelShot => {
    const row = stroke(id, IN, {
      stroke: kind,
      contactY: NET - depth,
      ...over,
    });
    return {
      ...row,
      eventId: row.eventId ?? 1,
      seed: {
        hitter: row.hitter,
        stroke: kind,
        result: row.result,
        spin: row.spin,
        contact_x: row.contactX,
        contact_y: row.contactY,
        landing_x: row.landingX,
        landing_y: row.landingY,
        video_time: row.videoTime,
      },
      ...("seed" in over ? { seed: over.seed! } : {}),
    };
  };
  const rally = (...list: LabelShot[]) => ({
    shots: list.map((shot, i) => ({ ...shot, videoTime: i + 1 })),
  });
  const serve = hit("s", "first_serve", 12);

  test("a groundstroke hit from inside the service line is asked", () => {
    const mark = groundstrokeAtNet(
      rally(serve, hit("r", "backhand", 11), hit("v", "forehand", 5)),
      true,
    );
    expect(mark).toEqual({
      code: "groundstroke_at_net",
      tier: "hint",
      scope: "shot",
      params: { shotId: "v", stroke: "forehand" },
    });
    expect(markHover(mark!, NAMES)).toContain("inside the service line");
  });

  test("on the far side too: depth is read from the net either way", () => {
    expect(
      groundstrokeAtNet(
        rally(serve, hit("r", "backhand", 11), hit("v", "backhand", -6)),
        true,
      )?.params,
    ).toEqual({ shotId: "v", stroke: "backhand" });
  });

  test("behind the service line, a volley, or a serve: nothing", () => {
    expect(
      groundstrokeAtNet(
        rally(serve, hit("r", "backhand", 11), hit("b", "forehand", 6.5)),
        true,
      ),
    ).toBeNull();
    expect(
      groundstrokeAtNet(
        rally(
          serve,
          hit("r", "backhand", 11),
          hit("v", "forehand_volley", 3),
          hit("o", "overhead", 2),
        ),
        true,
      ),
    ).toBeNull();
    expect(groundstrokeAtNet(rally(hit("s", "first_serve", 1)), true)).toBe(
      null,
    );
  });

  test("past the service line, asked when the ball before has no landing", () => {
    const met = (landing: { x: number; y: number } | null, depth: number) =>
      groundstrokeAtNet(
        rally(
          serve,
          hit("r", "backhand", -11, { hitter: "p2" }),
          hit("a", "forehand", -9, {
            hitter: "p1",
            landingX: landing?.x ?? null,
            landingY: landing?.y ?? null,
          }),
          hit("v", "forehand", depth, { hitter: "p2" }),
        ),
        true,
      );
    const noBounce = met(null, 8);
    expect(noBounce?.params).toEqual({
      shotId: "v",
      stroke: "forehand",
      noBounce: true,
    });
    expect(markHover(noBounce!, NAMES)).toContain(
      "the ball before it has no bounce",
    );
    expect(met(null, 10)?.params.shotId).toBe("v");
    // Beyond `NO_BOUNCE_VOLLEY_M`, or with a bounce before it: nothing.
    expect(met(null, 10.5)).toBeNull();
    expect(met({ x: 0, y: 3 }, 8)).toBeNull();
    // Inside the service line it is asked either way, without `noBounce`.
    expect(met({ x: 0, y: 3 }, 5)?.params).toEqual({
      shotId: "v",
      stroke: "forehand",
    });
  });

  test("past the service line, only the vendor saying it saw no bounce counts", () => {
    const after = (before: LabelShot) =>
      groundstrokeAtNet(
        rally(
          serve,
          hit("r", "backhand", -11, { hitter: "p2" }),
          before,
          hit("v", "forehand", 8, { hitter: "p2" }),
        ),
        true,
      );
    // A stroke the labeller added: no coordinates yet, and no seed.
    expect(
      after(
        hit("a", "forehand", -9, {
          hitter: "p1",
          eventId: null,
          seed: null,
          landingX: null,
          landingY: null,
        }),
      ),
    ).toBeNull();
    // A vendor stroke seeded with a bounce whose landing was cleared since.
    const bounced = hit("a", "forehand", -9, { hitter: "p1" });
    expect(after({ ...bounced, landingX: null, landingY: null })).toBeNull();
  });

  test("no landing on your own ball is a missing stroke, not a volley", () => {
    expect(
      groundstrokeAtNet(
        rally(
          serve,
          hit("r", "backhand", -11, { hitter: "p2" }),
          hit("a", "forehand", 9, {
            hitter: "p2",
            landingX: null,
            landingY: null,
          }),
          hit("v", "forehand", 8, { hitter: "p2" }),
        ),
        true,
      ),
    ).toBeNull();
  });

  test("never the return: a served ball bounces before it is met", () => {
    expect(
      groundstrokeAtNet(rally(serve, hit("r", "forehand", 4)), true),
    ).toBeNull();
  });

  test("only the vendor's own call: an added or retyped stroke is the labeller's", () => {
    const base = [serve, hit("r", "backhand", 11)];
    expect(
      groundstrokeAtNet(
        rally(...base, hit("a", "forehand", 4, { eventId: null, seed: null })),
        true,
      ),
    ).toBeNull();
    const retyped = hit("t", "forehand", 4);
    expect(
      groundstrokeAtNet(
        rally(...base, {
          ...retyped,
          seed: { ...retyped.seed!, stroke: "forehand_volley" },
        }),
        true,
      ),
    ).toBeNull();
    expect(
      groundstrokeAtNet(
        rally(...base, hit("c", "forehand", 4, { contactY: null })),
        true,
      ),
    ).toBeNull();
  });

  test("dismissed: the next one down the rally is asked", () => {
    const point = {
      ...rally(
        serve,
        hit("r", "backhand", 11),
        hit("v1", "forehand", 4),
        hit("x", "backhand", 9),
        hit("v2", "backhand", 3),
      ),
      dismissed: ["volley:v1"],
    };
    expect(groundstrokeAtNet(point, true)?.params.shotId).toBe("v2");
    expect(
      groundstrokeAtNet(
        { ...point, dismissed: ["volley:v1", "volley:v2"] },
        true,
      ),
    ).toBeNull();
  });

  test("a point that is not a point asks nothing", () => {
    expect(
      groundstrokeAtNet(
        {
          ...rally(serve, hit("r", "backhand", 11), hit("v", "forehand", 4)),
          ending: "let_replayed",
        },
        true,
      ),
    ).toBeNull();
  });
});

test.describe("hitBeforeServe", () => {
  test("swings between a let or a fault and the next serve, named by the serve", () => {
    const rows = (result: LabelShot["result"]) => [
      serve("a", result, { videoTime: 1 }),
      stroke("b", IN, { hitter: "p2", videoTime: 2 }),
      stroke("c", IN, { hitter: "p1", videoTime: 3 }),
      serve("d", "in", { videoTime: 20 }),
      stroke("e", IN, { hitter: "p2", videoTime: 21 }),
    ];
    for (const result of ["let", "out", "net"] as const) {
      expect(hitBeforeServe({ shots: rows(result) }, true)).toEqual({
        code: "hit_before_serve",
        tier: "hint",
        scope: "shot",
        params: { shotId: "a", strokes: ["b", "c"] },
      });
    }
    expect(
      markHover(hitBeforeServe({ shots: rows("let") }, true)!, NAMES),
    ).toBe(
      "2 shots were hit before the serve was replayed. Remove them unless the serve was in.",
    );
    // A serve called in is "Serve after a serve in play"'s question, not this one.
    expect(hitBeforeServe({ shots: rows("in") }, true)).toBeNull();
    // Nothing between the let and the replay, or no replay yet: nothing.
    expect(
      hitBeforeServe(
        {
          shots: [
            serve("a", "let", { videoTime: 1 }),
            serve("b", "in", { videoTime: 2 }),
          ],
        },
        true,
      ),
    ).toBeNull();
    expect(hitBeforeServe({ shots: rows("let").slice(0, 3) }, true)).toBeNull();
  });
});

test.describe("firstServeAfterLet", () => {
  test("a second serve after only a first serve's let is the first serve", () => {
    const rows = [
      serve("a", "let", { videoTime: 1 }),
      serve("b", "in", { videoTime: 2, stroke: "second_serve" }),
    ];
    expect(firstServeAfterLet({ shots: rows }, true)).toEqual({
      code: "first_serve_after_let",
      tier: "hint",
      scope: "shot",
      params: { shotId: "b" },
    });
    expect(markHover(firstServeAfterLet({ shots: rows }, true)!, NAMES)).toBe(
      "Only a let comes before it, so this is still the first serve.",
    );
    // A fault before it makes it the second serve after all.
    expect(
      firstServeAfterLet(
        { shots: [serve("f", "out", { videoTime: 0 }), ...rows] },
        true,
      ),
    ).toBeNull();
    // A let on a second serve replays a second serve.
    expect(
      firstServeAfterLet(
        {
          shots: [
            serve("a", "out", { videoTime: 0 }),
            serve("b", "let", { videoTime: 1, stroke: "second_serve" }),
            serve("c", "in", { videoTime: 2, stroke: "second_serve" }),
          ],
        },
        true,
      ),
    ).toBeNull();
    // No let: nothing.
    expect(firstServeAfterLet({ shots: [rows[1]] }, true)).toBeNull();
  });
});
