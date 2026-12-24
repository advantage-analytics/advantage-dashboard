import { expect, test } from "@playwright/test";

import {
  SERVE_COURT,
  projectViewerDot,
} from "@/components/dashboard/matches/match-detail/shots/court-geometry";
import {
  buildHexField,
  hexAt,
  hexMarkRadius,
} from "@/components/dashboard/matches/match-detail/shots/hexagons";
import type {
  Cut,
  VizDot,
} from "@/components/dashboard/matches/match-detail/shots/viz-model";

/** The Heat chart's hexagons (`hexagons.ts`), offline: what each one counts,
 *  and that its size and colour come from that same count. */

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
  buildHexField(cut, dots, "viewer", (d) => {
    const { x, y } = projectViewerDot(cut, d);
    return { cx: x, cy: y };
  });
const at = (cut: Cut, f: ReturnType<typeof field>, x: number, y: number) => {
  const p = projectViewerDot(cut, dot(x, y, "won"));
  return hexAt(f, p.x, p.y);
};

test("a hexagon counts the shots within 3 ft, and only those", () => {
  const f = field("rallyPlacement", [
    dot(0, 6, "won"),
    dot(0.5, 6, "lost"),
    dot(2, 6, "won"),
  ]);
  const cell = at("rallyPlacement", f, 0.1, 6);
  expect(cell).toMatchObject({ count: 2, won: 1 });
  expect(f).toMatchObject({ total: 3, totalWon: 2 });
});

test("more shots is bigger; lost is red, even is pale, won is green", () => {
  const f = field("rallyPlacement", [
    ...many(20, () => dot(-3, 9, "won")),
    ...many(20, () => dot(3, 9, "lost")),
    ...many(5, () => dot(0, 3, "won")),
    ...many(5, () => dot(0, 3, "lost")),
    dot(-3, 2, "won"),
  ]);
  const won = at("rallyPlacement", f, -3, 9)!;
  const lost = at("rallyPlacement", f, 3, 9)!;
  const even = at("rallyPlacement", f, 0, 3)!;
  const lone = at("rallyPlacement", f, -3, 2)!;
  expect([won.tone, lost.tone, even.tone]).toEqual([4, 0, 2]);
  expect(won.size).toBe(3);
  expect(even.size).toBeLessThan(won.size);
  expect(lone.size).toBeLessThan(even.size);
  expect(hexMarkRadius(lone, f.radius)).toBeLessThan(
    hexMarkRadius(won, f.radius),
  );
});

test("landing hexagons stay inside the singles court and leave misses out", () => {
  for (const cut of ["serve", "returnPlacement", "rallyPlacement"] as const) {
    const dots = [
      ...many(6, () => dot(4, 6.2, "won")),
      ...many(6, () => dot(-4, 1, "lost")),
      // Wide, long and netted: a fault or an error, not a place to read.
      ...many(9, () => dot(5.4, 6, "miss")),
      ...many(9, () => dot(0, 13, "miss")),
      ...many(9, () => dot(0, 0, "lost", { atNet: true })),
    ];
    const f = field(cut, dots);
    expect(f.total).toBe(12);
    expect(f.cells.length).toBeGreaterThan(0);
    for (const cell of f.cells) {
      const half = (f.radius * Math.sqrt(3)) / 2;
      expect(cell.x - half).toBeGreaterThan(SERVE_COURT.singlesLeft - 0.02);
      expect(cell.x + half).toBeLessThan(SERVE_COURT.singlesRight + 0.02);
      expect(cell.y + f.radius).toBeLessThan(SERVE_COURT.netY + 0.02);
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
    many(4, () => dot(0, 12.8, "lost")),
  );
  expect(at("errors", errors, 0, 12.8)?.count).toBe(4);
});

test("centres are evenly spaced", () => {
  const f = field(
    "rallyPlacement",
    Array.from({ length: 60 }, (_, i) =>
      dot(-3.5 + (i % 10) * 0.75, 1 + Math.floor(i / 10) * 1.9, "won"),
    ),
  );
  const near = f.cells.map((a) =>
    Math.min(
      ...f.cells
        .filter((b) => b !== a)
        .map((b) => Math.hypot(a.x - b.x, a.y - b.y)),
    ),
  );
  for (const d of near) expect(d).toBeCloseTo(f.radius * Math.sqrt(3), 3);
});

test("no shots, no hexagons", () => {
  expect(field("serve", []).cells).toEqual([]);
});
