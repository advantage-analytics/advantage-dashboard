import { expect, test } from "@playwright/test";

import { letReplayPoint } from "@/lib/services/labels/let-replay";
import { planPointCombine } from "@/lib/services/labels/point-combine";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import { labelPoint, labelShot } from "./fixtures/label-session";

// A serve the labeller marks a let joins the point that plays it again
// (let-replay.ts), in the let's own write.

const serve = (id: string, at: number, over: Partial<LabelShot> = {}) =>
  labelShot(id, "a", {
    videoTime: at,
    stroke: "first_serve",
    hitter: "p1",
    result: "in",
    ...over,
  });
const stroke = (id: string, at: number) =>
  labelShot(id, "b", { videoTime: at, stroke: "forehand", hitter: "p2" });

function pair(
  over: { first?: Partial<LabelPoint>; next?: Partial<LabelPoint> } = {},
): LabelPoint[] {
  const base = {
    setNumber: 1,
    gameNumber: 1,
    server: "p1",
    ending: null,
    serveSide: "ad",
  } as const;
  return [
    labelPoint("a", 0, {
      ...base,
      shots: [serve("s1", 10)],
      ...over.first,
    }),
    labelPoint("b", 1, {
      ...base,
      shots: [serve("s2", 21), stroke("r2", 22)],
      ...over.next,
    }),
  ];
}
const joins = (rows: LabelPoint[], shotId = "s1", sides = {}) =>
  letReplayPoint(rows, shotId, sides)?.id ?? null;

test("a let hit back joins too, and the ball hit back goes", () => {
  const rows = pair({
    first: { shots: [serve("s1", 10), stroke("r1", 11)] },
  });
  expect(joins(rows)).toBe("b");
  const plan = planPointCombine(rows, "a", "below", "let");
  if ("error" in plan) throw new Error(plan.error);
  expect(plan.write.cleared).toEqual(["r1"]);
});

test("where the serves were hit from stands in for a side nobody gave", () => {
  const at = (x: number) => ({ contactX: x, contactY: 0 });
  const rows = (x: number) =>
    pair({
      first: { serveSide: null, shots: [serve("s1", 10, at(1))] },
      next: { serveSide: null, shots: [serve("s2", 21, at(x))] },
    });
  expect(joins(rows(1.2))).toBe("b");
  expect(joins(rows(-1.2))).toBeNull();
});

test("a let that ends its point joins the same player's next serve from that side", () => {
  expect(joins(pair())).toBe("b");
  // The side the analysis read stands in for one nobody set.
  const unset = pair({ first: { serveSide: null }, next: { serveSide: null } });
  expect(joins(unset, "s1", { a: "ad", b: "ad" })).toBe("b");
});

test("anything short of a plain replay is left alone", () => {
  for (const [why, rows] of Object.entries({
    "the other side": pair({ next: { serveSide: "deuce" } }),
    "no side": pair({ next: { serveSide: null } }),
    "another game": pair({ next: { gameNumber: 2 } }),
    "another server": pair({ next: { server: "p2" } }),
    "no opening serve": pair({ next: { shots: [stroke("r2", 22)] } }),
    "too long after": pair({ next: { shots: [serve("s2", 90)] } }),
    "a serve after it in its own point": pair({
      first: {
        shots: [serve("s1", 10), serve("s1b", 15, { stroke: "second_serve" })],
      },
    }),
    "a point the score skips": pair({ first: { ending: "let_replayed" } }),
    "nothing after it": pair().slice(0, 1),
  })) {
    expect(joins(rows), why).toBeNull();
  }
});

test("the let is called on the point's last serve, whatever it read before", () => {
  const rows = pair({
    first: {
      shots: [
        serve("s0", 1, { result: "out" }),
        serve("s1", 10, { stroke: "second_serve", result: "net" }),
      ],
    },
  });
  const plan = planPointCombine(rows, "a", "below", "let");
  if ("error" in plan) throw new Error(plan.error);
  expect(plan.write).toMatchObject({ keptId: "a", removedId: "b" });
  expect(plan.write.retyped).toEqual([
    { shotId: "s1", patch: { result: "let", result_called: true } },
    // The replay of a second serve is a second serve.
    { shotId: "s2", patch: { stroke: "second_serve" } },
  ]);
  // A fault still answers only a serve that reads in.
  expect(planPointCombine(rows, "a", "below", "out")).toEqual({
    error: "That serve has already been called.",
  });
});
