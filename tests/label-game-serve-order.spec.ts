import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { slotStops } from "@/lib/services/labels/flag-nav";
import {
  applyGameWrites,
  planGameServer,
  type GameServerPoint,
} from "@/lib/services/labels/game-operations";
import {
  askedServeRepeats,
  gameServeRepeatBeforePoints,
  gameServeRepeatReason,
  gameServeRepeats,
  pickedServerRun,
  serveRepeatKey,
  serveRepeatToSettle,
} from "@/lib/services/labels/game-serve-order";
import { gameKey } from "@/lib/services/labels/score";
import type { SwapShot } from "@/lib/services/labels/player-swap";
import type {
  LabelPoint,
  LabelSide,
  LabelStroke,
} from "@/lib/services/labels/session";

// Two games in a row of one set served by the same player
// (game-serve-order.ts): flagged on the later game, the one before it taken as
// right, and put right by the game band's own server change.

const NAMES = { p1: "Lee", p2: "Kim" };

function shot(
  id: string,
  hitter: LabelSide,
  stroke: LabelStroke,
  videoTime: number,
): SwapShot {
  return {
    id,
    eventId: null,
    status: "kept",
    statusBeforeDelete: null,
    seed: null,
    hitter,
    stroke,
    result: null,
    spin: null,
    contactX: null,
    contactY: null,
    landingX: null,
    landingY: null,
    videoTime,
  };
}

/** One game: `count` points stored as `server`'s, each served by `serves`. */
function game(
  from: number,
  gameNumber: number,
  server: LabelSide,
  serves: LabelSide,
  { count = 2, setNumber = 1, gameType = "game" as const } = {},
): GameServerPoint[] {
  return Array.from({ length: count }, (_, k) => {
    const index = from + k;
    const id = `p${index + 1}`;
    return {
      id,
      pointIndex: index,
      status: "unchanged",
      server,
      setNumber,
      gameNumber,
      serveSide: null,
      winner: serves,
      ending: null,
      endedBy: null,
      gameType,
      seed: null,
      shots: [
        shot(`${id}-s`, serves, "first_serve", index * 10),
        shot(
          `${id}-r`,
          serves === "p1" ? "p2" : "p1",
          "forehand",
          index * 10 + 1,
        ),
      ],
    } as GameServerPoint;
  });
}

