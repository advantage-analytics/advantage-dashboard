import { normalizedPersonName } from "@/lib/data/person-name";
import type { WorkspaceKind } from "@/lib/workspace/types";

import { formatAllowanceSpan } from "./utils";
import type {
  IdentityConfirmationScope,
  Step,
  IdentityMatchSnapshot,
  IdentityMatchStatus,
  MissingMatchRequirements,
  MatchCompletionRequirementInput,
} from "./types";

/**
 * Compare names from an import and the user-visible athlete name.
 *
 * `normalizedPersonName` decides the contract: case and whitespace are signal-
 * noise; everything else is meaning. The helper returns `requiresConfirmation`
 * for every non-exact structural difference, including empty values, initials,
 * nicknames, punctuation differences and different people.
 */
export function evaluateImportedIdentityMatch(
  match: IdentityMatchSnapshot,
): IdentityMatchStatus {
  const expectedKey = normalizedPersonName(match.athleteName);
  const importedKey = normalizedPersonName(match.importedName);

  if (!expectedKey || !importedKey) {
    return {
      ...match,
      normalizedAthleteName: expectedKey,
      normalizedImportedName: importedKey,
      matchesByName: false,
      requiresConfirmation: true,
      reason: "missing-name",
    };
  }

  const exact = expectedKey === importedKey;
  return {
    ...match,
    normalizedAthleteName: expectedKey,
    normalizedImportedName: importedKey,
    matchesByName: exact,
    requiresConfirmation: !exact,
    reason: exact ? "name-match" : "name-mismatch",
  };
}

/**
 * Build the confirmation key that must stay stable for one parse identity pair.
 *
 * The key is explicitly bound to file generation, workspace, both attribution
 * ids and both names so changing any of those invalidates a prior confirmation.
 * The typed identity names are normalized so trivial format edits keep the
 * confirmation when the person is the same.
 */
export function buildImportIdentityConfirmationKey(
  input: IdentityConfirmationScope,
): string {
  const athleteName = normalizedPersonName(input.athleteName);
  const importedName = normalizedPersonName(input.importedName);

  return [
    `workspace:${input.workspaceId}`,
    `athlete:${input.athleteId ?? ""}`,
    `importedAthlete:${input.importedAthleteId ?? ""}`,
    `athleteName:${athleteName}`,
    `imported:${importedName}`,
    `file:${input.fileGenerationId}`,
  ].join("|");
}

/**
 * Compare a parsed name and return whether it needs a user confirmation step.
 */
export function identityNeedsConfirmation(
  athleteName: string | null | undefined,
  importedName: string | null | undefined,
): boolean {
  return evaluateImportedIdentityMatch({
    athleteId: null,
    importedAthleteId: null,
    athleteName: athleteName ?? "",
    importedName: importedName ?? "",
  }).requiresConfirmation;
}

/**
 * What a missing seat answer is called. A played match has "the player" and
 * "the opponent"; a scouting match has two typed players and neither is the
 * uploader, so its seats are numbered and nothing reads "your name".
 *
 * These strings are keys as well as words: the details step marks a field
 * red by them and `jumpToMissingField()` finds it by them.
 */
export const SEAT_LABELS = {
  played: {
    playerName: "player name",
    opponentName: "opponent",
    playerHand: "player hand",
    playerBackhand: "player backhand",
    opponentHand: "opponent hand",
    opponentBackhand: "opponent backhand",
  },
  scouting: {
    playerName: "player 1 name",
    opponentName: "player 2 name",
    playerHand: "player 1 hand",
    playerBackhand: "player 1 backhand",
    opponentHand: "player 2 hand",
    opponentBackhand: "player 2 backhand",
  },
} as const;

/**
 * Required-answer collector for the match step.
 *
 * The list is pure: this is the same contract both wizard surfaces consume so
 * adding a requirement in one place can never leave the other blind.
 */
export function collectMatchCompletionRequirements(
  input: MatchCompletionRequirementInput,
): MissingMatchRequirements {
  const labels: string[] = [];

  if (!input.opponentName.trim()) labels.push("opponent");
  if (!input.hasAnySetScore) labels.push("score");
  if (!input.date) labels.push("date");

  if (!input.playerHand) labels.push("player hand");
  if (!input.playerBackhand) labels.push("player backhand");
  if (!input.opponentHand) labels.push("opponent hand");
  if (!input.opponentBackhand) labels.push("opponent backhand");

  // A scouting match asks the same answers of two typed seats, so the same
  // list is renamed by seat — and seat one's name, a field on the details
  // step there, leads it in page order whatever the provider. Nothing about
  // a scouting match is "your name".
  if (input.scouting) {
    const played: Record<string, string> = SEAT_LABELS.played;
    const seats: Record<string, string> = SEAT_LABELS.scouting;
    const renamed = labels.map((label) => {
      const key = Object.keys(played).find((k) => played[k] === label);
      return key ? seats[key] : label;
    });
    labels.length = 0;
    if (!input.playerName.trim()) labels.push(SEAT_LABELS.scouting.playerName);
    labels.push(...renamed);
  }

  if (input.isProcessingProvider) {
    if (!input.scouting && !input.playerName.trim()) {
      labels.push(input.playerSubjectIsRoster ? "player name" : "your name");
    }
    if (input.adScoring === undefined) labels.push("scoring");
    if (input.fixedCamera === undefined) labels.push("camera");
    if (input.initialTopPlayerIsPlayer1 === undefined) {
      labels.push("player1 side in video");
    }
  }

  const onlyVideoAnswers =
    labels.length > 0 &&
    labels.every((label) =>
      ["camera", "player1 side in video"].includes(label),
    );

  return {
    labels,
    onlyVideoAnswers,
  };
}

