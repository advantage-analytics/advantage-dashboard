/**
 * The wizard's half of "may this person record a match here, and for whom".
 *
 * ── DO NOT MAKE THIS A CLIENT MODULE ────────────────────────────────────────
 * Despite living in a components directory, this file is imported by SERVER
 * code: `lib/services/splitstep/eligible-roster.ts` (which both video routes
 * use), and the two Server Components that resume a draft —
 * `app/dashboard/matches/new/page.tsx` and `app/dashboard/team/upload/page.tsx`.
 * Adding `"use client"` here, or importing a hook or a component into it,
 * breaks all three at once — including the two API routes whose whole purpose
 * is to be the enforcement that survives a hostile client. Nothing in the type
 * system or the lint config will stop that edit.
 *
 * It is a `.ts` file with no JSX on purpose. Keep it that way: everything here
 * is a pure function over plain data. If something needs React, it belongs in
 * the component that renders it, not here. (The tidier fix is to move the
 * server-facing helpers — `eligibleRosterOptions`, `draftBelongsToWorkspace`,
 * `draftWorkspaceRefusal` — into `lib/workspace/` and leave only the
 * wizard-coupled ones, which are the ones that touch `./types`. That is a
 * seven-file move and wants its own branch.)
 *
 * `uploadEligibility()` (`lib/workspace/upload-eligibility.ts`) is the
 * decision; this file is how the wizard puts its own state in front of it and
 * reads the answer back. Everything here is pure — no React, no Supabase — so
 * `useUploadMatchWizard` can call it from a memo and a handler, and
 * `tests/upload-eligibility.spec.ts` can call it from a fixture table without a
 * browser. That split is what lets the attribution rule be tested at all:
 * the hook is 2,000 lines of effects, and the one line that decides
 * `matches.player1_id` used to be buried in its submit handler.
 *
 * The rule this file exists to keep: a team match is attributed to a roster
 * player the uploader CHOSE, or to nobody — never to the uploader's login as a
 * fallback. `player1_id` is half the `matches` SELECT policy, so a coach's id
 * on an athlete's row hands the coach read access the athlete then loses, with
 * nothing on screen looking wrong. Every function below either produces a
 * choice, checks one, or resolves one; none of them substitutes a viewer id
 * where a choice is missing.
 */

import {
  rosterPlayerOptions,
  type RosterFullRow,
  type RosterPlayerOption,
} from "@/lib/data/roster-shared";
import { isProgramStaff, type Workspace } from "@/lib/workspace/types";
import {
  uploadEligibility,
  type ProgramApprovalReading,
  type RosterIdentity,
  type UploadEligibility,
  type UploadSubjectChoice,
} from "@/lib/workspace/upload-eligibility";
import type { EventPreset, MatchDraft, Step } from "./types";

/**
 * WHOSE match a team upload records.
 *
 * `roster` writes the picked profile's id — a `program_players.id`, the id
 * `matches_block_client_regraft` checks against the roster. `self` is the
 * uploader's own login: the only athlete a personal workspace has, and NOT an
 * athlete in a team one, where `uploadEligibility()` refuses it as
 * `athlete-required`. It stays in the union because the personal wizard is
 * the same hook; it is never offered by the team picker and
 * `chooseMatchSubject` refuses to install it there.
 *
 * `scouting` is nobody of ours: film of two players who are both somebody
 * else's (`matches.scouting`). It carries no id and no name — both players
 * are typed on the details step — and the row it writes leaves `player1_id`
 * and `player2_id` NULL (`matches_scouting_shape`). Offered only where
 * `scoutingSubjectOffered()` says so; the contract's `scoutingEligibility()`
 * decides whether it may be recorded.
 */
export type MatchSubject =
  | { kind: "self" }
  | { kind: "roster"; playerId: string; name: string }
  | { kind: "scouting" };

/**
 * The half of `MatchSubject` a link can name.
 *
 * "Myself" needs no shortcut — it is the uploader, and the wizard's own
 * default in the only workspace where it is not asked — so a seed is always a
 * roster athlete. Narrowing it here rather than accepting the whole union
 * keeps the impossible variant out of every seeding path.
 */
