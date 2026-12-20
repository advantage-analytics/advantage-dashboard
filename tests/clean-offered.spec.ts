import { expect, test } from "@playwright/test";

import {
  cleanedCount,
  cleanedLabel,
  cleanedScope,
  cleaningOffered,
  isCleanedMatch,
} from "@/lib/data/match-verification";

/** Where cleaning is offered, and when a match reads as cleaned. */

test("cleaning is offered on a match nobody is reviewing, and on a verified one (read-only)", () => {
  expect(cleaningOffered({})).toBe(true);
  expect(cleaningOffered({ verificationPending: false })).toBe(true);
  expect(
    cleaningOffered({ verification: { verifiedAt: "2026-12-01T00:00:00Z" } }),
  ).toBe(true);
});

test("never while the match waits on Advantage: the analyst's publish would replace it", () => {
  expect(cleaningOffered({ verificationPending: true })).toBe(false);
  expect(
    cleaningOffered({ verification: null, verificationPending: true }),
  ).toBe(false);
});

test("a match reads as cleaned once any point was checked or changed in a cleaning", () => {
  expect(isCleanedMatch([{}, {}])).toBe(false);
  expect(isCleanedMatch([{}, { cleaned: true }])).toBe(true);
  expect(isCleanedMatch([{ cleanEdited: true }])).toBe(true);
});

test("the fact names who cleaned it, as far as the reader may know", () => {
  expect(cleanedLabel({ you: true, name: "Cj Gimena" })).toBe("Cleaned by you");
  expect(cleanedLabel({ you: false, name: "Cj Gimena" })).toBe(
    "Cleaned by Cj Gimena",
  );
  // A share link is told no name.
  expect(cleanedLabel({ you: false, name: null })).toBe("Cleaned");
  expect(cleanedScope({ you: true, name: "Cj Gimena" })).toMatch(
    /^You checked this match’s points/,
  );
  expect(cleanedScope({ you: false, name: "Cj Gimena" })).toMatch(
    /^Cj Gimena checked this match’s points/,
  );
});

test("the popover says how much of the match was checked", () => {
  expect(cleanedCount({ you: true, name: null, checked: 61, total: 101 })).toBe(
    "61 of 101 points were checked; the rest are as the analysis read them.",
  );
  expect(
    cleanedCount({ you: true, name: null, checked: 101, total: 101 }),
  ).toBe("All 101 points were checked.");
  // Not counted (a share link's reader): nothing is claimed.
  expect(cleanedCount({ you: false, name: null })).toBeNull();
  expect(cleanedCount(null)).toBeNull();
});
