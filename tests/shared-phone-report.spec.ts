import { expect, test } from "@playwright/test";

import { biggerScreenReason } from "@/components/public/shared-phone-report";

/**
 * The reason under "Open this match on a laptop or tablet" in the shared
 * report's phone sheet names only what the link carries: no court maps on a
 * Statistics-only link, no points on one without video. Every statistic
 * leads: a phone shows none of them.
 */
test.describe("shared phone report — why a bigger screen", () => {
  test("court maps and video", () => {
    expect(biggerScreenReason({ visualizations: true, videoPoints: 167 })).toBe(
      "Every statistic, the court maps and all 167 points need a bigger screen.",
    );
  });

  test("court maps only", () => {
    expect(
      biggerScreenReason({ visualizations: true, videoPoints: null }),
    ).toBe("Every statistic and the court maps need a bigger screen.");
  });

  test("video only", () => {
    expect(biggerScreenReason({ visualizations: false, videoPoints: 88 })).toBe(
      "Every statistic and all 88 points need a bigger screen.",
    );
  });

  test("statistics only", () => {
    expect(
      biggerScreenReason({ visualizations: false, videoPoints: null }),
    ).toBe("Every statistic needs a bigger screen.");
  });

  test("a link without statistics names none", () => {
    expect(
      biggerScreenReason({
        statistics: false,
        visualizations: true,
        videoPoints: 167,
      }),
    ).toBe("The court maps and all 167 points need a bigger screen.");
    expect(
      biggerScreenReason({
        statistics: false,
        visualizations: false,
        videoPoints: 88,
      }),
    ).toBe("All 88 points need a bigger screen.");
    expect(
      biggerScreenReason({
        statistics: false,
        visualizations: true,
        videoPoints: null,
      }),
    ).toBe("The court maps need a bigger screen.");
  });
});