test.describe("the same server two games in a row", () => {
  test("servers that alternate: nothing to say", () => {
    const rows = [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p2", "p2"),
      ...game(4, 3, "p1", "p1"),
    ];
    expect(gameServeRepeats(rows)).toEqual([]);
  });

  test("strokes agreeing with both: the later game is the one flagged", () => {
    const rows = [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p2", "p2"),
      ...game(4, 3, "p2", "p2"),
    ];
    const [repeat, ...rest] = gameServeRepeats(rows);
    expect(rest).toEqual([]);
    expect(repeat).toMatchObject({
      game: { setNumber: 1, gameNumber: 3 },
      gameInSet: 3,
      other: { game: { setNumber: 1, gameNumber: 2 }, gameInSet: 2 },
      server: "p2",
      expected: "p1",
      pointId: "p5",
      pointNumber: 5,
      // Each of game 3's serves is Kim's: given to Lee, both points switch.
      switched: 2,
      // Switching a whole game's players is the labeller's call, not a fix.
      autofix: false,
    });
    expect(gameServeRepeatReason(repeat, NAMES)).toBe(
      "Kim serves games 2 and 3",
    );
    expect([...gameServeRepeatBeforePoints([repeat]).keys()]).toEqual(["p5"]);
  });

  test("the game before decides: the later one is flagged, whatever the strokes say", () => {
    const rows = [
      ...game(0, 1, "p2", "p2"),
      // Rightly Lee's, with its strokes switched; the next is the wrong one.
      ...game(2, 2, "p1", "p2"),
      ...game(4, 3, "p1", "p1"),
    ];
    expect(
      gameServeRepeats(rows).map((r) => [r.game.gameNumber, r.expected]),
    ).toEqual([[3, "p2"]]);
  });

  test("one answer carries on down a rippled set, and stops where servers alternate", () => {
    // Game 3 on is one server out; game 6 was put right by hand.
    const rows = [
      ...game(0, 1, "p2", "p2"),
      ...game(2, 2, "p1", "p1"),
      ...game(4, 3, "p1", "p1"),
      ...game(6, 4, "p2", "p2"),
      ...game(8, 5, "p1", "p1"),
      ...game(10, 6, "p1", "p1"),
    ];
    const [repeat, ...rest] = gameServeRepeats(rows);
    expect(rest.map((r) => r.game.gameNumber)).toEqual([6]);
    expect(repeat.run.map((r) => [r.game.gameNumber, r.server])).toEqual([
      [3, "p2"],
      [4, "p1"],
      [5, "p2"],
    ]);
    expect(repeat.switched).toBe(6);
    expect(gameServeRepeatReason(repeat, NAMES)).toBe(
      "Lee serves games 2 and 3. Switches games 3–5",
    );
    // Written, nothing is left to ask.
    const settled = repeat.run.reduce<GameServerPoint[]>((now, one) => {
      const plan = planGameServer(now, one.game, one.server);
      if ("error" in plan) throw new Error(plan.error);
      return applyGameWrites(now as LabelPoint[], plan.writes);
    }, rows);
    expect(gameServeRepeats(settled)).toEqual([]);
  });

  test("the run stops at a checked game, a tiebreak and a game off the video", () => {
    const head = [...game(0, 1, "p1", "p1"), ...game(2, 2, "p1", "p1")];
    const runOf = (rows: GameServerPoint[]) =>
      gameServeRepeats(rows)[0].run.map((r) => r.game.gameNumber);
    const third = game(4, 3, "p2", "p2");
    expect(runOf([...head, ...third])).toEqual([2, 3]);
    expect(
      runOf([
        ...head,
        ...third.map((p) => ({ ...p, checkedAt: "2026-12-23" })),
      ]),
    ).toEqual([2]);
    expect(
      runOf([
        ...head,
        ...game(4, 3, "p2", "p2", { gameType: "tiebreak" as never }),
      ]),
    ).toEqual([2]);
    expect(runOf([...head, ...game(4, 4, "p2", "p2")])).toEqual([2]);
  });

  test("on the analysis's rows, the game whose serves name the other player is the one flagged", () => {
    // Game 1 is stored as Kim's, but Lee hits its serves: game 1 is wrong.
    const rows = [...game(0, 1, "p2", "p1"), ...game(2, 2, "p2", "p2")];
    const [repeat] = gameServeRepeats(rows, undefined, { byStrokes: true });
    expect(repeat).toMatchObject({
      game: { setNumber: 1, gameNumber: 1 },
      expected: "p1",
      pointId: "p1",
      // Its serves are already Lee's: nobody switches, so it fixes itself.
      switched: 0,
      autofix: true,
    });
    expect(gameServeRepeatReason(repeat, NAMES)).toBe(
      "Kim serves games 1 and 2",
    );
  });

  test("a tiebreak, a new set and a deleted game's rows are not compared", () => {
    const tiebreak = game(0, 12, "p1", "p1").concat(
      game(2, 13, "p1", "p1", { gameType: "tiebreak" as never }),
    );
    expect(gameServeRepeats(tiebreak)).toEqual([]);
    const sets = [
      ...game(0, 12, "p1", "p1"),
      ...game(2, 13, "p1", "p1", { setNumber: 2 }),
    ];
    expect(gameServeRepeats(sets)).toEqual([]);
    const deleted = [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p1", "p1").map((p) => ({
        ...p,
        status: "deleted" as const,
      })),
      ...game(4, 3, "p2", "p2"),
    ];
    expect(gameServeRepeats(deleted)).toEqual([]);
  });

  test("a game missing between two keeps the turn: no repeat", () => {
    const gap = [...game(0, 1, "p1", "p1"), ...game(2, 3, "p1", "p1")];
    expect(gameServeRepeats(gap)).toEqual([]);
    // Three apart, the server should have changed.
    const odd = [...game(0, 1, "p1", "p1"), ...game(2, 4, "p1", "p1")];
    expect(gameServeRepeats(odd).map((r) => r.game.gameNumber)).toEqual([4]);
  });

  test("a game the labeller emptied into its neighbours was on the video: the games around it still alternate", () => {
    // Games 1 and 3 on the rows, both served by p1 — but one of game 3's
    // points was seeded in game 2: two games were made one, none is missing.
    const merged = [...game(0, 1, "p1", "p1"), ...game(2, 3, "p1", "p1")].map(
      (point, i) =>
        i === 2
          ? {
              ...point,
              seed: {
                set_number: 1,
                game_number: 2,
                server: "p2" as const,
                serve_side: null,
                winner: null,
                ending: null,
                ended_by: null,
              },
            }
          : point,
    );
    expect(gameServeRepeats(merged).map((r) => r.game.gameNumber)).toEqual([3]);
    // A deleted row's seed says nothing: the game is still missing.
    const deleted = merged.map((point, i) =>
      i === 2 ? { ...point, status: "deleted" as const } : point,
    );
    expect(gameServeRepeats(deleted)).toEqual([]);
  });

  test("one game between two repeats is flagged once", () => {
    const rows = [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p1", "p2"),
      ...game(4, 3, "p1", "p1"),
    ];
    expect(gameServeRepeats(rows).map((r) => r.game.gameNumber)).toEqual([2]);
  });

  test("it is a stop for ] and [, on the game's first point", () => {
    const stops = (checked: number) => {
      const rows = [
        ...game(0, 1, "p1", "p1", { count: 4 }),
        ...game(4, 2, "p1", "p1", { count: 4 }),
      ].map((p, i) => ({
        ...p,
        vendorRallyIds: [],
        checkedAt: i < checked ? "2026-12-24T00:00:00Z" : null,
        dismissed: [],
      }));
      return slotStops(rows as unknown as LabelPoint[], true).map((s) => [
        s.pointId,
        s.label,
      ]);
    };
    const stop = ["p5", "Same server two games in a row"];
    expect(stops(4)).toContainEqual(stop);
    // Not before the labeller has worked on the game it follows from.
    expect(stops(3)).not.toContainEqual(stop);
  });
});

