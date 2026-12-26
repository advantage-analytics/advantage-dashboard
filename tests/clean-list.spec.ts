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
  landingForCall,
  serveSideByOrder,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-direction";
import { checkLabel } from "@/components/dashboard/matches/match-detail/film/check-bar";
import { SAVED_WORDS } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";
import {
  answersOf,
  askedWords,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-question";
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
function rally(
  backhand: Partial<MatchShot> = {},
  serve: Partial<MatchShot> = {},
) {
  const first: MatchShot = {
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
  const base: MatchShot = { ...first, ...serve };
  return pt({
    id: "a",
    videoTime: 1,
    resultType: "Backhand Winner",
    wonByPlayer1: false,
    shots: [
      base,
      {
        ...first,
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

test.describe("Check match: a direction, picked", () => {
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

  test.describe("a landing nobody measured follows the call", () => {
    // A serve the cleaner added: a server at the near end, no positions.
    const serveRows = (
      result: string | null,
      more: Partial<MatchShot> = {},
    ) => {
      const [point] = toLabelPoints([
        rally(
          {},
          {
            contactX: null,
            contactY: null,
            landingX: null,
            landingY: null,
            result,
            ...more,
          },
        ),
      ]);
      // As `addShotRows` leaves one: no seed, status added.
      const shots = point.shots.map((s) =>
        s.id === "s1" ? { ...s, status: "added" as const, seed: null } : s,
      );
      return [{ ...point, shots }];
    };
    const served = (
      rows: LabelPoint[],
      direction: string,
      side: "deuce" | "ad",
    ) => {
      const shot = shotOf(rows, "s1");
      const patch = directionPatch(shot, direction, NO_HANDS, {
        pointShots: rows[0].shots,
        serveSide: side,
      })!;
      return applyLabelShotPatch(shot, patch);
    };

    test("a serve is hit from the side the score says", () => {
      // The returner hit from the far end, so the server is at the near one.
      const deuce = served(serveRows("In"), "T", "deuce");
      expect(deuce.contactY).toBe(0);
      expect(deuce.contactX!).toBeGreaterThan(0);
      const ad = served(serveRows("In"), "T", "ad");
      expect(ad.contactX!).toBeLessThan(0);
      // Into the box diagonal to it.
      expect(Math.sign(deuce.landingX!)).toBe(-1);
      expect(Math.sign(ad.landingX!)).toBe(1);
    });

    test("in lands in the box, where the direction says", () => {
      for (const [direction, lo, hi] of [
        ["T", 0, 1.37],
        ["Body", 1.37, 2.74],
        ["Wide", 2.74, 4.115],
      ] as const) {
        const shot = served(serveRows("In"), direction, "deuce");
        expect(placementLabel(shot, NO_HANDS)).toBe(direction);
        expect(Math.abs(shot.landingX!)).toBeGreaterThanOrEqual(lo);
        expect(Math.abs(shot.landingX!)).toBeLessThanOrEqual(hi);
        // Past the net, short of the service line.
        expect(shot.landingY!).toBeGreaterThan(11.885);
        expect(shot.landingY!).toBeLessThan(11.885 + 6.4);
        expect(shot.result).toBe("in");
      }
    });

    test("out lands long, or wide for a wide one; net lands short of the net", () => {
      const long = served(serveRows("Out"), "T", "deuce");
      expect(long.landingY!).toBeGreaterThan(11.885 + 6.4);
      expect(long.result).toBe("out");
      const wide = served(serveRows("Out"), "Wide", "deuce");
      expect(Math.abs(wide.landingX!)).toBeGreaterThan(4.115);
      expect(wide.landingY!).toBeLessThan(11.885 + 6.4);
      expect(wide.result).toBe("out");
      const net = served(serveRows("Net"), "Body", "deuce");
      expect(net.landingY!).toBeLessThan(11.885);
      expect(net.result).toBe("net");
    });

    test("calling it something else moves it there, in the same direction", () => {
      const rows = serveRows("In");
      const placed = served(rows, "T", "deuce");
      const out = applyLabelShotPatch(placed, {
        result: "out",
        result_called: true,
      });
      const moved = applyLabelShotPatch(out, landingForCall(out, NO_HANDS)!);
      expect(placementLabel(moved, NO_HANDS)).toBe("T");
      expect(moved.landingY!).toBeGreaterThan(11.885 + 6.4);
      // A landing the analysis measured stays where it was seen to land.
      const measured = shotOf(toLabelPoints([rally()]), "s2");
      expect(
        landingForCall({ ...measured, result: "out" }, NO_HANDS),
      ).toBeNull();
    });

    test("a rally ball called out goes past the baseline", () => {
      const [point] = toLabelPoints([
        rally({
          contactX: null,
          contactY: null,
          landingX: null,
          landingY: null,
          result: "Out",
        }),
      ]);
      const shots = point.shots.map((s) =>
        s.id === "s2" ? { ...s, status: "added" as const, seed: null } : s,
      );
      const shot = shots.find((s) => s.id === "s2")!;
      const moved = applyLabelShotPatch(
        shot,
        directionPatch(shot, "Crosscourt", NO_HANDS, { pointShots: shots })!,
      );
      // Hit from the far end, so out is past the near baseline.
      expect(moved.landingY!).toBeLessThan(0);
      expect(moved.result).toBe("out");
    });

    test("the side is counted in the game, skipping what was no point", () => {
      const row = (id: string, ending: string | null = "winner") =>
        ({
          id,
          setNumber: 1,
          gameNumber: 3,
          status: "unchanged",
          ending,
        }) as Parameters<typeof serveSideByOrder>[0][number];
      const rows = [row("a"), row("b", "let_replayed"), row("c"), row("d")];
      expect(serveSideByOrder(rows, "a")).toBe("deuce");
      expect(serveSideByOrder(rows, "c")).toBe("ad");
      expect(serveSideByOrder(rows, "d")).toBe("deuce");
      expect(serveSideByOrder(rows, "zz")).toBeNull();
    });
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

test.describe("Check match: a missed return", () => {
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

test.describe("Check match: points to check", () => {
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

test.describe("Check match: in the room", () => {
  const room = readFileSync(`${FILM}/film-fullscreen.tsx`, "utf8");
  const rail = readFileSync(`${FILM}/clean/clean-rail.tsx`, "utf8");

  test("the bar is drawn for whoever may check, and while cleaning, saving or undoing", () => {
    expect(room).toContain("(cleaning ||");
    // The guide is there for whoever may check: all checked, the bar stays.
    expect(room).toContain("guide ||");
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
  const names = { p1: "Lee", p2: "Kim" };
  const answers = (label: string, ...actions: string[]) =>
    answersOf({
      code: "second_serve_as_first",
      label,
      detail: "",
      actions: actions.map((a) => ({ label: a, run: () => {} })),
    } as Parameters<typeof answersOf>[0]).map((a) => [a.words, a.letter]);

  test("asked in one short line, the evidence left to the hover", () => {
    for (const [was, now] of [
      ["Second serve? The first was out", "Second serve?"],
      ["Was the last ball out?", "Last ball out?"],
      ["Serve after a serve in play", "New point at this serve?"],
      ["Remove the 4 shots after this?", "Remove the next 4 shots?"],
      ["Did Lee miss this?", "Kim’s point?"],
      ["Service winner by Lee?", "Service winner by Lee?"],
    ]) {
      expect(askedWords(was, names)).toBe(now);
    }
  });

  test("answered yes, and with what it does where the point ends", () => {
    expect(answers("Second serve?", "Make it a second serve")).toEqual([
      ["Yes", "Y"],
    ]);
    expect(answers("Was this shot out?", "End point here")).toEqual([
      ["Yes, end point", "Y"],
    ]);
  });

  test("only In has a key: O and N are Overhead and No", () => {
    const three = answers("Was Lee’s last shot in?", "It was in", "Out", "Net");
    expect(three).toEqual([
      ["In", "Y"],
      ["Out", undefined],
      ["Net", undefined],
    ]);
  });
});

test("a score never breaks at its hyphen: the line beside it gives way", () => {
  const tones = readFileSync(`${FILM}/point-list-tone.ts`, "utf8");
  const scores = tones.match(/^    score: `.*$/gm) ?? [];
  expect(scores).toHaveLength(2);
  for (const score of scores) {
    expect(score).toContain("shrink-0");
    expect(score).toContain("whitespace-nowrap");
  }
});

test("opening a point keeps its row in place unless its shots would not fit", () => {
  const box = { top: 100, bottom: 800 };
  expect(switchRest({ top: 300, height: 52 }, 136, box)).toBe(300);
  expect(switchRest({ top: 700, height: 52 }, 136, box)).toBe(612);
  expect(switchRest({ top: 700, height: 52 }, 900, box)).toBe(100);
});

test.describe("the bar after a save (option B)", () => {
  test("a save says the report has it, in words that fit beside Undo", () => {
    expect(SAVED_WORDS).toBe("Report updated");
  });

  test("the button never reads as the last step while something is left", () => {
    const bar = readFileSync(
      "src/components/dashboard/matches/match-detail/film/clean/clean-bar.tsx",
      "utf8",
    );
    expect(bar).toContain('"Save progress"');
    expect(bar).toContain('"Finish checking"');
    expect(
      checkLabel({ allChecked: false, started: true, pointOpen: true }),
    ).toBe("Keep checking");
    expect(bar).not.toContain("Update stats");
  });
});

test.describe("a game header while cleaning", () => {
  const list = readFileSync(
    "src/components/dashboard/matches/match-detail/film/point-list.tsx",
    "utf8",
  );
  const clean = readFileSync(
    "src/components/dashboard/matches/match-detail/film/clean/clean-point-list.tsx",
    "utf8",
  );

  test("the score and server are drawn whether or not the game has a question", () => {
    expect(list).toContain("{cleaning && tools.bandEnd(group.points[0].id)}");
    // The question once took their place: `bandEnd(...) || <score and server>`.
    expect(list).not.toMatch(/tools\.bandEnd\([^)]*\)\)\s*\|\|/);
    expect(list).toContain("{group.serverName} serves");
  });

  test("the question's answers sit above the faded score, which would take their clicks", () => {
    const question = clean.slice(clean.indexOf('data-game-question=""'));
    expect(question.match(/className="([^"]*)"/)?.[1]).toContain("z-[1]");
  });

  test("pressing the flag or the question only ever looks: a move is a labelled link", () => {
    const ask = clean.slice(
      clean.indexOf("const ask = ("),
      clean.indexOf("const right = ("),
    );
    // Both presses are `look`, which may be nothing; neither is an answer.
    expect(ask.match(/onClick=\{look \?\? undefined\}/g)).toHaveLength(2);
    expect(ask).not.toContain("actions[0]");
    // Every answer is drawn with its own words.
    expect(ask).toContain("{actions.map((a) => (");
    // A question whose only answer moves a point has no look at all.
    expect(clean).toContain(
      "recheck ? () => onSelectPoint(recheck.pointId) : null",
    );
  });

  test("the question waits for the pointer, and cannot draw over the game's name", () => {
    const question = clean.slice(clean.indexOf('data-game-question=""'));
    // Out of sight and out of the tab order at rest; a crossfade brings it.
    expect(question).toContain("invisible");
    expect(question).toContain("group-hover/band:visible");
    expect(question).toContain("group-focus-within/band:visible");
    expect(question).toContain("motion-reduce:transition-[opacity,visibility]");
    // A finger cannot hover: there it is simply shown, answers and all.
    expect(question).toContain("touch:visible");
    expect(question).toContain("touch:opacity-100");
    // Bounded on the left, and its words cut before its answers are.
    expect(question).toContain("left-[184px]");
    expect(question).toContain("truncate");
  });
});

test.describe("the point menu while cleaning", () => {
  const clean = readFileSync(
    "src/components/dashboard/matches/match-detail/film/clean/clean-point-list.tsx",
    "utf8",
  );
  const menu = clean.slice(
    clean.indexOf("function PointMenuItems("),
    clean.indexOf("function GameMenu("),
  );

  test("a row is its words: no second line under any of them", () => {
    expect(menu).not.toContain("description={");
    expect(menu).not.toContain("m.description)");
  });

  const game = clean.slice(
    clean.indexOf("function GameMenuItems("),
    clean.indexOf("const UnseenGameEnd"),
  );

  test("what is done to a whole game is in the menu on the game's name", () => {
    expect(game).toContain("Can’t see this game");
    expect(game).toContain("won this game");
    expect(menu).not.toContain("this game");
    expect(menu).toContain("Can’t see this point");
    expect(menu).toContain("won this point");
  });

  test("an action with a direction is one row with an arrow each way", () => {
    for (const label of ["Add a point", "Combine with point"]) {
      expect(menu).toMatch(new RegExp(`pair\\(\\s*"${label}"`));
    }
    // The two game rows the pair stands for are not drawn a second time.
    expect(menu).toContain(".filter((m) => m.combines === undefined)");
    expect(game).toMatch(/<MenuPairRow[^>]*label="Combine with game"/);
    // Its two ways are found by direction, never by a label's words.
    expect(menu).not.toMatch(/added\("Add a point/);
    expect(menu).not.toContain("m.label === COMBINE_GAME");
  });

  test("a move that changes whose point it is carries its tag, in amber", () => {
    expect(menu).toContain("item(m.label, CornerDownRight, m.run, m.tag)");
    expect(menu).toContain("data-menu-tag");
    // In the row's text slot, which takes the width it needs. The glyph
    // slot is 12px wide, and a tag drawn there ran out past the menu's edge.
    expect(menu).toMatch(/meta=\{\s*tag \?/);
    expect(menu).not.toMatch(/trailing=\{\s*tag \?/);
    expect(game).toContain("warns: move.tag !== undefined");
  });
});

test("a let is greyed like the non-point it is, its shot in use is not", () => {
  const list = readFileSync(`${FILM}/point-list.tsx`, "utf8");
  const clean = readFileSync(`${FILM}/clean/clean-point-list.tsx`, "utf8");
  // Only while checking: the watched list draws a let as its own quiet row.
  // One saved before the save flagged its lets has only the word.
  expect(list).toMatch(
    /replayed=\{\s*cleaning &&\s*\(point\.letReplayed === true \|\|[^}]*point\.resultType === "Let"\)/,
  );
  // The tick and the menu that count it again keep their ink.
  expect(list).toMatch(
    /replayed &&\s*"[^"]*not\(\[data-cleaning-slot\]\)\]:opacity-50"/,
  );
  expect(clean).toMatch(
    /isNonPointEnding\(point\.ending\) &&\s*!picked &&\s*!lit &&/,
  );
});
