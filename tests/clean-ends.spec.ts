import { expect, test } from "@playwright/test";

import {
  hitterFarAt,
  settleEnds,
  turnedAfterPlacing,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import {
  assumedHit,
  directionPatch,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-direction";
import { NO_HANDS } from "@/components/admin/labels/label-format";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import {
  hitterRows,
  patchShotRows,
  placeShotRows,
  tiebreakRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import { applyLabelShotPatch } from "@/lib/services/labels/edit";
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
  const moved = placeShotRows(rows, "1a", "contact", { x: -1.2, y: 23.5 });

  test("turns every later shot of the point, both players", () => {
    expect(hit(moved, "1a")).toEqual([-1.2, 23.5]);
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
    expect(settleEnds(at)).toBe(at);
  });

  test("one wrong hit whose landing was right moves only the hit", () => {
    const off = toLabelPoints([
      rally(1, 1, { ...NEAR, third: { ...NEAR.third, contactY: 22.77 } }),
    ]);
    const out = placeShotRows(off, "1b", "contact", { x: -3.1, y: 24 });
    expect(hit(out, "1c")).toEqual([-2, 1]);
    expect(land(out, "1c")).toEqual([-2, 20]);
  });
});

test("a shot with no position is not given one", () => {
  const rows = toLabelPoints([rally(1, 1), rally(2, 1, {})]);
  const out = placeShotRows(rows, "1a", "contact", { x: -1.2, y: 23.5 });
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
  const out = placeShotRows(rows, "1a", "contact", { x: -1.2, y: 23.5 });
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
    const out = placeShotRows(breaker(), "1a", "contact", { x: 1.1, y: 0 });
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
      { x: 1.1, y: 0 },
      start,
    );
    expect(hit(out, "2a")).toEqual([1, 0]);
    expect(hit(out, "3a")).toEqual([-1, 23.77]);
  });
});

test.describe("worked out again after every edit, so a correction undoes it", () => {
  const seeded = () =>
    toLabelPoints([rally(1, 1), rally(2, 1), rally(3, 1), rally(4, 2)]);
  const across = { x: -1.2, y: 23.5 };
  /** Every position but `except`'s is where the analysis measured it. */
  const expectMeasured = (rows: readonly LabelPoint[], except: string[]) => {
    const was = seeded();
    for (const s of rows.flatMap((p) => p.shots)) {
      if (except.includes(s.id)) continue;
      expect([s.id, hit(rows, s.id), land(rows, s.id)]).toEqual([
        s.id,
        hit(was, s.id),
        land(was, s.id),
      ]);
      expect(s.contactX).toBe(get(was, s.id).contactX);
    }
  };

  test("the placed shot had the wrong hitter, fixed after", () => {
    // p1 hit 1c, from the near end; the analysis named p2.
    const wrong = seeded().map((p) => ({
      ...p,
      shots: p.shots.map((s) =>
        s.id === "1c" ? { ...s, hitter: "p2" as const } : s,
      ),
    }));
    const placed = placeShotRows(wrong, "1c", "contact", { x: 2.2, y: 1.2 });
    expect(hit(placed, "2a")).toEqual([-1, 23.77]);
    expectMeasured(settleEnds(hitterRows(placed, "1c", "p1")), ["1c"]);
  });

  test("a later point's players were swapped, and are switched after", () => {
    const swap = (rows: LabelPoint[]) =>
      rows.map((p) =>
        p.id === "p2"
          ? {
              ...p,
              shots: p.shots.map((s) => ({
                ...s,
                hitter: s.hitter === "p1" ? ("p2" as const) : ("p1" as const),
              })),
            }
          : p,
      );
    // Placed where p1 really was; point 2 has the names the wrong way round.
    const placed = placeShotRows(swap(seeded()), "1a", "contact", {
      x: 1.2,
      y: 0.2,
    });
    expect(hit(placed, "2a")).toEqual([-1, 23.77]);
    expectMeasured(settleEnds(swap(placed)), ["1a"]);
  });

  test("two games filed as one, parted after", () => {
    const placed = placeShotRows(seeded(), "1a", "contact", across);
    expect(hit(placed, "3a")).toEqual([-1, 23.77]);
    const parted = settleEnds(
      placed.map((p) => (p.id === "p3" ? { ...p, gameNumber: 2 } : p)),
    );
    expect(hit(parted, "2a")).toEqual([-1, 23.77]);
    expect(hit(parted, "3a")).toEqual([1, 0]);
    expect(land(parted, "3b")).toEqual([2, 4]);
    expect(get(parted, "3a").status).toBe("kept");
  });

  test("a game made a tiebreak after", () => {
    const rows = toLabelPoints(
      Array.from({ length: 8 }, (_, i) => rally(i + 1, 1)),
    );
    const placed = placeShotRows(rows, "1a", "contact", { x: 1.2, y: 0.2 });
    expect(hit(placed, "8a")).toEqual([1, 0]);
    const tie = tiebreakRows(placed, "p1", "tiebreak");
    expect("error" in tie).toBe(false);
    // Point 8 is p1's to serve again, after the change of ends.
    expect(hit(settleEnds(tie as LabelPoint[]), "8a")).toEqual([-1, 23.77]);
  });

  test("the placed hit taken off, or moved back", () => {
    const placed = placeShotRows(seeded(), "1a", "contact", across);
    const gone = settleEnds(
      placed.map((p) => ({
        ...p,
        shots: p.shots.map((s) =>
          s.id === "1a" ? { ...s, status: "deleted" as const } : s,
        ),
      })),
    );
    expectMeasured(gone, ["1a"]);
    const back = placeShotRows(placed, "1a", "contact", { x: 1.2, y: 0.2 });
    expectMeasured(back, ["1a"]);
  });

  test("the last hit placed is the one followed, and twice is once", () => {
    const first = placeShotRows(seeded(), "1a", "contact", across);
    const both = placeShotRows(first, "2a", "contact", { x: 1.2, y: 0.2 });
    expect(hit(both, "1b")).toEqual([3, -0.23]);
    expect(hit(both, "2b")).toEqual([-3, 24]);
    expect(hit(both, "3a")).toEqual([1, 0]);
    expect(settleEnds(both)).toBe(both);
  });
});