test.describe("the console settles a repeat from the game before", () => {
  const CHECKED = "2026-12-24T00:00:00Z";
  // Kim serves games 2 and 3, and the ripple runs to game 5.
  const rows = (checked: string[] = ["p3", "p4"]) =>
    [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p2", "p2"),
      ...game(4, 3, "p2", "p2"),
      ...game(6, 4, "p1", "p1"),
      ...game(8, 5, "p2", "p2"),
    ].map((p) => ({
      ...p,
      checkedAt: checked.includes(p.id) ? CHECKED : null,
    }));
  const settle = (
    points = rows(),
    picked: string[] = [],
    decided: string[] = ["1·1", "1·2", "1·3", "1·4", "1·5"],
  ) =>
    serveRepeatToSettle(
      gameServeRepeats(points),
      points,
      new Set(decided),
      new Set(picked),
    );
  const run = (repeat: ReturnType<typeof settle>) =>
    repeat?.run.map((one) => [one.game.gameNumber, one.server]);

  test("once that game is checked, every game after it follows", () => {
    expect(run(settle())).toEqual([
      [3, "p1"],
      [4, "p2"],
      [5, "p1"],
    ]);
  });

  test("not before: the analysis's own cut may be the mistake", () => {
    expect(settle(rows([]))).toBeNull();
    expect(settle(rows(["p3"]))).toBeNull();
    expect(askedServeRepeats(gameServeRepeats(rows([])))).toEqual([]);
  });

  test("a start the labeller moved, or a point moved in, counts as worked on", () => {
    const locked = rows([]).map((p) =>
      p.id === "p3" ? { ...p, gameStartLocked: true } : p,
    );
    expect(run(settle(locked))).toHaveLength(3);
    const moved = rows([]).map((p) =>
      p.id === "p4"
        ? ({ ...p, seed: { set_number: 1, game_number: 3 } } as typeof p)
        : p,
    );
    expect(run(settle(moved))).toHaveLength(3);
  });

  test("never from a game its points do not finish: it may be cut in two", () => {
    expect(settle(rows(), [], ["1·1", "1·3"])).toBeNull();
    expect(settle(rows([]), ["1·2"], ["1·1", "1·3"])).toBeNull();
    // It is still asked about.
    expect(askedServeRepeats(gameServeRepeats(rows()))).toHaveLength(1);
  });

  test("a checked game is asked about, never switched", () => {
    const points = rows(["p3", "p4", "p5"]);
    expect(settle(points)).toBeNull();
    expect(askedServeRepeats(gameServeRepeats(points))).toHaveLength(1);
  });

  test("a server the labeller picked is asked about at once, on either game", () => {
    // Nothing checked: the clash waits, until the labeller picks one of them.
    const repeats = gameServeRepeats(rows([]));
    const asked = (picked: string[]) =>
      askedServeRepeats(repeats, new Set(picked)).map((r) => r.pointId);
    expect(asked([])).toEqual([]);
    expect(asked(["1·3"])).toEqual(["p5"]);
    expect(asked(["1·2"])).toEqual(["p5"]);
    expect(asked(["1·5"])).toEqual([]);
  });

  test("a game in the middle given its neighbours' server asks once, and the answer puts it right", () => {
    const points = [
      ...game(0, 1, "p2", "p2"),
      ...game(2, 2, "p2", "p2"),
      ...game(4, 3, "p2", "p2"),
    ].map((p) => ({ ...p, checkedAt: null }));
    const [repeat, ...more] = askedServeRepeats(
      gameServeRepeats(points),
      new Set(["1·2"]),
    );
    expect(more).toEqual([]);
    expect(repeat.run).toEqual([
      { game: { setNumber: 1, gameNumber: 2 }, server: "p1" },
    ]);
  });

  test("a server the labeller picked stands, and the games after it follow", () => {
    expect(settle(rows(), ["1·3"])).toBeNull();
    expect(run(settle(rows(), ["1·5"]))).toEqual([
      [3, "p1"],
      [4, "p2"],
    ]);
    expect(run(settle(rows([]), ["1·2"]))).toHaveLength(3);
  });

  test("moving the game before's boundary makes it a new question", () => {
    const key = (points: ReturnType<typeof rows>) =>
      serveRepeatKey(settle(points)!, points);
    const longer = rows().map((p) =>
      p.id === "p2" ? { ...p, gameNumber: 2, server: "p2" as const } : p,
    );
    expect(key(rows())).toBe(key(rows()));
    expect(
      settle(longer.map((p) => ({ ...p, gameStartLocked: p.id === "p2" }))),
    ).not.toBeNull();
    expect(
      key(longer.map((p) => ({ ...p, gameStartLocked: p.id === "p2" }))),
    ).not.toBe(key(rows()));
  });
});

