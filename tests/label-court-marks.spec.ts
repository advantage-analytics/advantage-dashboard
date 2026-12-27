import { expect, test } from "@playwright/test";

import {
  courtMarksAt,
  courtMarksKey,
  LEAVE_LEAD_SECONDS,
  LEAVING_OPACITY,
  parseCourtMarksKey,
} from "@/components/admin/labels/label-court-marks";
import {
  MARK_FADE_SECONDS,
  MARK_HOLD_SECONDS,
} from "@/components/dashboard/matches/match-detail/film/film-court";
import { REACHED_EPSILON_SECONDS } from "@/components/dashboard/matches/match-detail/film/film-timeline";
import type { LabelShot } from "@/lib/services/labels/session";
import { labelShot } from "./fixtures/label-session";

function stroke(
  id: string,
  videoTime: number | null,
  fields: Partial<LabelShot> = {},
): LabelShot {
  return labelShot(id, "p-1", {
    videoTime,
    contactX: 0,
    contactY: 0,
    landingX: 0,
    landingY: 0,
    ...fields,
  });
}

const SERVE = 10;
const RETURN = 12;
const RALLY = [stroke("a", SERVE), stroke("b", RETURN)];
const GONE = MARK_HOLD_SECONDS + MARK_FADE_SECONDS; // 4.5
const both = (shotId: string, opacity: number) => ({
  shotId,
  contactOpacity: opacity,
  landingOpacity: opacity,
});

test("before a stroke's contact it is omitted; before the video moves, everything is", () => {
  expect(courtMarksAt(RALLY, SERVE - 0.5)).toEqual([]);
  expect(courtMarksAt(RALLY, null)).toEqual([]);
  expect(courtMarksAt(RALLY, Number.NaN)).toEqual([]);
  // Admitted a hair early, the same slack a seek gets.
  expect(courtMarksAt(RALLY, SERVE - REACHED_EPSILON_SECONDS / 2)).toEqual([
    both("a", 1),
  ]);
});

test("the hit and the landing show together at the contact, and hand over to the next stroke", () => {
  expect(courtMarksAt(RALLY, SERVE)).toEqual([both("a", 1)]);
  const leaves = RETURN - LEAVE_LEAD_SECONDS;
  expect(courtMarksAt(RALLY, leaves - 0.05)).toEqual([both("a", 1)]);
  // Still drawn, so it eases out rather than vanishing.
  expect(courtMarksAt(RALLY, leaves + 0.01)).toEqual([
    both("a", LEAVING_OPACITY),
  ]);
  expect(courtMarksAt(RALLY, RETURN)).toEqual([both("b", 1)]);
});

test("never two strokes at once, and a quick volley's is still seen", () => {
  const quick = [stroke("a", 10), stroke("b", 10.4)];
  expect(courtMarksAt(quick, 10.29)).toEqual([both("a", 1)]);
  for (let t = 9.9; t < 12; t += 0.01) {
    expect(courtMarksAt(quick, t).length, String(t)).toBeLessThanOrEqual(1);
  }
});

test("past the hold a mark fades in steps; after hold + fade the stroke is omitted", () => {
  // The point's last stroke, and a fault long before its second serve.
  for (const shots of [
    [stroke("a", SERVE)],
    [stroke("a", SERVE), stroke("b", SERVE + 20)],
  ]) {
    expect(courtMarksAt(shots, SERVE + MARK_HOLD_SECONDS + 1)).toEqual([
      both("a", 0.6),
    ]);
    expect(courtMarksAt(shots, SERVE + GONE + 0.1)).toEqual([]);
  }
});

test("tombstones and untimed strokes are invisible, and input order does not matter", () => {
  const shots = [
    stroke("late", RETURN),
    stroke("ghost", SERVE + 0.5, { status: "deleted" }),
    stroke("untimed", null),
    stroke("early", SERVE),
  ];
  // The tombstone is not the serve's next contact either.
  expect(courtMarksAt(shots, SERVE + 1)).toEqual([both("early", 1)]);
  expect(courtMarksAt(shots, RETURN)).toEqual([both("late", 1)]);
});

test("the key is a snapshot: equal for equal marks, and parses back", () => {
  const marks = courtMarksAt([RALLY[0]], SERVE + MARK_HOLD_SECONDS + 1);
  expect(courtMarksKey(marks)).toBe(courtMarksKey([...marks]));
  expect(parseCourtMarksKey(courtMarksKey(marks))).toEqual(marks);
  expect(courtMarksKey([])).toBe("");
  expect(parseCourtMarksKey("")).toEqual([]);
  // A step in opacity is a different key; a tick within a step is not.
  expect(courtMarksKey(courtMarksAt([RALLY[0]], SERVE + 2.1))).not.toBe(
    courtMarksKey(courtMarksAt([RALLY[0]], SERVE + 2.6)),
  );
  expect(courtMarksKey(courtMarksAt([RALLY[0]], SERVE + 0.3))).toBe(
    courtMarksKey(courtMarksAt([RALLY[0]], SERVE + 0.6)),
  );
});
