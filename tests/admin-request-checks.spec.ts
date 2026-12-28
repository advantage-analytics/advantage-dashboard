import { expect, test } from "@playwright/test";

import type { AdminRequestRow } from "@/lib/data/admin-requests-server";
import { createLoader } from "./fixtures/vm-modules";

/**
 * "What we know" in the Admin › Requests drawer. The list is keyed on its
 * text, so a repeated line is a React error as well as a repeated line.
 */
const actions = new Proxy({}, { get: () => async () => ({}) });
const { checksFor } = createLoader({
  stubs: {
    "next/link": { default: () => null },
    "next/navigation": { useRouter: () => ({}) },
    "@/lib/services/programs/admin-actions": actions,
    "@/components/admin/create-team-dialog": { CreateTeamDialog: () => null },
    "@/components/dashboard/matches/match-drawer": {
      PeekDrawerFrame: () => null,
      ICON_BUTTON: "",
    },
    "@/components/admin/requests-table": {
      RequestSubject: () => null,
      requestRole: () => null,
    },
  },
}).load("src/components/admin/request-drawer.tsx") as {
  checksFor: (
    detail: AdminRequestRow["detail"],
    status: string,
  ) => { tone: string; text: string }[];
};

const OBJECTED = "Someone objected to this claim";

const claim = (overrides: Record<string, unknown> = {}) =>
  ({
    source: "claim",
    domainMatched: true,
    primaryDomain: "example.edu",
    contactMatched: false,
    skipsManualReview: false,
    reviewReason: "Manual review requested",
    verifiedAt: null,
    matchReason: null,
    reviewReasons: null,
    voucherNote: null,
    ...overrides,
  }) as unknown as AdminRequestRow["detail"];

test("an objection is said once, as the warning", () => {
  const checks = checksFor(claim({ reviewReason: OBJECTED }), "objected");
  expect(checks.filter((check) => check.text === OBJECTED)).toEqual([
    { tone: "warn", text: OBJECTED },
  ]);
  expect(new Set(checks.map((check) => check.text)).size).toBe(checks.length);
});

test("any other claim still says why it reached a reviewer", () => {
  expect(checksFor(claim(), "pending_review")).toContainEqual({
    tone: "no",
    text: "Manual review requested",
  });
});

test("a claim that cleared the checks says so, objected to or not", () => {
  for (const status of ["pending_review", "objected"])
    expect(
      checksFor(claim({ skipsManualReview: true }), status),
    ).toContainEqual({ tone: "ok", text: "Cleared the automatic checks" });
});
