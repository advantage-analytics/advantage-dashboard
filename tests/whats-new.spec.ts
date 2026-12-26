import { expect, test } from "@playwright/test";

import {
  FEATURE_TOURS,
  isFeature,
  playlistHintCopy,
  showMeHref,
  WHATS_NEW_AT,
  whatsNewFor,
  whatsNewIsNew,
} from "@/lib/onboarding/whats-new";

/** What's new: who reads which entries, when the row says New, the tours. */

const DAY = 24 * 60 * 60 * 1000;
const OUT = Date.parse(WHATS_NEW_AT);

test.describe("whatsNewFor", () => {
  test("a player reads Playlists only where they can make one", () => {
    expect(
      whatsNewFor({ kind: "personal", role: "owner" }).map((e) => e.feature),
    ).toEqual(["check-match", "playlists"]);
    expect(
      whatsNewFor({ kind: "team", role: "player" }).map((e) => e.feature),
    ).toEqual(["check-match"]);
  });

  test("a team's owner, coach and staff read Playlists and What players see", () => {
    for (const role of ["owner", "coach", "staff"] as const) {
      expect(whatsNewFor({ kind: "team", role }).map((e) => e.feature)).toEqual(
        ["playlists", "player-views"],
      );
    }
  });

  test("every entry has a tour of its own", () => {
    for (const role of ["owner", "player"] as const) {
      for (const entry of whatsNewFor({ kind: "team", role })) {
        expect(FEATURE_TOURS[entry.feature].length).toBeGreaterThan(1);
      }
    }
  });
});

test.describe("whatsNewIsNew", () => {
  const joinedAt = new Date(OUT - 90 * DAY).toISOString();

  test("says New to someone who was here before, until it is opened", () => {
    expect(whatsNewIsNew({ seenAt: null, joinedAt, now: OUT + DAY })).toBe(
      true,
    );
    const seenAt = new Date(OUT + DAY).toISOString();
    expect(whatsNewIsNew({ seenAt, joinedAt, now: OUT + 2 * DAY })).toBe(false);
  });

  test("stops after 30 days", () => {
    const at = (days: number) =>
      whatsNewIsNew({ seenAt: null, joinedAt, now: OUT + days * DAY });
    expect(at(29)).toBe(true);
    expect(at(30)).toBe(false);
  });

  test("never says New to an account made since", () => {
    const since = new Date(OUT + DAY).toISOString();
    expect(
      whatsNewIsNew({ seenAt: null, joinedAt: since, now: OUT + 2 * DAY }),
    ).toBe(false);
  });
});

test("only a named feature is accepted from the address or the network", () => {
  expect(isFeature("playlists")).toBe(true);
  for (const value of [null, "", "toString", "sample", { a: 1 }]) {
    expect(isFeature(value)).toBe(false);
  }
});

test("Show me opens the match's Video tab with the tour asked for", () => {
  expect(showMeHref("m1", "check-match")).toBe(
    "/dashboard/matches/m1?tab=film&show=check-match",
  );
});

test("only a team is told that players do not see a playlist yet", () => {
  expect(playlistHintCopy(true).body).toContain("Players see it only");
  expect(playlistHintCopy(false).body).not.toContain("Players");
});