export type RosterSubject = Extract<MatchSubject, { kind: "roster" }>;

/** The scouting answer on its own — see `MatchSubject`. */
export type ScoutingSubject = Extract<MatchSubject, { kind: "scouting" }>;

/**
 * What the wizard may OPEN on: a roster athlete (a link or a draft named
 * them) or scouting (a draft saved it). Never `self`, for the reason
 * `RosterSubject` gives.
 */
export type SeedSubject = RosterSubject | ScoutingSubject;

/**
 * Is the Scouting choice shown to this viewer at all?
 *
 * Owner, coach or staff of a TEAM workspace, and nobody else: a personal
 * workspace cannot scout yet and a player never uploads scouting film
 * (`scouting_upload_refusal()`, migration `20261125200000`). This is the
 * offer, not the decision. A staff member the upload-policy ladder turns
 * away, or one whose program is still being confirmed, is still offered the
 * choice and then told why not by `wizardUploadEligibility()`, in the
 * contract's own sentence. A role the offer hides can never reach that
 * sentence by clicking, and a hand-built state that does is refused there.
 */
export function scoutingSubjectOffered(
  workspace: Pick<Workspace, "kind" | "role">,
): boolean {
  return isProgramStaff(workspace);
}

/**
 * The viewer's own live profile on the active program, as a direct read of
 * `program_players` returns it.
 *
 * It was needed because `program_roster_full`'s player arm used to drop a
 * profile claimed by STAFF, so an owner or coach who genuinely plays for the
 * program would never see their own profile in the picker. The RPC returns
 * those rows now (`20261008160418_add_self_as_program_player`), which makes
 * the fold below a guard rather than the mechanism: it adds the row only when
 * the list lacks it, and a list that lacks it is a bug worth surviving. The read
 * mirrors `claimedProfilesByProgram()` in `active-workspace-server.ts`: live
 * (not archived, not merged), bound to this login, this program.
 */
export interface OwnProfileRow {
  id: string;
  program_id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  class_year: string | null;
  lineup_spot: number | null;
  claimed_by_user_id: string | null;
  hand?: string | null;
  backhand?: string | null;
}

/**
 * The picker's list: the RPC's player rows plus the viewer's own profile when
 * the RPC left it out, through the shared filter/name/sort pipeline so the
 * added row is shaped exactly like the others.
 *
 * The own row is added only when it names THIS program, is bound to THIS
 * viewer, and is not already in the list — a player's claimed profile arrives
 * through arm 1 and must not appear twice. It is offered on equal terms: the
 * same `roster` choice, resolved by the same `uploadEligibility()` call, which
 * passes it because it is on the roster and not because of who owns the
 * program.
 */
export function eligibleRosterOptions(
  rows: readonly RosterFullRow[] | null | undefined,
  own: OwnProfileRow | null | undefined,
  programId: string,
  viewerId: string,
): RosterPlayerOption[] {
  const base = rows ? [...rows] : [];
  if (
    own &&
    own.program_id === programId &&
    own.claimed_by_user_id === viewerId &&
    !base.some((row) => row.player_id === own.id)
  ) {
    base.push({
      player_id: own.id,
      user_id: own.claimed_by_user_id,
      display_name: `${own.first_name} ${own.last_name}`.trim(),
      email: own.email,
      role: "player",
      lineup_spot: own.lineup_spot,
      class_year: own.class_year,
      managed_by: "self",
      hand: own.hand ?? null,
      backhand: own.backhand ?? null,
    });
  }
  return rosterPlayerOptions(base);
}

/**
 * The athlete the wizard is holding, in the contract's terms.
 *
 * - A preset names its player, or names nobody (`playerUserId: null`) —
 *   which is a real answer from the event, not a gap to fill.
 * - A team workspace holds whatever was chosen, including nothing. `self` is
 *   passed through as-is so the contract can refuse it; it is not rewritten.
 * - A personal workspace is the uploader's own by definition, unless a roster
 *   choice is still lying around from a team workspace the person left — that
 *   is passed through too, and refused as `athlete-not-personal`, rather than
 *   quietly overwritten.
 * - Scouting is passed through in either kind of workspace, so the contract
 *   refuses it in a personal one (`SCOUTING_TEAM_ONLY_REFUSAL`) instead of
 *   the row being filed as the uploader's own. Under a preset it is not
 *   read at all: a scheduled line is a match our player played.
 */