test.describe("a settled repeat is fixed at setup", () => {
  test("serves with no hitter settle nothing: it stays a slot", () => {
    const rows = [...game(0, 1, "p2", "p1"), ...game(2, 2, "p2", "p2")].map(
      (p, i) => (i < 2 ? { ...p, shots: [] } : p),
    );
    const [repeat] = gameServeRepeats(rows, undefined, { byStrokes: true });
    expect(repeat.autofix).toBe(false);
  });

  test("one serve settles nothing; most of the game must say so", () => {
    // Game 1 stored as Kim's: one point served by Lee, three with no serve.
    const thin = [
      ...game(0, 1, "p2", "p1", { count: 4 }).map((p, i) =>
        i === 0 ? p : { ...p, shots: [] },
      ),
      ...game(4, 2, "p2", "p2"),
    ];
    expect(
      gameServeRepeats(thin, undefined, { byStrokes: true })[0],
    ).toMatchObject({
      game: { gameNumber: 1 },
      autofix: false,
    });
    // The game beside it must back its own server too.
    const unbacked = [
      ...game(0, 1, "p2", "p1"),
      ...game(2, 2, "p2", "p2").map((p) => ({ ...p, shots: [] })),
    ];
    expect(
      gameServeRepeats(unbacked, undefined, { byStrokes: true })[0].autofix,
    ).toBe(false);
  });

  test("the console writes one once, and never over a server set by hand or undone", () => {
    const source = readFileSync(
      "src/components/admin/labels/label-console.tsx",
      "utf8",
    );
    expect(source).toMatch(
      /`\$\{session\.id\}:serve-order`,\s+orderFix \? serveRepeatKey\(orderFix, points\) : null,\s+rowsSettled,/,
    );
    expect(source).toContain("setGameServer: pickGameServer,");
  });
});

