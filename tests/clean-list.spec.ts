import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  NO_HANDS,
  placementLabel,
} from "@/components/admin/labels/label-format";
import {
  assumedHit,
  directionOptions,
  directionPatch,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-direction";
import { asQuestion } from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { switchRest } from "@/components/dashboard/matches/match-detail/film/use-point-switch";
import {
  cleanFlagStops,
  pointsToCheck,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import {
  toLabelPoints,
  toMatchPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import type { MatchShot } from "@/lib/data/match-points-server";
import { applyLabelShotPatch } from "@/lib/services/labels/edit";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

const FILM = "src/components/dashboard/matches/match-detail/film";

/** A rally of one serve and one backhand, hit from the far end. */
function rally(backhand: Partial<MatchShot> = {}) {
  const base: MatchShot = {
    id: "s1",
    shotNumber: 1,
    isPlayer1: true,
    shotType: "First Serve",
    spinType: "Flat",
    zone: "Wide",
    result: "In",
    videoTime: 1,
    bounceVideoTime: null,
    contactX: 0.7,
    contactY: 0,
    landingX: -3.5,
    landingY: 16.6,
  };
  return pt({
    id: "a",
    videoTime: 1,
    resultType: "Backhand Winner",
    wonByPlayer1: false,
    shots: [
      base,
      {
        ...base,
        id: "s2",
        shotNumber: 2,
        isPlayer1: false,
        shotType: "Backhand",
        zone: "Down the Line",
        videoTime: 2,
        contactX: 2.5,
        contactY: 24,
        landingX: 2.6,
        landingY: 3,
        ...backhand,
      },
    ],
  });
}
const shotOf = (points: LabelPoint[], id: string) =>
  points[0].shots.find((s) => s.id === id)!;

test.describe("Clean match: a direction, picked", () => {
  const shot = shotOf(toLabelPoints([rally()]), "s2");

  test("offers the ways this ball could have gone, and no others", () => {
    expect([...directionOptions(shot, NO_HANDS)].sort()).toEqual([
      "Crosscourt",
      "Down the Line",
      "Middle",
    ]);
    const serve = shotOf(toLabelPoints([rally()]), "s1");
    expect([...directionOptions(serve, NO_HANDS)].sort()).toEqual([
      "Body",
      "T",
      "Wide",
    ]);
  });

  test("moves the landing so the shot reads as it, at its depth and call", () => {
    for (const direction of ["Crosscourt", "Middle"]) {
      const patch = directionPatch(shot, direction, NO_HANDS);
      const moved = applyLabelShotPatch(shot, patch!);
      expect(placementLabel(moved, NO_HANDS)).toBe(direction);
      expect(moved.landingY).toBe(shot.landingY);
      expect(moved.result).toBe("in");
      expect(Math.abs(moved.landingX!)).toBeLessThanOrEqual(4.12);
    }
  });

  test("a ball that went out stays out", () => {
    const out = shotOf(
      toLabelPoints([rally({ landingY: -1, result: "Out" })]),
      "s2",
    );
    const moved = applyLabelShotPatch(
      out,
      directionPatch(out, "Crosscourt", NO_HANDS)!,
    );
    expect(moved.result).toBe("out");
  });

  test("a ball called wide still offers Middle, and stays out when picked", () => {
    const wide = shotOf(
      toLabelPoints([rally({ landingX: 5.2, result: "Out" })]),
      "s2",
    );
    expect(directionOptions(wide, NO_HANDS)).toContain("Middle");
    const moved = applyLabelShotPatch(
      wide,
      directionPatch(wide, "Middle", NO_HANDS)!,
    );
    expect(placementLabel(moved, NO_HANDS)).toBe("Middle");
    expect(moved.result).toBe("out");
  });

  test("the one it already is writes nothing", () => {
    expect(directionPatch(shot, "Down the Line", NO_HANDS)).toBeNull();
  });

  test("a shot with nowhere it was hit still takes a direction", () => {
    // s2 as the cleaner added it: a hitter and a stroke, no positions.
    const rows = toLabelPoints([
      rally({ contactX: null, contactY: null, landingX: null, landingY: null }),
    ]);
    const added = shotOf(rows, "s2");
    // Nothing to read the hit off: no directions, as before.
    expect(directionOptions(added, NO_HANDS)).toEqual([]);
    const guess = { pointShots: rows[0].shots };
    // The serve landed at (-3.5, 16.6): the return was met a little behind it.
    expect(assumedHit(added, guess)).toEqual({
      x: -3.5,
      y: 18.6,
      assumed: true,
    });
    expect([...directionOptions(added, NO_HANDS, guess)].sort()).toEqual([
      "Crosscourt",
      "Down the Line",
      "Middle",
    ]);
    const patch = directionPatch(added, "Crosscourt", NO_HANDS, guess)!;
    // The pick writes the hit it worked out along with the landing.
    expect(patch).toMatchObject({ contact_x: -3.5, contact_y: 18.6 });
    const moved = applyLabelShotPatch(added, patch);
    expect(placementLabel(moved, NO_HANDS)).toBe("Crosscourt");
    // Across the net from where it was hit.
    expect(moved.landingY!).toBeLessThan(11.885);
  });

  test("the ball's own track says where it was met, before its bounce does", () => {
    const rows = toLabelPoints([
      rally({ contactX: null, contactY: null, landingX: null, landingY: null }),
    ]);
    const hit = assumedHit(shotOf(rows, "s2"), {
      pointShots: rows[0].shots,
      ballEnds: new Map([["s1", { x: -4.1, y: 21.3 }]]),
    });
    expect(hit).toEqual({ x: -4.1, y: 21.3, assumed: true });
  });

  test("a hit outside the fence is worked out again; one inside is kept", () => {
    const wild = toLabelPoints([rally({ contactX: 40, contactY: 90 })]);
    expect(
      assumedHit(shotOf(wild, "s2"), { pointShots: wild[0].shots }),
    ).toMatchObject({ assumed: true, x: -3.5 });
    // Two metres behind the baseline is simply where people stand.
    const deep = toLabelPoints([rally({ contactX: 2.5, contactY: 26 })]);
    expect(
      assumedHit(shotOf(deep, "s2"), { pointShots: deep[0].shots }),
    ).toEqual({ x: 2.5, y: 26, assumed: false });
  });

  test("a second serve with no hit is served from where the first was", () => {
    const [point] = toLabelPoints([
      rally({
        shotType: "Second Serve",
        isPlayer1: true,
        contactX: null,
        contactY: null,
      }),
    ]);
    expect(
      assumedHit(shotOf([point], "s2"), { pointShots: point.shots }),
    ).toEqual({ x: 0.7, y: 0, assumed: true });
  });

  test("the film reads the new direction too", () => {
    const source = [rally()];
    const seeded = toLabelPoints(source);
    const rows = seeded.map((p) => ({
      ...p,
      shots: p.shots.map((s) =>
        s.id === "s2"
          ? applyLabelShotPatch(s, directionPatch(s, "Crosscourt", NO_HANDS)!)
          : s,
      ),
    }));
    const [back] = toMatchPoints(rows, seeded, source);
    expect(back.shots?.find((s) => s.id === "s2")?.zone).toBe("Crosscourt");
    expect(back.shots?.find((s) => s.id === "s1")?.zone).toBe("Wide");
  });
});

test.describe("Clean match: a missed return", () => {
  const ended = (over: Parameters<typeof rally>[0], result: string) =>
    toLabelPoints([
      { ...rally(over), resultType: result, wonByPlayer1: true },
    ])[0].ending;

  test("out or in the net, it is the server's service winner", () => {
    expect(ended({ result: "Out" }, "Backhand Unforced Error")).toBe(
      "service_winner",
    );
    expect(ended({ result: "Net" }, "Backhand Unforced Error")).toBe(
      "service_winner",
    );
  });

  test("a return that landed, or a longer rally, keeps what was stored", () => {
    expect(ended({ result: "In" }, "Backhand Winner")).toBe("winner");
    const base = rally();
    const third = { ...base.shots![0], id: "s3", shotNumber: 3 };
    const long = {
      ...base,
      resultType: "Forehand Unforced Error",
      shots: [
        ...base.shots!,
        { ...third, shotType: "Forehand", result: "Out", videoTime: 3 },
      ],
    };
    expect(toLabelPoints([long])[0].ending).toBe("error");
  });
});

test.describe("Clean match: points to check", () => {
  // Game 1 stops at 30-0: the checks ask about it on its last point.
  const rows = toLabelPoints(
    ["a", "b", "c"].map((id, i) =>
      pt({
        id,
        videoTime: i * 10 + 1,
        gameNumber: i < 2 ? 1 : 2,
        serverIsPlayer1: i < 2,
        wonByPlayer1: true,
        resultType: "Ace",
        shots: rally()
          .shots!.slice(0, 1)
          .map((s) => ({ ...s, id: `${id}1` })),
      }),
    ),
  ).map((p) => ({
    ...p,
    shots: p.shots.map((x) => ({ ...x, stroke: "forehand" as const })),
  }));
  const stopsOf = (points: LabelPoint[]) =>
    cleanFlagStops(
      {
        rows: points,
        scores: labelScores(points, false),
        marks: { points: {}, shots: {} } as unknown as LabelMarks,
        adScoring: false,
        startScore: null,
        // A last ball the vendor called out: "Was the last ball out?"
        calls: Object.fromEntries(
          points.flatMap((p) => p.shots.map((x) => [x.id, "out" as const])),
        ),
      },
      { player1: [6], player2: [4] },
      { p1: "Lee", p2: "Kim" },
    );

  test("counts points, not questions", () => {
    const stops = stopsOf(rows);
    expect(stops.length).toBeGreaterThan(0);
    expect(pointsToCheck(stops)).toBe(
      new Set(stops.map((s) => s.pointId)).size,
    );
    expect(pointsToCheck([...stops, ...stops])).toBe(pointsToCheck(stops));
  });

  test("a ticked point is answered; untick it and it is asked again", () => {
    const ticked = rows.map((p) => ({ ...p, checkedAt: "2026-12-16" }));
    expect(stopsOf(ticked)).toEqual([]);
    expect(stopsOf(rows).length).toBeGreaterThan(0);
  });
});

test.describe("Clean match: in the room", () => {
  const room = readFileSync(`${FILM}/film-fullscreen.tsx`, "utf8");
  const rail = readFileSync(`${FILM}/clean/clean-rail.tsx`, "utf8");

  test("the bar is drawn while there is something to check, say or undo, or cleaning", () => {
    expect(room).toContain("(cleaning ||");
    expect(room).toContain("guide?.words ||");
    // A save just landed, an undo is running, or one of them was refused.
    expect(room).toContain("p.clean?.justSaved ||");
    expect(room).toContain("p.clean?.saveError)");
    expect(room).toContain("onCleanMatch={p.clean && !cleaning");
  });

  test("the keys still run from a control focused in the list", () => {
    // The room is itself a dialog: a menu hands focus back inside it.
    expect(rail).toContain('!owner.querySelector("[data-clean-bar=cleaning]")');
  });
});

test.describe("the checks' questions", () => {
  const run = () => {};
  const hint = (code: string, label: string, ...actions: string[]) =>
    asQuestion({
      code,
      label,
      detail: "",
      actions: actions.map((a) => ({ label: a, run })),
    } as Parameters<typeof asQuestion>[0]);

  test("a yes-or-no question is answered in kind", () => {
    const ended = hint(
      "second_serve_as_first",
      "Second serve? The first was out",
      "Make it a second serve",
    );
    expect(ended.label).toBe("Second serve?");
    expect(ended.actions.map((a) => a.label)).toEqual(["Yes, second serve"]);
    expect(ended.asks).toBe(true);
  });

  test("a statement keeps its own words", () => {
    const two = hint(
      "serve_after_serve_in",
      "Serve after a serve in play",
      "Split here",
    );
    expect(two.actions[0].label).toBe("Split here");
    expect(two.asks).toBe(false);
  });
});

test("opening a point keeps its row in place unless its shots would not fit", () => {
  const box = { top: 100, bottom: 800 };
  expect(switchRest({ top: 300, height: 52 }, 136, box)).toBe(300);
  expect(switchRest({ top: 700, height: 52 }, 136, box)).toBe(612);
  expect(switchRest({ top: 700, height: 52 }, 900, box)).toBe(100);
});
