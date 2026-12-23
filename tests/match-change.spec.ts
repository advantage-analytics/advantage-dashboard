import { expect, test } from "@playwright/test";
import {
  compareByLastChange,
  lastChange as lastChangeIn,
  sinceLabel,
} from "@/lib/data/match-change";

/** The Matches list's "Recently updated": what counts, and in what order. */

type Facts = Parameters<typeof lastChangeIn>[0];
const lastChange = (match: Facts) => lastChangeIn(match, "personal");
const facts = (over: Partial<Facts> = {}): Facts => ({
  date: "September 1, 2026",
  matchType: "Singles",
  canManage: true,
  ...over,
});
const done = (over: object = {}): Facts["analysis"] => ({
  status: "completed",
  providerId: "splitstep",
  jobId: "job",
  startedAt: "2026-09-02T10:00:00Z",
  ...over,
});

test("a finished report counts from its finish, never from later upkeep", () => {
  const change = lastChange(
    facts({
      analysis: done({
        completedAt: "2026-09-02T12:00:00Z",
        updatedAt: "2026-12-20T00:00:00Z",
      }),
    }),
  );
  expect(change).toEqual({
    kind: "report",
    at: Date.parse("2026-09-02T12:00:00Z"),
  });
});

test("a teammate's report, with no finish time, counts from its start", () => {
  expect(
    lastChange(
      facts({ analysis: done({ vendorStartedAt: "2026-09-02T11:00:00Z" }) }),
    )?.at,
  ).toBe(Date.parse("2026-09-02T11:00:00Z"));
});

test("the latest of report, check and verification wins", () => {
  const analysis = done({ completedAt: "2026-09-02T12:00:00Z" });
  const checkedAt = "2026-09-05T12:00:00Z";
  expect(lastChange(facts({ analysis, checkedAt }))?.kind).toBe("checked");
  expect(
    lastChange(
      facts({
        analysis,
        checkedAt,
        verification: { verifiedAt: "2026-09-09T12:00:00Z" },
      }),
    )?.kind,
  ).toBe("verified");
});

test("a check counts only where the row may say so", () => {
  const checked = facts({
    analysis: done({ completedAt: "2026-09-02T12:00:00Z" }),
    checkedAt: "2026-09-05T12:00:00Z",
  });
  expect(lastChangeIn(checked, "personal")?.kind).toBe("checked");
  // A team's rows, and somebody else's match, never mention it.
  expect(lastChangeIn(checked, "team")?.kind).toBe("report");
  expect(lastChange({ ...checked, canManage: false })?.kind).toBe("report");
});

test("an upload under way counts from when it was sent, not its last tick", () => {
  expect(
    lastChange(
      facts({
        analysis: done({
          status: "uploading",
          updatedAt: "2026-09-02T10:30:00Z",
        }),
      }),
    ),
  ).toEqual({ kind: "job", at: Date.parse("2026-09-02T10:00:00Z") });
});

test("newest change first; a match with none stands on the day it was played", () => {
  const oldPlayedNewReport = facts({
    date: "March 1, 2026",
    analysis: done({ completedAt: "2026-09-20T12:00:00Z" }),
  });
  const handScored = facts({
    date: "September 10, 2026",
    analysis: { status: "manual", providerId: null },
  });
  const earlier = facts({
    analysis: done({ completedAt: "2026-09-02T12:00:00Z" }),
  });
  expect(lastChange(handScored)).toBeNull();
  expect(
    [earlier, handScored, oldPlayedNewReport].sort((a, b) =>
      compareByLastChange(a, b, "personal"),
    ),
  ).toEqual([oldPlayedNewReport, handScored, earlier]);
});

test("the row's age: now, hours, days, then the day itself", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const ago = (hours: number) => sinceLabel(now - hours * 3_600_000, now);
  expect([ago(0.5), ago(2), ago(50), ago(24 * 10), ago(24 * 400)]).toEqual([
    "now",
    "2h",
    "2d",
    "Dec 12",
    "Nov 17, 2025",
  ]);
});
