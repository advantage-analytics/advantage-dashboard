/**
 * The onboarding flow's step graph. Pure — no `react` or `next/*` imports,
 * like `answers.ts` — so the Back transitions can be pinned by an offline spec
 * without rendering the flow.
 *
 * 1 = name (1.2) · 2 = persona (1.3) · 3 = college question (1.4) ·
 * 4 = guardian step (3.1) · 5 = recording source (1.5) · 6 = heard about (1.7)
 *
 * 4 keeps its number so the guardian branch is untouched; the player's run is
 * 1 → 2 → 3 → 5 → 6, and the junior branch is 1 → 2 → 4.
 */
export type Step = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Where Back goes from each step — the step that led to it, never a step the
 * user skipped past. Both branches off the persona step (3 for "I play", 4
 * for "I manage a junior's account") return to it, so a parent who tapped the
 * wrong persona recovers without reloading. `null` on step 1: nothing is
 * before the name.
 */
const PREVIOUS: Record<Step, Step | null> = {
  1: null,
  2: 1,
  3: 2,
  4: 2,
  5: 3,
  6: 5,
};

export function previousStep(step: Step): Step | null {
  return PREVIOUS[step];
}

/**
 * The screens each persona actually walks through, in order. "Coach" finishes
 * on the persona step itself, so its run is two screens long.
 */
export type PathPersona = "play" | "junior" | "coach";

const PATH: Record<PathPersona, readonly Step[]> = {
  play: [1, 2, 3, 5, 6],
  junior: [1, 2, 4],
  coach: [1, 2],
};

/**
 * The eyebrow for a step: "Step n" until the persona is picked (the length of
 * the run isn't known yet), then "Step n of total" counted along the path that
 * persona takes. Counting by position, not by the step's own number, is what
 * keeps the player's run reading 3, 4, 5 across the skipped guardian step.
 * Steps 1 and 2 stay un-totalled: the persona is chosen ON step 2.
 */
export function stepLabel(step: Step, persona: PathPersona | null): string {
  if (!persona || step <= 2) return `Step ${step}`;
  const path = PATH[persona];
  const position = path.indexOf(step) + 1;
  return position > 0 ? `Step ${position} of ${path.length}` : `Step ${step}`;
}

export interface StepViewedProps {
  step: Step;
  step_number: number | null;
  step_count: number | null;
  persona: PathPersona | null;
}

/**
 * The `onboarding_step_viewed` payload for a screen: the step id, its 1-based
 * position on the persona's path and that path's length. Steps 1 and 2 open
 * every path, so their position is known before a persona is; the length is
 * null until one is picked. Step ids and the persona enum only — never an
 * answer typed on the screen.
 */
export function stepViewedProps(
  step: Step,
  persona: PathPersona | null,
): StepViewedProps {
  const path = persona ? PATH[persona] : null;
  const position = path ? path.indexOf(step) + 1 : step <= 2 ? step : 0;
  return {
    step,
    step_number: position > 0 ? position : null,
    step_count: path ? path.length : null,
    persona,
  };
}

/**
 * Why a step's Continue refused a press, on `onboarding_step_refused`. A
 * closed set of slugs naming the check that held, never the value behind it.
 * `dob_invalid` is the one refusal the handler raises itself (a complete date
 * `ageBand` cannot read); the age gate's refusal is not here at all, since it
 * would mark the account as a minor's (the same rule `onboarding_submit_failed`
 * keeps).
 */
export type OnboardingRefusalReason =
  | "first_name_missing"
  | "last_name_missing"
  | "dob_missing"
  | "dob_incomplete"
  | "dob_invalid"
  | "persona_missing"
  | "college_missing"
  | "recording_source_missing"
  | "acquisition_source_missing"
  | "player_name_missing"
  | "class_year_missing"
  | "consent_missing";

/** Which answers a step has, as presence flags only: nothing typed. */
export interface StepAnswers {
  firstName: boolean;
  lastName: boolean;
  dob: boolean;
  dobIncomplete: boolean;
  persona: boolean;
  college: boolean;
  recordingSource: boolean;
  acquisitionSource: boolean;
  playerName: boolean;
  classYear: boolean;
  consent: boolean;
}

/**
 * Why `step`'s Continue is asleep, read in the order the screen lists its
 * fields — or null when every answer it needs is there (a press then is only
 * one landing while an action is in flight, which is not a refusal).
 */
export function stepRefusalReason(
  step: Step,
  a: StepAnswers,
): OnboardingRefusalReason | null {
  switch (step) {
    case 1:
      if (!a.firstName) return "first_name_missing";
      if (!a.lastName) return "last_name_missing";
      if (a.dobIncomplete) return "dob_incomplete";
      return a.dob ? null : "dob_missing";
    case 2:
      return a.persona ? null : "persona_missing";
    case 3:
      return a.college ? null : "college_missing";
    case 4:
      if (!a.playerName) return "player_name_missing";
      if (!a.classYear) return "class_year_missing";
      return a.consent ? null : "consent_missing";
    case 5:
      return a.recordingSource ? null : "recording_source_missing";
    case 6:
      return a.acquisitionSource ? null : "acquisition_source_missing";
  }
}
