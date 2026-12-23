import { expect, test } from "@playwright/test";

import {
  carryEnds,
  hitterFarAt,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import { assumedHit } from "@/components/dashboard/matches/match-detail/film/clean/clean-direction";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { placeShotRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { LabelPoint } from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

/**
 * Check match: a hit placed on the court says which end both players are at,
 * and every later shot of its game follows (`clean-ends.ts`).
 *
 * The court is 23.77 m long with its net at 11.885: "near" hits are around
 * y = 0, "far" ones around y = 24.
 */

type Ends = Partial<
  Pick<MatchShot, "contactX" | "contactY" | "landingX" | "landingY" | "result">
>;

function shot(
  id: string,
  n: number,
  isPlayer1: boolean,
  shotType: string,
  time: number,
  ends: Ends,
): MatchShot {
  return {
    ...pt({ id: "x" }).shots?.[0],
    id,
    shotNumber: n,
    isPlayer1,
    shotType,
    spinType: null,
    result: "In",
    speedMph: null,
    videoTime: time,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
    zone: null,
    ...ends,
  } as MatchShot;
}

/** p1 serves from the near end, p2 returns from the far, p1 hits again. */
const NEAR = {
  serve: { contactX: 1, contactY: 0, landingX: -3, landingY: 17 },
  back: { contactX: -3, contactY: 24, landingX: 2, landingY: 4 },
  third: { contactX: 2, contactY: 1, landingX: -2, landingY: 20 },
} satisfies Record<string, Ends>;
const NONE: Ends = {};

function rally(
  n: number,
  game: number,
  ends: { serve?: Ends; back?: Ends; third?: Ends } = NEAR,
  over: Partial<MatchPoint> = {},
): MatchPoint {
  const t = n * 20;
  return pt({
    id: `p${n}`,
    pointNumber: n,
    setNumber: 1,
    gameNumber: game,
    videoTime: t,
    serverIsPlayer1: true,
    shots: [
      shot(`${n}a`, 1, true, "First Serve", t, ends.serve ?? NONE),
      shot(`${n}b`, 2, false, "Backhand", t + 1, ends.back ?? NONE),
      shot(`${n}c`, 3, true, "Forehand", t + 2, ends.third ?? NONE),
    ],
    ...over,
  });
}

const get = (rows: readonly LabelPoint[], id: string) =>
  rows.flatMap((p) => p.shots).find((s) => s.id === id)!;
const hit = (rows: readonly LabelPoint[], id: string) => {
  const s = get(rows, id);
  return [s.contactX, s.contactY];
};
const land = (rows: readonly LabelPoint[], id: string) => {
  const s = get(rows, id);
  return [s.landingX, s.landingY];
};

test.describe("a hit placed at the other end", () => {
  const rows = toLabelPoints([rally(1, 1), rally(2, 1), rally(3, 2)]);
  const moved = placeShotRows(rows, "1a", "contact", { x: -1, y: 23.77 });

  test("turns every later shot of the point, both players", () => {
    expect(hit(moved, "1a")).toEqual([-1, 23.77]);
    expect(hit(moved, "1b")).toEqual([3, -0.23]);
    expect(land(moved, "1b")).toEqual([-2, 19.77]);
    expect(hit(moved, "1c")).toEqual([-2, 22.77]);
    expect(land(moved, "1c")).toEqual([2, 3.77]);
  });

  test("and every later point of the game, server at the same end", () => {
    expect(hit(moved, "2a")).toEqual([-1, 23.77]);
    expect(hit(moved, "2b")).toEqual([3, -0.23]);
  });

  test("but nothing past the game", () => {
    expect(moved.find((p) => p.id === "p3")).toEqual(
      rows.find((p) => p.id === "p3"),
    );
  });

  test("the ball still goes over: no shot turns into the net, none is lost", () => {
    expect(land(moved, "1a")).toEqual([3, 6.77]);
    for (const p of moved) {
      for (const s of p.shots) {
        expect(s.status).not.toBe("deleted");
        expect(s.result).toBe(get(rows, s.id).result);
      }
    }
  });

  test("nothing before it moves", () => {
    const later = placeShotRows(rows, "2b", "contact", { x: 0, y: 0 });
    for (const id of ["1a", "1b", "1c", "2a"]) {
      expect(get(later, id)).toEqual(get(rows, id));
    }
    // p2 near, so p1 is far from there on.
    expect(hit(later, "2c")).toEqual([-2, 22.77]);
  });
});

test.describe("what leaves the rest alone", () => {
  const rows = toLabelPoints([rally(1, 1), rally(2, 1)]);

  test("a hit moved within its own half", () => {
    const out = placeShotRows(rows, "1a", "contact", { x: 0.5, y: -0.5 });
    for (const id of ["1b", "1c", "2a", "2b", "2c"]) {
      expect(get(out, id)).toEqual(get(rows, id));
    }
  });

  test("a landing, wherever it is put", () => {
    const out = placeShotRows(rows, "1b", "landing", { x: 0, y: 6 });
    expect(get(out, "1c")).toEqual(get(rows, "1c"));
    expect(out[1]).toEqual(rows[1]);
  });

  test("a hit at the net, which names no end", () => {
    const at = rows.map((p) => ({
      ...p,
      shots: p.shots.map((s) => (s.id === "1a" ? { ...s, contactY: 12 } : s)),
    }));
    expect(carryEnds(at, "1a")).toEqual(at);
  });

  test("one wrong hit whose landing was right moves only the hit", () => {
    const off = toLabelPoints([
      rally(1, 1, { ...NEAR, third: { ...NEAR.third, contactY: 22.77 } }),
    ]);
    const out = placeShotRows(off, "1b", "contact", { x: -3, y: 24 });
    expect(hit(out, "1c")).toEqual([-2, 1]);
    expect(land(out, "1c")).toEqual([-2, 20]);
  });
});

test("a shot with no position is not given one", () => {
  const rows = toLabelPoints([rally(1, 1), rally(2, 1, {})]);
  const out = placeShotRows(rows, "1a", "contact", { x: -1, y: 23.77 });
  expect(hit(out, "2a")).toEqual([null, null]);
  expect(land(out, "2b")).toEqual([null, null]);
});

test("a stroke a miss took off turns too, and stays off", () => {
  const rows = toLabelPoints([rally(1, 1)]).map((p) => ({
    ...p,
    shots: p.shots.map((s) =>
      s.id === "1c" ? { ...s, status: "deleted" as const } : s,
    ),
  }));
  const out = placeShotRows(rows, "1a", "contact", { x: -1, y: 23.77 });
  expect(hit(out, "1c")).toEqual([-2, 22.77]);
  expect(get(out, "1c").status).toBe("deleted");
});

test.describe("where a shot nobody placed was hit from", () => {
  test("the last shot before it says, over what comes after", () => {
    const rows = toLabelPoints([rally(1, 1, { ...NEAR, back: NONE })]);
    // p1 served from the near end, so p2 is far.
    expect(hitterFarAt(rows, "1b")).toBe(true);
  });

  test("with nothing before it in the point, the point before in the game", () => {
    const rows = toLabelPoints([rally(1, 1), rally(2, 1, {}), rally(3, 2, {})]);
    expect(hitterFarAt(rows, "2a")).toBe(false);
    expect(hitterFarAt(rows, "2b")).toBe(true);
    // The next game starts with nothing said.
    expect(hitterFarAt(rows, "3a")).toBeNull();
  });

  test("with nothing before it at all, what comes after", () => {
    const rows = toLabelPoints([rally(1, 1, {}), rally(2, 1)]);
    expect(hitterFarAt(rows, "1a")).toBe(false);
  });

  test("a direction picked on it is hit from that end", () => {
    const rows = toLabelPoints([rally(1, 1), rally(2, 1, {})]);
    const serve = get(rows, "2a");
    const at = assumedHit(serve, {
      pointShots: rows[1].shots,
      serveSide: "ad",
      hitterFar: hitterFarAt(rows, "2a"),
    });
    expect(at).toMatchObject({ y: 0, assumed: true });
    expect(at!.x).toBeLessThan(0);
  });
});

test.describe("a tiebreak changes ends every six points", () => {
  const breaker = (ends: typeof NEAR | Record<string, never> = NEAR) =>
    toLabelPoints(
      Array.from({ length: 8 }, (_, i) =>
        rally(i + 1, 13, i < 6 ? NEAR : ends),
      ),
    ).map((p) => ({ ...p, gameType: "tiebreak" as const }));

  test("the seventh point is held to the other end", () => {
    const out = placeShotRows(breaker(), "1a", "contact", { x: 1, y: 0 });
    expect(hit(out, "6a")).toEqual([1, 0]);
    expect(hit(out, "7a")).toEqual([-1, 23.77]);
  });

  test("and a shot nobody placed there reads the change", () => {
    const rows = breaker({});
    expect(hitterFarAt(rows, "6a")).toBe(false);
    expect(hitterFarAt(rows, "7a")).toBe(true);
  });

  test("a video that starts at 4-0 changes after two points", () => {
    const start = { games: [6, 6], points: [4, 0] } as unknown as Parameters<
      typeof hitterFarAt
    >[2];
    const out = placeShotRows(
      breaker(),
      "1a",
      "contact",
      { x: 1, y: 0 },
      start,
    );
    expect(hit(out, "2a")).toEqual([1, 0]);
    expect(hit(out, "3a")).toEqual([-1, 23.77]);
  });
});
