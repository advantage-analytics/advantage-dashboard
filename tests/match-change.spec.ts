import { transformDbMatch } from "@/lib/data/matches-list-types";
import { cleanedLabel } from "@/lib/data/match-verification";
import { expect, test } from "@playwright/test";
import {
  compareByLastChange,
  lastChange as lastChangeIn,
  rowCheck,
  sinceLabel,
  uploadedAt,
  uploadedLabel,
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
  // Everyone on a team is told, whoever filed the match.
  expect(lastChangeIn({ ...checked, canManage: false }, "team")?.kind).toBe(
    "checked",
  );
  // Scouting film included: its staff are the ones who check it.
  expect(lastChangeIn({ ...checked, scouting: true }, "team")?.kind).toBe(
    "checked",
  );
  // Somebody else's match in a personal list never mentions it.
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

test("the Uploaded column: minutes, hours, days, then the day itself", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const ago = (minutes: number) => uploadedLabel(now - minutes * 60_000, now);
  const DAY = 24 * 60;
  expect([0.5, 24, 5 * 60, 3 * DAY, 10 * DAY, 400 * DAY].map(ago)).toEqual([
    "Just now",
    "24m ago",
    "5h ago",
    "3d ago",
    "Dec 12",
    "Nov 17, 2025",
  ]);
});

test("an import with no job takes the day it was added; a job's upload wins", () => {
  const addedAt = "2026-12-20T12:00:00Z";
  const imported = { status: "imported", providerId: null } as const;
  expect(uploadedAt({ analysis: imported, addedAt })).toBe(Date.parse(addedAt));
  expect(uploadedAt({ analysis: imported })).toBeNull();
  const uploaded = "2026-12-01T12:00:00Z";
  expect(
    uploadedAt({ analysis: { ...imported, uploadedAt: uploaded }, addedAt }),
  ).toBe(Date.parse(uploaded));
});

const listRow = {
  id: "m",
  player1_id: null,
  player1_name: "A",
  player2_name: "B",
  tournament_name: null,
  date: "2026-12-19T00:00:00Z",
  score: { player1: [6], player2: [3] },
  result: null,
  match_type: null,
  scouting: false,
  court_type: null,
  verified: null,
  duration: null,
  added_at: "2026-12-20T12:00:00Z",
} as Parameters<typeof transformDbMatch>[0];

test("an import carries its added date to the list; a hand score does not", () => {
  const added = (source_provider: string | null) =>
    transformDbMatch({ ...listRow, source_provider }, "me")?.addedAt;
  expect(added("swing-vision")).toBe("2026-12-20T12:00:00Z");
  expect(added(null)).toBeUndefined();
});

test("a row says Checked for the team's film, and counts only the owner's own", () => {
  const film = {
    canManage: false,
    scouting: true as const,
    matchType: "Tournament",
    toCheck: 4,
    checked: true,
    checkedBy: { you: false, name: "Cj Gimena" },
  };
  expect(rowCheck(film, "team")).toEqual({
    toCheck: null,
    checked: true,
    by: film.checkedBy,
  });
  // Somebody else's match in a personal list says neither.
  expect(rowCheck(film, "personal")).toBeUndefined();
  expect(
    rowCheck(
      { ...film, canManage: true, scouting: undefined, checked: false },
      "personal",
    ),
  ).toMatchObject({ toCheck: 4, checked: false });
});

test("a list row names who checked it: you, or their name", () => {
  const row = {
    ...listRow,
    cleaned_at: "2026-12-25T20:00:00Z",
    cleaned_by: "cj",
    cleaned_by_name: "Cj Gimena",
  };
  const label = (viewer: string) =>
    cleanedLabel(transformDbMatch(row, viewer)?.checkedBy);
  expect(label("cj")).toBe("Checked by you");
  expect(label("coach")).toBe("Checked by Cj Gimena");
  expect(
    transformDbMatch({ ...row, cleaned_at: null }, "cj")?.checkedBy,
  ).toBeNull();
});
