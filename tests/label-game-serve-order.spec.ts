import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { slotStops } from "@/lib/services/labels/flag-nav";
import {
  applyGameWrites,
  planGameServer,
  type GameServerPoint,
} from "@/lib/services/labels/game-operations";
import {
  gameServeRepeatBeforePoints,
  gameServeRepeatReason,
  gameServeRepeats,
} from "@/lib/services/labels/game-serve-order";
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
    const rows = [
      ...game(0, 1, "p1", "p1", { count: 4 }),
      ...game(4, 2, "p1", "p1", { count: 4 }),
    ].map((p) => ({
      ...p,
      vendorRallyIds: [],
      checkedAt: null,
      dismissed: [],
    }));
    expect(
      slotStops(rows as unknown as LabelPoint[], true).map((s) => [
        s.pointId,
        s.label,
      ]),
    ).toContainEqual(["p5", "Same server two games in a row"]);
  });
});

test.describe("a settled repeat is fixed at setup, never by the console", () => {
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

  test("the console never writes it: a server set by hand or undone stands", () => {
    const source = readFileSync(
      "src/components/admin/labels/label-console.tsx",
      "utf8",
    );
    expect(source).not.toContain("gameServeRepeats");
    expect(source).not.toContain("serverSetGames");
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
