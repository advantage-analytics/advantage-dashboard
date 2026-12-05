import { expect, test } from "@playwright/test";

import {
  FEATURED_COLLEGE_PLAN,
  buildCollegePlans,
  walkthroughUrl,
} from "@/lib/billing/college-plans-view";

/**
 * A college program's plans dialog: the three plans for a term, what the
 * chosen one holds, and a call that carries the choice. Nothing is sold here.
 */

test("Program for the spring, as it opens", () => {
  const view = buildCollegePlans(FEATURED_COLLEGE_PLAN, "spring");
  expect([view.name, view.price, view.after]).toEqual([
    "Program, spring",
    "$7,500",
    "For the spring season",
  ]);
  expect(view.lines).toEqual([
    { label: "Verified matches", value: "About 125" },
    { label: "Match video", value: "225 hours, shared" },
    { label: "Roster", value: "Up to 25 people" },
    { label: "SwingVision imports", value: "Unlimited" },
  ]);
  expect(
    view.rows.map((r) => [r.name, r.line, r.price, r.then, r.selected]),
  ).toEqual([
    [
      "Starter",
      "Your top courts, every dual",
      "$3,000",
      "about 45 matches",
      false,
    ],
    [
      "Program",
      "Nearly every singles match, every dual",
      "$7,500",
      "about 125 matches",
      true,
    ],
    [
      "Elite",
      "Every match, plus fall and practice",
      "$12,000",
      "about 220 matches",
      false,
    ],
  ]);
  expect(view.aside).toContain("Nothing is charged here.");
});

test("Elite for the full year", () => {
  const view = buildCollegePlans("elite", "full_year");
  expect([view.name, view.price, view.after]).toEqual([
    "Elite, full year",
    "$16,500",
    "For the full year",
  ]);
  expect(view.lines[0].value).toBe("About 305");
  expect(view.lines[2].value).toBe("Up to 35 people");
  expect(view.rows.map((r) => r.price)).toEqual([
    "$4,800",
    "$10,500",
    "$16,500",
  ]);
});

test("the call carries the plan, the term and the place, and nothing about the person", () => {
  const view = buildCollegePlans("starter", "spring");
  expect(view.book.label).toBe("Book a call about Starter");
  const url = new URL(view.book.href);
  expect(url.origin + url.pathname).toBe(
    "https://cal.com/advantage-analytics/pilot-walkthrough",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    "metadata[placement]": "dashboard-team",
    "metadata[plan]": "starter",
    "metadata[term]": "spring",
  });
  expect([...new URL(walkthroughUrl()).searchParams.keys()]).toEqual([
    "metadata[placement]",
  ]);
  expect(view.email.href).toBe(
    "mailto:team@advantage-analytics.com?subject=College%20plan%3A%20Starter%2C%20spring",
  );
});