test.describe("games read in row order, not by number", () => {
  // A game started by hand takes the session's highest number plus one
  // (game-shift.ts `planGameSplit`), so the numbers run 1, 2, 5, 3, 6, 4 down
  // the rail while the servers alternate.
  test("started games numbered out of order are no repeat", () => {
    const points = [
      ...game(0, 1, "p1", "p1"),
      ...game(2, 2, "p2", "p2"),
      ...game(4, 5, "p1", "p1"),
      ...game(6, 3, "p2", "p2"),
      ...game(8, 6, "p1", "p1"),
      ...game(10, 4, "p2", "p2"),
    ];
    expect(gameServeRepeats(points)).toEqual([]);
  });

  test("a repeat beside a started game is still one, named by its place", () => {
    const points = [
      ...game(0, 1, "p1", "p1"),
      // Started at point 3: number 3, past every other, second on the rail.
      ...game(2, 3, "p2", "p2"),
      ...game(4, 2, "p2", "p1"),
    ];
    const [repeat] = gameServeRepeats(points);
    expect(repeat).toMatchObject({
      game: { setNumber: 1, gameNumber: 2 },
      gameInSet: 3,
      other: { gameInSet: 2 },
      expected: "p1",
    });
  });
});

test.describe("a server picked in the band (pickedServerRun)", () => {
  /** Games `1..count`, alternating from p2, the last nine in set 2. */
  const match = (count = 21) =>
    Array.from({ length: count }, (_, i) => {
      const side: LabelSide = i % 2 === 0 ? "p2" : "p1";
      return game(i * 2, i + 1, side, side, { setNumber: i < 12 ? 1 : 2 });
    }).flat();
  const names = (run: { game: { gameNumber: number }; server: LabelSide }[]) =>
    run.map((one) => `${one.game.gameNumber}:${one.server}`);
  const first = { setNumber: 1, gameNumber: 1 };

  test("every later game follows, on into the next set", () => {
    const points = match();
    const run = pickedServerRun(points, first, "p1");
    expect(run).toHaveLength(21);
    expect(names(run).slice(10, 14)).toEqual([
      "11:p1",
      "12:p2",
      "13:p1",
      "14:p2",
    ]);
    // Written whole, and picked back, the match is as it was.
    const write = (rows: typeof points, side: LabelSide) =>
      pickedServerRun(rows, first, side).reduce((now, one) => {
        const plan = planGameServer(now, one.game, one.server);
        if ("error" in plan) throw new Error(plan.error);
        const byId = new Map(plan.writes.map((w) => [w.id, w.server]));
        return now.map((p) => ({ ...p, server: byId.get(p.id) ?? p.server }));
      }, rows);
    const there = write(points, "p1");
    expect(gameServeRepeats(there)).toEqual([]);
    expect(write(there, "p2").map((p) => p.server)).toEqual(
      points.map((p) => p.server),
    );
  });

  test("it stops where a game is the labeller's, or no longer clashes", () => {
    const checked = match().map((p) =>
      p.gameNumber === 5 ? { ...p, checkedAt: "2026-12-26T00:00:00Z" } : p,
    );
    expect(pickedServerRun(checked, first, "p1")).toHaveLength(4);
    expect(
      pickedServerRun(match(), first, "p1", {
        picked: new Set([gameKey({ setNumber: 1, gameNumber: 7 })]),
      }),
    ).toHaveLength(6);
    // The one game that was wrong: the next already takes its turn.
    expect(
      pickedServerRun(match(), { setNumber: 1, gameNumber: 1 }, "p2"),
    ).toHaveLength(1);
    const tiebreak = match().map((p) =>
      p.gameNumber === 9 ? { ...p, gameType: "tiebreak" as const } : p,
    );
    expect(pickedServerRun(tiebreak, first, "p1")).toHaveLength(8);
  });
});
