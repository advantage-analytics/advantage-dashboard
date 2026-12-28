/**
 * What the wizard page derives for display from the hook's state — pure, so
 * each rule can be tested without mounting the flow.
 *
 * Nothing here decides whether a match can be written. The hook re-reads the
 * same facts at the write; these only decide what the page says and whether
 * Continue is awake.
 */

import {
  CONTINUE_LABEL,
  STEP_CONFIG,
  STEP_CONFIG_PROCESSING,
  type EventPreset,
  type Step,
} from "./types";
import type { UseUploadMatchWizardReturn } from "./useUploadMatchWizard";
import type { ContinueBlockedReason } from "@/lib/analytics";
import {
  fileStepHoursNote,
  type FileStepHoursNote,
} from "@/lib/billing/checkout-view";

type WhoPlayed = UseUploadMatchWizardReturn["whoPlayed"];
type Eligibility = UseUploadMatchWizardReturn["eligibility"];

/**
 * Whose match this is, for "Drop Marcus's video here" and "Marcus at the
 * start". Null when it is the uploader's own — the copy then says "your" and
 * "You". A parent's junior is named: the court-end answer is about them, and
 * "You" would ask where the parent stood. A first name, because the sentence
 * is spoken, not filed.
 */
export function subjectFirstNameOf({
  whoPlayed,
  preset,
  playerName,
}: {
  /** Only the subject is read, so a caller holding just that can pass it. */
  whoPlayed: Pick<WhoPlayed, "subject"> &
    Partial<Pick<WhoPlayed, "uploaderName" | "uploaderIsPlayer">>;
  preset: EventPreset | null;
  playerName: string;
}): string | null {
  const name =
    whoPlayed.subject?.kind === "roster"
      ? whoPlayed.subject.name
      : preset
        ? playerName
        : whoPlayed.uploaderIsPlayer === false
          ? (whoPlayed.uploaderName ?? "")
          : "";
  return name.trim().split(/\s+/)[0] || null;
}

/** The step's title and lede. */
export function stepHeading({
  step,
  isProcessingProvider,
  line,
  subjectFirstName,
}: {
  step: Step;
  isProcessingProvider: boolean;
  /** A preset IS the line it came from. */
  line: EventPreset | null;
  subjectFirstName: string | null;
}): { title: string; description: string } {
  return {
    ...STEP_CONFIG[step],
    ...(isProcessingProvider ? STEP_CONFIG_PROCESSING[step] : undefined),
    // When the slot was the starting point there is nothing to offer, so the
    // title tells the truth of the step: the score is the only thing left to
    // type, and the subline credits the lineup (design 7c).
    ...(line && step === "match"
      ? {
          title: "The score.",
          description: `${subjectFirstName ?? line.playerName}'s${
            line.round ? ` ${line.round}` : ""
          } line${line.eventName ? ` at ${line.eventName}` : ""} — the lineup filled the rest.`,
        }
      : undefined),
  };
}

/**
 * What the file step says about hours. They are the news there in a few cases
 * only — see `fileStepHoursNote()`. Never on the import path: an export is
 * free.
 */
export function wizardHoursNote(
  wizard: Pick<
    UseUploadMatchWizardReturn,
    | "plansActive"
    | "isProcessingProvider"
    | "quotaPlanId"
    | "remainingQuotaSeconds"
    | "uploadedFile"
    | "videoProbe"
    | "quotaPastDue"
    | "quotaFreeMatchSeconds"
  >,
): FileStepHoursNote {
  return fileStepHoursNote({
    enabled: wizard.plansActive && wizard.isProcessingProvider,
    plan: wizard.quotaPlanId,
    remainingSeconds: wizard.remainingQuotaSeconds,
    videoSeconds: wizard.uploadedFile
      ? wizard.videoProbe?.durationSeconds
      : null,
    pastDue: wizard.quotaPastDue,
    freeMatchSeconds: wizard.quotaFreeMatchSeconds,
  });
}

export function continueLabelFor(step: Step, isCreating: boolean): string {
  return isCreating ? "Saving…" : CONTINUE_LABEL[step];
}

/**
 * May a returning visit open on the file step instead of step 1? Only when
 * the stored source is the one resumed, nobody has to be chosen in the For
 * field (a team's who-played answer lives in memory only), and step 1 was
 * continued past with Format answered Singles. Without that last fact the
 * resume would skip the Format question — the doubles refusal — entirely.
 */
export function resumesPastSource(facts: {
  resumedProvider: boolean;
  askWhoPlayed: boolean;
  formatAnswered: string | null;
}): boolean {
  return (
    facts.resumedProvider &&
    !facts.askWhoPlayed &&
    facts.formatAnswered === "singles"
  );
}

type BusyFacts = Pick<
  UseUploadMatchWizardReturn,
  | "step"
  | "selectedProvider"
  | "discipline"
  | "whoPlayed"
  | "uploadedFile"
  | "isProbing"
  | "isUploading"
  | "isCreating"
  | "parsingState"
  | "formData"
  | "minTrimSeconds"
>;

/**
 * What the step is waiting on, or `null` when it is free to continue. The one
 * list of those conditions: the footer's `stepBusyLabel` and the analytics
 * slug (`continueBlockedReason`) both read it.
 */
