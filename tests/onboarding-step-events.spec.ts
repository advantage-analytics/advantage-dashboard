import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { AGE_REFUSAL, DOB_ERROR, isAgeRefusal } from "@/app/onboarding/age";
import {
  stepRefusalReason,
  stepViewedProps,
  type StepAnswers,
} from "@/app/onboarding/steps";

/**
 * `onboarding_step_viewed` and `onboarding_submit_failed`: where a new user
 * stopped in `/onboarding`, and whether a finishing action refused them.
 * The flow needs Next's server actions and cannot mount offline, so the
 * payload is tested pure and the wiring is pinned at the source.
 */
const FLOW = readFileSync(
  path.join(process.cwd(), "src/app/onboarding/onboarding-flow.tsx"),
  "utf8",
);

test.describe("stepViewedProps", () => {
  test("steps 1 and 2 have a position before a persona, but no total", () => {
    expect(stepViewedProps(1, null)).toEqual({
      step: 1,
      step_number: 1,
      step_count: null,
      persona: null,
    });
    expect(stepViewedProps(2, null)).toEqual({
      step: 2,
      step_number: 2,
      step_count: null,
      persona: null,
    });
  });

  test("the player's run counts by position across the skipped guardian step", () => {
    expect(stepViewedProps(3, "play")).toMatchObject({
      step: 3,
      step_number: 3,
      step_count: 5,
    });
    expect(stepViewedProps(5, "play")).toMatchObject({
      step: 5,
      step_number: 4,
      step_count: 5,
    });
    expect(stepViewedProps(6, "play")).toMatchObject({
      step: 6,
      step_number: 5,
      step_count: 5,
    });
  });

  test("the guardian step is 3 of 3; the coach's run is 2 long", () => {
    expect(stepViewedProps(4, "junior")).toEqual({
      step: 4,
      step_number: 3,
      step_count: 3,
      persona: "junior",
    });
    expect(stepViewedProps(2, "coach")).toMatchObject({
      step_number: 2,
      step_count: 2,
    });
  });

  test("carries the step, its position and the persona — nothing typed", () => {
    expect(Object.keys(stepViewedProps(6, "play")).sort()).toEqual([
      "persona",
      "step",
      "step_count",
      "step_number",
    ]);
  });
});

test.describe("isAgeRefusal", () => {
  test("matches both age-gate refusals and nothing else", () => {
    expect(isAgeRefusal(AGE_REFUSAL.child)).toBe(true);
    expect(isAgeRefusal(AGE_REFUSAL.teen)).toBe(true);
    expect(isAgeRefusal(DOB_ERROR)).toBe(false);
    expect(isAgeRefusal("We couldn't save that. Try again.")).toBe(false);
  });
});

test.describe("onboarding-flow wiring", () => {
  test("the guardian's finish sends onboarding_completed before its action", () => {
    // 2026-12-21: a new sign-up went 1 → 2 → 4 → /dashboard and no
    // `onboarding_completed` arrived — only the player's finish captured it.
    const guardian = FLOW.slice(
      FLOW.indexOf("const submitGuardian = () => {"),
      FLOW.indexOf("finishGuardianOnboarding({"),
    );
    expect(guardian).toContain(
      'track("onboarding_completed", { path: "guardian", persona: "junior" });',
    );
    // The persona only: nothing the guardian typed or ticked rides along.
    const sent = guardian.match(/track\("onboarding_completed",[^)]*\)/g);
    expect(sent).toEqual([
      'track("onboarding_completed", { path: "guardian", persona: "junior" })',
    ]);
  });

  test("every page turn sends onboarding_step_viewed from the step", () => {
    expect(FLOW).toMatch(
      /track\("onboarding_step_viewed", stepViewedProps\(step, personaRef\.current\)\);\s*\}, \[step\]\);/,
    );
  });

  test("every action refusal goes through failSubmit, never setError alone", () => {
    expect(FLOW).not.toContain("setError(result.error)");
    expect(FLOW.match(/failSubmit\(result\.error\)/g)).toHaveLength(4);
  });

  test("a submit failure sends the step and persona only, and skips the age gate", () => {
    const sends = FLOW.match(/track\("onboarding_submit_failed",[^)]*\)/g);
    expect(sends).toEqual([
      'track("onboarding_submit_failed", { step, persona })',
    ]);
    expect(FLOW).toMatch(
      /if \(!isAgeRefusal\(message\)\) \{\s*track\("onboarding_submit_failed"/,
    );
  });
});

