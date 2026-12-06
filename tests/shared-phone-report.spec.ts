import { expect, test } from "@playwright/test";

import { biggerScreenReason } from "@/components/public/shared-phone-report";

/**
 * The reason under "Open this match on a laptop or tablet" in the shared
 * report's phone sheet names only what the link carries: no court maps on a
 * Statistics-only link, no video on one without it.
 */
test.describe("shared phone report — why a bigger screen", () => {
  test("court maps and video", () => {
    expect(biggerScreenReason({ visualizations: true, videoPoints: 167 })).toBe(
      "The court maps and all 167 points on video need a bigger screen.",
    );
  });

  test("court maps only", () => {
    expect(
      biggerScreenReason({ visualizations: true, videoPoints: null }),
    ).toBe("The court maps and every statistic need a bigger screen.");
  });

  test("video only", () => {
    expect(biggerScreenReason({ visualizations: false, videoPoints: 88 })).toBe(
      "All 88 points on video need a bigger screen.",
    );
  });

  test("statistics only", () => {
    expect(
      biggerScreenReason({ visualizations: false, videoPoints: null }),
    ).toBe("Every statistic, side by side, needs a bigger screen.");
  });
});