test.describe("only a hit placed on the court says where anyone stands", () => {
  test("a direction picked for a shot with no hit moves no other shot", () => {
    // 1a was measured at the wrong end; 1b was never measured.
    const rows = toLabelPoints([
      rally(1, 1, {
        serve: { contactX: -1, contactY: 23.77, landingX: 3, landingY: 6.77 },
        back: NONE,
        third: NONE,
      }),
      rally(2, 1),
      rally(3, 1),
    ]);
    const shot = get(rows, "1b");
    const patch = directionPatch(shot, "Middle", NO_HANDS, {
      pointShots: rows[0].shots,
      hitterFar: hitterFarAt(rows, "1b"),
    })!;
    expect(patch.contact_y).not.toBeUndefined();
    const out = settleEnds(patchShotRows(rows, "1b", patch));
    for (const p of [out[1], out[2]]) {
      for (const s of p.shots) expect(s).toEqual(get(rows, s.id));
    }
  });

  test("nor does a volley given the landing before it", () => {
    const rows = toLabelPoints([
      rally(1, 1, {
        serve: { contactX: -1, contactY: 23.77, landingX: 3, landingY: 6.77 },
      }),
      rally(2, 1),
    ]).map((p) => ({
      ...p,
      shots: p.shots.map((s) =>
        s.id === "1c" ? { ...s, stroke: "forehand_volley" as const } : s,
      ),
    }));
    const out = settleEnds(
      placeShotRows(rows, "1b", "landing", { x: 0, y: 18 }),
    );
    expect(hit(out, "1c")).toEqual([0, 18]);
    expect(out[1]).toEqual(rows[1]);
  });

  test("placed exactly across from where it was measured, it still counts", () => {
    const rows = toLabelPoints([rally(1, 1), rally(2, 1)]);
    const out = placeShotRows(rows, "1a", "contact", { x: -1, y: 23.77 });
    expect(hit(out, "1a")).toEqual([-1, 23.77]);
    expect(hit(out, "2a")).toEqual([-1, 23.77]);
    expect(settleEnds(out)).toBe(out);
  });
});

test.describe("the label console's writes for a hit moved across the net", () => {
  const rows = toLabelPoints([rally(1, 1), rally(2, 1), rally(3, 2)]);
  const patch = (all: readonly LabelPoint[], id: string, change: object) =>
    all.map((p) => ({
      ...p,
      shots: p.shots.map((s) =>
        s.id === id ? applyLabelShotPatch(s, change) : s,
      ),
    }));
  const place = (all: readonly LabelPoint[], id: string, y: number) => {
    const after = patch(all, id, { contact_x: -1.2, contact_y: y });
    return {
      after,
      writes: turnedAfterPlacing(after, id, get(all, id).contactY),
    };
  };

  test("leave the later shots where Check match puts them", () => {
    const { after, writes } = place(rows, "1a", 23.5);
    expect(writes.map((w) => w.shotId)).toEqual(["1b", "1c", "2a", "2b", "2c"]);
    const written = writes.reduce((r, w) => patch(r, w.shotId, w.patch), after);
    const cleaned = placeShotRows(rows, "1a", "contact", { x: -1.2, y: 23.5 });
    for (const { shotId } of writes) {
      expect(hit(written, shotId)).toEqual(hit(cleaned, shotId));
      expect(land(written, shotId)).toEqual(land(cleaned, shotId));
    }
  });

  test("move no shot before the placed one", () => {
    const { writes } = place(rows, "1c", 23.5);
    expect(writes.map((w) => w.shotId)).toEqual(["2a", "2b", "2c"]);
  });

  test("none for a hit moved on its own side, or placed for the first time", () => {
    expect(place(rows, "1a", 1.5).writes).toEqual([]);
    const after = patch(rows, "1a", { contact_x: 1, contact_y: 23 });
    expect(turnedAfterPlacing(after, "1a", null)).toEqual([]);
  });

  test("never a checked point's, and a later hit placed by hand stands", () => {
    const checked = rows.map((p) =>
      p.id === "p2" ? { ...p, checkedAt: "2026-12-24T00:00:00Z" } : p,
    );
    expect(place(checked, "1a", 23.5).writes.map((w) => w.shotId)).toEqual([
      "1b",
      "1c",
    ]);
    const placed = patch(rows, "2a", { contact_x: 0.5, contact_y: 0.4 });
    expect(place(placed, "1a", 23.5).writes.map((w) => w.shotId)).toEqual([
      "1b",
      "1c",
    ]);
  });

  test("a match that opens part-way through a game does not shift a later tiebreak", () => {
    const later = rows.map((p) => ({
      ...p,
      gameType: p.gameNumber === 1 ? p.gameType : ("tiebreak" as const),
    }));
    const start = { games: [0, 0], points: [3, 3] } as never;
    const after = patch(later, "3a", { contact_x: 1, contact_y: 23.5 });
    expect(turnedAfterPlacing(after, "3a", 0, start)).toEqual(
      turnedAfterPlacing(after, "3a", 0, null),
    );
  });
});
