import { expect, test } from "@playwright/test";

import { STROKE_OPTIONS } from "@/components/admin/labels/label-format";
import {
  finishesVolleyAnswer,
  strokeKeyChange,
} from "@/components/admin/labels/stroke-keys";
import {
  missingChoice,
  serveIsDue,
  spinChoices,
  strokeChoices,
} from "@/components/admin/labels/shot-choices";
import { windowsKeys, windowsKeyWords } from "@/components/ui/key-names";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";

/**
 * What the selected stroke's strip and its two menus offer (shot-choices.ts),
 * and the Windows names for the Mac symbols the console is written in.
 */

const shot = (over: Partial<LabelShot> = {}) =>
  ({
    id: "a",
    stroke: "forehand",
    spin: null,
    result: "in",
    unclear: [],
    status: "seeded",
    ...over,
  }) as unknown as LabelShot;

const keysOf = (choices: { value: string; shortcut?: string }[]) =>
  Object.fromEntries(choices.map((c) => [c.value, c.shortcut]));

test.describe("the menus' keys", () => {
  test("the Stroke menu: a key only where it makes exactly that stroke", () => {
    expect(keysOf(strokeChoices(shot({ stroke: null })))).toEqual({
      first_serve: "S",
      second_serve: undefined,
      forehand: "F",
      backhand: "B",
      forehand_volley: "V",
      backhand_volley: undefined,
      overhead: "O",
    });
    // V keeps the side, and S counts the serves before it.
    const backhand = keysOf(strokeChoices(shot({ stroke: "backhand" }), true));
    expect(backhand.backhand_volley).toBe("V");
    expect(backhand.forehand_volley).toBeUndefined();
    expect(backhand.second_serve).toBe("S");
  });

  test("a volley prints its side then V, and those two keys make it", () => {
    for (const from of [null, ...STROKE_OPTIONS.map(({ value }) => value)]) {
      const volleys = strokeChoices(shot({ stroke: from })).filter(
        ({ keys }) => keys,
      );
      expect(volleys.map(({ value, keys }) => [value, keys])).toEqual([
        ["forehand_volley", "FV"],
        ["backhand_volley", "BV"],
      ]);
      for (const { value, keys } of volleys) {
        let stroke = from;
        for (const key of keys!) {
          const change = strokeKeyChange(key, shot({ stroke }));
          if (change && "stroke" in change) stroke = change.stroke;
        }
        expect(stroke, `${keys} from ${from}`).toBe(value);
      }
    }
  });

  test("the V right after a “Volley?” answer finishes it, and only that V", () => {
    expect(finishesVolleyAnswer("v", 1000, 1200)).toBe(true);
    expect(finishesVolleyAnswer("V", 1000, 1200)).toBe(true);
    // Later, with no such answer before it, or another key: its own work.
    expect(finishesVolleyAnswer("v", 1000, 2600)).toBe(false);
    expect(finishesVolleyAnswer("v", null, 1200)).toBe(false);
    expect(finishesVolleyAnswer("1", 1000, 1200)).toBe(false);
  });

  test("the Spin menu: 1 up, in the menu's order", () => {
    expect(spinChoices("forehand").map((c) => c.shortcut)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(spinChoices("first_serve").map((c) => c.label)).toEqual([
      "Flat",
      "Slice",
      "Kick",
    ]);
  });
});

test.describe("the strip", () => {
  test("the stroke first, then the spin, then nothing", () => {
    expect(missingChoice(shot({ stroke: null }))?.field).toBe("stroke");
    expect(missingChoice(shot())?.field).toBe("spin");
    expect(missingChoice(shot({ spin: "topspin" }))).toBeNull();
  });

  test("no spin asked on a let, or where it is marked unclear", () => {
    expect(
      missingChoice(shot({ stroke: "first_serve", result: "let" })),
    ).toBeNull();
    expect(missingChoice(shot({ unclear: ["spin"] }))).toBeNull();
  });

  test("a serve's impossible backspin counts as missing", () => {
    expect(
      missingChoice(
        shot({ stroke: "first_serve", spin: "backspin" }),
      )?.choices.map((c) => c.short),
    ).toEqual(["Flat", "Slice", "Kick"]);
  });

  test("both volleys, each by its side; serves only where one is due", () => {
    const added = shot({ stroke: null });
    expect(missingChoice(added)?.choices.map((c) => c.short)).toEqual([
      "Forehand",
      "Backhand",
      "FH volley",
      "BH volley",
      "Overhead",
    ]);
    expect(
      missingChoice(added, { serveDue: true })?.choices.map((c) => c.value),
    ).toEqual(["first_serve", "second_serve"]);
  });

  test("a serve is due until one goes in", () => {
    const point = (...shots: LabelShot[]) =>
      ({ shots }) as unknown as LabelPoint;
    const at = (id: string, sec: number, over: Partial<LabelShot>) =>
      shot({ id, tSec: sec, ...over } as Partial<LabelShot>);
    const fault = at("f", 1, { stroke: "first_serve", result: "net" });
    const serve = at("s", 1, { stroke: "first_serve", result: "in" });
    const added = at("x", 2, { stroke: null, result: null });
    expect(serveIsDue(point(added), "x", false)).toBe(true);
    expect(serveIsDue(point(fault, added), "x", false)).toBe(true);
    expect(serveIsDue(point(serve, added), "x", false)).toBe(false);
  });
});

test.describe("Windows key names", () => {
  test("words for the symbols, Ctrl first", () => {
    expect(windowsKeys(["⌘", "↵"])).toEqual(["Ctrl", "Enter"]);
    expect(windowsKeys(["⇧", "⌘", "Z"])).toEqual(["Ctrl", "Shift", "Z"]);
    expect(windowsKeys(["⌫"])).toEqual(["Backspace"]);
    expect(windowsKeys(["↑", "F"])).toEqual(["↑", "F"]);
  });

  test("in a sentence too", () => {
    expect(windowsKeyWords("⇧Y gives the other answer")).toBe(
      "Shift Y gives the other answer",
    );
  });
});
