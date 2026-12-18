import { expect, test } from "@playwright/test";

import { ASK_MEASURES } from "@/lib/services/ask/measures";
import { askShortLabel } from "@/lib/services/ask/short-label";

/**
 * The short form an Ask visual prints for a measure's label. Display only:
 * the label stays canonical in the answer. Pure and offline.
 */

test.describe("askShortLabel", () => {
  test("prints the profile's shorthand for the long measures", () => {
    expect(askShortLabel("First-serve points won")).toBe("1st serve won");
    expect(askShortLabel("Second-serve return points won")).toBe(
      "2nd return won",
    );
    expect(askShortLabel("First serves in")).toBe("1st serve in");
    expect(askShortLabel("Break points saved")).toBe("BP saved");
    expect(askShortLabel("Forehand winners")).toBe("FH winners");
  });

  test("keeps a qualifier after the comma", () => {
    expect(askShortLabel("First serves in, opponent")).toBe(
      "1st serve in, opponent",
    );
  });

  test("ignores case, and leaves every other label as sent", () => {
    expect(askShortLabel("first-serve points won")).toBe("1st serve won");
    expect(askShortLabel("Double faults")).toBe("Double faults");
    expect(askShortLabel("Rudy Quan")).toBe("Rudy Quan");
    expect(askShortLabel("Sep 28")).toBe("Sep 28");
  });

  test("no measure's label grows, and at least the long ones shrink", () => {
    const labels = Object.values(ASK_MEASURES).map((measure) => measure.label);
    for (const label of labels) {
      expect(askShortLabel(label).length).toBeLessThanOrEqual(label.length);
    }
    const shortened = labels.filter((label) => askShortLabel(label) !== label);
    expect(shortened.length).toBeGreaterThanOrEqual(20);
  });
});
