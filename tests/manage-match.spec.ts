import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import { mayManageMatch } from "@/lib/matches/manage-match";

/** Who may edit and delete a match, said once for the pages and the server. */

const film = { createdBy: "coach", programId: "team", scouting: true };

test("who filed it may manage it, whatever their role is now", () => {
  for (const role of ["owner", "coach", "staff", "player", null] as const) {
    expect(mayManageMatch("coach", film, role)).toBe(true);
    expect(mayManageMatch("coach", { ...film, scouting: false }, role)).toBe(
      true,
    );
  }
});

test("on another person's match, only the owner on the team's scouting film", () => {
  expect(mayManageMatch("me", film, "owner")).toBe(true);
  for (const role of ["coach", "staff", "player", null, undefined] as const)
    expect(mayManageMatch("me", film, role)).toBe(false);
  expect(mayManageMatch("me", { ...film, scouting: false }, "owner")).toBe(
    false,
  );
  // Personal film has no owner but who filed it.
  expect(mayManageMatch("me", { ...film, programId: null }, "owner")).toBe(
    false,
  );
});

test("nobody signed in manages nothing, a match with no creator included", () => {
  expect(mayManageMatch(null, { ...film, createdBy: null }, null)).toBe(false);
  expect(mayManageMatch(undefined, film, "owner")).toBe(false);
});

test("the report offers edit and delete on that rule alone", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toContain("canManage={canManage}");
  expect(page).toContain("canDelete={canManage}");
  const menu = readFileSync(
    "src/components/dashboard/matches/match-detail/report-more-menu.tsx",
    "utf8",
  );
  for (const row of ['label="Review score"', 'label="Delete match"']) {
    const before = menu.slice(0, menu.indexOf(row));
    expect(before.lastIndexOf("{canManage && (")).toBeGreaterThan(
      before.lastIndexOf("</FloatMenuItem>"),
    );
  }
});
