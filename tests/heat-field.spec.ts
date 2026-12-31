import { expect, test } from "@playwright/test";

import {
  SERVE_COURT,
  projectViewerDot,
} from "@/components/dashboard/matches/match-detail/shots/court-geometry";
import {
  buildHeatField,
  HEAT_STEPS,
  spotAt,
  type HeatTone,
} from "@/components/dashboard/matches/match-detail/shots/heat-field";
import type {
  Cut,
  VizDot,
} from "@/components/dashboard/matches/match-detail/shots/viz-model";

/** The Heat chart (`heat-field.ts`), offline: what the hover circle counts, and
 *  that the map's colour and strength come from the same shots. */

let n = 0;
const dot = (
  lateralM: number,
  depthM: number,
  outcome: VizDot["outcome"],
  extra: Partial<VizDot> = {},
): VizDot => ({
  id: `d${n++}`,
  atNet: false,
  outcome,
  shape: "circle",
  lateralM,
  depthM,
  ...extra,
});
const many = (count: number, make: () => VizDot) =>
  Array.from({ length: count }, make);
const field = (cut: Cut, dots: VizDot[]) =>
  buildHeatField(cut, dots, "viewer", (d) => {
    const { x, y } = projectViewerDot(cut, d);
    return { cx: x, cy: y };
  });
const at = (cut: Cut, f: ReturnType<typeof field>, x: number, y: number) => {
  const p = projectViewerDot(cut, dot(x, y, "won"));
  return spotAt(f, p.x, p.y);
};

const loops = (d: string) =>
  d
    .split("Z")
    .filter(Boolean)
    .map((loop) =>
      loop
        .slice(1)
        .split("L")
        .map((p) => p.split(" ").map(Number) as [number, number]),
    );

/** Even-odd, as the browser fills it. */
function covers(d: string, x: number, y: number): boolean {
  let inside = false;
  for (const loop of loops(d))
    loop.forEach(([x1, y1], i) => {
      const [x2, y2] = loop[(i + 1) % loop.length];
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
        inside = !inside;
    });
  return inside;
}

/** What is painted at a place: the last layer drawn over it. */
function painted(
  cut: Cut,
  f: ReturnType<typeof field>,
  x: number,
  y: number,
): { tone: HeatTone; step: number } | null {
  const p = projectViewerDot(cut, dot(x, y, "won"));
  const top = f.layers.filter((layer) => covers(layer.d, p.x, p.y)).at(-1);
  return top ? { tone: top.tone, step: top.step } : null;
}

test("the hover circle counts the shots within 3 ft, and only those", () => {
  const f = field("rallyPlacement", [
    dot(0, 6, "won"),
    dot(0.5, 6, "lost"),
    dot(2, 6, "won"),
  ]);
  expect(at("rallyPlacement", f, 0.1, 6)).toMatchObject({ count: 2, won: 1 });
  expect(at("rallyPlacement", f, -3, 1)).toBeNull();
  expect(f).toMatchObject({ total: 3, totalWon: 2 });
});

test("green where points were won, red where lost, stronger for more shots", () => {
  const f = field("rallyPlacement", [
    ...many(20, () => dot(-3, 9, "won")),
    ...many(20, () => dot(3, 9, "lost")),
    ...many(5, () => dot(0, 3, "won")),
    ...many(5, () => dot(0, 3, "lost")),
  ]);
  const strongest = HEAT_STEPS - 1;
  expect(painted("rallyPlacement", f, -3, 9)).toEqual({
    tone: "won",
    step: strongest,
  });
  expect(painted("rallyPlacement", f, 3, 9)).toEqual({
    tone: "lost",
    step: strongest,
  });
  const even = painted("rallyPlacement", f, 0, 3)!;
  expect(even.tone).toBe("even");
  expect(even.step).toBeLessThan(strongest);
  expect(painted("rallyPlacement", f, 0, 6.2)).toBeNull();
});

test("the landing map stays inside the singles court and leaves misses out", () => {
  for (const cut of ["serve", "returnPlacement", "rallyPlacement"] as const) {
    const f = field(cut, [
      ...many(6, () => dot(4, 6.2, "won")),
      ...many(6, () => dot(-4, 1, "lost")),
      // Wide, long and netted: a fault or an error, not a place to read.
      ...many(9, () => dot(5.4, 6, "miss")),
      ...many(9, () => dot(0, 13, "miss")),
      ...many(9, () => dot(0, 0, "lost", { atNet: true })),
    ]);
    expect(f.total).toBe(12);
    expect(f.layers.length).toBeGreaterThan(0);
    for (const [x, y] of f.layers.flatMap((l) => loops(l.d).flat())) {
      expect(x).toBeGreaterThan(SERVE_COURT.singlesLeft - 0.1);
      expect(x).toBeLessThan(SERVE_COURT.singlesRight + 0.1);
      expect(y).toBeLessThan(SERVE_COURT.netY + 0.1);
    }
  }
});

test("contact and errors stay where they were, off the court too", () => {
  const contact = field(
    "returnContact",
    many(4, () => dot(1, 2.5, "won")),
  );
  expect(at("returnContact", contact, 1, 2.5)?.count).toBe(4);
  const errors = field(
    "errors",
    many(4, () => dot(0, 12.8, "miss")),
  );
  expect(at("errors", errors, 0, 12.8)?.count).toBe(4);
  // Every error is a point lost: one colour.
  expect(new Set(errors.layers.map((l) => l.tone))).toEqual(new Set(["lost"]));
});

test("errors into the net are on the map at the net, the busiest place when most went there", () => {
  const errors = field("errors", [
    ...many(9, () => dot(0, -2, "miss", { atNet: true })),
    ...many(3, () => dot(0, 12.8, "miss")),
  ]);
  expect(errors.total).toBe(12);
  expect(at("errors", errors, 0, 0)?.count).toBe(9);
  expect(painted("errors", errors, 0, 0.1)?.step).toBe(HEAT_STEPS - 1);
  expect(painted("errors", errors, 0, 12.8)!.step).toBeLessThan(HEAT_STEPS - 1);
});

test("no shots, no map", () => {
  expect(field("serve", []).layers).toEqual([]);
});