/**
 * `onboarding_step_refused`: a Continue that refused a press. A sleeping
 * button fires no click, so a sign-up who tapped step 1's Continue five times
 * on 2026-12-11 (Android, no step change) left nothing that said which check
 * held them. These pin the slug each check sends and that nothing typed rides
 * along.
 */
const ALL: StepAnswers = {
  firstName: true,
  lastName: true,
  dob: true,
  dobIncomplete: false,
  persona: true,
  college: true,
  recordingSource: true,
  acquisitionSource: true,
  playerName: true,
  classYear: true,
  consent: true,
};
const without = (patch: Partial<StepAnswers>): StepAnswers => ({
  ...ALL,
  ...patch,
});

test.describe("stepRefusalReason", () => {
  test("step 1 names the first missing field, in screen order", () => {
    expect(
      stepRefusalReason(1, without({ firstName: false, dob: false })),
    ).toBe("first_name_missing");
    expect(stepRefusalReason(1, without({ lastName: false }))).toBe(
      "last_name_missing",
    );
    expect(stepRefusalReason(1, without({ dob: false }))).toBe("dob_missing");
    expect(
      stepRefusalReason(1, without({ dob: false, dobIncomplete: true })),
    ).toBe("dob_incomplete");
  });

  test("each later step names its own unanswered question", () => {
    expect(stepRefusalReason(2, without({ persona: false }))).toBe(
      "persona_missing",
    );
    expect(stepRefusalReason(3, without({ college: false }))).toBe(
      "college_missing",
    );
    expect(stepRefusalReason(5, without({ recordingSource: false }))).toBe(
      "recording_source_missing",
    );
    expect(stepRefusalReason(6, without({ acquisitionSource: false }))).toBe(
      "acquisition_source_missing",
    );
    expect(
      stepRefusalReason(4, without({ playerName: false, consent: false })),
    ).toBe("player_name_missing");
    expect(stepRefusalReason(4, without({ classYear: false }))).toBe(
      "class_year_missing",
    );
    expect(stepRefusalReason(4, without({ consent: false }))).toBe(
      "consent_missing",
    );
  });

  test("a step with every answer is not a refusal (only a press in flight)", () => {
    for (const step of [1, 2, 3, 4, 5, 6] as const) {
      expect(stepRefusalReason(step, ALL)).toBeNull();
    }
  });

  test("a step ignores answers that belong to another step", () => {
    expect(stepRefusalReason(2, without({ firstName: false }))).toBeNull();
    expect(stepRefusalReason(1, without({ persona: false }))).toBeNull();
  });
});

test.describe("onboarding_step_refused wiring", () => {
  test("sends the step, persona and slug only", () => {
    expect(FLOW.match(/track\("onboarding_step_refused",[^)]*\)/g)).toEqual([
      'track("onboarding_step_refused", { step, persona, reason })',
    ]);
  });

  test("hears presses on every step's sleeping Continue", () => {
    expect(FLOW).toContain("onPointerUp={hearRefusedPress}");
    expect(FLOW.match(/data-onboarding-continue\b/g)?.length).toBe(
      // the six Continue buttons, plus the handler's selector
      7,
    );
  });

  test("the date check's refusal is sent; the age gate's is not", () => {
    expect(FLOW).toMatch(
      /setError\(DOB_ERROR\);\s*refuse\("dob_invalid"\);\s*return;/,
    );
    expect(FLOW).not.toMatch(/refuse\([^)]*age/);
  });
});