export function wizardAthleteChoice(input: {
  workspace: Pick<Workspace, "kind">;
  preset?: EventPreset | null;
  subject: MatchSubject | null;
}): UploadSubjectChoice | null {
  const { workspace, preset, subject } = input;
  if (preset) {
    return preset.playerUserId
      ? { kind: "roster", playerId: preset.playerUserId }
      : null;
  }
  if (workspace.kind === "team") return subject;
  return subject ?? { kind: "self" };
}

/**
 * The wizard's reading of the decision: either the value to write to
 * `matches.player1_id`, or a refusal — the contract's own, untouched, or the
 * wizard's one refusal of its own.
 *
 * `attribution` is the resolved id — the roster profile's, or the viewer's
 * own in a personal workspace. For a played match it is never null: a SINGLES
 * line with nobody assigned is refused as `athlete-required`, because the fix
 * is assigning the line on the event, which owns that fact, not filing the
 * match under nobody.
 *
 * The one pass with no attribution is scouting, and it says so: `scouting:
 * true` beside `attribution: null`. Nobody of ours played, so `player1_id`
 * stays NULL on the row — a caller must branch on `scouting` and never read
 * the null as "nothing chosen" or fill it with the uploader.
 *
 * `doubles-unsupported` is the wizard's own reason, not the contract's. The
 * contract decides who may record a match for whom and knows nothing about
 * presets; a doubles line is refused on what it IS, before that question is
 * asked. It lives here rather than in `UploadIneligibilityReason` so the
 * contract's table of reasons stays a table of attribution rules.
 * `retryable` is `false` by construction: nothing a retry could re-read
 * changes a line's discipline.
 */
export const DOUBLES_UNSUPPORTED_REFUSAL =
  "Doubles lines record a score only. Statistics are singles only for now.";

export type WizardEligibility =
  | { ok: true; attribution: string; scouting?: undefined }
  | { ok: true; attribution: null; scouting: true }
  | Extract<UploadEligibility, { ok: false }>
  | {
      ok: false;
      reason: "doubles-unsupported";
      message: typeof DOUBLES_UNSUPPORTED_REFUSAL;
      retryable: false;
    };

export interface WizardEligibilityInput {
  workspace: Workspace;
  viewerId: string;
  preset?: EventPreset | null;
  subject: MatchSubject | null;
  /**
   * The eligible roster (`eligibleRosterOptions()`), `null` when the load
   * failed, `undefined` while it is still in flight. Both refuse; neither is
   * a pass. Never read for a personal workspace.
   */
  roster: readonly RosterIdentity[] | null | undefined;
  /** True when the write would set `event_entry_id` on a NEW row. */
  attachesToLine?: boolean;
  /** A fresher `programs.status`, when the caller re-read it (T13). */
  approval?: ProgramApprovalReading;
  /** False for a SwingVision import — see `UploadEligibilityInput`. */
  recordsVideo?: boolean;
}

export function wizardUploadEligibility(
  input: WizardEligibilityInput,
): WizardEligibility {
  const { workspace, viewerId, preset, subject, roster } = input;
  // Doubles is score-only (decision 2026-09-22): no video analysis, no
  // SwingVision statistics. Refused on the preset's discipline before any
  // attribution rule runs, so a hand-built `?entry=` URL for a doubles line
  // meets this sentence and not a picker for an athlete it cannot name.
  if (preset?.discipline === "doubles") {
    return {
      ok: false,
      reason: "doubles-unsupported",
      message: DOUBLES_UNSUPPORTED_REFUSAL,
      retryable: false,
    };
  }
  const athlete = wizardAthleteChoice({ workspace, preset, subject });
  const result = uploadEligibility({
    workspace,
    viewerId,
    athlete,
    roster,
    attachesToLine: input.attachesToLine,
    approval: input.approval,
    recordsVideo: input.recordsVideo,
  });

  if (result.ok) {
    if (result.athlete.kind === "scouting") {
      return { ok: true, attribution: null, scouting: true };
    }
    return {
      ok: true,
      attribution:
        result.athlete.kind === "self"
          ? result.athlete.userId
          : result.athlete.playerId,
    };
  }

  // Every refusal — including a singles line with no player assigned —
  // stands exactly as decided.
  return result;
}

