import { expect, test } from "@playwright/test";

import {
  isLive,
  opponentDrawerFooter,
  opponentFirstName,
  opponentMatchesHref,
  rowDate,
} from "@/components/dashboard/opponents/opponent-drawer-shared";
import { UNKNOWN_OPPONENT_NAME } from "@/lib/data/personal-opponents";

/**
 * The personal opponent drawer's shared decisions, with no component behind
 * them: where its links go, and the recent row's date.
 */

test.describe("what both drawers share", () => {
  const nav = [
    { href: "/stats", comingSoon: true as const },
    { href: "/ask", comingSoon: true as const },
    { href: "/matches" },
  ];

  test("isLive reads the list it is given; an unlisted route is live", () => {
    expect(isLive(nav, "/stats")).toBe(false);
    expect(isLive(nav, "/matches")).toBe(true);
    expect(isLive(nav, "/nowhere")).toBe(true);
  });

  test("with Statistics and Ask both stubs the footer is one primary to Matches", () => {
    expect(
      opponentDrawerFooter({
        nav,
        statisticsHref: "/stats",
        askHref: "/ask",
        name: "Marit Solberg",
      }),
    ).toEqual({
      ghost: null,
      primary: {
        href: "/dashboard/matches?q=Marit%20Solberg",
        label: "View matches vs. Marit",
      },
    });
  });

  test("each link returns the day its nav flag is lifted", () => {
    expect(
      opponentDrawerFooter({
        nav: [{ href: "/stats" }, { href: "/ask" }],
        statisticsHref: "/stats",
        askHref: "/ask",
        name: "Marit Solberg",
      }),
    ).toEqual({
      ghost: { href: "/ask", label: "Ask about Marit" },
      primary: { href: "/stats", label: "Open statistics vs. Marit" },
    });
  });

  test("a nameless group is addressed as this opponent and searches nothing", () => {
    expect(opponentFirstName(UNKNOWN_OPPONENT_NAME)).toBe("this opponent");
    expect(opponentMatchesHref(UNKNOWN_OPPONENT_NAME)).toBe(
      "/dashboard/matches",
    );
    expect(opponentFirstName("Solberg, Marit")).toBe("Solberg");
  });

  test("the recent row's date drops the day once it is not this year", () => {
    const now = new Date("2026-10-12T12:00:00Z");
    expect(rowDate("2026-09-14T12:00:00", now)).toBe("Sep 14");
    expect(rowDate("2025-09-14T12:00:00", now)).toBe("Sep ’25");
    expect(rowDate("not a date", now)).toBe("not a date");
  });

  test("the recent row's date is the match's stored day, at either edge of it", () => {
    // `matches.date` holds a calendar day in its UTC date part
    // (`match-day.ts`). Read as an instant in the viewer's zone, a match
    // stored at 00:00Z was the 13th in the Americas and one stored at 23:59Z
    // the 15th in Asia; `tests/match-day.spec.ts` runs that under real zones.
    const now = new Date("2026-10-12T12:00:00Z");
    expect(rowDate("2026-09-14T00:00:00+00:00", now)).toBe("Sep 14");
    expect(rowDate("2026-09-14T23:59:00+00:00", now)).toBe("Sep 14");
    expect(rowDate("2025-12-31T23:59:00+00:00", now)).toBe("Dec ’25");
    expect(rowDate("2026-01-01T00:00:00+00:00", now)).toBe("Jan 1");
  });
});
