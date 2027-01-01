"use client";

/**
 * Custom hook for managing Upload Match wizard state and logic
 *
 * Orchestrates the multi-step upload wizard, including:
 * - Step navigation
 * - File upload via the upload service
 * - Form data persistence
 * - Match creation
 */

import {
  trackContinueRefused,
  trackFormatSelected,
  trackUploadChoiceChanged,
  trackVideoRejected,
  trackVideoSelected,
} from "./upload-analytics";
import type { Discipline } from "@/lib/schedule/types";
import { resumesPastSource } from "./wizard-view";
import { useAdminWizardMode } from "./admin-mode";
import {
  canSaveRosterStyle,
  styleSaveChecked,
  styleSaveOffer,
} from "./style-save-offer";
import { saveRosterPlayerStyle } from "@/components/dashboard/team/roster-actions";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { normalizedPersonName } from "@/lib/data/person-name";
import { capitalize } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  getProviderStrategy,
  getProviderKind,
  isProviderSupported,
  IProcessingProviderStrategy,
  ProviderId,
  ProviderKind,
  ValidationResult,
} from "@/lib/services/upload";
import { getParser, hasParser } from "@/lib/services/upload/parsers";
import {
  DEFAULT_PROVIDER_ID,
  resolveStartingProvider,
} from "./resolve-starting-provider";
import {
  createProcessingJob,
  uploadAndSubmitVideo,
  type VideoUploadEvent,
} from "@/lib/services/splitstep/submit-match-video";
import { freeHoursReturnOn } from "@/lib/services/splitstep/config";
import {
  allowanceFor,
  allowanceResetsOn,
} from "@/lib/services/splitstep/allowance";
import {
  accountTypeFor,
  hasPaidMatch,
  readCheckSeconds,
  NO_CREDITS,
  readCreditBalance,
  readProgramUsedSeconds,
  scopeToAllowance,
  sumUsedSeconds,
  type HoursLeft,
} from "@/lib/services/splitstep/quota";
import type { CreditsAdded } from "@/components/dashboard/credits/add-hours-dialog";
import type { CheckoutResult } from "@/lib/billing/checkout-view";
import { planStandingFor, teamMeterSuffix } from "@/lib/billing/plan-copy";
import {
  creditKindForPlan,
  FREE_MATCH_HOURS,
  planHoursSeconds,
  plansHaveBegun,
  plansOnSale,
  type PersonalPlanId,
} from "@/lib/billing/plans";
import { verifyOffer, type VerifyOffer } from "./verify-offer";
import { planFor } from "@/lib/user/plan";
import { secondsLeft } from "@/lib/data/usage-format";
import { SUBMISSION_RESPONSE_INTERRUPTED_MESSAGE } from "@/lib/admin/uploads/types";
import { adminUploadApproval } from "@/lib/admin/uploads/approval";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import type { Workspace } from "@/lib/workspace/types";
import type { ProgramApprovalReading } from "@/lib/workspace/upload-eligibility";
import type {
  RosterFullRow,
  RosterPlayerOption,
} from "@/lib/data/roster-shared";
import {
  draftResumeStep,
  eligibleRosterOptions,
  identityAthleteFor,
  rosterSubjectOrNull,
  scoutingSubjectOffered,
  seedIsDraftsOwnSubject,
  wizardUploadEligibility,
  type MatchSubject,
  type OwnProfileRow,
  type RosterSubject,
  type SeedSubject,
  type WizardEligibility,
} from "./subject-eligibility";
import {
  Step,
  FormData as MatchFormData,
  UploadedFile,
  ParsingState,
  VideoProbeSummary,
  DEFAULT_FORM_DATA,
  videoCheckOf,
  withoutVideoCheck,
  STEP_ORDER_BY_KIND,
  NO_FORMAT_DEFAULTS,
  presetLineKey,
  workspaceFormatDefaults,
  type EventPreset,
  type WorkspaceFormatDefaults,
  type LineOffer,
  type MatchDraft,
  type IdentityMatchStatus,
  type OpponentTeamProgram,
} from "./types";
import {
  opponentTeamColumns,
  opponentTeamIsEmpty,
  opponentTeamUpdate,
} from "./opponent-team";
import { opponentIsTeammate, teammateSeat } from "./teammates";
import {
  EMPTY_PLAYER_TEAM,
  courtEndAnswerOutdated,
  courtEndAnsweredFor,
  courtEndAnsweredForOnLeave,
  resolveScoutingSeats,
  type ScoutingSeatIds,
  scoutingImportSeatFields,
  scoutingImportSeatsRefusal,
  type CourtEndAnsweredFor,
} from "./scouting-seats";
import { scoutingRefillUpdate, type ScoutingRefill } from "./scouting-refill";
import {
  deleteMatchDraft,
  deleteMatchDraftsForMatch,
  saveMatchDraft,
} from "@/lib/wizard/actions";
import { draftTargetMatchId } from "@/lib/wizard/draft-target";
import { actionRejectedWith } from "@/lib/ui/action-rejected";
import {
  playedSets,
  scoreSetsFrom,
  setsResult,
  type RawMatchScore,
} from "@/lib/ui/score-format";
import { announceUploadFailure, type CreatedMatch } from "./upload-progress";
import {
  determineWinner,
  buildMatchData,
  getAdjustedScores,
  playedSetCount,
  formatFileSize,
  clearStorageData,
  loadFormDataFromStorage,
  loadUploadedFileFromStorage,
  saveFormDataToStorage,
  storedScoutingForm,
  STORAGE_KEYS,
  MatchMetadata,
} from "./utils";
import {
  asksIfEndedEarly,
  isStoppedResult,
  presetTiebreaks,
  sameRecordedScore,
  scoreCheckAnswered,
  scoreGames,
  scoreUndecided,
  updateScoreState,
  type ScoreArrayField,
} from "./score-state";
import {
  buildImportIdentityConfirmationKey,
  collectMatchCompletionRequirements,
  evaluateImportedIdentityMatch,
  quotaRefusal,
} from "./validation";
import { surfaceToCourtType } from "./court-options";

/**
 * How far the window start may travel, in seconds, before the top-player
 * answer stops describing the frame it was given for.
 *
 * `initialTopPlayerIsPlayer1` is camera-relative and describes the FIRST FRAME
 * OF THE SELECTED WINDOW (`docs/ui-revamp-guardrails.md` §4). Move the start
 * across a changeover and the answer silently inverts, which attributes every
 * statistic to the wrong player with nothing looking broken on screen — so the
 * rule fails safe: a false clear costs one click, a false keep costs the match.
 *
 * Thirty seconds, because it is longer than every fine-positioning step the
 * trim step offers (one frame, a 1 s Shift-nudge, a ±10 s jump), so hunting for
 * the first serve never trips it; and shorter than a change of ends (~90 s) and
 * the shortest game (~3 min), so the one move that CAN flip the answer —
 * repositioning across a changeover — cannot slip under it. Clearing on a
 * one-frame nudge would only train a reflex re-click without a second look at
 * the frame, which produces the same wrong answer this rule exists to prevent.
 */
export const TOP_PLAYER_ANSWER_RESET_SECONDS = 30;

/**
 * Both camera answers, dropped — never defaulted.
 *
 * `fixedCamera` describes the whole recording and `initialTopPlayerIsPlayer1`
 * its first frame (`docs/ui-revamp-guardrails.md` §3.1, §4), so a DIFFERENT
 * recording invalidates both. `handleTrimChange` drops the top-player answer
 * when the window start travels; that rule alone was not enough, because
 * swapping the video never moves a handle — it rewrites the window from
 * `onVideoPick`, so the drift rule never runs and the question would render as
 * already answered, for a frame from the previous file.
 */
const CLEARED_CAMERA_ANSWERS = {
  fixedCamera: undefined,
  initialTopPlayerIsPlayer1: undefined,
} as const;

/**
 * What `startOver()` returns to `DEFAULT_FORM_DATA` — and nothing else.
 *
 * Everything here was set up for ONE player: their name and style, the
 * opponent as seen from their side, the score in their order, and the video
 * check (the window and both camera answers, which are read relative to
 * player 1 — `docs/ui-revamp-guardrails.md` §4). A different player makes
 * every one of them suspect. The match's own facts — event, round, format,
 * scoring, date, court — describe the match whoever played it, and stay.
 *
 * The camera answers go back to `undefined`, never to a boolean: unanswered
 * is not "no" (§3.1).
 */
const START_OVER_FIELDS = [
  "playerName",
  "playerHand",
  "playerBackhand",
  "playerStyleSource",
  "saveStyleChoice",
  "opponentName",
  "opponentSource",
  "opponentPlayerId",
  "opponentHand",
  "opponentBackhand",
  "opponentStyleSource",
  "opponentProgramKey",
  "opponentSchool",
  // The "their team" field — an answer about THIS opponent, so it goes with
  // them. Distinct from the line's pair above (`types.ts`).
  "opponentTeamProgram",
  "opponentTeamSchool",
  "opponentTeamSource",
  // Seat one's school on a scouting match — an answer about that player.
  "playerTeamProgram",
  "playerTeamSchool",
  "playerTeamSource",
  "playerScores",
  "opponentScores",
  "playerTiebreaks",
  "opponentTiebreaks",
  "numberOfSets",
  "result",
  "retiredSide",
  "stopReason",
  "matchTiebreakConfirmed",
  "videoStartSeconds",
  "videoEndSeconds",
  "fixedCamera",
  "initialTopPlayerIsPlayer1",
] as const satisfies readonly (keyof MatchFormData)[];

/**
 * The half of {@link START_OVER_FIELDS} that a change INTO or OUT OF Scouting
 * returns to its defaults: seat two and the score. The other half (seat one's
 * name, school and style, and the court end) `chooseMatchSubject` settles
 * itself.
 *
 * A scouting match's two players and the score between them are not answers
 * about a match one of ours played, nor the other way round: kept, our
 * opponent would be saved as a scouted player, or a stranger's result as our
 * athlete's own. Between two roster players nothing here moves.
 */
const MATCHUP_FIELDS = [
  "opponentName",
  "opponentSource",
  "opponentPlayerId",
  "opponentHand",
  "opponentBackhand",
  "opponentStyleSource",
  "opponentProgramKey",
  "opponentSchool",
  "opponentTeamProgram",
  "opponentTeamSchool",
  "opponentTeamSource",
  "playerScores",
  "opponentScores",
  "playerTiebreaks",
  "opponentTiebreaks",
  "numberOfSets",
  "result",
  "retiredSide",
  "stopReason",
  "matchTiebreakConfirmed",
] as const satisfies readonly (typeof START_OVER_FIELDS)[number][];

/** `fields` at their defaults, arrays copied, never shared. */
function defaultsOf(
  fields: readonly (keyof MatchFormData)[],
): Partial<MatchFormData> {
  const reset: Record<string, unknown> = {};
  for (const field of fields) {
    const value = DEFAULT_FORM_DATA[field];
    reset[field] = Array.isArray(value) ? [...value] : value;
  }
  return reset as Partial<MatchFormData>;
}

/** {@link START_OVER_FIELDS} at their defaults. */
function startOverDefaults(): Partial<MatchFormData> {
  return defaultsOf(START_OVER_FIELDS);
}

/**
 * What a form that was a scouting match loses when it is one no longer: its
 * two players, their schools and styles, and the score. The same answers
 * `chooseMatchSubject` drops on the way out of Scouting. The video check is
 * not here — the recording is still the recording, and the court-end answer
 * is each caller's to clear.
 */
function scoutingLapsedDefaults(): Partial<MatchFormData> {
  return { ...withoutVideoCheck(startOverDefaults()), ...EMPTY_PLAYER_TEAM };
}

/**
 * What a PinnedLineBar line swap returns to `DEFAULT_FORM_DATA` — the answers
 * given about line A's PEOPLE, which the new line's seed does not rewrite.
 *
 * A swap is not a start-over: the event facts, date and format come from the
 * new line, and the trim window and `fixedCamera` describe the recording, not
 * who is in it, so they stay. The top-player answer is camera-relative — "were
 * YOU at the top" — and "you" just changed (`docs/ui-revamp-guardrails.md`
 * §4); the styles and the opponent's roster id belong to line A's players; the
 * tiebreaks belong to a score the new line may rewrite. The top-player answer
 * goes back to `undefined`, never to a boolean (§3.1).
 * See `docs/investigations/2026-09-23-pinned-line-swap-carries-answers.md`.
 */
const LINE_SWAP_FIELDS = [
  "initialTopPlayerIsPlayer1",
  "playerHand",
  "playerBackhand",
  "playerStyleSource",
  "saveStyleChoice",
  "opponentHand",
  "opponentBackhand",
  "opponentStyleSource",
  "opponentPlayerId",
  // Line A's opponent's team. Line B names a different opponent, and an empty
  // field is what lets the save fall back to line B's own program.
  "opponentTeamProgram",
  "opponentTeamSchool",
  "opponentTeamSource",
  "playerTiebreaks",
  "opponentTiebreaks",
] as const satisfies readonly (keyof MatchFormData)[];

/** Name, size and mtime — enough to tell one picked recording from another. */
function videoSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export interface ImportIdentityState {
  /** Original parser perspective, never rewritten by display-name edits. */
  parsedNames: { playerName: string; opponentName: string } | null;
  comparison: IdentityMatchStatus | null;
  confirmed: boolean;
  rejected: boolean;
  blocked: boolean;
  message: string | null;
  confirm: () => void;
  reject: () => void;
  /** Withdraw the answer and ask again — the step blocks until it is re-answered. */
  change: () => void;
}

/**
 * Turn a refused write into a sentence the player can act on.
 *
 * `42501` is insufficient_privilege, and on `matches` it arrives from two very
 * different places. The guard triggers — `matches_block_client_regraft` —
 * raise it deliberately, with a written explanation of what they refused:
 * filing under a program you do not belong to, attaching to a line you do not
 * run, or naming somebody who is not on that program's roster. That text IS
 * the answer, so it is shown as-is rather than buried under "Database error:",
 * which is how a coach picking the wrong teammate used to be told about it.
 *
 * Postgres' own RLS wording ("new row violates row-level security policy for
 * table \"matches\"") is not something to put in front of a player, so it
 * keeps a plain sentence instead. Every other code falls through to the raw
 * message, which is still the most useful thing to show for a failure nobody
 * anticipated.
 */
function explainWriteFailure(error: {
  code?: string;
  message?: string;
  details?: string;
}): string {
  const message = error.message?.trim() ?? "";

  if (error.code === "42501") {
    if (!message || message.toLowerCase().includes("row-level security")) {
      return (
        "You do not have permission to save this match here. If you were " +
        "filing it for a teammate, pick them from the roster and try again."
      );
    }
    // The triggers write lowercase sentences, the way an error message reads
    // inside SQL. Give it a capital so it reads as UI copy.
    return capitalize(message);
  }

  // `guard_schedule_result`: the line was answered without a match (a default,
  // a withdrawal, a forfeit) between the offer and the save.
  if (message.includes("Clear the saved outcome")) {
    return (
      "That line already has a result saved in Schedule. Detach it to save " +
      "this as a one-off, or clear the result in Schedule first."
    );
  }

  return `Database error: ${message || error.details || JSON.stringify(error)}`;
}

/**
 * Undo the match row this wizard just created, and report what it left behind.
 *
 * Both rollback sites below delete the row and then announce the failure, and
 * the announcement carries a link to that row — so the delete's outcome IS the
 * answer to "is there still a match to open?". `.select("id")` is what makes
 * that outcome legible: PostgREST returns `error: null` for a DELETE that RLS
 * filtered down to nothing, so without the projection a refused rollback and a
 * completed one are indistinguishable, and the toast would guess wrong in one
 * direction or the other.
 *
 * Returns true when the row is confirmed gone.
 */
async function rollbackCreatedMatch(
  supabase: ReturnType<typeof createClient>,
  matchId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("matches")
    .delete()
    .eq("id", matchId)
    .select("id");

  if (error) {
    console.error("Match rollback failed:", error);
    return false;
  }
  return (data?.length ?? 0) > 0;
}

/**
 * The rollback-then-announce ritual both failure sites share: undo the match
 * row (unless it predates this upload), then dispatch `match-upload-failed`
 * with `matchId` attached ONLY if a viewable row survived — and, when the row
 * is gone, `removedMatchId`, so a screen still showing that match can tell the
 * rollback was its own rather than a late one from an earlier run. One function so
 * the invariant the comments above describe — a dead link is worse than no
 * link — cannot drift between the two catch blocks.
 */
async function rollbackAndAnnounceFailure(params: {
  supabase: ReturnType<typeof createClient>;
  matchId: string;
  /** True when the row predates this upload and must never be deleted. */
  reusingMatch: boolean;
  error: string;
}): Promise<void> {
  const { supabase, matchId, reusingMatch, error } = params;
  const matchIsViewable = reusingMatch
    ? true
    : !(await rollbackCreatedMatch(supabase, matchId));
  window.dispatchEvent(
    new CustomEvent("match-upload-failed", {
      detail: {
        ...(matchIsViewable ? { matchId } : { removedMatchId: matchId }),
        error,
      },
    }),
  );
}

/**
 * The flow the progress bar starts on, before anyone has chosen anything.
 *
 * Read off DEFAULT_PROVIDER_ID's kind so the first paint draws the same number
 * of segments the mount effect is about to select. See `progressKind`.
 */
const DEFAULT_PROVIDER_KIND: ProviderKind = DEFAULT_PROVIDER_ID
  ? getProviderKind(DEFAULT_PROVIDER_ID)
  : "import";

export interface UseUploadMatchWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Fired once the match row is committed, before the wizard is dismissed.
   *
   * `onOpenChange(false)` alone cannot tell "the user backed out" from "the
   * match was created" — the modal doesn't care, but the full-page flow has to
   * show a success state for one and navigate away for the other.
   */
  onCreated?: (match: CreatedMatch) => void;
  /**
   * Video transfer lifecycle, for whoever is still on screen to render.
   *
   * The wizard unmounts the moment a match is created, but the upload keeps
   * running in a background closure for up to a couple of hours. So progress
   * cannot live in this hook's state — it has to be handed to an owner that
   * outlives the wizard, which is what this is for.
   */
  onVideoUpload?: (event: VideoUploadEvent) => void;
  /**
   * Set in a team workspace: the event line this upload belongs to.
   *
   * When present the wizard stops being a match CREATOR and becomes a match
   * FILLER — the line already exists, so provider, players, date, surface,
   * format and often the score all arrive answered, and the only thing left is
   * the video and the two questions no lineup can know.
   */
  preset?: EventPreset | null;
  /**
   * A saved draft to resume. Seeds the form, the source and the step; the
   * file has to be picked again, so a video flow lands on the file step.
   */
  draft?: MatchDraft | null;
  /**
   * A source named by the link that opened the wizard (`?source=`).
   *
   * It preselects the Source field and **does not skip step one**. That step
   * is not a provider picker — it asks three things, and one of them is For,
   * the field that decides `matches.player1_id`. A wrong id there does not
   * mislabel a row, it hands read access to the wrong person and attributes
   * every statistic to them (see `SourceStepContent`'s Attribution note), so
   * nothing may carry a viewer past it unreviewed.
   *
   * Ranked below a preset and a draft, which each carry a whole match, and
   * above the stored provider, which is a stale choice where this is a fresh
   * one. Not persisted, for the same reason the default is not: arriving by
   * link is not the same as having chosen in the picker.
   */
  initialProvider?: ProviderId | null;
  /**
   * The source the viewer's onboarding answer points at
   * (`providerForRecordingSource(viewer.recordingSource)`), or null when they
   * said "none" or never answered.
   *
   * Ranked BELOW the stored provider, not above it: the answer was given once,
   * about recording in general, and a choice made in the picker since is the
   * better evidence. Like `initialProvider` it only preselects Source — step
   * one still opens — and it is never persisted. See `resolveStartingProvider`.
   */
  preferredProvider?: ProviderId | null;
  /**
   * A player named by the link that opened the wizard (`?player=`), already
   * checked against the active program's roster server-side.
   *
   * Same rank and the same limit as `initialProvider`: it answers the For
   * field and nothing else — Source is still asked, and step one still opens.
   *
   * `playerId` is a `program_players.id`, which is what `player1_id` wants for
   * a roster athlete. A miss resolves to null on the server and opens an
   * unseeded wizard; nothing here may fall back to the uploader's own login
   * id, which is the attribution bug `MatchSubject` exists to prevent.
   *
   * Or `{ kind: "scouting" }`, from a resumed draft that saved it and whose
   * author may still scout here (`draftScoutingSubject()`). It names nobody.
   */
  initialSubject?: SeedSubject | null;
  /**
   * The existing scouting match whose video is being uploaded again, already
   * checked by the page (`getScoutingRefillTarget()`). Comes with
   * `initialSubject: { kind: "scouting" }` and never with a preset.
   *
   * The flow opens on the file step with the stored answers filled in, the
   * subject and the source are settled (the match exists), and Save updates
   * this row. With a `draft`, the draft's answers stand in for the stored
   * ones and the target stays the same.
   */
  scoutingRefill?: ScoutingRefill | null;
}

/**
 * The video-upload event stream.
 *
 * Defined in `lib/services/splitstep/submit-match-video.ts` now that two
 * wizards emit it, and re-exported here so existing importers do not move.
 */
export type {
  VideoUploadEvent,
  VideoUploadProgress,
} from "@/lib/services/splitstep/submit-match-video";

/**
 * One roster row offered by the who-played picker.
 *
 * `playerId` is `program_players.id` — the id a roster player's matches carry,
 * claimed or not (see `program_roster_full`). It is NOT a login id, and the two
 * must never be swapped: `player1_id` is half the SELECT policy on `matches`.
 * `userId` — the login that claimed this profile, when one has — is used only
 * to drop the uploader's own row; "Myself" already stands for them.
 *
 * The shape (and the filter/name-fallback/sort that produces it) is
 * `roster-shared.ts`'s, shared with `getLadder()`.
 */
export type RosterOption = RosterPlayerOption & {
  /**
   * The address an open invitation is waiting on, when the profile has one
   * out. The roster picker draws that person as a dashed ring and their email
   * until they claim the profile — the invite is the only thing that says who
   * they are yet. Null with no open invite, and always null for a viewer the
   * `program_invites` policy does not admit (players), who see the same row
   * without the invite state.
   */
  invitedEmail: string | null;
};

/**
 * WHOSE match a team upload records — defined beside the pure eligibility
 * wiring in `subject-eligibility.ts`, re-exported here so the picker and the
 * route keep importing it from the hook. See that file for why `self` is not
 * an answer in a team workspace.
 */
export type { MatchSubject, RosterSubject, SeedSubject, WizardEligibility };

export interface UseUploadMatchWizardReturn {
  adminFileResult: { state: string; matchId: string; message?: string } | null;
  // State
  step: Step;
  selectedProvider: ProviderId | null;
  /**
   * Step 1's Format answer. Singles by default; Doubles holds Continue, since
   * neither source can analyse or read a doubles match. Not stored on the
   * match or the draft: a doubles answer never leaves step 1.
   */
  discipline: Discipline;
  uploadedFile: UploadedFile | null;
  isOver: boolean;
  isCreating: boolean;
  isUploading: boolean;
  error: string | null;
  uploadError: string | null;
  formData: MatchFormData;
  /** Tags a stored form with its workspace — `saveFormDataToStorage`. */
  storageWorkspaceKey: string;
  parsingState: ParsingState;
  importIdentity: ImportIdentityState;

  // Provider flow shape
  /** Step sequence for the selected provider's kind. */
  stepOrder: Step[];
  /**
   * Segments for the progress bar. Tracks the flow you have entered rather than
   * the live selection, so choosing a provider never resizes the bar above the
   * step you are choosing it on.
   */
  progressTotalSteps: number;
  /** True when the selected provider analyses video rather than parsing a file. */
  isProcessingProvider: boolean;

