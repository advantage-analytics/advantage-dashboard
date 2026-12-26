import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { subjectFirstNameOf } from "../src/components/dashboard/matches/new-match-wizard/wizard-view";
import { juniorNameOf } from "../src/lib/data/person-name";
import { programInviteEmail } from "../src/lib/services/email/templates/program-invite";
import { quotaHours } from "../src/lib/services/programs/join-quota";
import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";

const DECEMBER = new Date("2026-12-31T23:59:59Z");
const JANUARY = new Date("2027-01-01T00:00:00Z");

test.describe("join screen hours", () => {
  const team = { orgType: "college", pilotEligible: false } as const;

  test("quote both real figures until plans begin", () => {
    const { programHours, personalHours } = quotaHours(team, DECEMBER);
    expect(programHours).toBeGreaterThan(0);
    expect(personalHours).toBeGreaterThan(0);
  });

  test("quote none after, so no team reads 0h", () => {
    for (const pilotEligible of [true, false]) {
      expect(quotaHours({ ...team, pilotEligible }, JANUARY)).toEqual({
        programHours: null,
        personalHours: null,
      });
    }
  });
});

test.describe("a parent's junior", () => {
  test("is read only off a parent's account", () => {
    const junior_player_name = " Avery Reid ";
    expect(juniorNameOf({ role: "parent", junior_player_name })).toBe(
      "Avery Reid",
    );
    expect(juniorNameOf({ role: "player", junior_player_name })).toBeNull();
    expect(
      juniorNameOf({ role: "parent", junior_player_name: " " }),
    ).toBeNull();
    expect(juniorNameOf(null)).toBeNull();
  });

  test("is the player of the parent's personal matches, before any request", () => {
    const { whoPlayed } = uploadWizardHarness({
      juniorName: "Avery Reid",
    }).render();
    expect(whoPlayed.uploaderName).toBe("Avery Reid");
    expect(whoPlayed.uploaderIsPlayer).toBe(false);
    // The court-end question asks where the junior stood, not "You".
    expect(
      subjectFirstNameOf({ whoPlayed, preset: null, playerName: "" }),
    ).toBe("Avery");
  });

  test("is not in a team, where the parent is themselves", () => {
    const { whoPlayed } = uploadWizardHarness({
      team: true,
      juniorName: "Avery Reid",
    }).render();
    expect(whoPlayed.uploaderIsPlayer).toBe(true);
  });

  test("replaces the parent's name in a form saved before, and no other", () => {
    for (const [stored, name] of [
      ["riley  player", "Avery Reid"],
      ["Sam Okafor", "Sam Okafor"],
    ]) {
      const { formData } = uploadWizardHarness({
        juniorName: "Avery Reid",
        storedFormData: { playerName: stored },
      }).render();
      expect(formData.playerName).toBe(name);
    }
  });
});

test("a player's invite says teammates see their team matches", () => {
  const mail = programInviteEmail({
    to: "player@example.test",
    programName: "Test Program",
    inviterName: null,
    role: "player",
    token: "t",
    expiresAt: JANUARY,
  });
  expect(mail.text).toContain("coaches, staff and teammates");
});

test("every Help topic in the rail has its section", () => {
  const toc = readFileSync("src/app/dashboard/help/help-toc.tsx", "utf8");
  const page = readFileSync("src/app/dashboard/help/page.tsx", "utf8");
  const ids = [...toc.matchAll(/\{ id: "([a-z-]+)"/g)].map((m) => m[1]);
  expect(ids).toContain("checking");
  expect(ids).toContain("playlists");
  expect(ids).toContain("plans");
  expect(ids).toContain("deleting");
  for (const id of ids) expect(page).toContain(`id="${id}"`);
  // The report shows no confidence grade, and the ratings are not 0–100.
  expect(page).not.toContain("Reading confidence");
  expect(page).not.toContain("Composite 0–100");
});
