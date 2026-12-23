import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { wizardContinueBlocked } from "@/components/dashboard/matches/new-match-wizard/validation";
import { continueBlockedReason } from "@/components/dashboard/matches/new-match-wizard/wizard-view";
import {
  duplicateMatches,
  playerPairKey,
  sameVideoLength,
  uploadedAgo,
  uploadStands,
  type DuplicateCandidate,
} from "@/lib/matches/duplicate-match";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The upload wizard's "already uploaded this match" warning.
 *
 * On 2026-12-22 one staff account uploaded the same match five times in a day
 * under different file names, and nothing on the way said so. The rule pinned
 * here: same two players in either seat, same match day. Not the score (typed
 * on the same step, so a typo would hide a repeat) and not the file name.
 *
 * It is a warning, never a refusal: Save match waits only while the question
 * is on screen, and "Upload anyway" lets it through.
 */

const row = (over: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  id: "m1",
  player1_name: "Ilya Ivashka",
  player2_name: "Iliyan Radulov",
  date: "2026-07-13T00:00:00+00:00",
  duration: 5_305_000,
  ...over,
});

const query = {
  playerName: "Ilya Ivashka",
  opponentName: "Iliyan Radulov",
  date: "2026-07-13",
  durationMs: 5_305_000,
};

test.describe("the rule", () => {
  test("same two players on the same day is the same match", () => {
    expect(duplicateMatches([row()], query)).toHaveLength(1);
  });

  test("the seats may be swapped, and case and spacing do not matter", () => {
    const swapped = row({
      player1_name: "  iliyan   RADULOV ",
      player2_name: "ilya ivashka",
    });
    expect(duplicateMatches([swapped], query)).toHaveLength(1);
  });

  test("a different opponent or a different day is a different match", () => {
    expect(
      duplicateMatches([row({ player2_name: "Holger Rune" })], query),
    ).toHaveLength(0);
    expect(
      duplicateMatches([row({ date: "2026-07-14T00:00:00+00:00" })], query),
    ).toHaveLength(0);
  });

  test("the day is the stored value's calendar day, whatever time rides beside it", () => {
    const withTime = row({ date: "2026-07-13T07:16:00+00:00" });
    expect(duplicateMatches([withTime], query)).toHaveLength(1);
  });

  test("a blank name never matches anything", () => {
    expect(playerPairKey("", "Iliyan Radulov")).toBeNull();
    const blank = row({ player1_name: null });
    expect(
      duplicateMatches([blank], { ...query, playerName: "" }),
    ).toHaveLength(0);
  });

  test("video length is not a condition, only a detail of the sentence", () => {
    const other = row({ duration: 4_000_000 });
    expect(duplicateMatches([other], query)).toHaveLength(1);
    expect(sameVideoLength(other, query)).toBe(false);
    expect(sameVideoLength(row(), query)).toBe(true);
    // No video picked: never "same length", even against a match without one.
    expect(sameVideoLength(row({ duration: 0 }), { durationMs: 0 })).toBe(
      false,
    );
  });

  test("a match whose every attempt failed or was cancelled is not a repeat", () => {
    expect(uploadStands(["failed"])).toBe(false);
    expect(uploadStands(["failed", "cancelled"])).toBe(false);
    // One attempt that stands is enough, and an import has no job at all.
    expect(uploadStands(["failed", "completed"])).toBe(true);
    expect(uploadStands(["queued"])).toBe(true);
    expect(uploadStands([])).toBe(true);
  });

  test("when it was uploaded reads as an age, then a day", () => {
    const now = new Date("2026-12-22T20:00:00Z");
    expect(uploadedAgo("2026-12-22T19:48:00Z", now)).toBe("12 min ago");
    expect(uploadedAgo("2026-12-22T15:00:00Z", now)).toBe("5 h ago");
    expect(uploadedAgo("2026-12-19T20:00:00Z", now)).toBe("3 days ago");
    expect(uploadedAgo("2026-11-30T20:00:00Z", now)).toMatch(/^on Nov /);
  });
});

test.describe("the gate", () => {
  const open = {
    busy: false,
    missingMatchAnswers: false,
    importIdentityBlocked: false,
    eligibilityBlocked: false,
  };

  test("Save match waits while the warning is unanswered, on the details step only", () => {
    expect(
      wizardContinueBlocked({ ...open, step: "match", duplicateBlocked: true }),
    ).toBe(true);
    expect(
      wizardContinueBlocked({
        ...open,
        step: "match",
        duplicateBlocked: false,
      }),
    ).toBe(false);
    expect(
      wizardContinueBlocked({ ...open, step: "file", duplicateBlocked: true }),
    ).toBe(false);
  });

  test("a press on the sleeping Save match is reported as duplicate_match", () => {
    const wizard = {
      step: "match",
      selectedProvider: "splitstep",
      discipline: "singles",
      whoPlayed: { required: false, subject: null },
      uploadedFile: { name: "a.mp4" },
      isProbing: false,
      isUploading: false,
      isCreating: false,
      parsingState: { isParsing: false },
      formData: {},
      minTrimSeconds: 60,
    } as unknown as Parameters<typeof continueBlockedReason>[0];
    expect(
      continueBlockedReason(wizard, 600, {
        continueDisabled: true,
        missingMatchAnswers: false,
        rosterLoading: false,
        eligibilityBlocked: false,
        importIdentityBlocked: false,
        duplicateBlocked: true,
      }),
    ).toBe("duplicate_match");
  });
});

test.describe("the notice", () => {
  const { DuplicateMatchNotice } = createLoader().load(
    "src/components/dashboard/matches/new-match-wizard/DuplicateMatchNotice.tsx",
  ) as {
    DuplicateMatchNotice: React.ComponentType<Record<string, unknown>>;
  };
  const noop = () => {};
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(
      React.createElement(DuplicateMatchNotice, {
        existing: {
          href: "/dashboard/matches/m1",
          uploaded: "5 h ago",
          sameLength: true,
        },
        team: true,
        again: false,
        onUploadAgain: noop,
        onChange: noop,
        ...props,
      }),
    );

  test("one line: what was found, View match in a new tab, Upload anyway", () => {
    const html = render({});
    expect(html).toContain("Your team already uploaded this match.");
    expect(html).toContain("5 h ago, same video length.");
    expect(html).toContain('href="/dashboard/matches/m1"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain("Upload anyway");
    // Enter on the answer is the answer, never the step's Continue.
    expect(html).toContain("data-wizard-exit");
    // Leaving is the footer's Cancel: the strip does not offer it again.
    expect(html).not.toContain("discard");
  });

  test("a personal upload says You, and several copies are counted", () => {
    expect(render({ team: false })).toContain(
      "You already uploaded this match.",
    );
    const many = render({ count: 3 });
    expect(many).toContain("Your team already uploaded this match 3 times.");
    expect(many).toContain("Last 5 h ago, same video length.");
  });

  test("with no upload moment and a different length it says only that it exists", () => {
    const html = render({
      existing: { href: "/x", uploaded: null, sameLength: false },
    });
    expect(html).toContain("Your team already uploaded this match.");
    expect(html).not.toContain("same video length");
    expect(html).not.toContain("ago");
  });

  test("answered, it leaves the warning register for one grey line with Change", () => {
    const html = render({ again: true });
    expect(html).toContain("Uploading it again as a new match.");
    expect(html).toContain("Change");
    expect(html).toContain("data-wizard-exit");
    expect(html).not.toContain("Upload anyway");
  });
});