  // Video analysis (processing providers only)
  videoProbe: VideoProbeSummary | null;
  videoWarnings: string[];
  /** Facts about the video that are not cautions — drawn grey. */
  videoNotes: string[];
  /** What this tab will do to the video before it uploads — drawn grey. */
  videoNotices: string[];
  /**
   * Which pick the checked video came from, 0 before the first. A new number
   * is a new pick; a resumed draft has none.
   */
  videoPick: number;
  isProbing: boolean;
  /** Provider-owned media rules, so the wizard never names a vendor. */
  minTrimSeconds: number;
  /**
   * Seconds left in this month's allowance, for the trim step's cost note.
   * Undefined while it loads, and for providers that do not bill.
   */
  remainingQuotaSeconds?: number;
  /** This month's allowance for the active workspace — 2h personal, 75h program. */
  quotaCapSeconds: number;
  /** When the allowance comes back, already formatted — "Sep 1" — or null when nothing does. */
  quotaResetsOn: string | null;
  /**
   * The two buckets behind `remainingQuotaSeconds` for a personal workspace:
   * free hours left this month, then credits. `remainingQuotaSeconds` is
   * their sum. A team's credits are always 0 — credits are personal.
   */
  quotaFreeSeconds?: number;
  quotaCreditSeconds: number;
  /** The granted part of `quotaCreditSeconds` — "added" vs "credits" in the meter. */
  quotaGrantedSeconds: number;
  /**
   * The free first match still open to a Free player: how long a video it
   * covers by itself. Apart from the buckets above, which it never adds to;
   * 0 once used, on a plan, or before plans begin.
   */
  quotaFreeMatchSeconds: number;
  /**
   * When free hours come back for the paywall and B4 — "Nov 1" — or null in
   * December, when they end Dec 31 instead of resetting.
   */
  freeHoursReturnOn: string | null;
  /**
   * The paywall dialog (B3b.5), open when non-null. `neededSeconds` is the
   * trimmed video's cost, absent when it was opened from the file step's
   * "Add hours" (B4) with no video priced yet.
   */
  paywall: {
    neededSeconds?: number;
    verifyMatch?: boolean;
    /** The verify switch's payment is the check alone, on plan hours. */
    onPlanHours?: boolean;
  } | null;
  /**
   * The last step's verify switch (`verify-offer.ts`): what the card shows
   * and what Send sends. `paywall.verifyMatch` is its payment, at Send.
   */
  verifyOffer: VerifyOffer;
  /** The player flipped the switch. */
  setVerifyChosen: (on: boolean) => void;
  /**
   * Credits can pay for this upload: the BILLED workspace (`eligibilityWorkspace`,
   * pinned to an existing match's) is personal, and this is not the admin
   * console. The active workspace is not the question.
   */
  canBuyCredits: boolean;
  openAddHours: (neededSeconds?: number) => void;
  closeAddHours: () => void;
  /** Checkout finished: count the new hours and carry on where it stopped. */
  handleCreditsAdded: (
    added: Pick<CreditsAdded, "seconds"> & Partial<CreditsAdded>,
  ) => void;
  /**
   * Plans are on sale (or this account already holds one) and this upload
   * bills a personal workspace: the paywall is the plan checkout dialog and
   * the file step carries the hours note. False keeps the beta's credit packs.
   */
  plansActive: boolean;
  /** The plan the billed personal workspace is on, a purchase made here included. */
  quotaPlanId: PersonalPlanId;
  /** `VideoAllowance.kind` for the billed workspace — which hours the meter is showing. */
  quotaAllowanceKind: string;
  /**
   * The billed personal workspace's last payment failed: its plan stays but
   * this month's plan hours wait on the card (`VideoAllowance.pastDue`).
   */
  quotaPastDue: boolean;
  /**
   * Re-read whether that payment has gone through since, and lift
   * `quotaPastDue` and restore the plan's hours in place when it has. Run on
   * the tab regaining focus and on the paywall closing; a no-op unless past
   * due, and a failed read changes nothing.
   */
  refreshPastDue: () => Promise<void>;
  /**
   * What closes a TEAM's footer meter once plans have begun — "Spring, ends
   * May 31", "Pilot ends May 31", "No plan" — or null for the beta's wording
   * and for a personal workspace.
   */
  quotaTeamSuffix: string | null;
  /** The plan checkout dialog finished: count what was bought and carry on. */
  handlePurchase: (result: CheckoutResult) => void;
  /**
   * What `users.plan` holds now, re-read after a payment that had not shown
   * up: a plan that has landed since is counted without a reload.
   */
  syncPlan: (plan: string | null, periodStart: string | null) => void;
  /** Paid, but the hours have not been confirmed yet. */
  paymentPending: boolean;
  handlePaymentPending: () => void;
  /** It turned out not to be paid: the paywall may sell again. */
  handlePaymentReleased: () => void;
  /**
   * Step 1's refusal sentence when this month's allowance is entirely spent,
   * for the provider step to render next to Advantage Intelligence. Null for
   * an import provider, while the reading loads, and whenever anything is
   * left — the trim window's own overage is raised on Continue instead.
   */
  providerQuotaRefusal: string | null;
  /** What the file picker accepts, for whichever provider is selected. */
  acceptString: string;
  requirementChips: readonly string[];
  onVideoPick: (file: File | null) => void;
  handleTrimChange: (startSeconds: number, endSeconds: number) => void;
  /**
   * The top-player answer was dropped because the window start moved past
   * {@link TOP_PLAYER_ANSWER_RESET_SECONDS} — true until it is answered again.
   * It changes what the trim step's hint says and nothing else: Continue is
   * already asleep while the answer is `undefined`, and a second gate on the
   * same fact could only disagree with the first.
   */
  topPlayerAnswerStale: boolean;
  handleRemoveVideo: () => void;

  // Step navigation
  handleProviderSelect: (providerId: string | null) => void;
  handleDisciplineSelect: (discipline: Discipline) => void;
  handleProviderContinue: () => void;
  /** Leaves the file step for whatever follows it in the kind's order. */
  handleFileContinue: () => void;
  handleTrimContinue: () => void;
  handleBack: () => void;
  /**
   * The first step this flow shows. A line preset arrives with step 1
   * answered, so it opens on the file step and Back there is Cancel.
   */
  firstStep: Step;
  /**
   * "Start over with a different player?" — back to step 1 with the subject
   * cleared and everything that was set up FOR that player cleared with it:
   * the trim window, both camera answers, the score and the players
   * ({@link START_OVER_FIELDS}). The video file, its probe, the source and
   * the match's own facts (event, date, format, court) are kept. It never
   * installs a subject — only step 1's For field does that.
   */
  startOver: () => void;
  /**
   * "Not Marcus?" on an IMPORT (SwingVision) flow — straight back to step 1,
   * no dialog. Clears only the player's own style (hand, backhand and where
   * they came from) and the "is this player 1 in the export?" answer, which
   * the next subject must give afresh. The subject itself is left for step
   * 1's For field; the opponent, score, event and date — read from the kept
   * file or typed by hand — are untouched.
   */
  resetImportPlayerAnswer: () => void;

  // The schedule offer on the details step (design 3d/7a)
  /** The lineup slot accepted with Attach, or null. */
  attachedLine: LineOffer | null;
  /** Accept an offer: fills opponent, date, court, format, scoring, event. */
  attachLine: (offer: LineOffer) => void;
  /** Empty those fields again, touching nothing typed by hand. */
  detachLine: () => void;

  // Drafts (design 11c)
  /** Write the draft row. Returns false when it could not be saved. */
  saveDraft: () => Promise<boolean>;
  draftSaving: boolean;
  /**
   * Why the last `saveDraft()` failed, or null when the last one worked.
   *
   * Lives here rather than in the component because the hook is what knows
   * the write was refused: a caller that only ever awaited the promise and
   * navigated away is the defect this exists to make impossible to repeat.
   * The wizard stays open and the answers stay in state; only the durable row
   * is missing.
   */
  draftSaveError: string | null;
  /** When the form last changed — for "Draft saved · 2 min ago". */
  lastChangedAt: number | null;

  // File handling
  setIsOver: (isOver: boolean) => void;
  handleDrop: React.DragEventHandler<HTMLDivElement>;
  handleFileChange: React.ChangeEventHandler<HTMLInputElement>;
  handleRemoveFile: () => void;

  // Form handling
  handleInputChange: (
    field: keyof MatchFormData,
    value: string | number | boolean | OpponentTeamProgram | null | undefined,
  ) => void;
  /**
   * Applies a format change after DetailsStepContent has confirmed any score
   * loss. Format reductions discard only sets outside the new format.
   */
  handleFormatChange: (bestOf: string) => void;
  /**
   * The "who played this match" question, asked ONLY in a team workspace with
   * no preset. A personal workspace has exactly one candidate (the uploader),
   * and a preset already answered it — the lineup named the player. Everywhere
   * else `required` is false and nothing here renders.
   */
  whoPlayed: {
    /** True in a team workspace with no preset — the wizard must ask. */
    required: boolean;
    /**
     * The program `roster` belongs to, or null outside a team. Not always the
     * switcher's active workspace: an attached line pins the wizard to the
     * match's own program. Anything that ACTS on the roster — adding yourself
     * to it — must agree with this, not with the switcher.
     */
    programId: string | null;
    /**
     * The ELIGIBLE roster: the program's live players, the viewer's own
     * profile included when they genuinely hold one (see
     * `eligibleRosterOptions`). Nobody else is offered — there is no "Myself"
     * row for staff, because a staff login is not an athlete. Null while
     * loading and after a failed load; `loadFailed` tells those apart.
     */
    roster: RosterOption[] | null;
    /** True when the roster read failed. `reload()` asks again. */
    loadFailed: boolean;
    reload: () => void;
    /**
     * The uploader's display name — for the details step's "You" label in a
     * personal workspace, and for the picker's aria text. Not an option.
     */
    uploaderName: string | null;
    /**
     * False on a parent's personal account: `uploaderName` is then the junior
     * they manage, and nothing beside it says "You".
     */
    uploaderIsPlayer: boolean;
    /** The current answer. Null until chosen, which gates Continue. */
    subject: MatchSubject | null;
    /**
     * Does the For menu draw its "Scouting · staff only" section? Owner,
     * coach or staff of a team (`scoutingSubjectOffered()`), never in the
     * admin console. The same flag `choose` checks before installing
     * `{ kind: "scouting" }`, so the menu never offers what it would refuse.
     */
    scoutingOffered: boolean;
    /**
     * Records the answer and pre-fills the player-name field from it. In a
     * team workspace only a roster player on the loaded list is accepted;
     * anything else is ignored rather than installed.
     */
    choose: (subject: MatchSubject) => void;
    /**
     * Installs a roster profile that was created a moment ago — the viewer
     * adding themselves as a player from the For menu. The list in hand
     * predates that row, so this reloads it and holds the answer meanwhile;
     * the fresh list is what confirms it, exactly as for a `?player=` seed.
     */
    chooseAdded: (subject: RosterSubject) => void;
  };
  /**
   * May this match be recorded here, and for whom — `uploadEligibility()`
   * over the wizard's own state (`subject-eligibility.ts`). Every handler
   * that moves forward or writes asks it first; it is exposed so the page
   * can show the same refusal, with Retry where `retryable` is true (T13).
   */
  eligibility: WizardEligibility;
  /**
   * Retry a retryable refusal (`eligibility.retryable`) — re-reads the
   * program's approval or the roster, whichever failed. A no-op otherwise:
   * a decided refusal is fixed by changing something, not asking again.
   */
  retryEligibility: () => void;
  handleScoreChange: (
    player: "player" | "opponent",
    index: number,
    value: string,
  ) => void;
  handleTiebreakChange: (
    player: "player" | "opponent",
    index: number,
    value: string,
  ) => void;

  // Match creation
  handleCreateMatch: () => Promise<void>;
}

/**
 * The admin video route's score: the adjusted rows without the trailing sets
 * nobody entered (`playedSetCount`), so a two-set best-of-3 is not stored with
 * a blank third set.
 */
function adminVideoScore(formData: MatchFormData) {
  const player1 = getAdjustedScores(
    formData.playerScores,
    formData.bestOf,
    formData.numberOfSets,
  );
  const player2 = getAdjustedScores(
    formData.opponentScores,
    formData.bestOf,
    formData.numberOfSets,
  );
  const sets = playedSetCount(player1, player2);
  return {
    player1: player1.slice(0, sets),
    player2: player2.slice(0, sets),
    player1_tiebreaks: formData.playerTiebreaks.slice(0, sets),
    player2_tiebreaks: formData.opponentTiebreaks.slice(0, sets),
  };
}

// Helper to get current date in YYYY-MM-DD format.
// Use LOCAL date components (not toISOString, which is UTC) so the default date matches
// the user's local day — otherwise an evening upload behind UTC defaults to tomorrow.
function getCurrentDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Helper to get current time in HH:MM format
function getCurrentTime(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 5);
}

// Get default form data with current date/time, plus the format answers a
// college team workspace pre-selects (`workspaceFormatDefaults`).
function getDefaultFormData(
  formatDefaults: WorkspaceFormatDefaults,
): MatchFormData {
  return {
    ...DEFAULT_FORM_DATA,
    ...formatDefaults,
    date: getCurrentDate(),
    time: getCurrentTime(),
  };
}

const DRAFT_NOT_SAVED =
  "We couldn't save your draft. Your answers are still here — try again.";