function stepBusyReason(
  wizard: BusyFacts,
  trimSelected: number,
): ContinueBlockedReason | null {
  const {
    uploadedFile,
    isProbing,
    isUploading,
    isCreating,
    parsingState,
    formData,
  } = wizard;
  switch (wizard.step) {
    // The hook refuses Continue on the same three conditions.
    case "provider":
      if (!wizard.selectedProvider) return "no_source";
      if (wizard.whoPlayed.required && !wizard.whoPlayed.subject)
        return "no_player";
      return wizard.discipline === "doubles" ? "doubles" : null;
    case "file":
      if (!uploadedFile) return "no_file";
      return isProbing || isUploading || parsingState.isParsing
        ? "checking_file"
        : null;
    case "trim":
      if (!uploadedFile?.file) return "no_file";
      if (isProbing) return "checking_file";
      if (trimSelected < wizard.minTrimSeconds) return "window_too_short";
      if (formData.fixedCamera === undefined) return "camera_unanswered";
      return formData.initialTopPlayerIsPlayer1 === undefined
        ? "camera_position_unanswered"
        : null;
    case "match":
      if (!uploadedFile) return "no_file";
      if (isUploading) return "checking_file";
      return isCreating ? "saving" : null;
  }
}

/**
 * Work in progress, per step: `null` when the step is free to continue, `""`
 * when it is waiting silently, a sentence when the footer should say why.
 * Separate from the missing-fields list because these are states to wait out
 * rather than fields to fill, and they read differently.
 */
export function stepBusyLabel(
  wizard: BusyFacts,
  trimSelected: number,
): string | null {
  const reason = stepBusyReason(wizard, trimSelected);
  if (reason === null) return null;
  // Steps 1 to 3 say nothing in the footer: the fields, the zone, the row and
  // the two camera questions carry their own state (Doubles brings its own
  // refusal strip), and Continue sleeps at 40% until they are answered.
  if (wizard.step !== "match") return "";
  if (reason === "no_file") return "Pick the file again on step 2";
  return reason === "checking_file" ? "Validating file…" : "Saving…";
}

/**
 * Did a press land on this box? The sleeping Continue has no pointer events
 * of its own (`advButton()`), so the footer row hears the press and asks.
 */
export function pressIsInside(
  box: { left: number; right: number; top: number; bottom: number },
  x: number,
  y: number,
): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/**
 * Why Continue is asleep, as the slug `upload_continue_blocked` sends — or
 * null when it is awake. Read in the same order `wizardContinueBlocked`
 * decides in (the step's busy state, the early-end question, eligibility,
 * the import identity), so the slug names the gate that is actually holding.
 * Analytics only: nothing on screen reads it.
 */
export function continueBlockedReason(
  wizard: BusyFacts,
  trimSelected: number,
  gates: {
    continueDisabled: boolean;
    missingMatchAnswers: boolean;
    rosterLoading: boolean;
    eligibilityBlocked: boolean;
    importIdentityBlocked: boolean;
    duplicateBlocked?: boolean;
  },
): ContinueBlockedReason | null {
  if (!gates.continueDisabled) return null;
  const busy = stepBusyReason(wizard, trimSelected);
  if (busy !== null) return busy;
  if (wizard.step === "match" && gates.missingMatchAnswers)
    return "score_check";
  if (wizard.step === "match" && gates.duplicateBlocked)
    return "duplicate_match";
  if (gates.rosterLoading) return "roster_loading";
  if (gates.eligibilityBlocked) return "eligibility";
  if (wizard.step === "file" && gates.importIdentityBlocked)
    return "import_identity";
  return "unknown";
}

/**
 * A roster that has not answered yet is not a roster that failed.
 *
 * Both arrive as `roster: null` and both refuse as `roster-unknown`, which is
 * right for the GATE — nobody should continue against an unknown roster. It is
 * wrong for the NOTICE: on every preset flow and every `?player=` link the
 * athlete is known on the first render while the RPC is still in flight, so
 * the banner would say "We couldn't load the roster. Try again." about a
 * request that has not failed, complete with a Retry button, on the coach's
 * normal path. `whoPlayed.loadFailed` is the hook's own answer to which of the
 * two this is.
 */
export function rosterStillLoading(
  eligibility: Eligibility,
  whoPlayed: WhoPlayed,
): boolean {
  return (
    !eligibility.ok &&
    eligibility.reason === "roster-unknown" &&
    !whoPlayed.loadFailed
  );
}

/**
 * Is the eligibility refusal on screen right now — the same "notice decides
 * the gate" rule as the identity question (T7). Shown on the two steps a fresh
 * Source, a preset File and a resumed File entry can all land on before
 * anything else is answered: step 1 (nothing chosen yet) and step 2 (a preset
 * or a resumed draft opens here directly, past step 1's picker).
 *
 * `athlete-required` is excluded: step 1's own roster picker (or the absence of
 * one, in a personal workspace) IS that explanation, and a second banner saying
 * the same thing would be noise, not help.
 *
 * `pending-approval` on step 1 is excluded the same way: the Source row's grey
 * note under Advantage Intelligence already says it, email included. Continue
 * stays off regardless — the gate reads the refusal, not the notice.
 */
export function eligibilityNoticeShown({
  step,
  eligibility,
  whoPlayed,
}: {
  step: Step;
  eligibility: Eligibility;
  whoPlayed: WhoPlayed;
}): boolean {
  return (
    (step === "provider" || step === "file") &&
    !eligibility.ok &&
    eligibility.reason !== "athlete-required" &&
    !(step === "provider" && eligibility.reason === "pending-approval") &&
    !rosterStillLoading(eligibility, whoPlayed)
  );
}