/**
 * The subject, if the loaded roster still has it; else null.
 *
 * A roster that has not loaded (`null`) decides nothing, so the subject is
 * returned as-is and checked again when it does. Once it has, a subject that
 * names nobody on it — a `?player=` link for someone archived since, a row
 * merged into another while the wizard sat open, a pick that outlived a
 * workspace switch — comes back null, which the hook reads as "return to
 * selection". It never comes back as the uploader. `self` in a team picker
 * is not on any roster and clears the same way.
 *
 * Scouting names nobody on a roster and is not a roster question, so it is
 * returned as-is: who may hold it is `scoutingSubjectOffered()`'s to say when
 * it is chosen, and the contract's at the write.
 */
export function rosterSubjectOrNull(
  subject: MatchSubject | null,
  roster: readonly RosterIdentity[] | null | undefined,
): MatchSubject | null {
  if (!subject || !roster) return subject;
  if (subject.kind === "scouting") return subject;
  if (subject.kind !== "roster") return null;
  return roster.some(
    (row) =>
      row.playerId === subject.playerId || row.userId === subject.playerId,
  )
    ? subject
    : null;
}

/**
 * The identity an import is compared against, and keyed on.
 *
 * Feeds `evaluateImportedIdentityMatch()` and, through it, the confirmation
 * key from `buildImportIdentityConfirmationKey()` — so a change of subject
 * changes the key, and a confirmation given for one athlete cannot carry to
 * another. In a team workspace with nothing chosen the id is NULL and the
 * name empty: the uploader's login is not the fallback here either, or a
 * coach's confirmation of "player 1 is me" would survive their picking the
 * athlete afterwards.
 */
export function identityAthleteFor(input: {
  workspace: Pick<Workspace, "kind">;
  viewer: { id: string; name: string };
  preset?: EventPreset | null;
  subject: MatchSubject | null;
}): { id: string | null; name: string } {
  const { workspace, viewer, preset, subject } = input;
  if (preset) return { id: preset.playerUserId, name: preset.playerName };
  if (workspace.kind === "team") {
    return subject?.kind === "roster"
      ? { id: subject.playerId, name: subject.name }
      : { id: null, name: "" };
  }
  return { id: viewer.id, name: viewer.name };
}

/**
 * A draft's saved scouting answer, if this viewer may still hold it here.
 *
 * `MatchDraft.subject` is a hint in a payload the viewer wrote, so it is
 * re-checked like a saved roster player is: a draft saved as scouting by
 * someone who has since become a player, or one carrying a preset (a line is
 * a played match), resumes with no subject and the picker asks. Null for
 * every other draft.
 */
export function draftScoutingSubject(
  draft: Pick<MatchDraft, "subject" | "preset"> | null | undefined,
  workspace: Pick<Workspace, "kind" | "role">,
): ScoutingSubject | null {
  if (!draft || draft.preset) return null;
  // The payload is JSON; read it as untyped rather than trusting the shape.
  const saved = draft.subject as { kind?: unknown } | null | undefined;
  return saved?.kind === "scouting" && scoutingSubjectOffered(workspace)
    ? { kind: "scouting" }
    : null;
}

/**
 * The For answer a `?subject=` link gives — scouting, or nothing.
 *
 * `?subject=scouting` is what "Upload scouting film" links to
 * (`SCOUTING_UPLOAD_HREF`). The value is a URL's, so it is read as untrusted
 * text: only the exact word counts, and only for a viewer the For menu would
 * offer Scouting to (`scoutingSubjectOffered()` — owner, coach or staff of a
 * team). For anyone else the parameter is ignored and the wizard opens as it
 * would without it; the link never grants what the menu would not.
 *
 * Like every seed it answers one question on step 1 and skips nothing: the
 * wizard still opens on that step, and the contract still decides at the
 * write whether the film may be recorded.
 */
