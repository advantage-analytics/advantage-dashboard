import { expect, test } from "@playwright/test";

import {
  cleanedCount,
  cleanedLabel,
  cleanedScope,
  cleaningOffered,
  isCleanedMatch,
  leftToCheck,
  ownsPersonalMatch,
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

test("a verified match has nothing left to check, whatever count was stored before the review", () => {
  const verified = { verified: true, verified_at: "2026-12-07T19:36:32Z" };
  expect(leftToCheck({ ...verified, to_check: 14 })).toBe(0);
  // Never counted: not null, which would have the flag count games itself.
  expect(leftToCheck({ ...verified, to_check: null })).toBe(0);
  expect(leftToCheck({ verified: false, to_check: 14 })).toBe(14);
  expect(leftToCheck({ verified: false, to_check: null })).toBeNull();
});

test("a match reads as cleaned once any point was checked or changed in a cleaning", () => {
  expect(isCleanedMatch([{}, {}])).toBe(false);
  expect(isCleanedMatch([{}, { cleaned: true }])).toBe(true);
  expect(isCleanedMatch([{ cleanEdited: true }])).toBe(true);
});

test("the fact names who cleaned it, as far as the reader may know", () => {
  expect(cleanedLabel({ you: true, name: "Cj Gimena" })).toBe("Checked by you");
  expect(cleanedLabel({ you: false, name: "Cj Gimena" })).toBe(
    "Checked by Cj Gimena",
  );
  // A share link is told no name.
  expect(cleanedLabel({ you: false, name: null })).toBe("Checked");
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

test("checking belongs to the player who filed a personal match, and to nobody else", () => {
  const mine = { createdBy: "u1", programId: null };
  expect(ownsPersonalMatch("u1", mine)).toBe(true);
  // Somebody else's match, however it is reached.
  expect(ownsPersonalMatch("u2", mine)).toBe(false);
  // No session.
  expect(ownsPersonalMatch(null, mine)).toBe(false);
  expect(ownsPersonalMatch("", { createdBy: "", programId: null })).toBe(false);
  // A team match is verified by a person: a coach flags a point instead.
  expect(ownsPersonalMatch("u1", { createdBy: "u1", programId: "p1" })).toBe(
    false,
  );
  // Scouting film is nobody's own match.
  expect(
    ownsPersonalMatch("u1", {
      createdBy: "u1",
      programId: null,
      scouting: true,
    }),
  ).toBe(false);
  // A row with no creator on file is nobody's.
  expect(ownsPersonalMatch("u1", { createdBy: null, programId: null })).toBe(
    false,
  );
});