/**
 * Whether Continue is unavailable, as one value.
 *
 * Both ways forward read this: `WizardShell` disables the footer button with
 * it, and `useWizardKeys` refuses plain Enter on it. Keeping the composition
 * here — rather than inline in the flow component — is what makes "click and
 * keyboard cannot disagree" a testable statement rather than a reading of two
 * call sites. The handlers in `useUploadMatchWizard` re-check the same facts
 * at the moment of the write; this is the earlier, visible half.
 */
export function wizardContinueBlocked(input: {
  step: Step;
  /** A step-scoped busy label — probing, uploading, parsing, saving. */
  busy: boolean;
  /** The match step's unanswered-requirements gate. */
  missingMatchAnswers: boolean;
  /** `ImportIdentityState.blocked` — an unread, unconfirmed or refused import. */
  importIdentityBlocked: boolean;
  /**
   * The eligibility notice is on screen (T13) — `!eligibility.ok` on the
   * provider or file step, for any reason but `athlete-required` (step 1's
   * own picker already explains that one). Scoped to when the notice is
   * VISIBLE, the same rule `importIdentityBlocked` follows: disabling
   * Continue for a refusal with no sentence on screen would be a dead
   * control, not a gate.
   */
  eligibilityBlocked: boolean;
  /**
   * The "already uploaded this match" warning is on the details step and
   * "Upload anyway" has not been pressed (`useDuplicateMatch`). A question on
   * screen with its own answer, like the early-end one.
   */
  duplicateBlocked?: boolean;
}): boolean {
  if (input.busy) return true;
  if (input.step === "match" && input.missingMatchAnswers) return true;
  if (input.step === "match" && input.duplicateBlocked) return true;
  if (input.eligibilityBlocked) return true;
  return input.step === "file" && input.importIdentityBlocked;
}

/**
 * Refuse a trim against the workspace's remaining monthly analysis budget.
 *
 * Pure: no fetch, no React. `remainingSeconds` being `undefined` means the
 * caller has not resolved a budget yet, so there is nothing to refuse. A trim
 * that exactly consumes what is left is allowed — only strictly exceeding it,
 * or having nothing left at all, produces a refusal string.
 */
export function quotaRefusal(input: {
  remainingSeconds: number | undefined;
  neededSeconds: number;
  /** The day the allowance turns over, or null when nothing comes back. */
  resetsOn: string | null;
  workspaceKind: WorkspaceKind;
  /**
   * `VideoAllowance.kind` for the billed workspace. Two of them change the
   * words: a `season` is counted over the season, not a month, and its hours
   * do not reset; a team on `none` has no plan and no pilot, so it never had
   * hours to use up. Left out, the sentence is the monthly one.
   */
  allowanceKind?: string;
}): string | null {
  const { remainingSeconds, neededSeconds, resetsOn, workspaceKind } = input;
  const season = input.allowanceKind === "season";
  const period = season ? "season" : "month";

  if (remainingSeconds === undefined) return null;

  if (remainingSeconds <= 0) {
    if (workspaceKind === "team" && input.allowanceKind === "none") {
      return "Your team has no plan or video hours yet; its page in Settings › Teams says how to set one up.";
    }
    const used =
      workspaceKind === "team"
        ? `Your team's analysis hours for this ${period} are used up.`
        : "This month's analysis hours are used up.";
    return resetsOn && !season ? `${used} They reset on ${resetsOn}.` : used;
  }

  const neededWhole = Math.ceil(neededSeconds);
  if (neededWhole > remainingSeconds) {
    // Both figures in minutes when they are small: "needs 1.0 h but only 1.0 h
    // is left" is what two minutes over reads as in tenths of an hour, and
    // "5 min over the 0.0 h left" is the same rounding on the other number —
    // a sentence refusing on the grounds of an allowance it prints as empty.
    // Seconds under a minute for the same reason: 10 s left and 60 s over
    // both rounded to "1 min", an allowance that looked equal to the overage.
    const over = formatAllowanceSpan(neededWhole - remainingSeconds);
    // The one case the minutes floor gets wrong: under a minute left and an
    // overage that also prints "1 min" — "1 min over the 1 min left" reads as
    // two equal amounts. Only then does the remainder print in seconds.
    const remainingSpan = formatAllowanceSpan(remainingSeconds);
    const remaining =
      remainingSeconds < 60 && remainingSpan === over
        ? `${Math.max(1, Math.floor(remainingSeconds))} sec`
        : remainingSpan;
    return `This trim is ${over} over the ${remaining} left this ${period}. Shorten the selection to continue.`;
  }

  return null;
}

/**
 * The clause of a validator note that is worth a place in the requirement
 * row: everything after its first sentence, without the closing full stop.
 *
 * Notes are written lead-first ("Recorded at 30 fps. 60 fps gives more
 * accurate stats."), and the lead only restates the measured value the
 * row already shows. A note of ONE sentence has no lead to drop, so the whole
 * of it is the clause — never a slice from wherever a missing separator's
 * `indexOf` happens to land.
 */
export function noteSuggestion(note: string): string {
  const cut = note.indexOf(". ");
  const clause = cut === -1 ? note : note.slice(cut + 2);
  return clause.trim().replace(/\.$/, "");
}