export function linkScoutingSubject(
  subjectParam: string | null | undefined,
  workspace: Pick<Workspace, "kind" | "role">,
): ScoutingSubject | null {
  return subjectParam === "scouting" && scoutingSubjectOffered(workspace)
    ? { kind: "scouting" }
    : null;
}

/**
 * Is the seeded subject the answer the draft itself saved?
 *
 * The `subjectConfirmed` half of `draftResumeStep()`: the same roster player
 * by id, or scouting on both sides. A seed the draft never chose — a
 * `?player=` link, an older row's name guess, a roster player over a
 * scouting draft — is not, and the draft resumes on the step that asks.
 */
export function seedIsDraftsOwnSubject(
  seeded: MatchSubject | null | undefined,
  saved: MatchDraft["subject"],
): boolean {
  if (!seeded || !saved) return false;
  if (seeded.kind === "scouting") return saved.kind === "scouting";
  return (
    seeded.kind === "roster" &&
    saved.kind === "roster" &&
    seeded.playerId === saved.playerId
  );
}

/**
 * Where a resumed draft (no preset) lands, given whether this wizard asks
 * who played and whether the draft's OWN saved answer to it survived.
 *
 * The file never survives a draft, so a draft resumes on the file step. A
 * draft that has to ask who played — a team workspace — lands there only when
 * the seeded player IS the one the draft saved (`MatchDraft.subject`), found
 * again on the roster by id. Anything else resumes on the provider step: no
 * seed at all (a player since archived or removed), or a seed the draft never
 * chose — an older row's unique-name guess or a `?player=` link, which
 * pre-fill For and are confirmed there (`resolveRosterSubject()`). A flow
 * that opened past the step that asks it on a guess could create a match for
 * the wrong player with nothing on screen looking wrong. The draft itself
 * stays whole either way — the provider, the form and any attached line are
 * all seeded; only the step differs.
 *
 * Format is the same kind of answer: a draft that never recorded Singles
 * (`MatchDraft.discipline` — a row saved before Format existed, or a
 * connector draft that was not told) resumes on the provider step, where
 * Format is asked, rather than past its doubles refusal.
 */
export function draftResumeStep(
  asksWhoPlayed: boolean,
  subjectConfirmed = false,
  formatAnswered = true,
): Step {
  return (asksWhoPlayed && !subjectConfirmed) || !formatAnswered
    ? "provider"
    : "file";
}

/**
 * The workspace a draft may be resumed into: its own, and only its own.
 *
 * `match_drafts.program_id` records the workspace the draft was saved under
 * (`saveMatchDraft`), and RLS on that table scopes rows by `user_id` alone —
 * so a draft reads back to its author whatever workspace is active now, and
 * whether or not they are still a member of the program it was saved in. This
 * is the comparison nothing used to make.
 *
 * A personal workspace is `program_id IS NULL`, so both sides normalise to
 * "the program id, or null", and a personal draft resumed while a team is
 * active is a mismatch exactly as a team draft in a personal workspace is.
 */
export function draftBelongsToWorkspace(
  draftProgramId: string | null,
  workspace: Pick<Workspace, "kind" | "id">,
): boolean {
  return draftProgramId === (workspace.kind === "team" ? workspace.id : null);
}

/**
 * Why a draft was not resumed, in the words the wizard shows.
 *
 * The refusal is deliberate and not a switch: resuming must never re-home a
 * draft into whatever workspace happens to be active, because `program_id` is
 * what the row will be billed and scoped by, and a URL is not consent to
 * change the workspace every other surface is showing. Nor can a switch always
 * be offered — the draft's program may be one the author has since left. So
 * the wizard starts clean and says whose draft it was, leaving the switch to
 * the switcher.
 *
 * `savedIn` is null when the draft's workspace is not one the viewer holds any
 * more; the sentence then names no program rather than inventing one.
 */
export function draftWorkspaceRefusal(savedIn: string | null): string {
  return savedIn
    ? `That draft was saved in ${savedIn}, so it wasn't resumed here. Switch to ${savedIn} to pick it up — this match will be saved in the workspace you're in now.`
    : "That draft was saved in another workspace, so it wasn't resumed here. Switch to the workspace it belongs to to pick it up — this match will be saved in the workspace you're in now.";
}
