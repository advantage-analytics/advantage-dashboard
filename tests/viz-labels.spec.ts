import { expect, test } from "@playwright/test";
import {
  fitPillCount,
  legendItemsFor,
  wallLegendItems,
  withOutcomeNames,
} from "@/components/dashboard/matches/match-detail/shots/viz-labels";

test("fitPillCount returns the full count when every pill fits", () => {
  expect(fitPillCount([30, 60, 70], 30, 6, 200)).toBe(3);
  expect(fitPillCount([30, 60, 70], 30, 6, 172)).toBe(3);
});

test("fitPillCount folds the tail into a +n pill that must also fit", () => {
  // 30 + 6 + 60 = 96 fits, but 96 + 6 + 30 (the "+n") = 132 does not, so
  // only the first pill stays: 30 + 6 + 30 = 66.
  expect(fitPillCount([30, 60, 70], 30, 6, 130)).toBe(1);
  expect(fitPillCount([30, 60, 70], 30, 6, 132)).toBe(2);
});

test("fitPillCount draws only the +n pill when nothing else fits", () => {
  expect(fitPillCount([80, 90], 30, 6, 100)).toBe(0);
});

test("fitPillCount on an empty list stays empty", () => {
  expect(fitPillCount([], 30, 6, 200)).toBe(0);
});

/**
 * G2b — the focused legend is built from the (cut, chart) pair, not
 * hardcoded per call site, so a later chart/cut (G3's "heat"/"rallyPosition")
 * only ever needs a new case here.
 */
test.describe("legendItemsFor", () => {
  test("serve scatter: won, lost, miss, ace(star)", () => {
    const items = legendItemsFor("serve", "scatter");
    expect(items.map((i) => i.label)).toEqual(["Won", "Lost", "Out", "Ace"]);
    const ace = items.find((i) => i.label === "Ace")!;
    expect(ace.glyph).toBe("star");
  });

  test("zones: the shade alone, on every cut that has zones", () => {
    for (const cut of [
      "serve",
      "returnPlacement",
      "returnContact",
      "rallyPosition",
      "rallyPlacement",
    ] as const)
      expect(legendItemsFor(cut, "zones").map((i) => i.glyph)).toEqual([
        "shade",
      ]);
    // Neither draws a zone, so neither explains one.
    expect(legendItemsFor("errors", "zones")).toEqual([]);
    expect(legendItemsFor("approaches", "zones")).toEqual([]);
  });

  test("returnPlacement scatter: won, lost, miss, forehand(circle), backhand(triangle)", () => {
    const items = legendItemsFor("returnPlacement", "scatter");
    expect(items.map((i) => i.label)).toEqual([
      "Won",
      "Lost",
      "Out",
      "Forehand",
      "Backhand",
    ]);
    const forehand = items.find((i) => i.label === "Forehand")!;
    const backhand = items.find((i) => i.label === "Backhand")!;
    expect(forehand.glyph).toBe("circle");
    expect(backhand.glyph).toBe("triangle");
    // Neutral ink outline, not an outcome fill — these encode STROKE, not
    // won/lost/miss.
    expect(forehand.outline).toBe(true);
    expect(backhand.outline).toBe(true);
  });

  test("returnContact scatter: same shape legend as returnPlacement", () => {
    const items = legendItemsFor("returnContact", "scatter");
    expect(items.map((i) => i.label)).toEqual([
      "Won",
      "Lost",
      "Out",
      "Forehand",
      "Backhand",
    ]);
  });

  test("every item has a unique key", () => {
    for (const [cut, chart] of [
      ["serve", "scatter"],
      ["serve", "zones"],
      ["returnPlacement", "scatter"],
      ["returnContact", "scatter"],
    ] as const) {
      const items = legendItemsFor(cut, chart);
      expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    }
  });

  // G3b — heat always reads as the one ramp entry, regardless of cut: the
  // cells' own shade IS the chart, same as zones, so it takes priority over
  // any per-cut dot-shape legend (rallyPosition's Forehand/Backhand included).
  test("chart heat: exactly one ramp entry, on every cut", () => {
    for (const cut of [
      "serve",
      "returnPlacement",
      "returnContact",
      "rallyPosition",
    ] as const) {
      const items = legendItemsFor(cut, "heat");
      expect(items).toHaveLength(1);
      expect(items[0].glyph).toBe("ramp");
    }
  });

  test("rallyPosition scatter: won, lost, forehand(circle), backhand(triangle) — no miss", () => {
    const items = legendItemsFor("rallyPosition", "scatter");
    expect(items.map((i) => i.label)).toEqual([
      "Won",
      "Lost",
      "Forehand",
      "Backhand",
    ]);
  });

  test("approaches scatter: won, lost, forehand(circle), backhand(triangle) — no miss", () => {
    const items = legendItemsFor("approaches", "scatter");
    expect(items.map((i) => i.label)).toEqual([
      "Won",
      "Lost",
      "Forehand",
      "Backhand",
    ]);
    expect(items.find((i) => i.label === "Backhand")!.glyph).toBe("triangle");
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
});

test.describe("the outcome legend names who won the point", () => {
  const labels = { you: "Shi", opponent: "JR" };
  const words = (items: { key: string; label: string }[]) =>
    items
      .filter((i) => ["won", "lost", "miss"].includes(i.key))
      .map((i) => i.label);

  test("on the opponent's chart, green is their win and red is yours", () => {
    expect(
      words(
        withOutcomeNames(
          legendItemsFor("serve", "scatter"),
          "opponent",
          labels,
        ),
      ),
    ).toEqual(["JR won", "Shi won", "Out"]);
  });

  test("on your own chart, green is yours", () => {
    expect(
      words(
        withOutcomeNames(legendItemsFor("serve", "scatter"), "you", labels),
      ),
    ).toEqual(["Shi won", "JR won", "Out"]);
  });

  test("the wall's legend follows its player chip; with no chip it is unchanged", () => {
    expect(words(wallLegendItems("opponent", labels))).toEqual([
      "JR won",
      "Shi won",
      "Out",
    ]);
    expect(words(wallLegendItems())).toEqual(["Won", "Lost", "Out"]);
  });
});
