import { expect, test } from "@playwright/test";

import {
  inviteRequests,
  inviteTarget,
  uniqueAddresses,
} from "@/components/dashboard/team/roster-invite-plan";

/**
 * T33: the invite dialog's "one profile, one address" rule, asserted by
 * `npm test` instead of by reading the dialog at every merge.
 *
 * T18 found a bulk paste binding every pasted address to one athlete's
 * profile: twelve invitations, one player. T26 made the bad state
 * unrepresentable by deriving the dialog's target from `inviteTarget`; these
 * assert the outcome (how many requests carry a `playerId`), not the syntax.
 */

const ROW = { profileId: "b6f6ce87-fa6c-4292-8702-6193ab6b8887" };
const SQUAD = Array.from({ length: 12 }, (_, i) => `p${i}@school.edu`);

function bound(requests: { playerId: string | null }[]) {
  return requests.filter((r) => r.playerId !== null).length;
}

test.describe("inviteTarget", () => {
  test("a pick means nothing while the field is a list", () => {
    expect(inviteTarget(ROW, true)).toBeNull();
  });

  test("a pick is the target for one address", () => {
    expect(inviteTarget(ROW, false)).toBe(ROW);
  });
});

test.describe("inviteRequests · at most one playerId per run", () => {
  test("a pasted list with a profile picked binds nobody", () => {
    const requests = inviteRequests(SQUAD, ROW, true);
    expect(requests).toHaveLength(12);
    expect(bound(requests)).toBe(0);
  });

  test("one address with a profile picked binds that one", () => {
    const requests = inviteRequests(["a@school.edu"], ROW, false);
    expect(requests).toEqual([
      { email: "a@school.edu", playerId: ROW.profileId },
    ]);
  });

  test("several addresses never share one profile, list flag or not", () => {
    // The dialog sets `listed` at the first chip, but the rule holds even for
    // a caller that gets that wrong.
    expect(bound(inviteRequests(SQUAD, ROW, false))).toBe(0);
  });

  test("no pick binds nobody", () => {
    expect(bound(inviteRequests(["a@school.edu"], null, false))).toBe(0);
  });
});

test.describe("uniqueAddresses · deduped as the RPC compares them (T28)", () => {
  test("two spellings of one address are one invitation", () => {
    expect(
      uniqueAddresses(["Ana@School.edu", "ana@school.edu", "ben@school.edu"]),
    ).toEqual(["Ana@School.edu", "ben@school.edu"]);
  });
});