export function useUploadMatchWizard({
  open,
  onOpenChange,
  onCreated,
  onVideoUpload,
  preset,
  draft,
  initialProvider,
  preferredProvider,
  initialSubject,
  scoutingRefill,
}: UseUploadMatchWizardProps): UseUploadMatchWizardReturn {
  /** The existing scouting match this flow fills, or null. */
  const refillMatchId = scoutingRefill?.matchId ?? null;
  const admin = useAdminWizardMode();
  const isAdminMode = Boolean(admin);
  // A server prop, so stable across renders — unlike `admin`, which the
  // console rebuilds on every render of its page.
  const adminOwner = admin?.context.owner ?? null;
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  // The workspace this match will belong to and be billed against. Resolved
  // server-side once per request by the dashboard layout, so reading it here
  // costs nothing and cannot disagree with the sidebar's switcher.
  const { active: activeWorkspace, viewer } = useWorkspace();
  // A parent's personal matches are their junior's. In a team they are
  // themselves, and a preset names its own athlete.
  const juniorName =
    !preset && activeWorkspace.kind === "personal"
      ? (viewer.juniorName ?? null)
      : null;
  // A form saved before the junior was read holds the parent's name.
  const restoredJunior = (stored: { playerName?: string } | null) =>
    juniorName !== null &&
    normalizedPersonName(stored?.playerName) ===
      normalizedPersonName(viewer.name)
      ? { playerName: juniorName }
      : {};
  // No-ad and play-on lets come pre-selected in a college team workspace. Not
  // in the admin console, which has its own scoring control and presets.
  const formatDefaults = isAdminMode
    ? NO_FORMAT_DEFAULTS
    : workspaceFormatDefaults(activeWorkspace);
  // Tags the autosaved form, so its format answers stay in this workspace.
  const storageWorkspaceKey = `${activeWorkspace.kind}:${activeWorkspace.id}`;

  /**
   * The source the wizard opens on before localStorage can be read — the
   * first paint is server-rendered, so `stored` is unknown and passed as null.
   * The mount effect re-resolves with the stored value; when that one wins it
   * is a resume, which sets the bar itself.
   */
  const firstPaintProvider = resolveStartingProvider({
    linked: initialProvider ?? null,
    stored: null,
    preferred: preferredProvider ?? null,
  });

  // State
  const [step, setStep] = useState<Step>("provider");
  /**
   * The flow the progress bar measures. NOT `stepOrder`.
   *
   * The provider is chosen on the step the bar sits above, and a processing
   * provider adds the Video step. A bar read off the live selection therefore
   * resized every segment the instant a row was clicked — three flex segments
   * became four, every boundary jumped, and the page underneath had not
   * changed. It moved on mount too, the moment the default provider landed.
   *
   * So the bar measures the flow you have ENTERED: committed by the step
   * transition that leaves the provider step, which is the only place the kind
   * can still change.
   *
   * A preset, a `?source=` link and the onboarding preference are the
   * exceptions, and they are the same exception: each decides the flow before
   * the first paint, so the bar can be built at the right length instead of
   * resizing into it. `firstPaintProvider` is that decision, taken by the same
   * resolver the mount effect selects with.
   */
  const [progressKind, setProgressKind] = useState<ProviderKind>(() =>
    firstPaintProvider
      ? getProviderKind(firstPaintProvider)
      : DEFAULT_PROVIDER_KIND,
  );
  const [selectedProvider, setSelectedProvider] = useState<ProviderId | null>(
    null,
  );
  const [discipline, setDiscipline] = useState<Discipline>("singles");
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [adminFileResult, setAdminFileResult] = useState<{
    state: string;
    matchId: string;
    message?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPrivateMatch] = useState(true);
  const [formData, setFormData] = useState<MatchFormData>(() =>
    getDefaultFormData(formatDefaults),
  );
  /**
   * Must step 1 ask WHO PLAYED? Only a team workspace with no preset: the
   * personal wizard's uploader IS the player, and a preset arrives with the
   * answer. When true, `matchSubject` gates Continue on the provider step —
   * a match created without it belongs to nobody's season, or worse, to the
   * wrong person's.
   */
  const askWhoPlayed = !preset && activeWorkspace.kind === "team";
  /**
   * Seeded from a `?player=` link, which is initial state and not a
   * synchronisation problem: the answer is known before the first paint, so
   * nothing has to run after mount to install it.
   */
  const [matchSubject, setMatchSubject] = useState<MatchSubject | null>(
    initialSubject ?? null,
  );
  /**
   * The same answer, readable from a callback that outlives the render it was
   * scheduled in.
   *
   * The profile read below resolves whenever the network says so, and what it
   * must not do is attach the UPLOADER's handedness to a roster athlete. Asking
   * "which subject is chosen right now" at the moment it lands is
   * order-independent; the alternative — guarding at each place a subject is
   * written — needs a new clause per path and fails silently when one is
   * missed (correct name, someone else's handedness).
   */
  const matchSubjectRef = useRef<MatchSubject | null>(initialSubject ?? null);
  /**
   * A seeded player's name, as a primitive.
   *
   * The effect below reads it, and depending on the prop OBJECT instead would
   * re-run that whole effect — three localStorage reads, a step reset and two
   * network round trips — every time this Server Component re-renders and
   * mints a fresh but identical seed.
   */
  const seededPlayerName =
    initialSubject?.kind === "roster" ? initialSubject.name : null;
  const applyMatchSubject = useCallback((subject: MatchSubject | null) => {
    matchSubjectRef.current = subject;
    setMatchSubject(subject);
  }, []);
  /**
   * The eligible roster, for the who-played picker and for checking a
   * preset's player. Null while loading and after a failed load —
   * `rosterLoadFailed` says which, and `uploadEligibility()` refuses both as
   * `roster-unknown` (retryable) rather than passing anyone.
   */
  const [teamRoster, setTeamRoster] = useState<RosterOption[] | null>(() =>
    admin
      ? admin.context.roster.map((row) => ({ ...row, invitedEmail: null }))
      : null,
  );
  const [rosterLoadFailed, setRosterLoadFailed] = useState(false);
  /** Bumped by `reloadRoster()`; the roster effect depends on it. */
  const [rosterAttempt, setRosterAttempt] = useState(0);
  /** The uploader's profile name, for the personal wizard's "You" label. */
  const [uploaderName, setUploaderName] = useState<string | null>(null);
  // The lineup slot the schedule offered and the person accepted (3d/7a).
  // Its fields are filled into the form, and the values they replaced are
  // kept so Detach can put them back without touching anything typed since.
  const [attachedLine, setAttachedLine] = useState<LineOffer | null>(null);
  // A parse can finish after attaching or detaching a line. Read its current
  // scoring declaration, not the line from when the file was picked.
  const attachedLineRef = useRef<LineOffer | null>(null);
  const detachSnapshot = useRef<Partial<MatchFormData> | null>(null);
  /**
   * Detach puts back what the line replaced. An opponent typed for the other
   * kind of match, scouting or played, must not come back with it.
   */
  const forgetDetachedOpponent = useCallback(() => {
    if (!detachSnapshot.current) return;
    detachSnapshot.current = {
      ...detachSnapshot.current,
      opponentName: "",
      opponentSource: undefined,
      opponentProgramKey: undefined,
      opponentSchool: undefined,
    };
  }, []);
  // The draft row this flow writes to. Minted on the first Save draft, or
  // carried in by a resume.
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);
  const [lastChangedAt, setLastChangedAt] = useState<number | null>(null);
  const [parsingState, setParsingState] = useState<ParsingState>({
    isParsing: false,
    parseError: null,
    parseWarnings: [],
    parseSuccess: false,
  });

  // Video-analysis state. Only populated for processing providers; the probe
  // result is kept so the Video step can show the user why their file passed
  // and the trim rail knows the true duration.
  const [videoProbe, setVideoProbe] = useState<VideoProbeSummary | null>(null);
  const [videoWarnings, setVideoWarnings] = useState<string[]>([]);
  const [videoNotes, setVideoNotes] = useState<string[]>([]);
  const [videoNotices, setVideoNotices] = useState<string[]>([]);
  const [videoPick, setVideoPick] = useState(0);
  const [isProbing, setIsProbing] = useState(false);
  /**
   * True from the moment a window start moved far enough to drop the
   * top-player answer until the next answer is given. It is what lets the trim
   * step say WHY the question went blank again; nothing gates on it.
   */
  const [topPlayerAnswerStale, setTopPlayerAnswerStale] = useState(false);
  /**
   * The window start as it stood when `initialTopPlayerIsPlayer1` was last
   * answered — the distance every later trim is measured against, so ten 10 s
   * jumps add up the way one 100 s drag does. Null when no answer has been
   * given in this session.
   */
  const topPlayerAnswerStartRef = useRef<number | null>(null);
  /**
   * SCOUTING ONLY: the two seat names the court-end question showed when it
   * was last answered (`courtEndAnsweredFor`). The answer is about seat one,
   * and seat one is whoever is typed there — so a seat that was named then
   * and is retyped or swapped later takes the answer with it
   * (`courtEndAnswerOutdated`, in `handleInputChange`). Null when no scouting
   * answer has been given.
   */
  const courtEndAnsweredForRef = useRef<CourtEndAnsweredFor | null>(null);
  /**
   * What `handleTrimChange` must know about the form without closing over it:
   * it is handed to the trim rail's gesture handlers, so rebuilding it when
   * the form changes would swap a callback mid-drag.
   */
  const topPlayerAnswerRef = useRef<{
    start: number | undefined;
    answered: boolean;
  }>({ start: undefined, answered: false });
  /**
   * The recording the camera answers describe, as {@link videoSignature}.
   *
   * Null means "no answer belongs to a file in this session". A pick against
   * a null signature re-asks both questions rather than assuming the file
   * chosen is the one they were answered for; two recordings can share a name,
   * and the guardrail's own rule is that a false clear costs one click while a
   * false keep costs the match. A resumed draft brings no answers back at all
   * (`VIDEO_CHECK_FIELDS`).
   */
  const cameraAnswerFileRef = useRef<string | null>(null);
  useEffect(() => {
    topPlayerAnswerRef.current = {
      start: formData.videoStartSeconds,
      answered: formData.initialTopPlayerIsPlayer1 !== undefined,
    };
  }, [formData.videoStartSeconds, formData.initialTopPlayerIsPlayer1]);
  // The picked File itself rides along on `uploadedFile.file`, held in memory
  // only — a File cannot be serialised to localStorage, so a resumed draft
  // requires re-picking the video.

  // Every pick (including a re-picked draft file) is a new parse generation.
  // Invalidate before the first await, so an older validation or parse cannot
  // replace the new file, its names, errors, or busy state.
  const fileGenerationRef = useRef(0);
  /**
   * In-flight guard for {@link handleCreateMatch}.
   *
   * `isCreating` is state, so it cannot disable the Continue button within
   * the tick a click arrives in — and since T13 the handler awaits a fresh
   * `programs.status` read before it ever reaches `setIsCreating(true)`. A
   * second click during that round trip would re-enter and, if both
   * eligibility rechecks pass, file the same match twice. A ref closes the
   * window synchronously; `isCreating` still drives what the button looks
   * like.
   */
  const creatingRef = useRef(false);
  const [parsedImport, setParsedImport] = useState<{
    generation: number;
    playerName: string;
    opponentName: string;
  } | null>(null);
  const [identityAnswer, setIdentityAnswer] = useState<{
    key: string;
    confirmed: boolean;
  } | null>(null);
  const resetIdentityAnswer = useCallback(() => setIdentityAnswer(null), []);
  const resetFileGeneration = useCallback(() => {
    const generation = ++fileGenerationRef.current;
    setParsedImport(null);
    setIdentityAnswer(null);
    setUploadedFile(null);
    setUploadError(null);
    setIsUploading(false);
    setIsProbing(false);
    setParsingState({
      isParsing: false,
      parseError: null,
      parseWarnings: [],
      parseSuccess: false,
    });
    return generation;
  }, []);

  // Which flow we're in. Falls back to the import order before a provider is
  // chosen, which is correct: the Provider step is shared by both.
  const providerKind: ProviderKind = selectedProvider
    ? getProviderKind(selectedProvider)
    : "import";
  // STEP_ORDER_BY_KIND is a module const, so indexing it already returns a
  // stable reference — memoizing would allocate a closure to prevent an
  // identity change that cannot happen.
  const stepOrder = STEP_ORDER_BY_KIND[providerKind];
  const isProcessingProvider = providerKind === "processing";

  // Compare against the selected identity, never the editable display field.
  // Viewer data is server-provided and also exists on preset/draft paths that
  // skip the optional profile-prefill request below. In a team workspace with
  // nothing chosen this is null and "", not the viewer — see
  // `identityAthleteFor` for why the confirmation key must not hold a login.
  const { id: identityAthleteId, name: identityAthleteName } =
    identityAthleteFor({
      workspace: activeWorkspace,
      viewer: juniorName ? { id: viewer.id, name: juniorName } : viewer,
      preset,
      subject: matchSubject,
    });
  const identityComparison = parsedImport
    ? evaluateImportedIdentityMatch({
        athleteId: identityAthleteId,
        importedAthleteId: null,
        athleteName: identityAthleteName ?? "",
        importedName: parsedImport.playerName,
      })
    : null;
  const identityKey =
    identityComparison && parsedImport
      ? buildImportIdentityConfirmationKey({
          ...identityComparison,
          workspaceId: storageWorkspaceKey,
          fileGenerationId: `${selectedProvider}:${parsedImport.generation}`,
        })
      : null;
  const identityConfirmed =
    identityKey !== null &&
    identityAnswer?.key === identityKey &&
    identityAnswer.confirmed;
  const identityRejected =
    identityKey !== null &&
    identityAnswer?.key === identityKey &&
    !identityAnswer.confirmed;
  const importIdentityBlocked =
    !isProcessingProvider &&
    (!parsedImport ||
      !parsingState.parseSuccess ||
      identityRejected ||
      (identityComparison?.requiresConfirmation === true &&
        !identityConfirmed) ||
      (askWhoPlayed && !matchSubject));
  // Scouting has no selected athlete to compare the export with: its player 1
  // IS seat one. The confirmation is still asked — by name, in
  // `ImportIdentityNotice` — so these two sentences name the export's players
  // rather than an athlete nobody chose.
  const scoutingImport = matchSubject?.kind === "scouting";
  const identityMessage = !importIdentityBlocked
    ? null
    : identityRejected
      ? scoutingImport
        ? "Choose a different file. Its statistics follow the player 1 it names."
        : "Choose a different file or player. The selected athlete must be player 1 in the export."
      : !parsedImport
        ? "Choose a file and wait for its player names to be read."
        : askWhoPlayed && !matchSubject
          ? "Choose the player this match belongs to."
          : scoutingImport
            ? "Confirm the two players this export names before continuing."
            : "Confirm that player 1 in this export is the selected athlete before continuing.";
  // A scouting import's two seats are the export's own, in its order
  // (`scoutingImportSeatNames`). The fields stay editable, so the save asks
  // again: names that no longer read as the export's are refused, or one
  // player's statistics would be filed under the other's name.
  const scoutingImportRefusal =
    scoutingImport && !isProcessingProvider && parsedImport
      ? scoutingImportSeatsRefusal(
          {
            playerOne: formData.playerName,
            playerTwo: formData.opponentName,
          },
          parsedImport,
        )
      : null;
  const confirmImportIdentity = useCallback(() => {
    if (
      !identityKey ||
      !parsedImport ||
      parsedImport.generation !== fileGenerationRef.current ||
      (askWhoPlayed && !matchSubject)
    )
      return;
    setIdentityAnswer({ key: identityKey, confirmed: true });
    setError(null);
  }, [identityKey, parsedImport, askWhoPlayed, matchSubject]);
  const rejectImportIdentity = useCallback(() => {
    if (
      !identityKey ||
      !parsedImport ||
      parsedImport.generation !== fileGenerationRef.current
    )
      return;
    setIdentityAnswer({ key: identityKey, confirmed: false });
  }, [identityKey, parsedImport]);

  // A workspace, event or draft switch must not carry file results into a
  // different event or revive a confirmation when the user switches back.
  // Keyed on the EVENT, not the line: a PinnedLineBar swap between lines of
  // one event is a wrong-line fix, not a new video, so the picked file, its
  // probe and parse, and the trim window stay (the seed effect drops the file
  // only when the swap changes the source kind). The import identity answer
  // is keyed on the athlete and resets through the effect below. Form values
  // remain under the existing event seeding rules.
  useEffect(() => {
    resetFileGeneration();
    return () => {
      fileGenerationRef.current += 1;
    };
  }, [
    open,
    activeWorkspace.id,
    activeWorkspace.kind,
    preset?.eventId,
    draft?.id,
    resetFileGeneration,
  ]);
  useEffect(() => {
    resetIdentityAnswer();
  }, [identityAthleteId, identityAthleteName, resetIdentityAnswer]);

  /**
   * The workspace an EXISTING match belongs to — pinned the moment a preset
   * or an accepted line first names one (`matchId`), and never re-read from
   * the live switcher after that.
   *
   * The workspace switcher can change `activeWorkspace` on this same mounted
   * page without navigating away (`setActiveWorkspaceInPlace`), so a coach
   * who reuses a scored line and then switches programs would otherwise have
   * that match's roster, approval and attribution re-decided against the
   * NEWLY selected program — the client repeating the mistake T15/T16 fixed
   * server-side with `billingWorkspaceFor(match.program_id)`. Cleared the
   * moment nothing existing is in play (no `matchId`), so a fresh preset or a
   * detached line still tracks the live workspace like any other new upload.
   *
   * Set from an effect, not during render — a ref read/write while
   * rendering is what `react-hooks/refs` exists to catch, since it can
   * silently disagree with what actually painted. The one-render lag this
   * costs is free: on the render where an existing match FIRST appears,
   * `activeWorkspace` and the eventual pin are the same workspace anyway: no
   * switch has happened yet.
   */
  const activeWorkspaceRef = useRef(activeWorkspace);
  useEffect(() => {
    activeWorkspaceRef.current = activeWorkspace;
  }, [activeWorkspace]);
  const existingMatchId = draftTargetMatchId({
    preset,
    attachedLine,
    scoutingMatchId: refillMatchId,
  });
  const [pinnedMatchWorkspace, setPinnedMatchWorkspace] =
    useState<Workspace | null>(null);
  useEffect(() => {
    if (existingMatchId) {
      setPinnedMatchWorkspace((prev) => prev ?? activeWorkspaceRef.current);
    } else {
      setPinnedMatchWorkspace((prev) => (prev === null ? prev : null));
    }
  }, [existingMatchId]);
  /**
   * The workspace eligibility, the roster fetch and the who-played reset all
   * reason about — the pinned one while an existing match is in play, the
   * live one otherwise.
   */
  const eligibilityWorkspace = pinnedMatchWorkspace ?? activeWorkspace;

  /**
   * The allowance this upload will be billed against.
   *
   * Keyed by the workspace that will be BILLED — `eligibilityWorkspace`, the
   * pinned one while an existing match is in play, the live one otherwise, the
   * client's mirror of the server's `billingWorkspaceFor(match.program_id)` —
   * and not by the signed-in user: `Workspace.id` is
   * `processing_usage.account_id` — the user's id for a personal workspace, the
   * program's for a team one — and the two tiers have different caps. Reading
   * the personal ledger while a coach sits in a program showed 2 hours against
   * a 75-hour budget.
   */
  const quotaAccountType = accountTypeFor(eligibilityWorkspace);
  // Cap by tier, not by ledger: a custom org files under the program ledger
  // (`quotaAccountType` above, which the remaining-quota read filters on) but
  // draws the individual figure until a paid plan raises it — quotaTierFor().
  // The one resolver the reservation reads: the cap, and the month or window
  // its usage is summed over. Cheap and pure, so it is asked on every render;
  // the reading below keys on its primitives, which change only when the
  // month or window does.
  // A plan bought or upgraded in this wizard. The workspace context above was
  // read when the page loaded and is not re-read mid-upload (that would mean
  // a refresh under an in-memory video), so the purchase is laid over it here
  // until the context agrees. The server reads `users.plan` itself at Send.
  const [purchasedPlan, setPurchasedPlan] = useState<{
    plan: PersonalPlanId;
    startedAt: string;
  } | null>(null);
  // A failed payment the subscriber has fixed since the page loaded, as
  // `refreshPastDue()` below read it. Laid over the same stale context, for
  // the same reason: the picked video would not survive a refresh.
  const [pastDueCleared, setPastDueCleared] = useState(false);
  const purchasedWorkspace =
    purchasedPlan &&
    eligibilityWorkspace.kind === "personal" &&
    planFor(eligibilityWorkspace.plan).id !== purchasedPlan.plan
      ? {
          ...eligibilityWorkspace,
          plan: purchasedPlan.plan,
          planPeriodStart: purchasedPlan.startedAt,
          // The stale context's period belongs to the plan it replaced.
          planPeriod: null,
          planPeriodEnd: null,
          // Just paid for: whatever the stale context said, it is not unpaid.
          planStatus: "active",
        }
      : eligibilityWorkspace;
  const billedWorkspace =
    pastDueCleared &&
    purchasedWorkspace.kind === "personal" &&
    purchasedWorkspace.planStatus === "past_due"
      ? { ...purchasedWorkspace, planStatus: "active" }
      : purchasedWorkspace;
  const quotaPlanId = planFor(
    billedWorkspace.kind === "personal" ? billedWorkspace.plan : null,
  ).id;
  const quotaAllowance = allowanceFor(billedWorkspace);
  const quotaPastDue = quotaAllowance.pastDue === true;
  const quotaCapSeconds =
    admin?.context.videoAllowance.capSeconds ?? quotaAllowance.capSeconds;
  // "Sep 1": the day that allowance turns over, or null when nothing comes
  // back (a team with no plan and no pilot).
  const quotaResetsOn = allowanceResetsOn(quotaAllowance);
  const quotaWindowed = quotaAllowance.windowed;
  const quotaBillingMonth = quotaAllowance.billingMonth;
  const quotaWindowStart = quotaAllowance.windowStart.toISOString();
  const quotaWindowEnd = quotaAllowance.windowEnd.toISOString();

  /**
   * Seconds left in this month's allowance, for the trim step's cost warning
   * and the footer meter.
   *
   * Advisory only — reserve_processing_quota() is still the authority and
   * refuses with a 429 at submit time. Getting it wrong here shows a misleading
   * number; it cannot let anything through.
   *
   * A **team** workspace reads the pool through `program_usage_total`, not the
   * ledger table: RLS scopes `processing_usage` to `created_by = auth.uid()`,
   * so a direct select returns only the caller's own rows and the meter would
   * show MY usage against the TEAM cap. The RPC is the same one Settings ›
   * Usage reads (`getProgramUsage`). A personal workspace keeps the direct
   * read — there the caller's rows ARE the whole ledger.
   */
  const [quotaFreeSeconds, setQuotaFreeSeconds] = useState<number | undefined>(
    admin?.context.videoAllowance.remainingSeconds,
  );
  // Credits are personal: the admin console and a team workspace spend none.
  const [quotaCreditSeconds, setQuotaCreditSeconds] = useState(0);
  const [quotaGrantedSeconds, setQuotaGrantedSeconds] = useState(0);
  // The verify switch's figures, apart from the plan's: verified extra hours,
  // and a paid verified match no upload has used yet. Personal only.
  const [quotaVerifiedSeconds, setQuotaVerifiedSeconds] = useState(0);
  /** The longest video an unspent paid check covers (`readCheckSeconds`). */
  const [quotaCheckSeconds, setQuotaCheckSeconds] = useState(0);
  const [quotaPaidMatch, setQuotaPaidMatch] = useState(false);
  // The free first match still open to a Free player (`peekQuota`'s
  // `freeMatchSeconds`): it covers one video up to this long by itself and
  // never adds to hours. 0 once used, on a plan, or before plans begin.
  const [quotaFreeMatchSeconds, setQuotaFreeMatchSeconds] = useState(0);
  // `?verify=1` is the landing site's "verify one match" link
  // (`SINGLE_MATCH_HREF`): the switch starts on. Read once, in the browser;
  // nothing draws the switch before the last step, so the server's null and
  // this agree on everything that is rendered first.
  const [verifyChosen, setVerifyChosen] = useState<boolean | null>(() =>
    typeof window !== "undefined" &&
    /(?:^\?|&)verify=1(?:&|$)/.test(window.location?.search ?? "")
      ? true
      : null,
  );
  const remainingQuotaSeconds =
    quotaFreeSeconds === undefined
      ? undefined
      : quotaFreeSeconds + quotaCreditSeconds;
  // Bumped after a purchase so the reading below re-runs.
  const [quotaReadNonce, setQuotaReadNonce] = useState(0);
  // Paid, not yet confirmed: until a re-read shows the hours, the paywall
  // reopens on "on its way" with no Pay button.
  const [paymentPending, setPaymentPending] = useState(false);

  // A teammate may have spent against the pool since the wizard opened, so the
  // reading is refreshed as the flow crosses the trim step — on the way in for
  // the cost warning and Continue's refusal, and on the way out for the meter
  // and the re-check `handleCreateMatch` makes before it writes. Both
  // crossings are wanted; this is not meant to fire only on arrival.
  const isTrimStep = step === "trim";

  useEffect(() => {
    if (admin) return;
    if (!isProcessingProvider) return;
    let cancelled = false;

    (async () => {
      let used: number;
      let credits = 0;
      let granted = 0;
      let verifiedCredits = 0;
      let checkSeconds = 0;
      let paidMatch = false;
      let freeMatch = 0;
      const scope = {
        windowed: quotaWindowed,
        billingMonth: quotaBillingMonth,
        windowStart: new Date(quotaWindowStart),
        windowEnd: new Date(quotaWindowEnd),
      };

      if (eligibilityWorkspace.kind === "team") {
        const { usedSeconds, error } = await readProgramUsedSeconds(
          supabase,
          eligibilityWorkspace.id,
          scope,
        );

        if (error || cancelled) return;
        used = usedSeconds;
      } else {
        const { data, error } = await scopeToAllowance(
          supabase
            .from("processing_usage")
            .select("reserved_seconds, actual_seconds")
            .eq("account_id", eligibilityWorkspace.id)
            .eq("account_type", quotaAccountType)
            .eq("released", false),
          scope,
        );

        if (error || cancelled) return;

        used = sumUsedSeconds(data ?? []);
        // The personal workspace's id is the user's: their own credits, read
        // under RLS. A failed read counts none — the server still decides.
        // Once plans apply, the plan's own kind of hours only (what the
        // reservation spends with the switch off), and the verified hours and
        // an unused paid match apart, for the switch.
        // The free first match, as `peekQuota` reads it: open on an unpaid
        // account once plans apply, until a live `free_match` row uses it.
        const freeMatchOpen = quotaWindowed && quotaAllowance.kind === "none";
        const [balance, verified, paid, freeMatchUsed, check] =
          await Promise.all([
            readCreditBalance(
              supabase,
              eligibilityWorkspace.id,
              undefined,
              quotaWindowed ? creditKindForPlan(quotaPlanId) : undefined,
            ).catch(() => NO_CREDITS),
            quotaWindowed
              ? readCreditBalance(
                  supabase,
                  eligibilityWorkspace.id,
                  undefined,
                  "verified",
                ).catch(() => NO_CREDITS)
              : Promise.resolve(NO_CREDITS),
            quotaWindowed
              ? hasPaidMatch(supabase, eligibilityWorkspace.id).catch(
                  () => false,
                )
              : Promise.resolve(false),
            freeMatchOpen
              ? supabase
                  .from("processing_usage")
                  .select("id", { count: "exact", head: true })
                  .eq("account_id", eligibilityWorkspace.id)
                  .eq("paid_basis", "free_match")
                  .eq("released", false)
                  // A failed read counts it used: the note then says what it
                  // said before, and the server still decides at Send.
                  .then(
                    ({ count, error: failed }) => failed || (count ?? 0) > 0,
                  )
              : Promise.resolve(true),
            // A paid check, for the verify switch: only a Player can use one.
            quotaWindowed && quotaPlanId === "player"
              ? readCheckSeconds(supabase, eligibilityWorkspace.id).catch(
                  () => 0,
                )
              : Promise.resolve(0),
          ]);
        if (cancelled) return;
        freeMatch = freeMatchUsed ? 0 : FREE_MATCH_HOURS * 3600;
        credits = balance.seconds;
        granted = balance.grantedSeconds ?? 0;
        verifiedCredits = verified.seconds;
        checkSeconds = check;
        paidMatch = paid;
      }

      setQuotaVerifiedSeconds(verifiedCredits);
      setQuotaCheckSeconds(checkSeconds);
      setQuotaPaidMatch(paidMatch);
      setQuotaFreeMatchSeconds(freeMatch);

      setQuotaGrantedSeconds(granted);
      setQuotaCreditSeconds((previous) => {
        // The pending purchase has landed once the balance grows.
        if (credits > previous) setPaymentPending(false);
        return credits;
      });
      setQuotaFreeSeconds(secondsLeft(used, quotaCapSeconds));
    })();

    return () => {
      cancelled = true;
    };
  }, [
    admin,
    isProcessingProvider,
    supabase,
    eligibilityWorkspace.id,
    eligibilityWorkspace.kind,
    quotaAccountType,
    quotaCapSeconds,
    quotaWindowed,
    quotaAllowance.kind,
    quotaBillingMonth,
    quotaWindowStart,
    quotaWindowEnd,
    quotaPlanId,
    isTrimStep,
    quotaReadNonce,
  ]);

  // Media rules, trim floor and billing all come from the provider rather than
  // from a vendor config the wizard imports directly — the wizard is written
  // against `kind`, so it must not know whose thresholds these are.
  const processingStrategy =
    selectedProvider && isProcessingProvider
      ? (getProviderStrategy(selectedProvider) as IProcessingProviderStrategy)
      : null;

  /**
   * Step 1's refusal: this month's allowance is gone entirely.
   *
   * `neededSeconds: 0` asks only "is there anything left", which is the only
   * question answerable before a video has been picked — and it is worth
   * asking here, because the alternative is uploading a recording to find out.
   * Null for an import provider: a SwingVision export does not bill, so the
   * allowance never enters its flow. Null too while the reading is still
   * loading — the server is the authority (`reserve_processing_quota()`), and
   * an unread advisory number must never refuse on its own.
   */
  // A personal player is never refused here: they can add hours, and the file
  // step says they are out (B4) with the way to do it.
  const providerQuotaRefusal =
    isProcessingProvider && eligibilityWorkspace.kind === "team"
      ? quotaRefusal({
          remainingSeconds: remainingQuotaSeconds,
          neededSeconds: 0,
          resetsOn: quotaResetsOn,
          workspaceKind: eligibilityWorkspace.kind,
          allowanceKind: quotaAllowance.kind,
        })
      : null;

  /**
   * The same question asked of a real window, in the provider's own billing
   * terms rather than `end - start`: `billableSeconds()` is what
   * `createProcessingJob` is handed, so the sentence and the charge can never
   * describe different amounts.
   *
   * Advisory, like the meter above it. Continue stays clickable and this is
   * raised ON CLICK — a disabled button with a number next to it reads as a
   * dead end, where a refusal that names the overage tells you to shorten the
   * selection.
   */
  const refusalForWindow = useCallback(
    (startSeconds: number, endSeconds: number) => {
      if (!processingStrategy) return null;
      const neededSeconds = processingStrategy.billableSeconds(
        startSeconds,
        endSeconds,
      );
      // The free first match covers a short enough video by itself, as the
      // server's own check says (`peekRefusalMessage`).
      if (quotaFreeMatchSeconds > 0 && neededSeconds <= quotaFreeMatchSeconds) {
        return null;
      }
      return quotaRefusal({
        remainingSeconds: remainingQuotaSeconds,
        neededSeconds,
        resetsOn: quotaResetsOn,
        workspaceKind: eligibilityWorkspace.kind,
        allowanceKind: quotaAllowance.kind,
      });
    },
    [
      processingStrategy,
      quotaFreeMatchSeconds,
      remainingQuotaSeconds,
      quotaResetsOn,
      eligibilityWorkspace.kind,
      quotaAllowance.kind,
    ],
  );

  /**
   * The verify switch (`verify-offer.ts`), priced by the window Send will
   * bill. Recomputed each render from figures the reads above keep.
   */
  const verifyNeededSeconds =
    processingStrategy && formData.videoEndSeconds != null
      ? processingStrategy.billableSeconds(
          formData.videoStartSeconds ?? 0,
          formData.videoEndSeconds,
        )
      : 0;
  const verify: VerifyOffer = isProcessingProvider
    ? verifyOffer({
        workspaceKind: billedWorkspace.kind,
        scouting: matchSubject?.kind === "scouting",
        plan: quotaPlanId,
        allowanceKind: quotaAllowance.kind,
        windowed: quotaWindowed,
        admin: Boolean(admin),
        neededSeconds: verifyNeededSeconds,
        verifiedCreditSeconds: quotaVerifiedSeconds,
        paidMatch: quotaPaidMatch,
        planLeftSeconds: quotaFreeSeconds,
        checkSeconds: quotaCheckSeconds,
        chosen: verifyChosen,
      })
    : { kind: "none" };
  // Primitives for the submit's dependency list.
  const verifyPayCents = verify.kind === "switch" ? verify.payCents : null;
  const verifyOnPlanHours =
    verify.kind === "switch" && verify.onPlanHours === true;
  /** What the upload sends: undefined leaves it to the plan. */
  const verifySend: boolean | undefined =
    verify.kind === "switch"
      ? verify.send
      : verify.kind === "locked" && verify.send
        ? true
        : undefined;
  const verifySwitchOn = verify.kind === "switch" && verify.on;

  /**
   * The paywall (B3b.5). Personal workspaces only: a team's hours are the
   * team's budget, and credits never spend there. `resumeRef` remembers what
   * a purchase should carry on into — the trim step's Continue goes on to the
   * match step; a refusal at Save leaves the player to press Save again.
   */
  const [paywall, setPaywall] = useState<{
    neededSeconds?: number;
    verifyMatch?: boolean;
    onPlanHours?: boolean;
  } | null>(null);
  // "match": a purchase at the trim step goes on to the match step. "send":
  // the verify switch's payment, at Send, sends once the match is paid.
  const paywallResumeRef = useRef<"match" | "send" | null>(null);
  // The verify switch's match is paid: Send goes on without asking again,
  // before the re-read has counted the new verified hours.
  const verifyPaidRef = useRef(false);
  // The latest submit, for "Pay $X and send" to call once the payment lands
  // (the submit is defined below the purchase handler).
  const createMatchRef = useRef<(() => Promise<void>) | null>(null);
  const canBuyCredits = !admin && eligibilityWorkspace.kind === "personal";
  const plansActive =
    canBuyCredits && (plansOnSale() || quotaPlanId !== "free");
  const freeHoursReturn = freeHoursReturnOn();
  // A team's footer suffix from January 1: its season's end, its pilot's own
  // end date, or that it has no plan. Null before then, and for a player.
  const quotaTeamSuffix =
    billedWorkspace.kind === "team" && plansHaveBegun()
      ? teamMeterSuffix(planStandingFor(billedWorkspace))
      : null;

  /**
   * Past due, asked again. The subscriber fixes their card in another tab
   * ("Update card" opens Stripe's portal there) and comes back to a wizard
   * whose workspace context still says the payment failed: no plan hours on
   * the meter, a refusal at the trim step, though the server would now take
   * the upload. `/api/splitstep/hours-left` is the same peek the upload
   * routes refuse on, read fresh; once it says the plan is paid, the flag is
   * lifted here and the plan's hours come back with it. The cap changing
   * re-runs the usage reading above, which confirms the figure.
   *
   * In place: state only, never a refresh. One way: this never SETS past due,
   * and anything short of a clear "paid" for this workspace (a failed read,
   * an older answer without the field, another workspace's answer) leaves
   * the wizard exactly as it was. The server still decides at Send.
   */
  const pastDueReadRef = useRef(0);
  const billedWorkspaceId = eligibilityWorkspace.id;
  const refreshPastDue = useCallback(async () => {
    if (!quotaPastDue) return;
    const token = ++pastDueReadRef.current;
    let answer: HoursLeft | null = null;
    try {
      const response = await fetch("/api/splitstep/hours-left", {
        cache: "no-store",
      });
      if (!response.ok) return;
      answer = (await response.json()) as HoursLeft | null;
    } catch {
      return;
    }
    if (pastDueReadRef.current !== token) return;
    if (answer?.workspaceId !== billedWorkspaceId) return;
    if (answer.pastDue !== false) return;
    if (!Number.isFinite(answer.remainingSeconds)) return;
    setPastDueCleared(true);
    setQuotaFreeSeconds(Math.max(0, answer.remainingSeconds));
  }, [quotaPastDue, billedWorkspaceId, setPastDueCleared, setQuotaFreeSeconds]);
  // Coming back to the tab is when the card may have been fixed.
  useEffect(() => {
    if (!open || !quotaPastDue) return;
    // Guarded as the approval re-check is: the hook specs run with no DOM.
    if (
      typeof document === "undefined" ||
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    )
      return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshPastDue();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [open, quotaPastDue, refreshPastDue]);

  const openAddHours = useCallback(
    (neededSeconds?: number) => {
      // Credits spend only in the billed workspace when it is personal.
      if (!canBuyCredits) return;
      paywallResumeRef.current = null;
      setPaywall({ neededSeconds });
    },
    [canBuyCredits],
  );
  const closeAddHours = useCallback(() => {
    // Closed by hand: a purchase that lands afterwards counts its hours but
    // no longer carries the wizard forward.
    paywallResumeRef.current = null;
    setPaywall(null);
    if (paymentPending) setQuotaReadNonce((n) => n + 1);
    // The paywall is where "Update card" lives: ask again as it closes.
    void refreshPastDue();
  }, [paymentPending, setQuotaReadNonce, refreshPastDue]);
  const handlePaymentPending = useCallback(() => {
    setPaymentPending(true);
    setQuotaReadNonce((n) => n + 1);
  }, [setPaymentPending, setQuotaReadNonce]);
  const handlePaymentReleased = useCallback(
    () => setPaymentPending(false),
    [setPaymentPending],
  );

  // Cached on modal open so handleCreateMatch doesn't pay an auth round-trip
  // at click time. Why: getUser() can take 100–300ms over the network and the
  // user has been authenticated since they opened the dashboard.
  const cachedUserIdRef = useRef<string | null>(null);
  /** Whether a preset has seeded the step yet — see the preset branch below. */
  const seededRef = useRef(false);
  /** The line the last seed was for ({@link presetLineKey}) — a swap is a new one. */
  const seededLineRef = useRef<string | null>(null);
  /**
   * The preset the last seed was for. A swap reads line A's recorded score
   * from it (to tell a carried score from a typed one) and its source kind.
   */
  const seededPresetRef = useRef<EventPreset | null>(null);
  /**
   * The id of the draft whose saved answers have been seeded into the form.
   *
   * `draft` comes straight from the Server Component, so any server re-render
   * of the page hands over a new object describing the SAME draft and re-runs
   * the seed effect below. A draft is seeded once per id: a second pass would
   * put its saved answers back over the live ones — the top-player answer and
   * the trim window among them (`docs/ui-revamp-guardrails.md` §4) — and send
   * the step back to the file.
   */
  const seededDraftIdRef = useRef<string | null>(null);
  /** The refilled match already seeded — once per match, as a draft is. */
  const seededRefillRef = useRef<string | null>(null);

  // Stored beside the form, so a later visit knows whose answers it holds.
  const scoutingSubject = matchSubject?.kind === "scouting";
  // The wizard autosaves as you answer (design 11c): every change lands in
  // localStorage a moment later, and the header says so. A draft ROW is
  // written only by Save draft — the footer action decides where you go, not
  // whether the answers are kept.
  useEffect(() => {
    if (!open || admin) return;
    const handle = window.setTimeout(() => {
      // A refill reopens from its match, never from storage, and what it
      // holds is that match's: a fresh wizard must not open on it.
      if (!refillMatchId)
        saveFormDataToStorage(formData, storageWorkspaceKey, scoutingSubject);
      setLastChangedAt(Date.now());
    }, 400);
    return () => window.clearTimeout(handle);
  }, [
    open,
    formData,
    admin,
    storageWorkspaceKey,
    refillMatchId,
    scoutingSubject,
  ]);

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (admin) return false;
    // A doubles answer is refused on step 1, and a draft row does not record
    // the format: resumed from the Matches table it would open past step 1 as
    // Singles. So there is no doubles draft to keep — the footer's Save draft
    // sleeps on Doubles too, and this is the same fact for any other caller.
    if (discipline === "doubles") return false;
    const id = draftId ?? crypto.randomUUID();
    const order = STEP_ORDER_BY_KIND[progressKind];
    setDraftSaving(true);
    try {
      const saved = await saveMatchDraft({
        id,
        step,
        stepIndex: Math.max(0, order.indexOf(step)),
        stepCount: order.length,
        provider: selectedProvider,
        // The video check never reaches the row — see `VIDEO_CHECK_FIELDS`.
        formData: withoutVideoCheck(formData) as MatchFormData,
        fileName: uploadedFile?.name ?? null,
        preset: preset ?? null,
        attachedLine,
        // Only a roster answer or scouting is worth keeping: "myself" is the
        // uploader and a personal workspace never asks. Re-checked on resume.
        subject:
          matchSubject?.kind === "roster" || matchSubject?.kind === "scouting"
            ? matchSubject
            : null,
        // Format counts as answered only once step 1 was continued past
        // (Doubles never gets here — see the return above), so a draft saved
        // ON step 1 resumes there and asks it again.
        ...(step === "provider" ? {} : { discipline: "singles" as const }),
        // A refill's draft fills the same match when it is resumed.
        ...(refillMatchId ? { scoutingMatchId: refillMatchId } : {}),
      });
      if (!saved) {
        // Every reason `saveMatchDraft` returns null — no workspace context,
        // no signed-in user, an RLS refusal, a database error — reaches the
        // person as the same sentence, because the answer is the same one:
        // nothing durable was written, the answers are still here, try again.
        setDraftSaveError(DRAFT_NOT_SAVED);
        return false;
      }
      setDraftId(saved.id);
      setDraftSaveError(null);
      return true;
    } catch (error) {
      // The call itself failed. A dropped connection says to try again, never
      // to reload: a reload loses the picked file. Only a deploy that retired
      // the action under this open tab asks for one, since no retry can work.
      setDraftSaveError(actionRejectedWith(DRAFT_NOT_SAVED)(error).error);
      return false;
    } finally {
      setDraftSaving(false);
    }
  }, [
    admin,
    discipline,
    draftId,
    progressKind,
    step,
    selectedProvider,
    formData,
    uploadedFile,
    preset,
    attachedLine,
    matchSubject,
    refillMatchId,
  ]);

  // Load data from localStorage when modal opens
  useEffect(() => {
    if (!open) return;

    // A draft kept by "Save draft" has been picked back up, so the next
    // departure from the wizard clears storage the ordinary way again. Before
    // the preset early-return below: the footer offers Save draft on a preset
    // flow too, and a flag left standing there would stop the shell clearing
    // storage on every later exit.
    if (!isAdminMode) localStorage.removeItem(STORAGE_KEYS.DRAFT_KEPT);

    // A team upload never resumes a personal draft. The line it is filling is
    // named in the URL, and restoring a half-finished personal match over it
    // would put another player's opponent and score on somebody else's court.
    if (preset) {
      // This is where a preset answers the source question implicitly, which
      // is why it may only be built where the answer is a fact — see the bar
      // on `EventPreset`. Always the default source: a doubles line is not
      // routed onto an import instead, it is refused outright by
      // `wizardUploadEligibility()` (doubles is score-only), and the page
      // that builds a `?entry=` preset never hands one over.
      // The admin console is the one exception: it names its source up front
      // (`initialProvider`), and a console preset keeps it.
      if (isAdminMode && initialProvider) setSelectedProvider(initialProvider);
      else setSelectedProvider(DEFAULT_PROVIDER_ID);
      // A PinnedLineBar swap re-runs this with a different line. The seed
      // below rewrites the line's facts; the answers given about line A's
      // players are cleared beside it (LINE_SWAP_FIELDS), and the top-player
      // drift baseline and its stale hint with them — they described an answer
      // that no longer exists. `cameraAnswerFileRef` stays: the recording did
      // not change, and neither does the picked file or its trim window (the
      // file-generation reset is keyed on the event, not the line).
      //
      // The score rule: a score that came from line A's RECORD is wrong for
      // line B and is cleared — games, set count, and the `result` /
      // `retiredSide` beside it — before line B's own score (if any) is
      // seeded. A score typed in the wizard describes the recording and stays.
      // Nothing in the form records provenance, so "came from the record"
      // means "still equals the score line A seeded"; one that cannot be told
      // apart from it is cleared. A re-run for the SAME line (another
      // dependency moved) clears nothing.
      const lineKey = presetLineKey(preset);
      const swapped = seededRef.current && seededLineRef.current !== lineKey;
      // Captured here, not read in the updater below: `seededRef` flips to
      // true further down this effect, before React runs the updater.
      const firstSeed = !seededRef.current;
      // Captured for the updater too. See `seededDraftIdRef`.
      const seedDraft =
        draft && seededDraftIdRef.current !== draft.id ? draft : null;
      if (seedDraft) seededDraftIdRef.current = seedDraft.id;
      // The Lets default applies when a line is (re)opened — its first seed
      // or a swap — never on a re-run for the SAME line (a format re-sync),
      // which would silently undo a coach's "Lets played" choice. A resumed
      // draft's own saved answer stands on its first seed.
      const defaultLets =
        (firstSeed && draft?.formData?.playOnLets === undefined) || swapped;
      const previousPreset = seededPresetRef.current;
      seededLineRef.current = lineKey;
      seededPresetRef.current = preset;
      const previousScore = swapped ? (previousPreset?.score ?? null) : null;
      if (swapped) {
        topPlayerAnswerStartRef.current = null;
        // `start` is the live window start, which a swap does not move — and
        // the sync effect above will not refresh it when neither of its
        // inputs changes, so it is kept rather than blanked (a blank start
        // would anchor the next answer at 0).
        topPlayerAnswerRef.current = {
          ...topPlayerAnswerRef.current,
          answered: false,
        };
        setTopPlayerAnswerStale(false);
      }
      const swapCleared: Partial<MatchFormData> = {};
      if (swapped) {
        for (const field of LINE_SWAP_FIELDS) {
          // Arrays are copied so the default's own arrays are never shared.
          const value = DEFAULT_FORM_DATA[field];
          (swapCleared as Record<string, unknown>)[field] = Array.isArray(value)
            ? [...value]
            : value;
        }
      }
      setFormData((prev) => {
        const base = {
          ...prev,
          ...(seedDraft ? withoutVideoCheck(seedDraft.formData) : {}),
        };
        const scoreCleared: Partial<MatchFormData> =
          // A score equal to line A's recorded one came from line A's record
          // (or cannot be told apart from it) and is wrong for line B; a
          // score that differs was typed in the wizard and stays.
          previousScore && sameRecordedScore(base, previousScore)
            ? {
                playerScores: [...DEFAULT_FORM_DATA.playerScores],
                opponentScores: [...DEFAULT_FORM_DATA.opponentScores],
                numberOfSets: DEFAULT_FORM_DATA.numberOfSets,
                result: DEFAULT_FORM_DATA.result,
                retiredSide: DEFAULT_FORM_DATA.retiredSide,
                stopReason: DEFAULT_FORM_DATA.stopReason,
              }
            : {};
        return {
          ...base,
          // After the draft, whose answers were given for its line's players
          // too.
          ...swapCleared,
          ...scoreCleared,
          eventName: preset.eventName ?? "",
          eventKind: preset.eventKind ?? prev.eventKind,
          round: preset.round ?? "",
          playerName: preset.playerName,
          opponentName: preset.opponentName,
          opponentSource: preset.opponentName ? ("event" as const) : undefined,
          date: preset.date,
          dateSource: "event" as const,
          courtType: preset.surface
            ? surfaceToCourtType(preset.surface)
            : prev.courtType,
          bestOf: String(preset.bestOf),
          // An event that declared its scoring owns it; one that declared
          // nothing defaults to no-ad in a college workspace when the line is
          // (re)opened, and stays unanswered elsewhere. As with Lets below, a
          // resumed draft's saved answer stands on its first seed. A re-run
          // for the SAME line keeps the live answer only when it was the
          // coach's — an event that withdrew its declaration resets it.
          adScoring:
            preset.adScoring ??
            (firstSeed || swapped || previousPreset?.adScoring != null
              ? ((firstSeed ? draft?.formData?.adScoring : undefined) ??
                formatDefaults.adScoring)
              : prev.adScoring),
          // College matches (dual or tournament lines, or any line in a
          // college workspace) play lets out by default — see recordResult's
          // format.play_on_lets. A personal upload never reaches this branch,
          // so DEFAULT_FORM_DATA's `false` stands for it.
          playOnLets:
            defaultLets &&
            (formatDefaults.playOnLets ||
              preset.eventKind === "dual" ||
              preset.eventKind === "tournament")
              ? true
              : // A resumed draft's saved answer on its first seed; after that
                // the live value.
                firstSeed
                ? base.playOnLets
                : prev.playOnLets,
          matchType:
            preset.eventKind === "dual"
              ? "Dual Match"
              : preset.eventKind === "tournament"
                ? "Tournament"
                : "Singles",
          opponentProgramKey: preset.opponentProgramKey ?? undefined,
          opponentSchool: preset.opponentSchool ?? undefined,
          ...(preset.score
            ? {
                playerScores: preset.score.player1,
                opponentScores: preset.score.player2,
                numberOfSets: preset.score.player1.length,
                ...presetTiebreaks(preset.score),
              }
            : {}),
        };
      });
      // A line arrives with step 1 answered, so the flow opens on the file
      // (design 7b). Only on the first seed: switching lines from the pinned
      // bar re-runs this effect and must leave the step where it is.
      if (!seededRef.current) {
        seededRef.current = true;
        setProgressKind(
          isAdminMode && initialProvider
            ? getProviderKind(initialProvider)
            : DEFAULT_PROVIDER_KIND,
        );
        setStep("file");
      }
      return;
    }

    // A draft being resumed outranks whatever localStorage has: it is the
    // explicit thing the person clicked Resume on.
    if (draft) {
      // Already seeded: the live answers and the step stand. See
      // `seededDraftIdRef`.
      if (seededDraftIdRef.current === draft.id) return;
      seededDraftIdRef.current = draft.id;
      const draftProvider =
        !refillMatchId && draft.provider && isProviderSupported(draft.provider)
          ? (draft.provider as ProviderId)
          : DEFAULT_PROVIDER_ID;
      setSelectedProvider(draftProvider);
      // Is the seeded player the one this draft's answers were given for?
      // Its own saved id, or — for a row older than that field — its saved
      // name. A `?player=` link naming someone else is a DIFFERENT player,
      // and everything `START_OVER_FIELDS` lists was answered for the first
      // one: their score order, their opponent, their style (which "use for
      // future matches" would write to the wrong roster profile). Those go,
      // exactly as Start over clears them, and so does the attached line —
      // it is the first player's slot.
      const seeded = matchSubjectRef.current;
      // A roster seed over a draft saved as scouting is another player too:
      // its two typed players and their score are not this athlete's.
      const otherPlayer =
        seeded?.kind === "roster" &&
        (draft.subject
          ? !seedIsDraftsOwnSubject(seeded, draft.subject)
          : typeof draft.formData?.playerName !== "string" ||
            draft.formData.playerName.trim() !== seeded.name);
      // A scouting draft resumed where Scouting is no longer its answer — the
      // author may not scout here any more, so the page seeded nothing — is
      // the same case with no seed to compare: its two typed players, their
      // schools and their score were given for film, and the next subject
      // picked would be saved with that score as their own match. A draft
      // whose scouting answer survived (`seeded.kind === "scouting"`) keeps
      // every answer.
      const scoutingLapsed =
        draft.subject?.kind === "scouting" && seeded?.kind !== "scouting";
      const startOver = otherPlayer || scoutingLapsed;
      setFormData({
        ...getDefaultFormData(formatDefaults),
        // A row saved before the video check stopped being stored still
        // carries it — see `VIDEO_CHECK_FIELDS`.
        ...withoutVideoCheck(draft.formData),
        ...restoredJunior(draft.formData),
        ...(startOver ? startOverDefaults() : {}),
        // A seeded For answer names the player, never the draft's saved text:
        // the roster may have renamed them, or a `?player=` link may name
        // someone else. A name that disagrees with the bound id is the
        // mismatch §3.1 exists to prevent (see the localStorage branch below).
        ...(seededPlayerName ? { playerName: seededPlayerName } : {}),
      });
      if (draft.attachedLine && !startOver) {
        attachedLineRef.current = draft.attachedLine;
        setAttachedLine(draft.attachedLine);
      }
      if (draftProvider) {
        const kind = getProviderKind(draftProvider);
        setProgressKind(kind);
        // The file never survives a draft, so resume lands where it is picked
        // again — never past it, whatever step the draft recorded. The
        // who-played answer survives only when the page found the draft's OWN
        // saved player on the roster and seeded it as `initialSubject`; a
        // guess or a link pre-fills the picker, and the draft lands one step
        // earlier, on it: see `draftResumeStep`.
        // A refill has no step 1: the match answered it.
        setStep(
          refillMatchId
            ? "file"
            : draftResumeStep(
                askWhoPlayed,
                seedIsDraftsOwnSubject(seeded, draft.subject),
                draft.discipline === "singles",
              ),
        );
      }
      return;
    }

    // A scouting match being given its video again: its stored answers, on
    // the file step, with the video source. Nothing of the stored video check
    // is in the seed — the new file asks all of it.
    if (scoutingRefill) {
      if (seededRefillRef.current === scoutingRefill.matchId) return;
      seededRefillRef.current = scoutingRefill.matchId;
      setSelectedProvider(DEFAULT_PROVIDER_ID);
      setFormData({
        ...getDefaultFormData(formatDefaults),
        ...scoutingRefill.form,
      });
      setProgressKind(DEFAULT_PROVIDER_KIND);
      setStep("file");
      return;
    }

    if (isAdminMode) {
      setSelectedProvider(initialProvider ?? DEFAULT_PROVIDER_ID);
      if (seededPlayerName)
        setFormData({
          ...getDefaultFormData(formatDefaults),
          playerName: seededPlayerName,
        });
      return;
    }
    const existingProvider = localStorage.getItem(
      STORAGE_KEYS.SELECTED_PROVIDER,
    );
    const storedFormat = localStorage.getItem(STORAGE_KEYS.FORMAT_ANSWERED);
    // A Doubles answer survives a reload, refusal and all; anything else opens
    // on the Singles default.
    setDiscipline(storedFormat === "doubles" ? "doubles" : "singles");
    // `resolveStartingProvider` ranks link > stored > onboarding preference >
    // default. The link outranks the stored one — that is a stale choice, this
    // is the one just made — and the step still opens, because it carries two
    // answers besides this one. The progress bar was already built at the
    // link's kind in the initialiser above, so nothing here resizes it.
    //
    // Only the stored tier is a resume. The onboarding preference and the
    // default land here the same way: selected, and deliberately NOT written
    // to storage. A default is not a choice, and neither is a preference
    // answered once at sign-up — persisting either would make the next visit
    // resume past the step that offers it, and would turn a guess into the
    // stored choice that outranks the preference forever after. Your own video
    // is the default source: it is what most people came to do, and the
    // alternative is an import from somewhere else.
    const startingProvider = resolveStartingProvider({
      linked: initialProvider ?? null,
      stored: existingProvider,
      preferred: preferredProvider ?? null,
    });
    const resumedProvider =
      !initialProvider &&
      startingProvider !== null &&
      startingProvider === existingProvider;
    if (startingProvider) setSelectedProvider(startingProvider);

    const storedFormData = loadFormDataFromStorage(storageWorkspaceKey);
    if (storedFormData || seededPlayerName) {
      // Merge over defaults so newly added fields (e.g. player hand/backhand)
      // pick up their preselected values when stored data predates them.
      //
      // A seeded player's name outranks the stored one, and last: storage can
      // hold whoever the previous visit was for, and a name left disagreeing
      // with the id chosen in the For field is the mismatch the details step
      // exists to make impossible.
      //
      // The video check is never stored (`VIDEO_CHECK_FIELDS`), so the live
      // one is kept: an in-place workspace switch re-runs this with a video
      // still loaded, and blanking its window would leave nothing to submit.
      // On a fresh mount the live one is the unanswered default.
      //
      // Scouting film and a match one of ours played never restore as each
      // other. A stored scouting form opened with any other subject — nobody
      // chosen included, since the next pick is compared with nobody and
      // would drop nothing — loses its two players and its score, and so does
      // one typed in another workspace. A played form opened on Scouting
      // loses them the same way: seat one must never open holding one of
      // ours. Read from the live subject, which a switch in place may have
      // moved on from the one this page was opened with.
      const scoutingNow = matchSubjectRef.current?.kind === "scouting";
      const storedScouting = storedScoutingForm(storageWorkspaceKey);
      const dropStoredPlayers =
        storedScouting === "here"
          ? !scoutingNow
          : storedScouting === "elsewhere" || scoutingNow;
      setFormData((prev) => ({
        ...getDefaultFormData(formatDefaults),
        ...storedFormData,
        ...videoCheckOf(prev),
        ...restoredJunior(storedFormData),
        ...(dropStoredPlayers ? scoutingLapsedDefaults() : {}),
        ...(seededPlayerName ? { playerName: seededPlayerName } : {}),
      }));
    } else {
      // Nothing stored to reseed from — a switch in place before the first
      // autosave, or storage that cannot be written. The live form may still
      // hold the previous workspace's pre-selected format answers; put this
      // workspace's own back, or the autosave would stamp them as its own.
      setFormData((prev) => ({
        ...prev,
        adScoring: formatDefaults.adScoring ?? DEFAULT_FORM_DATA.adScoring,
        playOnLets: formatDefaults.playOnLets ?? DEFAULT_FORM_DATA.playOnLets,
      }));
    }

    const storedFile = loadUploadedFileFromStorage();
    if (storedFile) {
      setUploadedFile(storedFile);
    }

    // Resume past Provider when the user previously got that far — otherwise an
    // accidental close means a wasted click on reopen. Both kinds resume on the
    // file step: the File can't be persisted, so it has to be picked again.
    //
    // NOT in a team workspace: the who-played answer lives only in memory, so a
    // resumed draft that skipped the provider step would create a match with
    // nobody chosen — or silently fall back to the uploader, which is exactly
    // the attribution bug this question exists to prevent. The provider choice
    // itself still resumes; only the step does not jump.
    //
    // And only once step 1 was continued past with Format answered: a stored
    // source is written the moment one is picked, so without this a reload on
    // step 1 with Doubles chosen reopened on the file step as Singles.
    if (
      existingProvider &&
      resumesPastSource({
        resumedProvider,
        askWhoPlayed,
        formatAnswered: storedFormat,
      })
    ) {
      const resumedKind = getProviderKind(existingProvider as ProviderId);
      setProgressKind(resumedKind);
      setStep(STEP_ORDER_BY_KIND[resumedKind][1]);
    } else {
      // Keep the kind the initialiser already built the bar at — a `?source=`
      // link's, the onboarding preference's, or the default's. Writing the
      // default unconditionally here was what made a linked import wizard
      // count four steps and then drop to three on the first Continue.
      setProgressKind(
        firstPaintProvider
          ? getProviderKind(firstPaintProvider)
          : DEFAULT_PROVIDER_KIND,
      );
      setStep("provider");
    }

    // Prefill the user's own name from their profile so a returning player
    // doesn't retype it for every match. Skips if any stored data exists for
    // playerName (the user has already typed something they want preserved).
    let cancelled = false;
    // The admin console uploading into a player's personal workspace: the
    // match is the player's, so the name and style are theirs — read on the
    // server with the context — and never the signed-in administrator's.
    const owner = adminOwner;
    (async () => {
      try {
        let profile: {
          hand: string | null;
          backhand: string | null;
        } | null;
        let fullName: string;
        if (owner) {
          profile = { hand: owner.hand, backhand: owner.backhand };
          fullName = owner.viewer.name;
        } else {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (cancelled || !user) return;
          cachedUserIdRef.current = user.id;
          const { data: own } = await supabase
            .from("users")
            .select("first_name, last_name, hand, backhand")
            .eq("id", user.id)
            .single();
          profile = own;
          fullName =
            juniorName ??
            [own?.first_name, own?.last_name].filter(Boolean).join(" ").trim();
        }
        if (cancelled) return;
        // Kept regardless of whether the prefill below applies — the
        // who-played picker's "Myself" row reads it back.
        setUploaderName(fullName || null);
        // Never for a scouting subject, on any path — seeded from a draft,
        // resumed, or chosen while this request was in flight. Seat one is
        // somebody else's player: the uploader's name must not fill it, and
        // their hand and backhand tagged "from your profile" would be saved
        // as that player's. Read from the ref now, like the style check below.
        if (matchSubjectRef.current?.kind === "scouting") return;
        // The uploader's own hand and backhand, "from your profile". Only
        // where the form has none yet, and only where the match is still the
        // uploader's own — a coach's profile says nothing about the athlete
        // they upload for. The subject is read from the ref at the moment this
        // resolves rather than tested per seeding path: a link's pick and a
        // coach picking a row while this request was in flight are the same
        // fact by then, and the second was landing the coach's handedness on
        // the athlete before this line read it.
        const hand =
          profile?.hand === "right" || profile?.hand === "left"
            ? profile.hand
            : undefined;
        const backhand =
          profile?.backhand === "one-handed" ||
          profile?.backhand === "two-handed"
            ? profile.backhand
            : undefined;
        setFormData((prev) => ({
          ...prev,
          playerName:
            prev.playerName.trim() || !fullName ? prev.playerName : fullName,
          ...(matchSubjectRef.current?.kind !== "roster" &&
          prev.playerHand === undefined &&
          prev.playerBackhand === undefined &&
          (hand || backhand)
            ? {
                playerHand: hand,
                playerBackhand: backhand,
                playerStyleSource: "profile" as const,
              }
            : {}),
        }));
      } catch {
        // Profile prefill is purely a convenience — a fetch failure shouldn't surface.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    supabase,
    preset,
    draft,
    askWhoPlayed,
    juniorName,
    seededPlayerName,
    resetFileGeneration,
    initialProvider,
    isAdminMode,
    adminOwner,
    formatDefaults,
    storageWorkspaceKey,
    scoutingRefill,
    refillMatchId,
  ]);

  /**
   * A fresher `programs.status` than `eligibilityWorkspace` carries — the
   * `approval` input `wizardUploadEligibility()` documents. `undefined`
   * trusts the workspace's own; `"unknown"` is a read that failed, which
   * blocks with `retryable: true` rather than falling back to a stale pass.
   * Reset whenever the eligibility workspace changes, so a pending program
   * A's fresh "active" reading can never survive as program B's.
   */
  const [approvalReading, setApprovalReading] = useState<
    ProgramApprovalReading | undefined
  >(undefined);
  useEffect(() => {
    setApprovalReading(undefined);
  }, [eligibilityWorkspace.id]);
  /** Guards a slow read from clobbering a faster, later one. */
  const approvalRequestRef = useRef(0);
  /**
   * Re-read the program's live status. Returns the reading (not only sets
   * it) so `handleCreateMatch` can decide on THIS call's answer rather than
   * the state it schedules — the two can disagree by a render.
   */
  const refreshApproval = useCallback(async (): Promise<
    ProgramApprovalReading | undefined
  > => {
    if (admin) {
      // The console uploads for teams that are not approved yet.
      const reading = adminUploadApproval(
        admin.context.workspace.programStatus,
      );
      setApprovalReading(reading);
      return reading;
    }
    if (eligibilityWorkspace.kind !== "team") return undefined;
    const programId = eligibilityWorkspace.id;
    const token = ++approvalRequestRef.current;
    const { data, error: statusError } = await supabase
      .from("programs")
      .select("status")
      .eq("id", programId)
      .maybeSingle();
    const reading: ProgramApprovalReading =
      statusError || !data
        ? "unknown"
        : (data.status as ProgramApprovalReading);
    if (approvalRequestRef.current === token) setApprovalReading(reading);
    return reading;
  }, [admin, eligibilityWorkspace.kind, eligibilityWorkspace.id, supabase]);
  /**
   * "Returning to the page" re-check: a program's approval can change while
   * this tab sits in the background (a claim gets approved, or a violation
   * suspends it), and the workspace's own `programStatus` is only as fresh
   * as the request that built it. Re-reading when the tab regains focus
   * means an approval granted while the coach was away lifts the notice
   * without a manual reload, and a suspension does not keep offering
   * Continue on a stale "active".
   */
  useEffect(() => {
    if (!open || eligibilityWorkspace.kind !== "team") return;
    // Guarded, not assumed: the wizard hook specs run it outside a DOM
    // (`tests/fixtures/upload-wizard-hook.ts` executes real effects with no
    // `document`/`window`), and this re-check is a nicety on top of the
    // submit-time reread below, not something either environment may crash
    // without.
    if (typeof document === "undefined" || typeof window === "undefined")
      return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshApproval();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [open, eligibilityWorkspace.kind, refreshApproval]);

  /**
   * The eligible roster — behind the who-played picker, and behind the check
   * a preset's player gets before anything is written.
   *
   * Fetched through the same SECURITY DEFINER RPC the ladder page uses
   * (`program_roster_full`), which returns nothing to a non-member — so a
   * stale workspace cannot leak another program's names. The filter, name
   * fallback and ladder sort are `rosterPlayerOptions()` in
   * `lib/data/roster-shared.ts`, shared with `getLadder()` so the two RPC
   * consumers cannot drift.
   *
   * Plus one direct read of `program_players`: the viewer's own live profile
   * on this program. The RPC's player arm drops a profile claimed by staff,
   * so an owner or coach who also plays would otherwise have no row of their
   * own to pick — and no "Myself" to fall back on, since that is exactly the
   * fallback this wizard no longer has. `eligibleRosterOptions()` folds it in
   * on the same terms as everyone else. (The RPC stopped dropping it in
   * `20261008160418`, so the fold is now a guard.) Readable under the roster's
   * own SELECT policy (`program_id in user_program_ids()`).
   *
   * A failed RPC leaves the roster NULL and flags it, rather than reading as
   * an empty program: `uploadEligibility()` refuses on null as
   * `roster-unknown` (retryable), and `reloadRoster()` asks again. Runs for
   * every team workspace, preset or not — a preset's player is checked
   * against this list too.
   */
  useEffect(() => {
    if (admin) return;
    if (!open || eligibilityWorkspace.kind !== "team") return;
    let cancelled = false;

    (async () => {
      try {
        // The open invitations ride along so the picker can show who has been
        // asked but has not yet claimed their profile. Staff-only under RLS: a
        // player's read returns nothing, and the rows render without the state.
        const [
          { data, error: rosterError },
          { data: invites },
          { data: ownRows },
        ] = await Promise.all([
          supabase.rpc("program_roster_full", {
            p_program_id: eligibilityWorkspace.id,
          }),
          supabase
            .from("program_invites")
            .select("player_id, email")
            .eq("program_id", eligibilityWorkspace.id)
            .is("accepted_at", null),
          supabase
            .from("program_players")
            .select(
              "id, program_id, first_name, last_name, email, class_year, lineup_spot, claimed_by_user_id, hand, backhand",
            )
            .eq("program_id", eligibilityWorkspace.id)
            .eq("claimed_by_user_id", viewer.id)
            .is("archived_at", null)
            .is("merged_into_id", null)
            .limit(1),
        ]);
        if (cancelled) return;

        if (rosterError) {
          console.error("[wizard] could not load the roster", {
            error: rosterError.message,
          });
          setTeamRoster(null);
          setRosterLoadFailed(true);
          return;
        }

        const invitedByPlayer = new Map<string, string>();
        for (const invite of (invites ?? []) as {
          player_id: string | null;
          email: string;
        }[]) {
          if (invite.player_id)
            invitedByPlayer.set(invite.player_id, invite.email);
        }

        const own = ((ownRows ?? []) as OwnProfileRow[])[0] ?? null;
        setRosterLoadFailed(false);
        setTeamRoster(
          eligibleRosterOptions(
            (data ?? []) as RosterFullRow[],
            own,
            eligibilityWorkspace.id,
            viewer.id,
          ).map((row) => ({
            ...row,
            invitedEmail: invitedByPlayer.get(row.playerId) ?? null,
          })),
        );
      } catch (err) {
        // Any of the three `Promise.all` calls can throw (network failure,
        // an aborted request) rather than resolve with an `error` field —
        // without this, that leaves `teamRoster` null and `loadFailed` false
        // forever, which reads as a permanent "Loading the roster…".
        if (cancelled) return;
        console.error("[wizard] could not load the roster", {
          error: err instanceof Error ? err.message : String(err),
        });
        setTeamRoster(null);
        setRosterLoadFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    eligibilityWorkspace.kind,
    eligibilityWorkspace.id,
    viewer.id,
    supabase,
    rosterAttempt,
    admin,
  ]);

  /**
   * Reset the who-played answer when the workspace CHANGES while the wizard is
   * open — a stale matchSubject from workspace A would otherwise write that
   * program's player1_id into workspace B's match row.
   *
   * The id is compared against the last one this ran for rather than keyed on
   * alone, because an effect keyed on `eligibilityWorkspace.id` also fires on
   * mount, where nothing has changed. That extra fire is not free: it clears
   * an answer a `?player=` link had already installed as initial state, which
   * made the seed depend on being written by a later-declared effect — the
   * feature held in place by source order inside a 2,000-line hook, with no
   * type error and no test if anyone reordered it.
   *
   * Keyed on `eligibilityWorkspace`, not the raw switcher: while an existing
   * match pins that value, a live workspace switch must not clear the answer
   * out from under it (see `pinnedMatchWorkspace` above).
   *
   * A scouting answer takes its two players and their score with it. Once the
   * subject is null nothing remembers what they were typed for, and the next
   * pick — or a personal workspace, which asks for none — would save a
   * stranger's match as its own.
   */
  const subjectWorkspaceRef = useRef(eligibilityWorkspace.id);
  useEffect(() => {
    if (!open) return;
    if (subjectWorkspaceRef.current === eligibilityWorkspace.id) return;
    subjectWorkspaceRef.current = eligibilityWorkspace.id;
    if (matchSubjectRef.current?.kind === "scouting") {
      courtEndAnsweredForRef.current = null;
      topPlayerAnswerStartRef.current = null;
      // `start` is the live window start, which the switch does not move.
      topPlayerAnswerRef.current = {
        ...topPlayerAnswerRef.current,
        answered: false,
      };
      setTopPlayerAnswerStale(false);
      // Detach must not bring a scouted opponent back.
      forgetDetachedOpponent();
      setFormData((prev) => ({
        ...prev,
        ...scoutingLapsedDefaults(),
        initialTopPlayerIsPlayer1: undefined,
      }));
    }
    applyMatchSubject(null);
    setTeamRoster(null);
  }, [
    open,
    eligibilityWorkspace.id,
    applyMatchSubject,
    forgetDetachedOpponent,
  ]);

  /**
   * A subject the loaded roster does not have returns to selection.
   *
   * Covers the seeds and the survivors: a `?player=` link the server checked
   * against a roster that has since changed, a pick made while the roster was
   * still loading, a profile archived or merged while the wizard sat open,
   * and — after `reloadRoster()` — anyone the fresh list no longer names.
   * The answer becomes null and the picker asks again. It never becomes the
   * uploader: `rosterSubjectOrNull` has no such branch.
   */
  useEffect(() => {
    if (!open || eligibilityWorkspace.kind !== "team" || preset) return;
    const current = matchSubjectRef.current;
    if (rosterSubjectOrNull(current, teamRoster) !== current) {
      applyMatchSubject(null);
    }
  }, [open, eligibilityWorkspace.kind, preset, teamRoster, applyMatchSubject]);

  const reloadRoster = useCallback(() => {
    setRosterLoadFailed(false);
    setTeamRoster(null);
    setRosterAttempt((n) => n + 1);
  }, []);

  /**
   * May this match be recorded here, and for whom. Asked fresh on every
   * render from the live state, so a handler cannot read a stale answer, and
   * exposed on the return so the page can show the same sentence.
   *
   * `attachesToLine` is true only for a NEW row that will carry
   * `event_entry_id` — filling a line's existing match is an update the
   * regraft trigger does not gate on staff, and neither does this.
   */
  const lineTarget = preset ?? attachedLine;
  /**
   * Every input `wizardUploadEligibility()` needs except the approval
   * reading — shared between the live memo below and `handleCreateMatch`'s
   * fresh re-check, so the two can never build the decision from different
   * facts. `workspace` is `eligibilityWorkspace`, not the raw switcher — see
   * `pinnedMatchWorkspace` above.
   */
  const eligibilityInput = useMemo(
    () => ({
      workspace: eligibilityWorkspace,
      viewerId: viewer.id,
      preset,
      subject: matchSubject,
      roster: eligibilityWorkspace.kind === "team" ? teamRoster : undefined,
      attachesToLine: Boolean(lineTarget?.entryId) && !lineTarget?.matchId,
      // A team still being confirmed may import, not send video. Before a
      // source is picked nothing is refused on this ground: the Source row's
      // own note says it the moment Advantage Intelligence is chosen.
      recordsVideo: isProcessingProvider,
    }),
    [
      isProcessingProvider,
      eligibilityWorkspace,
      viewer.id,
      preset,
      matchSubject,
      teamRoster,
      lineTarget,
    ],
  );
  const eligibility = useMemo(
    () =>
      wizardUploadEligibility({
        ...eligibilityInput,
        // Before any re-read, a team workspace falls back to its own status,
        // which would refuse the console for an unapproved team.
        approval:
          approvalReading ??
          (admin
            ? adminUploadApproval(admin.context.workspace.programStatus)
            : undefined),
      }),
    [eligibilityInput, approvalReading, admin],
  );
  /**
   * Retry a retryable refusal — re-reads whichever lookup failed (the
   * program's approval, or the roster) without touching anything else. A
   * no-op for a decided refusal (`retryable: false`): the fix there is
   * changing something, not asking again.
   */
  const retryEligibility = useCallback(() => {
    if (eligibility.ok || !eligibility.retryable) return;
    if (eligibility.reason === "approval-unknown") {
      void refreshApproval();
    } else if (eligibility.reason === "roster-unknown") {
      reloadRoster();
    }
  }, [eligibility, refreshApproval, reloadRoster]);

  /**
   * Record the answer AND pre-fill the player-name field from it, so the
   * details step shows the name already settled instead of asking again.
   *
   * The id travels with the choice, never with the text: a name is not
   * evidence of an identity, and `player1_id` is half the SELECT policy on
   * `matches`.
   *
   * In a team workspace only a roster player can be installed: `self` is
   * refused outright (a staff login is not an athlete, and the picker no
   * longer offers it), and a roster id the loaded list does not carry is
   * refused too. A pick made before the list has loaded is accepted and
   * re-checked by the effect above once it has.
   *
   * `awaitingReload` is that same case made on purpose: the row was created
   * after the list in hand was read, the caller has already asked for a fresh
   * one, and the stale list must not be the thing that refuses it.
   */
  // Scouting is offered to a team's owner, coaches and staff, and never in
  // the admin console, whose routes file a match for a named athlete. A
  // boolean, so the callback below does not re-mint on a workspace object
  // that is equal but not identical.
  const scoutingOffered =
    !admin && scoutingSubjectOffered(eligibilityWorkspace);
  /**
   * An export's two names written over a scouting form's seats
   * (`scoutingImportSeatFields`), taking the court-end answer with them when
   * it was given for a name that is no longer in that seat — the rule
   * `handleInputChange` holds a typed rename to. The file re-answers the
   * names, never the court end, so a kept answer would point at the other
   * player. Called inside updaters: it reads the bound names and leaves them,
   * since an unanswered question ignores them and the next answer rebinds.
   */
  const importSeats = useCallback(
    (
      prev: MatchFormData,
      imported: { playerName: string; opponentName: string },
    ): Partial<MatchFormData> => {
      const seats = scoutingImportSeatFields(prev, imported);
      return {
        ...seats,
        ...(prev.initialTopPlayerIsPlayer1 !== undefined &&
        courtEndAnswerOutdated(courtEndAnsweredForRef.current, {
          playerOne: seats.playerName,
          playerTwo: seats.opponentName,
        })
          ? { initialTopPlayerIsPlayer1: undefined }
          : {}),
      };
    },
    [],
  );
  const chooseMatchSubject = useCallback(
    (subject: MatchSubject, awaitingReload = false) => {
      // Whether a match is scouting film is set when it is created.
      if (refillMatchId) return;
      if (subject.kind === "scouting") {
        if (!scoutingOffered) return;
      } else if (eligibilityWorkspace.kind === "team") {
        if (subject.kind !== "roster") return;
        if (
          !awaitingReload &&
          teamRoster &&
          rosterSubjectOrNull(subject, teamRoster) === null
        )
          return;
      }
      const previous = matchSubjectRef.current;
      // Into or out of Scouting, the court-end answer is about a different
      // "player 1" — a typed stranger one way, one of ours the other — so it
      // goes with the hand and backhand below. Between two of ours it stays,
      // as it always has.
      const scoutingChanged =
        (subject.kind === "scouting") !== (previous?.kind === "scouting");
      if (scoutingChanged) {
        courtEndAnsweredForRef.current = null;
        topPlayerAnswerStartRef.current = null;
      }
      // Seat two and the score go with it when they were typed. An export's
      // are the file's own and stay, whoever the subject is.
      const matchupCleared =
        scoutingChanged && (isProcessingProvider || !parsedImport);
      const line = attachedLineRef.current;
      if (matchupCleared && line) forgetDetachedOpponent();
      const otherPlayer =
        previous?.kind !== "roster" ||
        subject.kind !== "roster" ||
        previous.playerId !== subject.playerId;
      resetIdentityAnswer();
      applyMatchSubject(subject);
      // An export read before Scouting was chosen names both seats already:
      // they are the export's players, exactly as a parse under Scouting
      // fills them (`scoutingImportSeatNames`).
      const importedSeats =
        subject.kind === "scouting" && !isProcessingProvider
          ? parsedImport
          : null;
      setFormData((prev) => ({
        ...prev,
        ...(matchupCleared
          ? {
              ...defaultsOf(MATCHUP_FIELDS),
              // A line still attached owns this pair.
              ...(line
                ? {
                    opponentProgramKey: prev.opponentProgramKey,
                    opponentSchool: prev.opponentSchool,
                  }
                : {}),
            }
          : {}),
        // Scouting names nobody: seat one is typed on the details step, and
        // must never open holding the uploader's name or the last pick's.
        playerName:
          subject.kind === "roster"
            ? subject.name
            : subject.kind === "scouting"
              ? ""
              : (uploaderName ?? ""),
        // Compared against the seat as it stood: blank on the way in (the
        // name there was one of ours), the typed name when Scouting is chosen
        // again — so re-picking it over the same export keeps the school
        // and style given for that player.
        ...(importedSeats
          ? importSeats(
              previous?.kind === "scouting"
                ? prev
                : { ...prev, playerName: "" },
              importedSeats,
            )
          : {}),
        // Seat one's school belongs to the scouted player it was given for:
        // it drops on the way into Scouting and on the way out. Choosing
        // Scouting again keeps it, and a change between two of ours never
        // touches the keys.
        ...(scoutingChanged
          ? { ...EMPTY_PLAYER_TEAM, initialTopPlayerIsPlayer1: undefined }
          : {}),
        // A style belongs to the player it was answered for. On a roster pick
        // of anyone else it drops — looked up (the uploader's profile, the
        // previous pick's roster row or last match) or typed, since a typed
        // style carried to the next player would be saved onto their roster
        // profile by the ticked "use for future matches". An owner picking
        // their OWN profile drops the uploader's too: that row is a roster
        // choice like any other. Re-picking the same player keeps it. The
        // details step fills them again: roster profile first, then last match.
        // Scouting drops it the same way on the way in: whatever is there
        // was answered for one of ours, or for the uploader.
        ...((subject.kind === "roster" &&
          (otherPlayer ||
            prev.playerStyleSource === "profile" ||
            prev.playerStyleSource === "roster" ||
            prev.playerStyleSource === "history")) ||
        (subject.kind === "scouting" && previous?.kind !== "scouting")
          ? {
              playerHand: undefined,
              playerBackhand: undefined,
              playerStyleSource: undefined,
            }
          : {}),
        saveStyleChoice: undefined,
      }));
    },
    [
      refillMatchId,
      scoutingOffered,
      eligibilityWorkspace.kind,
      teamRoster,
      uploaderName,
      applyMatchSubject,
      resetIdentityAnswer,
      isProcessingProvider,
      parsedImport,
      importSeats,
      forgetDetachedOpponent,
    ],
  );

  /**
   * `whoPlayed.choose` — one argument, on purpose. `chooseMatchSubject`'s
   * second parameter skips the roster check, and a function handed out as a
   * prop is one `onClick={choose}` away from receiving a truthy event there.
   */
  const chooseListedSubject = useCallback(
    (subject: MatchSubject) => {
      // The kind of subject only: never the roster player's id or name. A
      // re-pick of the answer already standing is not a change.
      const previous = matchSubjectRef.current;
      const unchanged =
        previous?.kind === subject.kind &&
        (subject.kind !== "roster" ||
          (previous.kind === "roster" &&
            previous.playerId === subject.playerId));
      if (!admin && !unchanged)
        trackUploadChoiceChanged(
          { field: "for", value: subject.kind },
          selectedProvider,
        );
      chooseMatchSubject(subject);
    },
    [chooseMatchSubject, admin, selectedProvider],
  );

  /** See `whoPlayed.chooseAdded`. Reload first, so the answer rides a null list. */
  const chooseAddedSubject = useCallback(
    (subject: RosterSubject) => {
      reloadRoster();
      if (!admin)
        trackUploadChoiceChanged(
          { field: "for", value: subject.kind },
          selectedProvider,
        );
      chooseMatchSubject(subject, true);
    },
    [reloadRoster, chooseMatchSubject, admin, selectedProvider],
  );

  // Step 1's Workspace field switches in place (`setActiveWorkspaceInPlace`),
  // so the hook sees the switch as the active workspace changing under it.
  // Its kind only, and only on step 1: a switch from anywhere else is not a
  // step-1 answer. The first workspace is where the wizard opened, not a
  // change.
  const seenWorkspaceKeyRef = useRef(storageWorkspaceKey);
  useEffect(() => {
    if (seenWorkspaceKeyRef.current === storageWorkspaceKey) return;
    seenWorkspaceKeyRef.current = storageWorkspaceKey;
    if (admin || step !== "provider") return;
    trackUploadChoiceChanged(
      { field: "workspace", value: activeWorkspace.kind },
      selectedProvider,
    );
  }, [
    storageWorkspaceKey,
    activeWorkspace.kind,
    admin,
    step,
    selectedProvider,
  ]);

  // Step navigation handlers
  const handleProviderSelect = useCallback(
    (providerId: string | null) => {
      resetFileGeneration();
      // Validate provider ID before setting
      const next =
        providerId && isProviderSupported(providerId)
          ? (providerId as ProviderId)
          : null;
      setSelectedProvider(next);
      if (!admin) {
        if (next) localStorage.setItem(STORAGE_KEYS.SELECTED_PROVIDER, next);
        else localStorage.removeItem(STORAGE_KEYS.SELECTED_PROVIDER);
      }
      // Clear any previous upload errors when changing provider
      setUploadError(null);
      setUploadedFile(null);
      if (!admin)
        trackUploadChoiceChanged(
          { field: "source", value: next ?? "none" },
          next,
        );
    },
    [resetFileGeneration, admin],
  );

  const handleDisciplineSelect = useCallback(
    (next: Discipline) => {
      setDiscipline(next);
      // The console is staff checking a player's upload, not demand for
      // doubles, and it never writes the wizard's storage.
      if (admin) return;
      // Doubles is kept, so a reload reopens step 1 still refused rather than
      // back on the Singles default. Singles is unanswered again until step 1
      // is continued past (`handleProviderContinue` writes it then).
      if (next === "doubles")
        localStorage.setItem(STORAGE_KEYS.FORMAT_ANSWERED, "doubles");
      else localStorage.removeItem(STORAGE_KEYS.FORMAT_ANSWERED);
      trackFormatSelected(next, selectedProvider);
      trackUploadChoiceChanged(
        { field: "format", value: next },
        selectedProvider,
      );
    },
    [selectedProvider, admin],
  );

  const handleProviderContinue = useCallback(() => {
    if (!selectedProvider) return;
    // Doubles is refused on step 1 itself: the Format field's strip says why,
    // and Continue is already asleep (`stepBusyLabel`). This is the same fact
    // re-read for anything that reaches the handler past the button.
    if (discipline === "doubles") return;
    // May this match be recorded here, and for whom — the pending program,
    // the restricted role, the missing or off-roster athlete, and a doubles
    // line (score-only, `doubles-unsupported`) all stop here, with the
    // decision's own sentence. A reading not yet obtained (roster
    // still loading, status unknown) stops too, silently: nothing has been
    // decided, and the page offers Retry for those rather than an error.
    // The silent stop is recorded (`upload_continue_refused`): the button was
    // awake, so the press otherwise reads as a dead click with no reason.
    if (!eligibility.ok) {
      if (!eligibility.retryable) setError(eligibility.message);
      else if (!admin)
        trackContinueRefused(step, eligibility.reason, selectedProvider);
      return;
    }
    // Nothing left in the month at all: a video job cannot be placed whatever
    // the trim, so it is refused before a file is picked rather than after an
    // upload. Null on the import path — that flow never reaches the allowance.
    if (providerQuotaRefusal) {
      setError(providerQuotaRefusal);
      return;
    }
    setError(null);
    // Format is answered (Singles — Doubles returned above), so a reload from
    // here on may resume past step 1 (`resumesPastSource`).
    if (!admin) localStorage.setItem(STORAGE_KEYS.FORMAT_ANSWERED, discipline);
    // Both kinds drop their file next; the order decides what follows it.
    setProgressKind(providerKind);
    setStep(stepOrder[1]);
  }, [
    selectedProvider,
    discipline,
    admin,
    step,
    stepOrder,
    providerKind,
    eligibility,
    providerQuotaRefusal,
  ]);

  // Where the file step goes depends on the kind: a video still needs its
  // check, an export is already read. Derived from the order rather than
  // hardcoded, like handleBack.
  const handleFileContinue = useCallback(() => {
    if (
      !selectedProvider ||
      !uploadedFile?.file ||
      isUploading ||
      isProbing ||
      parsingState.isParsing ||
      uploadError
    )
      return;
    // Asked again here, not only on step 1: a preset opens on this step, and
    // the roster can have changed under a subject chosen a step ago. A
    // reading not yet obtained stops silently, and is recorded as on step 1.
    if (!eligibility.ok) {
      if (!eligibility.retryable) setError(eligibility.message);
      else if (!admin)
        trackContinueRefused(step, eligibility.reason, selectedProvider);
      return;
    }
    if (
      importIdentityBlocked ||
      (!isProcessingProvider &&
        parsedImport?.generation !== fileGenerationRef.current)
    ) {
      setError(identityMessage);
      return;
    }
    setError(null);
    // A kept video with no window — what `startOver()` leaves, since the
    // window was the old player's — gets the whole recording again, exactly
    // as a fresh pick does. Without it the trim step would draw the full rail
    // over an empty form and hold Continue until a handle was touched.
    const probedEnd = videoProbe?.durationSeconds;
    if (
      isProcessingProvider &&
      probedEnd !== undefined &&
      formData.videoStartSeconds === undefined &&
      formData.videoEndSeconds === undefined
    ) {
      setFormData((prev) => ({
        ...prev,
        videoStartSeconds: 0,
        videoEndSeconds: probedEnd,
        duration: Math.max(0, Math.round(probedEnd)) * 1000,
      }));
    }
    const index = stepOrder.indexOf("file");
    if (index >= 0 && index + 1 < stepOrder.length)
      setStep(stepOrder[index + 1]);
  }, [
    videoProbe,
    formData.videoStartSeconds,
    formData.videoEndSeconds,
    stepOrder,
    selectedProvider,
    uploadedFile,
    isUploading,
    isProbing,
    parsingState.isParsing,
    uploadError,
    eligibility,
    admin,
    step,
    importIdentityBlocked,
    isProcessingProvider,
    parsedImport,
    identityMessage,
  ]);

  const handleTrimContinue = useCallback(() => {
    // The window is the bill. Asked here, on the click, because this is the
    // last screen where shortening the selection is still the obvious fix.
    // Not when the verify switch will be on: the match spends verified hours
    // or is paid for at Send on the last step, never AI hours (as Send does).
    const refusal = verifySwitchOn
      ? null
      : refusalForWindow(
          formData.videoStartSeconds ?? 0,
          formData.videoEndSeconds ?? 0,
        );
    if (refusal) {
      // Continue stays enabled and opens the paywall instead of a dead end:
      // the player can add hours here, or shorten the trim behind it.
      if (canBuyCredits && processingStrategy) {
        setError(null);
        paywallResumeRef.current = "match";
        setPaywall({
          neededSeconds: processingStrategy.billableSeconds(
            formData.videoStartSeconds ?? 0,
            formData.videoEndSeconds ?? 0,
          ),
        });
        return;
      }
      setError(refusal);
      return;
    }
    setError(null);
    setStep("match");
  }, [
    refusalForWindow,
    formData.videoStartSeconds,
    formData.videoEndSeconds,
    canBuyCredits,
    processingStrategy,
    verifySwitchOn,
  ]);

  const handleCreditsAdded = useCallback(
    (added: Pick<CreditsAdded, "seconds"> & Partial<CreditsAdded>) => {
      // Counted at once so the step can move on; the re-read confirms it.
      setQuotaCreditSeconds((current) => current + added.seconds);
      setQuotaReadNonce((n) => n + 1);
      setPaymentPending(false);
      const needed = paywall?.neededSeconds;
      const covered =
        needed === undefined ||
        (remainingQuotaSeconds ?? 0) + added.seconds >= needed;
      setPaywall(null);
      setError(null);
      // On to the match step only if the pack covered the video; otherwise
      // Continue asks again with what is still short.
      if (paywallResumeRef.current === "match" && covered) setStep("match");
      paywallResumeRef.current = null;
    },
    [
      paywall,
      remainingQuotaSeconds,
      setStep,
      setPaymentPending,
      setQuotaCreditSeconds,
      setQuotaReadNonce,
    ],
  );

  /**
   * The plan checkout dialog finished. Extra hours are credits, counted as
   * they always were. A new plan or an upgrade starts a fresh month today
   * with the plan's full hours, so the allowance is re-keyed to it here and
   * the re-read confirms the figure.
   */
  const handlePurchase = useCallback(
    (result: CheckoutResult) => {
      if (result.kind === "hours" && result.verifiedMatch) {
        // One verified match: verified hours, kept apart from the plan's.
        // Counted at once so Send can go; the re-read confirms it.
        setQuotaVerifiedSeconds((current) => current + result.seconds);
        setQuotaPaidMatch(true);
        setVerifyChosen(true);
        setQuotaReadNonce((n) => n + 1);
        setPaymentPending(false);
        setPaywall(null);
        setError(null);
        verifyPaidRef.current = true;
        const resume = paywallResumeRef.current;
        paywallResumeRef.current = null;
        // Bought at the trim step (the Free paywall's match row): on to the
        // last step, the switch on. Bought at Send: send.
        if (resume === "match") setStep("match");
        else if (resume === "send") void createMatchRef.current?.();
        return;
      }
      if (result.kind === "hours") {
        handleCreditsAdded({ seconds: result.seconds });
        return;
      }
      // A check of an analysed match is bought on its report, never here.
      if (result.kind === "verify") return;
      const planSeconds = planHoursSeconds(result.plan);
      setPurchasedPlan({
        plan: result.plan,
        startedAt: new Date().toISOString(),
      });
      setQuotaFreeSeconds(planSeconds);
      setQuotaReadNonce((n) => n + 1);
      setPaymentPending(false);
      const needed = paywall?.neededSeconds;
      const covered =
        needed === undefined || planSeconds + quotaCreditSeconds >= needed;
      setPaywall(null);
      setError(null);
      if (paywallResumeRef.current === "match" && covered) setStep("match");
      paywallResumeRef.current = null;
    },
    [
      handleCreditsAdded,
      paywall,
      quotaCreditSeconds,
      setStep,
      setPaymentPending,
      setPurchasedPlan,
      setQuotaFreeSeconds,
      setQuotaReadNonce,
      setQuotaVerifiedSeconds,
      setQuotaPaidMatch,
      setVerifyChosen,
      setPaywall,
      setError,
    ],
  );

  const syncPlan = useCallback(
    (plan: string | null, periodStart: string | null) => {
      const seen = planFor(plan).id;
      // Only a bigger plan than this wizard knows about. A row that still
      // says the old plan right after a purchase is the write's lag, not news.
      if (planHoursSeconds(seen) <= planHoursSeconds(quotaPlanId)) return;
      setPurchasedPlan({
        plan: seen,
        startedAt: periodStart ?? new Date().toISOString(),
      });
      setPaymentPending(false);
    },
    [quotaPlanId, setPurchasedPlan, setPaymentPending],
  );

  /**
   * Pick and validate a video, entirely locally.
   *
   * Nothing uploads here. The probe reads resolution, duration and frame rate
   * from the file itself so an unusable video is refused at pick time rather
   * than after a twenty-minute upload.
   */
  /**
   * Forget which recording the camera answers belonged to.
   *
   * The answers themselves are cleared in the same `setFormData` that rewrites
   * the window, so the form and these refs move together. Not marked STALE:
   * that hint says the window start moved, and a new recording is a different
   * reason — both questions are simply asked again, with their usual hints.
   */
  const forgetCameraAnswers = useCallback(() => {
    cameraAnswerFileRef.current = null;
    topPlayerAnswerStartRef.current = null;
    topPlayerAnswerRef.current = { start: undefined, answered: false };
    setTopPlayerAnswerStale(false);
  }, []);

  const onVideoPick = useCallback(
    async (file: File | null) => {
      if (!file || !selectedProvider) return;

      const generation = resetFileGeneration();
      setUploadError(null);
      setVideoWarnings([]);
      setVideoNotes([]);
      setVideoNotices([]);
      setVideoProbe(null);
      setUploadedFile(null);
      setIsProbing(true);

      try {
        const strategy = getProviderStrategy(selectedProvider);
        const result: ValidationResult = await strategy.validateFile(file);
        if (generation !== fileGenerationRef.current) return;

        if (!result.success) {
          setUploadError(result.error || "This video can't be analyzed.");
          trackVideoRejected(
            "video_validation",
            result.reason ?? null,
            // The cause where the sentence hides it (an unreadable file).
            result.cause || result.error || "refused",
            file,
            result.details?.video,
          );
          return;
        }

        const summary = result.details?.video ?? null;
        trackVideoSelected(file, summary);

        setVideoProbe(summary);
        setVideoWarnings(result.warnings ?? []);
        setVideoNotes(result.notes ?? []);
        setVideoNotices(result.notices ?? []);
        setVideoPick(generation);
        setUploadedFile({
          name: file.name,
          size: formatFileSize(file.size),
          status: "ready",
          file,
          type: file.type,
        });

        // The recording's own timestamp is the match's date, labelled "from the
        // file" on the details step. Only where nothing more authoritative set
        // it: an event line's date outranks the camera's clock.
        const recorded = new Date(file.lastModified);
        const fileDate =
          Number.isFinite(file.lastModified) && file.lastModified > 0
            ? {
                date: `${recorded.getFullYear()}-${String(recorded.getMonth() + 1).padStart(2, "0")}-${String(recorded.getDate()).padStart(2, "0")}`,
                time: `${String(recorded.getHours()).padStart(2, "0")}:${String(recorded.getMinutes()).padStart(2, "0")}`,
              }
            : null;

        // Default the trim to the whole video. The user narrows it on the rail;
        // starting at the full extent means a straight-through flow still submits
        // a valid window.
        // A DIFFERENT recording invalidates both camera answers — see
        // CLEARED_CAMERA_ANSWERS. Re-picking the identical file (Remove, then
        // add the same one back) is not a swap and keeps them; an unknown
        // signature counts as different.
        const signature = videoSignature(file);
        const sameRecording = cameraAnswerFileRef.current === signature;
        if (!sameRecording) forgetCameraAnswers();
        cameraAnswerFileRef.current = signature;

        setFormData((prev) => {
          const end = summary?.durationSeconds ?? prev.videoEndSeconds;
          return {
            ...prev,
            ...(fileDate && prev.dateSource !== "event"
              ? { ...fileDate, dateSource: "file" as const }
              : {}),
            ...(sameRecording ? {} : CLEARED_CAMERA_ANSWERS),
            videoStartSeconds: 0,
            videoEndSeconds: end,
            // Same rule as handleTrimChange: the untrimmed clip is the starting
            // window, so it is also the starting duration. It narrows with the
            // handles.
            duration:
              end !== undefined
                ? Math.max(0, Math.round(end)) * 1000
                : prev.duration,
          };
        });
      } catch (err) {
        if (generation !== fileGenerationRef.current) return;
        trackVideoRejected("video_read", "unreadable", err, file);
        // Keep in sync with `UNREADABLE_VIDEO_MESSAGE` (splitstep-validator):
        // duplicated because this hook is provider-agnostic and must not
        // import a vendor's validator. The exception text only goes to
        // `upload_failed`.
        setUploadError(
          "We couldn't open this video. It may be damaged or still downloading. Download it again and add the new copy.",
        );
      } finally {
        if (generation === fileGenerationRef.current) setIsProbing(false);
      }
    },
    [selectedProvider, resetFileGeneration, forgetCameraAnswers],
  );

  /** Set the trim window. Values are seconds into the original video. */
  const handleTrimChange = useCallback(
    (startSeconds: number, endSeconds: number) => {
      // Moving a handle answers the over-allowance refusal Continue raised, so
      // the sentence goes the moment the window changes rather than waiting for
      // the next click to re-evaluate it.
      setError(null);

      // The top-player answer describes the window's FIRST FRAME, so a start
      // that has travelled far enough may no longer be describing it. This is
      // the ONE place that clears it: the handle drag's release, the arrow
      // nudge, `I` and the start CutField's Set button all arrive here.
      const { start: previousStart, answered } = topPlayerAnswerRef.current;
      // Should an answer ever stand with no recorded baseline, adopt the
      // committed start as the baseline rather than reading "no baseline" as
      // "clear".
      const baseline = topPlayerAnswerStartRef.current ?? previousStart ?? 0;
      const startMoved =
        previousStart !== undefined && startSeconds !== previousStart;
      const clearAnswer =
        answered &&
        startMoved &&
        Math.abs(startSeconds - baseline) > TOP_PLAYER_ANSWER_RESET_SECONDS;
      // Measured against the start AT ANSWER TIME, never the previous window,
      // so ten 10 s jumps clear it exactly as one 100 s drag does.
      topPlayerAnswerStartRef.current = clearAnswer ? null : baseline;
      topPlayerAnswerRef.current = {
        start: startSeconds,
        answered: answered && !clearAnswer,
      };
      if (clearAnswer) setTopPlayerAnswerStale(true);

      setFormData((prev) => ({
        ...prev,
        videoStartSeconds: startSeconds,
        videoEndSeconds: endSeconds,
        // Back to unanswered — never to a default. `fixedCamera` is about the
        // whole recording and is not touched (`ui-revamp-guardrails.md` §3.1).
        ...(clearAnswer ? { initialTopPlayerIsPlayer1: undefined } : {}),
        // The window IS the match: it was trimmed to the first serve and the
        // final point, so how long it runs is how long the match took. Typing
        // that a second time only creates a chance to disagree with the
        // "analysed window" printed two screens later.
        duration: Math.max(0, Math.round(endSeconds - startSeconds)) * 1000,
      }));
    },
    [],
  );

  const handleRemoveVideo = useCallback(() => {
    resetFileGeneration();
    setVideoProbe(null);
    setVideoWarnings([]);
    setVideoNotes([]);
    setVideoNotices([]);
    setUploadedFile(null);
    setUploadError(null);
    forgetCameraAnswers();
    setFormData((prev) => ({
      ...prev,
      videoStartSeconds: undefined,
      videoEndSeconds: undefined,
      // No video, no window, and no frame for either camera answer to describe.
      ...CLEARED_CAMERA_ANSWERS,
      // The duration came from the window; without a video there is no window.
      duration: 0,
    }));
  }, [resetFileGeneration, forgetCameraAnswers]);

  /**
   * Accept the schedule's offer (design 7a). Six fields fill from the line
   * and the event; what they replace is kept for Detach. The line's identity
   * rides on `attachedLine`, which handleCreateMatch reads exactly as it reads
   * a preset — `event_entry_id` on insert, the existing match on update.
   */
  const attachLine = useCallback((offer: LineOffer) => {
    attachedLineRef.current = offer;
    setFormData((prev) => {
      detachSnapshot.current = {
        opponentName: prev.opponentName,
        opponentSource: prev.opponentSource,
        date: prev.date,
        dateSource: prev.dateSource,
        courtType: prev.courtType,
        bestOf: prev.bestOf,
        adScoring: prev.adScoring,
        eventName: prev.eventName,
        eventKind: prev.eventKind,
        round: prev.round,
        matchType: prev.matchType,
        opponentProgramKey: prev.opponentProgramKey,
        opponentSchool: prev.opponentSchool,
      };
      return {
        ...prev,
        opponentName: offer.opponentName || prev.opponentName,
        opponentSource: offer.opponentName
          ? ("event" as const)
          : prev.opponentSource,
        date: offer.date,
        dateSource: "event" as const,
        courtType: offer.surface
          ? surfaceToCourtType(offer.surface)
          : prev.courtType,
        bestOf: String(offer.bestOf),
        // Null stays undefined: the pipeline refuses a job without a real
        // answer, and a dual that declared nothing has not answered.
        adScoring: offer.adScoring ?? prev.adScoring,
        eventName: offer.eventName,
        eventKind: offer.eventKind,
        round: offer.slot ?? prev.round,
        matchType: offer.eventKind === "dual" ? "Dual Match" : "Tournament",
        opponentProgramKey: offer.opponentProgramKey ?? undefined,
        opponentSchool: offer.opponentSchool ?? undefined,
      };
    });
    setAttachedLine(offer);
  }, []);

  const detachLine = useCallback(() => {
    const snapshot = detachSnapshot.current;
    detachSnapshot.current = null;
    attachedLineRef.current = null;
    setAttachedLine(null);
    if (snapshot) setFormData((prev) => ({ ...prev, ...snapshot }));
  }, []);

  // Derived from the active order rather than a hardcoded map, so adding a step
  // to STEP_ORDER_BY_KIND is the only edit a new flow needs.
  // A preset or a refill names a match that already answered step 1.
  const firstStep: Step = preset || refillMatchId ? "file" : "provider";

  /**
   * SCOUTING ONLY, on the way out of the details step (Back, or Continue):
   * bind the court-end answer to the two names as they now stand
   * (`courtEndAnsweredForOnLeave`). The first pass answers the question about
   * "Player 1" before either name exists, which `courtEndAnswerOutdated`
   * cannot guard; from here a rename or a swap clears the answer like any
   * other. Read inside the updater so it sees the form as committed, and
   * returns it untouched — idempotent, like the rule in `handleInputChange`.
   */
  const rebindCourtEndAnswer = useCallback(() => {
    if (matchSubjectRef.current?.kind !== "scouting") return;
    setFormData((prev) => {
      courtEndAnsweredForRef.current = courtEndAnsweredForOnLeave(
        courtEndAnsweredForRef.current,
        { playerOne: prev.playerName, playerTwo: prev.opponentName },
        typeof prev.initialTopPlayerIsPlayer1 === "boolean",
      );
      return prev;
    });
  }, []);

  const handleBack = useCallback(() => {
    const index = stepOrder.indexOf(step);
    if (index > stepOrder.indexOf(firstStep)) {
      // `error` is one slot for the whole wizard, and the trim step now RENDERS
      // it as the reason Continue refused. Left standing, a failed save on the
      // details step would reappear under the rail as if the window were at
      // fault. Going back is always a fresh start on the step behind you.
      setError(null);
      if (step === "match") rebindCourtEndAnswer();
      setStep(stepOrder[index - 1]);
    }
  }, [step, stepOrder, firstStep, rebindCourtEndAnswer]);

  /**
   * "Start over with a different player?" — confirmed from the subject bar on
   * the trim and details steps. See `UseUploadMatchWizardReturn.startOver`.
   *
   * Writes the subject as null and nothing else: the next answer comes from
   * step 1's For field through `chooseMatchSubject`, like the first one did.
   *
   * Storage is left to the autosave effect, which writes this emptier form on
   * its own. `clearStorageData()` would also drop the kept file's entry and
   * the selected source.
   */
  const startOver = useCallback(() => {
    // A refill's subject is its match's own; there is no other to start over
    // with.
    if (refillMatchId) return;
    applyMatchSubject(null);
    resetIdentityAnswer();
    setError(null);
    // The drift rule's baseline and the "why is this blank again" hint both
    // describe answers that no longer exist. `cameraAnswerFileRef` stays: the
    // file is kept, so answers given after this still belong to it.
    topPlayerAnswerStartRef.current = null;
    topPlayerAnswerRef.current = { start: undefined, answered: false };
    setTopPlayerAnswerStale(false);
    // A lineup slot accepted on the details step is the OLD player's line.
    // Left attached, the next player's match would be filed under it — or
    // would overwrite that line's existing match. Dropped without Detach's
    // snapshot restore: the event, date, format and court it filled are
    // match facts this reset keeps, and the opponent it filled is cleared
    // below anyway.
    attachedLineRef.current = null;
    detachSnapshot.current = null;
    setAttachedLine(null);
    setFormData((prev) => ({ ...prev, ...startOverDefaults() }));
    setStep(firstStep);
  }, [applyMatchSubject, resetIdentityAnswer, firstStep, refillMatchId]);

  /**
   * "Not Marcus?" on an import flow. See
   * `UseUploadMatchWizardReturn.resetImportPlayerAnswer`.
   *
   * Deliberately separate from `chooseMatchSubject`'s own style clear: this
   * one runs on the click, before any new subject is picked. It never writes
   * the subject. The player-1 confirmation re-asks by itself once the athlete
   * changes (the identity effect above); clearing it here only stops the old
   * answer standing while the same athlete is still selected.
   */
  const resetImportPlayerAnswer = useCallback(() => {
    resetIdentityAnswer();
    // `error` is one slot for the whole wizard and the file step renders it:
    // a failed save left from the details step would reappear there as if the
    // file were at fault — the same reason `handleBack` clears it.
    setError(null);
    setFormData((prev) => ({
      ...prev,
      playerHand: DEFAULT_FORM_DATA.playerHand,
      playerBackhand: DEFAULT_FORM_DATA.playerBackhand,
      playerStyleSource: DEFAULT_FORM_DATA.playerStyleSource,
    }));
    setStep(firstStep);
  }, [resetIdentityAnswer, firstStep]);

  // Close keeps localStorage intact so an accidental ✕ doesn't destroy in-flight
  // typing. Storage is cleared only after a successful create (see handleCreateMatch)
  // or when the user explicitly removes the file. Reopening picks up where they left off.
  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  // File handling
  const onDrop = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      if (!selectedProvider) {
        setUploadError("Please select a provider first");
        return;
      }

      const file = files[0];
      const generation = resetFileGeneration();
      const isCurrent = () => generation === fileGenerationRef.current;

      // Basic file type validation using provider strategy. Awaited because
      // processing providers validate asynchronously (they probe media metadata);
      // awaiting an import provider's synchronous result is a no-op.
      try {
        const strategy = getProviderStrategy(selectedProvider);
        const validationResult: ValidationResult =
          await strategy.validateFile(file);
        if (!isCurrent()) return;

        if (!validationResult.success) {
          setUploadError(validationResult.error || "Invalid file");
          return;
        }
      } catch (err) {
        if (!isCurrent()) return;
        const message = err instanceof Error ? err.message : "";
        // A video's refusal leads with a sentence of our own, like the probe's:
        // its notice strip shows the first sentence in session replays, and an
        // exception's message is not ours to show there. An export's strip
        // already has its fixed lead ("This export couldn't be read —").
        setUploadError(
          getProviderKind(selectedProvider) === "processing"
            ? `Couldn't check this file. ${message}`.trim()
            : message || "Validation error",
        );
        return;
      }

      // For SwingVision files, validate structure using Python script
      if (selectedProvider === "swing-vision" && file.name.endsWith(".xlsx")) {
        setIsUploading(true);
        setUploadError(null);

        try {
          // Convert file to base64 for API
          const reader = new FileReader();
          const fileData = await new Promise<string>((resolve, reject) => {
            reader.onload = () => {
              const result = reader.result as string;
              resolve(result);
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });

          if (!isCurrent()) return;

          // Call validation API
          const response = await fetch("/api/validate-file", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              file: fileData,
              fileName: file.name,
            }),
          });

          const validationResult = await response.json();
          if (!isCurrent()) return;

          if (!validationResult.success) {
            // Use the error message directly from the API (already formatted)
            const errorMessage =
              validationResult.error || "File validation failed";
            setUploadError(errorMessage);
            setIsUploading(false);
            return;
          }

          // Validation passed
          setUploadError(null);
        } catch (err) {
          if (!isCurrent()) return;
          console.error("Validation API error:", err);
          setUploadError(
            err instanceof Error
              ? `Validation error: ${err.message}`
              : "Failed to validate file. Please try again.",
          );
          setIsUploading(false);
          return;
        } finally {
          if (isCurrent()) setIsUploading(false);
        }
      }

      // Set file data for display
      const fileData: UploadedFile = {
        name: file.name,
        size: formatFileSize(file.size),
        status: "Ready",
        file: file,
      };
      setUploadedFile(fileData);

      // Store file reference in localStorage (metadata only, not the actual file)
      const fileDataForStorage = {
        name: file.name,
        size: fileData.size,
        status: "Ready",
        type: file.type,
      };
      if (!admin)
        localStorage.setItem(
          STORAGE_KEYS.UPLOADED_FILE,
          JSON.stringify(fileDataForStorage),
        );

      // Attempt to parse file if parser exists for this provider
      const parserExists = await hasParser(selectedProvider);
      if (!isCurrent()) return;
      if (parserExists) {
        setParsingState({
          isParsing: true,
          parseError: null,
          parseWarnings: [],
          parseSuccess: false,
        });

        try {
          const parser = await getParser(selectedProvider);
          if (!isCurrent()) return;
          if (parser) {
            const parseResult = await parser.parse(file);
            if (!isCurrent()) return;

            if (parseResult.success && parseResult.data) {
              /**
               * THE EVENT OUTRANKS THE FILE.
               *
               * With a preset, these answers came from the event and the
               * pinned bar tells the coach in as many words that they are not
               * re-asked here. A parsed file may FILL BLANKS; it may not
               * overwrite.
               *
               * This only became reachable when doubles lines started opening on
               * the import provider: every preset used to get the processing
               * provider, which has no parser, so this block never ran for one.
               * Now it does, and a SwingVision export names one account holder
               * and one opponent — so an unguarded merge replaced a doubles
               * line's "Chen / Alvarez" with a single name and its courtside
               * score with the file's. The line still carries `event_entry_id`,
               * so the schedule would render that court under the wrong names,
               * and `reusingMatch` would write it over the recorded result.
               *
               * Scores are held only when the event actually supplied one — a
               * line that has been played but not yet scored is a genuine blank
               * the file should fill. Tiebreaks travel with the score they
               * belong to, or they end up describing a different match's sets.
               */
              setParsedImport({
                generation,
                playerName: parseResult.data.playerName ?? "",
                opponentName: parseResult.data.opponentName ?? "",
              });
              const eventOwns = Boolean(preset);
              const eventScored = Boolean(preset?.score);
              // An event-owned date does not imply event-owned scoring: when
              // the event left scoring blank, each replacement file may fill it.
              const eventOwnsScoring =
                (preset ?? attachedLineRef.current)?.adScoring != null;
              // The who-played picker owns the player name exactly the way an
              // event does: the id travelled with the picked row, and a parsed
              // export names the ACCOUNT HOLDER — usually the uploader, not the
              // athlete the coach picked. Letting the file overwrite the name
              // would leave `player1_id` pointing at one person and
              // `player1_name` reading as another, with nothing on screen
              // looking wrong.
              const subjectOwnsName =
                eventOwns || !askWhoPlayed || matchSubjectRef.current !== null;

              // SCOUTING is the one subject that owns no name: nobody was
              // picked, so the export's player 1 IS seat one and its opponent
              // seat two. Both are written over whatever was typed — a typed
              // seat one kept over this file's numbers would file one
              // player's statistics under the other's name.
              const scoutingSeats =
                matchSubjectRef.current?.kind === "scouting"
                  ? {
                      playerName: parseResult.data.playerName ?? "",
                      opponentName: parseResult.data.opponentName ?? "",
                    }
                  : null;

              setFormData((prev) => ({
                ...prev,
                playerName:
                  subjectOwnsName && prev.playerName.trim()
                    ? prev.playerName
                    : parseResult.data?.playerName || prev.playerName,
                // A teammate pick owns the name as an event does: its seat
                // (`teammateSeat()`) would otherwise sit under the file's name.
                opponentName:
                  (eventOwns ||
                    prev.opponentSource === "event" ||
                    prev.opponentSource === "teammate") &&
                  prev.opponentName.trim()
                    ? prev.opponentName
                    : parseResult.data?.opponentName || prev.opponentName,
                playerScores: eventScored
                  ? prev.playerScores
                  : parseResult.data?.playerScores || prev.playerScores,
                opponentScores: eventScored
                  ? prev.opponentScores
                  : parseResult.data?.opponentScores || prev.opponentScores,
                playerTiebreaks: eventScored
                  ? prev.playerTiebreaks
                  : parseResult.data?.playerTiebreaks || prev.playerTiebreaks,
                opponentTiebreaks: eventScored
                  ? prev.opponentTiebreaks
                  : parseResult.data?.opponentTiebreaks ||
                    prev.opponentTiebreaks,
                // Format comes off the event, which declared it once for every
                // line, rather than off one player's export of one match.
                bestOf:
                  eventOwns || prev.dateSource === "event"
                    ? prev.bestOf
                    : parseResult.data?.bestOf || prev.bestOf,
                numberOfSets: eventScored
                  ? prev.numberOfSets
                  : (parseResult.data?.numberOfSets ?? prev.numberOfSets),
                adScoring: eventOwnsScoring
                  ? prev.adScoring
                  : parseResult.data?.adScoring !== undefined
                    ? parseResult.data.adScoring
                    : prev.adScoring,
                // Not seeded by a preset, so the file is the only source.
                result: parseResult.data?.result || prev.result,
                duration: parseResult.data?.duration || prev.duration,
                // Preserve existing date/time if parser didn't provide them
                date: prev.date,
                time: prev.time,
                // Last, so it outranks the played-match rules above.
                ...(scoutingSeats ? importSeats(prev, scoutingSeats) : {}),
              }));

              setParsingState({
                isParsing: false,
                parseError: null,
                parseWarnings: parseResult.warnings,
                parseSuccess: true,
              });
            } else {
              // Without the parsed identity, this import cannot be confirmed.
              setParsingState({
                isParsing: false,
                parseError: parseResult.error || "Failed to parse file",
                parseWarnings: parseResult.warnings,
                parseSuccess: false,
              });
            }
          }
        } catch (err) {
          if (!isCurrent()) return;
          const message = err instanceof Error ? err.message : "Parsing error";
          setParsingState({
            isParsing: false,
            parseError: message,
            parseWarnings: [],
            parseSuccess: false,
          });
        }
      }
      // `preset` is read inside: with a preset the event's answers win over the
      // parsed file, so a stale closure here would silently restore the
      // overwrite. Same for the who-played answer, which owns the player name
      // the same way.
    },
    [
      selectedProvider,
      preset,
      askWhoPlayed,
      resetFileGeneration,
      admin,
      importSeats,
    ],
  );

  const handleDrop: React.DragEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      setIsOver(false);
      onDrop(e.dataTransfer?.files ?? null);
    },
    [onDrop],
  );

  const handleFileChange: React.ChangeEventHandler<HTMLInputElement> =
    useCallback(
      (e) => {
        onDrop(e.target.files);
        e.currentTarget.value = "";
      },
      [onDrop],
    );

  const handleRemoveFile = useCallback(() => {
    resetFileGeneration();
    if (!admin) localStorage.removeItem(STORAGE_KEYS.UPLOADED_FILE);
  }, [resetFileGeneration, admin]);

  // Form handling
  const handleInputChange = useCallback(
    (
      field: keyof MatchFormData,
      value: string | number | boolean | OpponentTeamProgram | null | undefined,
    ) => {
      // Answering the top-player question re-anchors the baseline the trim
      // step's clear is measured from, so the distance is always "how far has
      // the start moved since you last looked at this frame".
      if (field === "initialTopPlayerIsPlayer1" && typeof value === "boolean") {
        topPlayerAnswerStartRef.current = topPlayerAnswerRef.current.start ?? 0;
        topPlayerAnswerRef.current = {
          ...topPlayerAnswerRef.current,
          answered: true,
        };
        setTopPlayerAnswerStale(false);
      }
      // Read once, outside the updater: the subject is not form state.
      const scouting = matchSubjectRef.current?.kind === "scouting";
      setFormData((prev) => {
        const next = { ...prev, [field]: value };
        // When bestOf changes, reset numberOfSets so it uses the new format's default
        if (field === "bestOf") {
          next.numberOfSets = undefined;
        }
        // Scouting's court-end answer names both typed seats, so it belongs
        // to the names it was given for. Remember them with the answer; when
        // a seat that was named then is retyped or swapped, drop the answer
        // so it is asked again rather than left pointing at someone else.
        // Idempotent: both branches derive from `prev` alone.
        if (scouting) {
          if (
            field === "initialTopPlayerIsPlayer1" &&
            typeof value === "boolean"
          ) {
            courtEndAnsweredForRef.current = courtEndAnsweredFor({
              playerOne: prev.playerName,
              playerTwo: prev.opponentName,
            });
          } else if (
            (field === "playerName" || field === "opponentName") &&
            prev.initialTopPlayerIsPlayer1 !== undefined &&
            courtEndAnswerOutdated(courtEndAnsweredForRef.current, {
              playerOne: next.playerName,
              playerTwo: next.opponentName,
            })
          ) {
            next.initialTopPlayerIsPlayer1 = undefined;
          }
        }
        return next;
      });
    },
    [],
  );

  const handleFormatChange = useCallback((bestOf: string) => {
    const formatLimit = Number.parseInt(bestOf, 10);
    if (![1, 3, 5].includes(formatLimit)) return;

    setFormData((prev) => ({
      ...prev,
      bestOf,
      // Keep only the data the newly selected format can represent. This is
      // reached only after the details step has asked about populated sets.
      playerScores: prev.playerScores.slice(0, formatLimit),
      opponentScores: prev.opponentScores.slice(0, formatLimit),
      playerTiebreaks: prev.playerTiebreaks.slice(0, formatLimit),
      opponentTiebreaks: prev.opponentTiebreaks.slice(0, formatLimit),
      numberOfSets: undefined,
    }));
  }, []);

  const updateScoreArray = useCallback(
    (field: ScoreArrayField, index: number, value: string, max?: number) => {
      setFormData((prev) => updateScoreState(prev, field, index, value, max));
    },
    [],
  );

  const handleScoreChange = useCallback(
    (player: "player" | "opponent", index: number, value: string) => {
      updateScoreArray(
        player === "player" ? "playerScores" : "opponentScores",
        index,
        value,
      );
    },
    [updateScoreArray],
  );

  // Tiebreaks rarely exceed 20; clamp to 99 as a safety bound.
  const handleTiebreakChange = useCallback(
    (player: "player" | "opponent", index: number, value: string) => {
      updateScoreArray(
        player === "player" ? "playerTiebreaks" : "opponentTiebreaks",
        index,
        value,
        99,
      );
    },
    [updateScoreArray],
  );

  // Match creation
  const handleCreateMatch = useCallback(async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    // Continue leaves the details step too: whatever happens to this save,
    // the court-end answer now belongs to the two names it was pressed with.
    rebindCourtEndAnswer();
    try {
      if (!formData || !uploadedFile?.file) {
        setError("Please complete all required fields and upload a file.");
        return;
      }

      if (!selectedProvider) {
        setError("Please select a provider.");
        return;
      }

      // The last ask, at the write — and the one place this re-reads the
      // program's approval fresh rather than trusting the memo, because a
      // submit is the moment "recheck eligibility" (T13) most matters: a claim
      // approved or suspended while this tab sat open must not be decided on
      // whatever `programs.status` looked like when the page loaded. The same
      // decision the two Continue handlers made, from the same
      // `eligibilityInput`, with just the approval reading replaced by this
      // call's own answer — a program that went pending, a profile archived, a
      // roster that failed to load since — none of them get a row. A retryable
      // refusal is a reading not yet obtained, and it is shown as the
      // contract's sentence here too, because there is no later step.
      const freshApproval = await refreshApproval();
      const freshEligibility = wizardUploadEligibility({
        ...eligibilityInput,
        approval: freshApproval ?? approvalReading,
      });
      if (!freshEligibility.ok) {
        setError(freshEligibility.message);
        return;
      }
      // The admin console files a match for a named athlete through its own
      // routes, which have no scouting form. `chooseMatchSubject` never
      // installs the subject there; this is the same refusal at the write.
      if (freshEligibility.scouting && admin) {
        setError("Scouting film can't be uploaded from the admin console.");
        return;
      }
      // A refill updates a scouting match with a video's answers. Nothing in
      // the flow can leave either; said again at the write, where a wrong one
      // would put a played match's answers on scouting film.
      if (
        scoutingRefill &&
        !(freshEligibility.scouting && isProcessingProvider)
      ) {
        setError(
          "The match could not be saved. Nothing was uploaded — try again.",
        );
        return;
      }
      // A scheduled line is a match one of ours played, and a scouting row
      // cannot carry one (`matches_scouting_shape`). An offer accepted before
      // the subject became Scouting is refused out loud rather than dropped:
      // saving without the line the page still shows attached would be a
      // different match from the one on screen.
      if (freshEligibility.scouting && attachedLine) {
        setError(
          "Scouting film can't be attached to a scheduled line. Detach the line, then save.",
        );
        return;
      }
      if (
        isUploading ||
        isProbing ||
        parsingState.isParsing ||
        uploadError ||
        importIdentityBlocked ||
        (!isProcessingProvider &&
          parsedImport?.generation !== fileGenerationRef.current)
      ) {
        setError(
          identityMessage ??
            uploadError ??
            "Wait for the file check to finish.",
        );
        return;
      }
      // A scouting import's seats are the export's — see
      // `scoutingImportSeatsRefusal`.
      if (freshEligibility.scouting && scoutingImportRefusal) {
        setError(scoutingImportRefusal);
        return;
      }
      const missing = collectMatchCompletionRequirements({
        ...formData,
        isProcessingProvider,
        playerSubjectIsRoster: matchSubject?.kind === "roster",
        scouting: matchSubject?.kind === "scouting",
        adScoring: formData.adScoring ?? undefined,
        fixedCamera: formData.fixedCamera ?? undefined,
        initialTopPlayerIsPlayer1:
          formData.initialTopPlayerIsPlayer1 ?? undefined,
        hasAnySetScore:
          formData.playerScores.some((n) => (n ?? 0) > 0) ||
          formData.opponentScores.some((n) => (n ?? 0) > 0),
      });
      if (admin?.attachment) {
        missing.labels = isProcessingProvider
          ? [
              ...(typeof formData.adScoring === "boolean" ? [] : ["scoring"]),
              ...(typeof formData.fixedCamera === "boolean" ? [] : ["camera"]),
              ...(typeof formData.initialTopPlayerIsPlayer1 === "boolean"
                ? []
                : ["camera position"]),
            ]
          : [];
      }
      if (missing.labels.length > 0) {
        setError(`Complete the required fields: ${missing.labels.join(", ")}.`);
        return;
      }
      // The write-time half of the flow's "did it end early?" question: a
      // score nobody won is saved only as Retired or Unfinished, never as a
      // plain final score that just happens to be missing a set.
      const undecided = scoreUndecided({
        ...scoreGames(formData),
        // A SwingVision import is never asked, so its bare 1-0 third set is
        // read the way its export recorded it: a match tiebreak.
        matchTiebreakConfirmed:
          formData.matchTiebreakConfirmed ||
          !asksIfEndedEarly(selectedProvider),
      });
      if (
        !admin?.attachment &&
        undecided &&
        asksIfEndedEarly(selectedProvider) &&
        !scoreCheckAnswered(formData)
      ) {
        setError(
          formData.result === "Retired"
            ? "Say who retired, or finish the score."
            : "Finish the score, or say whether the match ended early.",
        );
        return;
      }
      // The trim step's question, re-asked at the write — the same
      // `billableSeconds()` figure `createProcessingJob` is about to be handed,
      // because the allowance can have been spent by a teammate since the trim
      // step read it. Before `setIsCreating`, so a refusal leaves the dialog
      // open on this step with its sentence rather than closing behind a row
      // the server would refuse a moment later.
      // The verify switch on, and this match not paid for: pay first, then
      // send. On and covered, verified hours pay, so the
      // plan-hours question below is not this upload's.
      // `verifyPaidRef` bridges the one send fired from the purchase, before
      // the new verified hours have been counted; it is spent here.
      const justPaid = verifyPaidRef.current;
      verifyPaidRef.current = false;
      if (verifySwitchOn && verifyPayCents !== null && !justPaid) {
        setError(null);
        paywallResumeRef.current = "send";
        setPaywall({
          neededSeconds: verifyNeededSeconds,
          verifyMatch: true,
          ...(verifyOnPlanHours ? { onPlanHours: true } : {}),
        });
        return;
      }
      const windowRefusal = verifySwitchOn
        ? null
        : refusalForWindow(
            formData.videoStartSeconds ?? 0,
            formData.videoEndSeconds ?? 0,
          );
      if (windowRefusal) {
        if (canBuyCredits && processingStrategy) {
          setError(null);
          paywallResumeRef.current = null;
          setPaywall({
            neededSeconds: processingStrategy.billableSeconds(
              formData.videoStartSeconds ?? 0,
              formData.videoEndSeconds ?? 0,
            ),
          });
          return;
        }
        setError(windowRefusal);
        return;
      }

      setIsCreating(true);
      setError(null);

      try {
        if (admin) {
          // A team is named by its program; a player's personal workspace by
          // the player and how the upload is billed (`personalUserId`,
          // `billing`). The route re-resolves either from these ids.
          const owner = admin.context.owner;
          const identity = owner
            ? {
                operationId: admin.operationId,
                itemId: admin.itemId,
                personalUserId: activeWorkspace.id,
                billing: owner.billing,
              }
            : {
                operationId: admin.operationId,
                itemId: admin.itemId,
                programId: activeWorkspace.id,
              };
          const attachment = admin.attachment;
          const target = attachment
            ? {
                matchId: attachment.matchId,
                fingerprint: attachment.fingerprint,
              }
            : {
                playerId: freshEligibility.attribution,
                date: formData.date,
                courtType: formData.courtType,
              };
          // Their team, new matches only — an attachment keeps the recorded
          // match as it is. Only the key that has a value is sent: the file
          // route reads a form, where a null would arrive as the word.
          const team = opponentTeamColumns(formData);
          const opponentTeam = attachment
            ? {}
            : team.opponent_program_id
              ? { opponentProgramId: team.opponent_program_id }
              : team.opponent_school
                ? { opponentSchool: team.opponent_school }
                : {};
          let response: Response;
          if (isProcessingProvider) {
            response = await fetch("/api/admin/uploads/video", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ...identity,
                ...target,
                ...(attachment
                  ? {}
                  : {
                      opponentName: formData.opponentName,
                      ...opponentTeam,
                      bestOf: Number(formData.bestOf),
                      score: adminVideoScore(formData),
                      ...(formData.eventName.trim()
                        ? { tournamentName: formData.eventName.trim() }
                        : {}),
                      ...(formData.round ? { round: formData.round } : {}),
                    }),
                startSeconds: formData.videoStartSeconds,
                endSeconds: formData.videoEndSeconds,
                initialTopPlayerIsPlayer1: formData.initialTopPlayerIsPlayer1,
                adScoring: formData.adScoring,
                fixedCamera: formData.fixedCamera,
              }),
            });
          } else {
            const body = new globalThis.FormData();
            body.set("file", uploadedFile.file);
            for (const [key, value] of Object.entries({
              ...identity,
              ...target,
              ...(attachment
                ? {}
                : {
                    matchType:
                      formData.matchType === "Doubles" ? "Doubles" : "Singles",
                  }),
              ...opponentTeam,
            }))
              body.set(key, String(value));
            const fallbackMessage =
              "Submission was refused. Retry with this same operation after checking the target.";
            // The route's own 500 body for a thrown import
            // (SUBMISSION_RESPONSE_INTERRUPTED_MESSAGE) means the file may
            // have already landed: `submitAdminMatchFile` stores the blob and
            // calls the RPC before that point. A rejected `fetch()` or a body
            // that isn't JSON leave the exact same question open. All three
            // read the durable status via GET with the same ids before
            // deciding anything, rather than surfacing a network error that a
            // blind retry would just repeat against an operation that may
            // have already succeeded.
            let fileResponse: Response | undefined;
            let fileResult: { ok?: boolean; message?: string } | undefined;
            try {
              fileResponse = await fetch("/api/admin/uploads/file", {
                method: "POST",
                body,
              });
              fileResult = await fileResponse.json();
            } catch {
              // Resolved by the status check below, which treats a rejected
              // fetch or an unparseable body the same as a live "interrupted".
            }
            if (
              !fileResponse ||
              !fileResult ||
              (!fileResponse.ok &&
                fileResult.message === SUBMISSION_RESPONSE_INTERRUPTED_MESSAGE)
            ) {
              const status = await fetch(
                `/api/admin/uploads/file?operationId=${encodeURIComponent(identity.operationId)}&itemId=${encodeURIComponent(identity.itemId)}`,
                { method: "GET" },
              )
                .then((res) => res.json())
                .catch(() => undefined);
              if (status?.ok) {
                setError(null);
                setAdminFileResult(status);
                return;
              }
              throw new Error(fileResult?.message ?? fallbackMessage);
            }
            if (!fileResponse.ok || !fileResult.ok)
              throw new Error(fileResult.message ?? fallbackMessage);
            setError(null);
            setAdminFileResult(
              fileResult as {
                state: string;
                matchId: string;
                message?: string;
              },
            );
            return;
          }
          const result = await response.json();
          if (!response.ok || !result.ok)
            throw new Error(
              result.message ??
                "Submission was refused. Retry with this same operation after checking the target.",
            );
          if (!result.jobId || !result.matchId)
            throw new Error(
              "The server did not return the reserved job. Administrator review is required.",
            );
          const sets = playedSets(
            scoreSetsFrom(adminVideoScore(formData) as RawMatchScore),
          );
          onCreated?.({
            matchId: result.matchId,
            playerName: formData.playerName,
            opponentName: formData.opponentName,
            sets,
            won: setsResult(sets),
            follows: "video",
          });
          void uploadAndSubmitVideo({
            supabase,
            jobId: result.jobId,
            matchId: result.matchId,
            file: uploadedFile.file,
            trim: {
              startSeconds: formData.videoStartSeconds!,
              endSeconds: formData.videoEndSeconds!,
            },
            answers: {
              initialTopPlayerIsPlayer1: formData.initialTopPlayerIsPlayer1,
              adScoring: formData.adScoring,
              fixedCamera: formData.fixedCamera,
              verify: verifySend,
            },
            onEvent: (event) => onVideoUpload?.(event),
            onTransferFailed: announceUploadFailure(result.matchId),
          });
          return;
        }
        // Use the userId cached on modal open. Falls back to auth.getUser() only
        // if the cache hasn't populated yet (race against modal open).
        let userId = cachedUserIdRef.current;
        if (!userId) {
          const {
            data: { user },
            error: authError,
          } = await supabase.auth.getUser();
          if (authError || !user) throw new Error("Not authenticated");
          userId = user.id;
          cachedUserIdRef.current = userId;
        }

        // A preset line that has already been scored HAS a match — reuse it.
        // Minting a second would give one court two results and count it twice in
        // the dual's team score, which is the duplicate 22e's "fills 3 of 9"
        // receipt exists to rule out.
        // A line reached either way — pinned by the page, or offered on the
        // details step and accepted — is the same destination.
        // The same rule the Matches table folds drafts by
        // (`draftTargetMatchId`), so a resumed draft updates the match it is
        // listed under rather than minting a second row.
        //
        // A scouting match has neither: `matches_scouting_shape` keeps
        // `event_entry_id` NULL, and a line's existing match is one of ours.
        // A preset never coexists with it (`wizardAthleteChoice`) and an
        // attached line was refused above, so it carries no line — and `line`
        // says so itself rather than leaning on that. It inserts, unless it
        // refills an existing scouting match (`scoutingRefill`), which it
        // updates.
        const scouting = freshEligibility.scouting === true;
        const line = scouting ? null : (preset ?? attachedLine);
        const existingTarget = draftTargetMatchId({
          preset,
          attachedLine,
          scoutingMatchId: refillMatchId,
        });
        const matchId = existingTarget ?? crypto.randomUUID();
        const reusingMatch = existingTarget !== null;

        const adjustedPlayerScores = getAdjustedScores(
          formData.playerScores,
          formData.bestOf,
          formData.numberOfSets,
        );
        const adjustedOpponentScores = getAdjustedScores(
          formData.opponentScores,
          formData.bestOf,
          formData.numberOfSets,
        );
        // WHOSE match this is, which in a team workspace is not the uploader.
        //
        // The id `uploadEligibility()` resolved and nothing else: the picked
        // roster profile's (`program_players.id`, the id
        // `matches_block_client_regraft` checks against the roster) or the
        // viewer's own in a personal workspace (`wizardUploadEligibility`,
        // which refuses a doubles line before it gets here — doubles is
        // score-only). There is deliberately no `?? userId`
        // here. Falling back to the uploader was the bug this replaces: it
        // attributed an athlete's match to their coach, and since `player1_id`
        // is half the `matches` SELECT policy, it also handed the coach read
        // access the athlete then lost. `userId` below is the UPLOADER, and it
        // goes to `created_by` only. From `freshEligibility`, not the memo —
        // the value this call just re-decided the write on.
        //
        // Null for scouting and for nothing else: nobody of ours played, and
        // `buildMatchData` writes both seats' ids NULL for it.
        const playerUserId = freshEligibility.attribution;

        const { winner, loser } = determineWinner(
          adjustedPlayerScores,
          adjustedOpponentScores,
          parseInt(formData.bestOf),
          playerUserId,
          formData.playerName,
          formData.opponentName,
        );

        // Give the opponent an identity, when the uploader named their program.
        //
        // Best-effort and never blocking: `contribute_opponent_player` refuses
        // when that program manages its own roster — correctly, since an outsider
        // must not write to a live roster — and a refusal costs an opponent
        // profile a data point, not the upload. The match is the record.
        // A row picked from the opponent's roster already IS an identity, and it
        // travelled with the click. Only a typed name goes through the RPC.
        //
        // A TEAMMATE is the exception on both counts. Their id is re-read
        // from the loaded roster (`teamRoster`), never taken as it stands
        // from the form: a row the roster no longer lists, or the subject
        // themselves, saves as a typed name. And where every other opponent
        // stays out of `player2_id`, a teammate takes that seat
        // (`MatchMetadata.teammateSeatId`). `profileId` is null for a
        // safety-arm row, whose id is a login and would fail
        // `opponent_player_id`'s foreign key — and the insert with it.
        //
        // SCOUTING takes none of this. A teammate is one of ours and cannot
        // be scouted, a remembered id is not this typed name's, and there is
        // no line. Both seats are resolved further down instead
        // (`resolveScoutingSeats`).
        const viaTeammates = !scouting && opponentIsTeammate(formData);
        const teammate =
          !scouting && activeWorkspace.kind === "team"
            ? teammateSeat(formData, teamRoster, playerUserId)
            : null;
        let opponentPlayerId: string | null = viaTeammates
          ? (teammate?.profileId ?? null)
          : (formData.opponentPlayerId ?? null);
        if (scouting) opponentPlayerId = null;
        // The lookup below, kept so the team fallback further down does not
        // repeat it for the same key.
        let resolvedProgram: { key: string; id: string } | null = null;
        // Never for a teammate: one the roster no longer vouches for is not
        // thereby a player of whatever program the line names.
        if (
          !scouting &&
          !opponentPlayerId &&
          !viaTeammates &&
          activeWorkspace.kind === "team" &&
          formData.opponentProgramKey
        ) {
          try {
            const { data: program } = await supabase
              .from("programs")
              .select("id")
              .eq("program_key", formData.opponentProgramKey)
              .maybeSingle();

            const opponentProgramId =
              (program as { id: string } | null)?.id ?? null;
            if (opponentProgramId) {
              resolvedProgram = {
                key: formData.opponentProgramKey,
                id: opponentProgramId,
              };
            }
            const parts = formData.opponentName.trim().split(/\s+/);

            // Both names or nothing. `contribute_opponent_player` requires them,
            // and a single-token name ("Kim") is not an identity anyone else
            // would converge on.
            if (
              opponentProgramId &&
              opponentProgramId !== activeWorkspace.id &&
              parts.length >= 2
            ) {
              const { data: contributed } = await supabase.rpc(
                "contribute_opponent_player",
                {
                  p_program_id: activeWorkspace.id,
                  p_opponent_program_id: opponentProgramId,
                  p_first_name: parts.slice(0, -1).join(" "),
                  p_last_name: parts[parts.length - 1],
                },
              );
              opponentPlayerId = (contributed as string | null) ?? null;
            }
          } catch {
            // See above — an identity is an enrichment, never a precondition.
          }
        }

        // Their team, from the line. A match filed under a DUAL line is
        // against that dual's program, so when the "their team" field was left
        // empty the line answers for it — the same `program_key` → id lookup
        // as above, reused when it already ran for this key. Read off the line
        // itself, never off `formData.opponentProgramKey`. Best-effort like the
        // identity: a failed read costs the match its team, not the upload.
        const lineProgramKey =
          line?.eventKind === "dual" ? line.opponentProgramKey : null;
        let lineOpponentProgramId: string | null = null;
        if (lineProgramKey && opponentTeamIsEmpty(formData)) {
          if (resolvedProgram?.key === lineProgramKey) {
            lineOpponentProgramId = resolvedProgram.id;
          } else {
            try {
              const { data: program } = await supabase
                .from("programs")
                .select("id")
                .eq("program_key", lineProgramKey)
                .maybeSingle();
              lineOpponentProgramId =
                (program as { id: string } | null)?.id ?? null;
            } catch {
              // See above — the team is an enrichment, never a precondition.
            }
          }
        }

        // Scouting: an identity for each named seat — one
        // `record_scouted_player` call per seat, seat one into
        // `scouted_player1_id` and seat two into `scouted_player2_id`. The
        // rows are this team's own (`scouted_players`), so a typed school or
        // none is recorded too. Best-effort like the opponent's above: a
        // refusal or a failed call saves that seat name-only (its name and
        // school, a null id). The upload never fails for it.
        let scoutedSeats: ScoutingSeatIds = {
          scoutedPlayer1Id: null,
          scoutedPlayer2Id: null,
        };
        if (scouting) {
          scoutedSeats = await resolveScoutingSeats({
            form: formData,
            // The match's own program: a refill keeps it however the
            // switcher has moved since, and the database seats only that
            // program's scouted players. Any other upload has one workspace.
            programId: eligibilityWorkspace.id,
            record: async (player) => {
              const { data: recorded } = await supabase.rpc(
                "record_scouted_player",
                {
                  p_program_id: eligibilityWorkspace.id,
                  p_first_name: player.firstName,
                  p_last_name: player.lastName,
                  p_school_program_id: player.schoolProgramId,
                  p_school: player.school,
                  p_hand: player.hand,
                  p_backhand: player.backhand,
                },
              );
              return (recorded as string | null) ?? null;
            },
          });
        }

        const metadata: MatchMetadata = {
          userId,
          sourceProvider: selectedProvider,
          // Video providers run computer-vision analysis; file imports carry
          // electronic line-calling data the provider already computed.
          analysisMethod: isProcessingProvider ? "ai" : "elc",
          matchType: formData.matchType,
          courtType: formData.courtType,
          // NULL for a personal workspace, which is what the column means. The
          // jobs route reads this back to pick the ledger, so a team upload has
          // to carry the program or it silently bills the uploader.
          programId:
            activeWorkspace.kind === "team" ? activeWorkspace.id : null,
          opponentPlayerId,
          teammateSeatId: teammate?.seatId ?? null,
          lineOpponentProgramId,
          ...(scouting ? { scouting: scoutedSeats } : {}),
        };

        const stopped = undecided && isStoppedResult(formData.result);
        // An undecided SwingVision import saves without being asked, and it
        // stopped where its sets stop just the same.
        const keepsPlayedSets =
          stopped || (undecided && !asksIfEndedEarly(selectedProvider));
        const decidedResult = isStoppedResult(formData.result)
          ? ""
          : formData.result;
        let setsPlayed = 1;
        for (let i = 0; i < 5; i++) {
          if (
            formData.playerScores[i] != null ||
            formData.opponentScores[i] != null
          )
            setsPlayed = i + 1;
        }

        const matchData = buildMatchData(
          matchId,
          {
            // eventName goes through as typed: an empty Event field saves no
            // event (null), never a synthesised "P1 vs P2" title. A preset or
            // attached line has already put its name into formData.eventName.
            ...formData,
            // An early-end answer left over from before the score was
            // finished would label a decided match "Retired".
            result: stopped ? formData.result : decidedResult,
            // A match that stopped keeps the sets it played. Padding it out
            // to the format writes 0-0 sets that never happened, and the match
            // pages would print "6-4, 0-0, 0-0".
            ...(keepsPlayedSets ? { numberOfSets: setsPlayed } : {}),
          },
          winner,
          loser,
          isPrivateMatch,
          metadata,
        );

        // Camera context is only meaningful for video analysis.
        const matchRow = isProcessingProvider
          ? {
              ...matchData,
              fixed_camera: formData.fixedCamera ?? null,
              initial_top_player_is_player1:
                formData.initialTopPlayerIsPlayer1 ?? null,
            }
          : matchData;

        // Fill vs create. A preset line whose match exists gets its score and the
        // camera answers written onto the row it already has; everything else
        // inserts. `event_entry_id` is what ties a new one back to its line.
        const { data: written, error: matchError } = reusingMatch
          ? await supabase
              .from("matches")
              .update(
                scoutingRefill
                  ? scoutingRefillUpdate({
                      refill: scoutingRefill,
                      form: formData,
                      row: matchRow,
                      seats: scoutedSeats,
                      stopped,
                    })
                  : {
                      // `score.winner` comes from this pass's own "Who retired?"
                      // answer (`buildMatchData`), never carried from the line: a
                      // score corrected to a finished match is decided by its sets.
                      score: matchRow.score,
                      player1_name: matchRow.player1_name,
                      player2_name: matchRow.player2_name,
                      // The score page can have written "Retired"/"Defaulted"; a
                      // refill that no longer stopped must not keep that label.
                      // `stop_reason` travels with `result`: written exactly when
                      // `result` is, so the two never disagree on the row.
                      ...(stopped
                        ? {
                            result: matchRow.result,
                            stop_reason: matchRow.stop_reason,
                          }
                        : preset?.ending
                          ? {
                              result: matchRow.result || "Final Score",
                              stop_reason: matchRow.stop_reason,
                            }
                          : {}),
                      // Only when one was resolved. Spreading it unconditionally would
                      // write null over an identity a previous pass established, which
                      // is worse than never having set it — the opponent's profile
                      // would lose the match rather than never gain it.
                      ...(opponentPlayerId
                        ? { opponent_player_id: opponentPlayerId }
                        : {}),
                      // Their team: both keys together when this pass has one to
                      // write (the field's, or the dual line's program), neither when
                      // it has none — an empty field must not clear a team another
                      // path set on this row (`opponentTeamUpdate`).
                      ...opponentTeamUpdate(formData, lineOpponentProgramId),
                      // Required answers on the details step, so they are written
                      // here as on an insert — this branch used to drop all four,
                      // leaving a filled line's match with no style at all.
                      player_hand: matchRow.player_hand,
                      player_backhand: matchRow.player_backhand,
                      opponent_hand: matchRow.opponent_hand,
                      opponent_backhand: matchRow.opponent_backhand,
                      ...(isProcessingProvider
                        ? {
                            fixed_camera: formData.fixedCamera ?? null,
                            initial_top_player_is_player1:
                              formData.initialTopPlayerIsPlayer1 ?? null,
                          }
                        : {}),
                    },
              )
              .eq("id", matchId)
              // `.select()` so an update that matched NO ROW is visible. This is
              // a browser-client write against a policy of `auth.uid() =
              // created_by`, and a coach filling a line somebody else recorded
              // is not the creator — so RLS silently filtered the row out and
              // PostgREST returned success with `error: null`. The score
              // correction was discarded, and `fixed_camera` /
              // `initial_top_player_is_player1` never persisted, which is
              // exactly the fallback `/api/splitstep/jobs` reads when the wizard
              // could not answer the camera questions. The submission then 400s
              // permanently with nothing explaining why.
              .select("id")
          : await supabase
              .from("matches")
              .insert({ ...matchRow, event_entry_id: line?.entryId ?? null })
              .select("id");

        if (matchError) {
          console.error("Supabase insert error:", matchError);
          throw new Error(explainWriteFailure(matchError));
        }

        if (!written || written.length === 0) {
          throw new Error(
            reusingMatch
              ? "This match belongs to someone else on the program, so we could not " +
                  "save the changes. Ask whoever recorded it to make them, or record " +
                  "a new result for this line."
              : "The match could not be saved. Nothing was uploaded — try again.",
          );
        }

        // "Use for future matches", ticked on the details step. Decided from
        // the same roster row and the same pure rule the checkbox drew from,
        // so what was on screen is what is written. After the match is in and
        // never awaited: the match is the upload, and a style that failed to
        // save costs the coach one re-answer next time, not this match.
        // The active workspace, like the details step's `workspaceKind` and
        // `saveRosterPlayerStyle`'s own scope — all three read the same one,
        // so the box on screen and the write behind it cannot disagree.
        const styleRow =
          !admin && activeWorkspace.kind === "team"
            ? teamRoster?.find((row) => row.playerId === playerUserId)
            : undefined;
        if (
          styleRow &&
          canSaveRosterStyle({
            // `isProgramStaff()`'s rule, spelled out: this module's only
            // import from workspace/types is a type.
            staff: activeWorkspace.role !== "player",
            rowUserId: styleRow.userId,
            viewerId: viewer.id,
          }) &&
          styleSaveChecked(
            styleSaveOffer(
              { hand: styleRow.hand, backhand: styleRow.backhand },
              formData.playerHand,
              formData.playerBackhand,
            ),
            formData.saveStyleChoice,
          )
        ) {
          void saveRosterPlayerStyle({
            profileId: styleRow.playerId,
            hand: formData.playerHand ?? null,
            backhand: formData.playerBackhand ?? null,
          })
            .then((result) => {
              if (!result.ok) throw new Error(result.error);
            })
            .catch((err) => {
              console.error("[wizard] could not save the player's style", {
                error: err instanceof Error ? err.message : String(err),
              });
            });
        }

        // Match row is in. Close the modal now so the user can move on; the file
        // upload (1–10s for typical .xlsx) and downstream processing run in the
        // background. The home page already shows a "match processing" toast
        // driven by the match-created event + sessionStorage flag, so this is the
        // user's signal that work is in flight.
        clearStorageData();
        // The draft, if one was saved, is done with. Best-effort: a row left
        // behind is a stale Resume in the list, not a wrong match.
        if (draftId) void deleteMatchDraft(draftId).catch(() => undefined);
        // Any other draft targeting this match (e.g. an earlier "Save draft"
        // for the same schedule line, opened again with draftId === null) is
        // done with too — see deleteMatchDraftsForMatch's doc comment.
        void deleteMatchDraftsForMatch(matchId).catch(() => undefined);
        // Store the real matchId (recent-activity reads this back as the id to poll for
        // processing completion). Storing a literal "true" made the first-upload poll
        // target a bogus id and never detect completion.
        //
        // Skipped for draft video jobs: the "analyzing" toast resolves on a
        // match_stats INSERT, and a draft has nothing uploaded to produce one. It
        // would sit spinning forever and reappear on every page load.
        if (!isProcessingProvider) {
          sessionStorage.setItem("match-processing", matchId);
        }
        window.dispatchEvent(
          new CustomEvent("match-created", { detail: { matchId } }),
        );
        onCreated?.({
          matchId,
          playerName: matchRow.player1_name,
          opponentName: matchRow.player2_name,
          sets: playedSets(scoreSetsFrom(matchRow.score)),
          // A score nobody won — stopped, unfinished — gets no result word.
          // Neither does scouting film: nobody of ours won or lost it.
          won:
            undecided || scouting ? null : winner.name === formData.playerName,
          follows: processingStrategy
            ? uploadedFile?.file
              ? "video"
              : "none"
            : "import",
        });

        // Close the modal FIRST, then refresh after it has finished closing. The modal is
        // a Radix dialog that locks <body> (pointer-events + scroll) while open. A
        // refresh that re-renders the subtree hosting this open dialog tears it down
        // mid-close so Radix never restores <body>, freezing the whole page. (Home's
        // day-zero state used to be a separate subtree that unmounted wholesale on the
        // first upload, which is how this was found.) Deferring past the 200ms close
        // animation lets the dialog unmount and unlock <body> before anything swaps.
        onOpenChange(false);
        setTimeout(() => router.refresh(), 300);

        // Video providers (e.g. Advantage Intelligence): record job & upload video
        // to Azure. The sequence itself lives in
        // `lib/services/splitstep/submit-match-video.ts` so the team upload
        // wizard runs the same one per video rather than keeping a second copy of
        // the invariants in guardrails 3.1.
        if (processingStrategy) {
          const startSeconds = formData.videoStartSeconds ?? 0;
          const endSeconds = formData.videoEndSeconds ?? 0;
          const videoFileToUpload = uploadedFile?.file;

          let jobId: string;
          try {
            const job = await createProcessingJob({
              supabase,
              matchId,
              userId,
              provider: selectedProvider,
              startSeconds,
              endSeconds,
              billableSeconds: processingStrategy.billableSeconds(
                startSeconds,
                endSeconds,
              ),
              hasFile: Boolean(videoFileToUpload),
            });
            jobId = job.id;
          } catch (jobErr) {
            console.error("Processing job insert error:", jobErr);
            // Roll back the match row so the user gets a clean retry — but ONLY
            // one this wizard just created. A personal match row exists purely to
            // carry its video, so removing it is the clean retry; an event line's
            // match is a recorded result that predates this upload, and deleting
            // it would destroy a score somebody entered courtside.
            //
            // `matchId` then rides on the failure event ONLY if that row survived
            // — see the note at the transfer-failure dispatch below.
            await rollbackAndAnnounceFailure({
              supabase,
              matchId,
              reusingMatch,
              error:
                jobErr instanceof Error
                  ? jobErr.message
                  : "Couldn't queue this match for analysis",
            });
            return;
          }

          // Background: the wizard has already closed by now.
          if (videoFileToUpload) {
            void uploadAndSubmitVideo({
              supabase,
              jobId,
              matchId,
              file: videoFileToUpload,
              // Cut to the selected window in the browser before upload; the
              // service falls back to the original when it can't.
              trim: { startSeconds, endSeconds },
              answers: {
                initialTopPlayerIsPlayer1: formData.initialTopPlayerIsPlayer1,
                adScoring: formData.adScoring,
                fixedCamera: formData.fixedCamera,
                verify: verifySend,
              },
              onEvent: (event) => onVideoUpload?.(event),
              onTransferFailed: (message) => {
                /**
                 * THE RULE FOR `matchId` ON THIS EVENT, stated once here because
                 * all three dispatch sites answer to it:
                 *
                 * `matchId` is a PROMISE THAT THE MATCH IS THERE. The listener
                 * turns it into "Open the match" on the failure toast, so sending
                 * one for a row that is gone is worse than sending none — the
                 * person clicks the only thing the notice offers and lands on
                 * "Match not found", which reads as a second, unrelated fault.
                 *
                 * This site keeps it: the transfer is what failed, and the match
                 * row and its processing job are both still standing. The two
                 * rollback sites send it only when their delete left the row in
                 * place. Nothing else about the event changes.
                 */
                window.dispatchEvent(
                  new CustomEvent("match-upload-failed", {
                    detail: { matchId, error: message },
                  }),
                );
              },
            });
          }

          return;
        }

        // Background upload. On failure, surface via a custom event so the
        // toast/banner system can react without the modal needing to stay open.
        const fileToUpload = uploadedFile.file;
        const providerId = selectedProvider;
        void (async () => {
          try {
            const fd = new FormData();
            fd.append("file", fileToUpload);
            fd.append("matchId", matchId);
            fd.append("providerId", providerId);
            const response = await fetch("/api/upload", {
              method: "POST",
              body: fd,
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
              throw new Error(result.error || "Upload failed");
            }
          } catch (err) {
            console.error("Background file upload error:", err);
            // Roll back the phantom match row so the user has a clean retry path.
            // Same exemption as above: never delete a row that already carried a
            // result before this upload started.
            //
            // And the same rule for the link: an import match with no file behind
            // it is a row of zeroes, so once the rollback removes it there is
            // nothing to offer.
            await rollbackAndAnnounceFailure({
              supabase,
              matchId,
              reusingMatch,
              error: err instanceof Error ? err.message : "Upload failed",
            });
          }
        })();
      } catch (e: any) {
        console.error("Error creating match:", e);
        const errorMessage =
          e?.message ||
          e?.error?.message ||
          e?.details ||
          e?.hint ||
          JSON.stringify(e) ||
          "Failed to create match. Please try again.";
        setError(errorMessage);
      } finally {
        setIsCreating(false);
      }
    } finally {
      creatingRef.current = false;
    }
    // activeWorkspace is in here on purpose: a coach who switches workspaces
    // with the wizard open must not create the match against the one they left.
  }, [
    admin,
    formData,
    rebindCourtEndAnswer,
    scoutingImportRefusal,
    scoutingRefill,
    refillMatchId,
    eligibilityWorkspace.id,
    uploadedFile,
    selectedProvider,
    isProcessingProvider,
    supabase,
    isPrivateMatch,
    onOpenChange,
    onCreated,
    onVideoUpload,
    processingStrategy,
    router,
    activeWorkspace.id,
    activeWorkspace.kind,
    preset,
    attachedLine,
    draftId,
    eligibilityInput,
    approvalReading,
    refreshApproval,
    refusalForWindow,
    canBuyCredits,
    processingStrategy,
    matchSubject,
    teamRoster,
    viewer.id,
    isUploading,
    isProbing,
    parsingState.isParsing,
    uploadError,
    importIdentityBlocked,
    parsedImport,
    identityMessage,
    verifySwitchOn,
    verifyOnPlanHours,
    verifyPayCents,
    verifyNeededSeconds,
    verifySend,
  ]);

  useEffect(() => {
    createMatchRef.current = handleCreateMatch;
  }, [handleCreateMatch]);

  return {
    // State
    adminFileResult,
    step,
    selectedProvider,
    discipline,
    uploadedFile,
    isOver,
    isCreating,
    isUploading,
    error,
    uploadError,
    formData,
    storageWorkspaceKey,
    parsingState,
    importIdentity: {
      parsedNames: parsedImport
        ? {
            playerName: parsedImport.playerName,
            opponentName: parsedImport.opponentName,
          }
        : null,
      comparison: identityComparison,
      confirmed: identityConfirmed,
      rejected: identityRejected,
      blocked: importIdentityBlocked,
      message: identityMessage,
      confirm: confirmImportIdentity,
      reject: rejectImportIdentity,
      change: resetIdentityAnswer,
    },

    // Step navigation
    handleProviderSelect,
    handleDisciplineSelect,
    handleProviderContinue,
    handleFileContinue,
    handleTrimContinue,
    handleBack,
    firstStep,
    startOver,
    resetImportPlayerAnswer,

    // The schedule offer
    attachedLine,
    attachLine,
    detachLine,

    // Drafts
    saveDraft,
    draftSaving,
    draftSaveError,
    lastChangedAt,

    // File handling
    setIsOver,
    handleDrop,
    handleFileChange,
    handleRemoveFile,

    // Provider flow shape
    stepOrder,
    progressTotalSteps: STEP_ORDER_BY_KIND[progressKind].length,
    isProcessingProvider,

    // Video analysis
    videoProbe,
    videoWarnings,
    videoNotes,
    videoNotices,
    videoPick,
    isProbing,
    minTrimSeconds: processingStrategy?.minTrimSeconds ?? 0,
    remainingQuotaSeconds,
    quotaCapSeconds,
    quotaResetsOn,
    quotaFreeSeconds,
    quotaCreditSeconds,
    quotaGrantedSeconds,
    quotaFreeMatchSeconds,
    freeHoursReturnOn: freeHoursReturn,
    paywall,
    verifyOffer: verify,
    setVerifyChosen,
    canBuyCredits,
    plansActive,
    quotaPlanId,
    quotaAllowanceKind: quotaAllowance.kind,
    quotaPastDue,
    refreshPastDue,
    quotaTeamSuffix,
    openAddHours,
    closeAddHours,
    handleCreditsAdded,
    handlePurchase,
    syncPlan,
    paymentPending,
    handlePaymentPending,
    handlePaymentReleased,
    providerQuotaRefusal,
    // Every strategy has one — the file picker on step 2 serves both kinds.
    acceptString: selectedProvider
      ? getProviderStrategy(selectedProvider).getAcceptString()
      : "",
    requirementChips: processingStrategy?.requirementChips ?? [],
    onVideoPick,
    handleTrimChange,
    topPlayerAnswerStale,
    handleRemoveVideo,

    // Form handling
    handleInputChange,
    handleFormatChange,
    whoPlayed: {
      required: askWhoPlayed,
      programId:
        eligibilityWorkspace.kind === "team" ? eligibilityWorkspace.id : null,
      roster: teamRoster,
      loadFailed: rosterLoadFailed,
      reload: reloadRoster,
      uploaderName: juniorName ?? uploaderName,
      uploaderIsPlayer: juniorName === null,
      subject: matchSubject,
      scoutingOffered,
      choose: chooseListedSubject,
      chooseAdded: chooseAddedSubject,
    },
    eligibility,
    retryEligibility,
    handleScoreChange,
    handleTiebreakChange,

    // Match creation
    handleCreateMatch,
  };
}
