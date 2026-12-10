import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  continueBlockedReason,
  pressIsInside,
} from "@/components/dashboard/matches/new-match-wizard/wizard-view";

/**
 * `upload_continue_blocked` — the press on a sleeping Continue that a
 * disabled button never reports as a click. Two real visits on 2026-12-08/09
 * pressed it repeatedly and left with nothing recorded: a coach on step 1
 * with an empty roster (no player to pick), and a player on the file step
 * after removing the picked video. These pin the slug each one now sends.
 */

type Wizard = Parameters<typeof continueBlockedReason>[0];

const base = {
  step: "provider",
  selectedProvider: "splitstep",
  discipline: "singles",
  whoPlayed: { required: false, subject: null },
  uploadedFile: null,
  isProbing: false,
  isUploading: false,
  isCreating: false,
  parsingState: { isParsing: false },
  formData: {},
  minTrimSeconds: 60,
};

const open = {
  continueDisabled: true,
  scoreCheckUnanswered: false,
  rosterLoading: false,
  eligibilityBlocked: false,
  importIdentityBlocked: false,
};

const reason = (
  wizard: Record<string, unknown>,
  gates: Partial<typeof open> = {},
  trimSelected = 0,
) =>
  continueBlockedReason(
    { ...base, ...wizard } as unknown as Wizard,
    trimSelected,
    { ...open, ...gates },
  );

test("an awake Continue sends nothing", () => {
  expect(
    reason({ selectedProvider: "splitstep" }, { continueDisabled: false }),
  ).toBeNull();
});

test("step 1: no source, no player chosen, Doubles", () => {
  expect(reason({ selectedProvider: null })).toBe("no_source");
  // The team coach: For is required and nobody is on the roster to pick.
  expect(reason({ whoPlayed: { required: true, subject: null } })).toBe(
    "no_player",
  );
  expect(reason({ discipline: "doubles" })).toBe("doubles");
});

test("step 1: eligibility and a roster still loading are told apart", () => {
  expect(reason({}, { rosterLoading: true, eligibilityBlocked: true })).toBe(
    "roster_loading",
  );
  expect(reason({}, { eligibilityBlocked: true })).toBe("eligibility");
});

test("the file step: no file, or one still being checked", () => {
  // The new player: the picked video was removed, the zone is empty again.
  expect(reason({ step: "file" })).toBe("no_file");
  expect(
    reason({ step: "file", uploadedFile: { file: {} }, isProbing: true }),
  ).toBe("checking_file");
  expect(
    reason(
      { step: "file", uploadedFile: { file: {} } },
      {
        importIdentityBlocked: true,
      },
    ),
  ).toBe("import_identity");
});

test("the trim step names the first unanswered gate", () => {
  const trim = { step: "trim", uploadedFile: { file: {} } };
  expect(reason(trim, {}, 10)).toBe("window_too_short");
  expect(reason(trim, {}, 600)).toBe("camera_unanswered");
  expect(reason({ ...trim, formData: { fixedCamera: true } }, {}, 600)).toBe(
    "camera_position_unanswered",
  );
});

test("the details step: saving, and the early-end question", () => {
  const match = { step: "match", uploadedFile: { file: {} } };
  expect(reason({ ...match, isCreating: true })).toBe("saving");
  expect(reason(match, { scoreCheckUnanswered: true })).toBe("score_check");
  expect(reason({ step: "match" })).toBe("no_file");
});

test("a press counts only inside the button's box", () => {
  const box = { left: 100, right: 200, top: 10, bottom: 50 };
  expect(pressIsInside(box, 150, 30)).toBe(true);
  expect(pressIsInside(box, 100, 10)).toBe(true);
  // Beside it, on the footer row: Save draft, the meter, empty space.
  expect(pressIsInside(box, 99, 30)).toBe(false);
  expect(pressIsInside(box, 150, 51)).toBe(false);
});

test("the shell listens for the press only while Continue sleeps", () => {
  const shell = readFileSync(
    resolve(
      __dirname,
      "../src/components/dashboard/matches/new-match-wizard/WizardShell.tsx",
    ),
    "utf8",
  );
  // The sleeping button has no pointer events (`advButton()`), so the row
  // behind it hears the press — and only while Continue sleeps.
  expect(shell).toMatch(
    /onPointerUp=\{\s*continueDisabled && onContinueBlocked\s*\?/,
  );
  expect(shell).toMatch(/querySelector\(\s*"\[data-wizard-continue\]"/);
  const button = readFileSync(
    resolve(__dirname, "../src/lib/ui/adv-button.ts"),
    "utf8",
  );
  // If this ever goes, the press reaches the button itself instead.
  expect(button).toContain("disabled:pointer-events-none");
  const map = readFileSync(
    resolve(__dirname, "../src/lib/analytics.ts"),
    "utf8",
  );
  // A slug and the step, never anything typed or picked.
  expect(map).toMatch(
    /upload_continue_blocked: \{\s*step: string;\s*reason: ContinueBlockedReason;\s*provider: string \| null;\s*\};/,
  );
});
