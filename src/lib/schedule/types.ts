/**
 * The schedule's shapes — events, the entries under them, and the matches an
 * entry has produced.
 *
 * An entry is somebody on our side, in a slot, at an event. It deliberately
 * carries no score: played scores live in `matches`, while non-played results
 * live separately in schedule outcomes and never enter analysis. See
 * `supabase/migrations/20260820072347_program_event_entries.sql`.
 */

import type { AnalysisStatus, RecoveryClass } from "@/lib/data/match-analysis";
import type { CleanedBy } from "@/lib/data/match-verification";

export type EventKind = "dual" | "tournament";
export type EventSite = "home" | "away" | "neutral";
export type Discipline = "singles" | "doubles";

export type OutcomeKind = "forfeit" | "default" | "withdrawal";
/** A match that stopped before the score decided it. */
export type MatchEnding = "retired" | "defaulted";

/** The side that forfeited, defaulted or withdrew, NOT the winner. */
export type OutcomeSide = "ours" | "theirs";

/** Schedule-only result, reduced from program_event_outcomes. */
export interface EntryOutcome {
  id: string;
  /** Null for a dual line; the specific round for a tournament entry. */
  round: string | null;
  kind: OutcomeKind;
  side: OutcomeSide;
  actorUserId: string;
  recordedAt: string;
}

/** Legacy forfeits have no outcome row or attribution to invent. */
export type ResolvedOutcome =
  | { source: "outcome"; outcome: EntryOutcome }
  | {
      source: "legacy";
      outcome: { kind: "forfeit"; side: OutcomeSide; round: null };
    };

/** Exactly one answer for a dual line or an explicitly selected round. */
export type EntryResult =
  | { kind: "unanswered" }
  | { kind: "played"; match: EntryMatch }
  | ({ kind: "non-played" } & ResolvedOutcome);

export interface EventFormat {
  bestOf: number;
  /**
   * Ad or no-ad. Nullable because "not chosen" is a real state — the vision
   * pipeline rejects a job without it, and a `false` default would be a wrong
   * answer that looks like a real one.
   */
  adScoring: boolean | null;
  /**
   * The doubles lines' format. `bestOf`/`adScoring` above describe SINGLES;
   * a doubles line is always one set, of `gamesTo` games, with its own
   * `adScoring` (nullable for the same reason as the singles one). Null
   * (or absent) when the event never recorded one — readers that need a
   * number fall back to `DEFAULT_DOUBLES_GAMES_TO`, displays print nothing.
   */
  doubles?: { gamesTo: 6 | 8; adScoring: boolean | null } | null;
}

export interface ProgramEvent {
  id: string;
  programId: string;
  kind: EventKind;
  /** Opponent school for a dual, the tournament's own name for a tournament. */
  name: string;
  /** YYYY-MM-DD. */
  startsOn: string;
  /**
   * "HH:MM", the local start time — null when nobody set one. Optional only so
   * fixtures written before the column need not state it; the loader sets it.
   */
  startsAtTime?: string | null;
  /** Equal to `startsOn` for a dual. */
  endsOn: string;
  site: EventSite;
  surface: string | null;
  host: string | null;
  format: EventFormat;
}

/** A match hanging off an entry, reduced to what a schedule surface needs. */
export interface EntryMatch {
  id: string;
  /** 'R16' for a tournament. Null on a dual line, whose slot is its round. */
  round: string | null;
  /**
   * `matches.date` — the day the match was played, as the timestamptz
   * Postgres returns (`recordResult` writes the event's day at noon, so the
   * first ten characters are the calendar day). Optional so fixtures written
   * before the column need not state it; the loader always sets it.
   */
  date?: string | null;
  /**
   * From `resolveAnalysisStatus` — the shared vocabulary, so "Analyzing" here
   * and "Analyzing" on the match page are the same claim about the same job.
   */
  status: AnalysisStatus;
  /**
   * Game counts. `player1` is always our side. A 7-6 set is 7 here, not the
   * tiebreak.
   *
   * The tiebreak POINTS ride along in the same `matches.score` JSONB — the
   * loader selects the whole column and hands it over untouched — and are
   * stored against whoever LOST the set. Optional because a match scored before
   * the tiebreak cells existed has neither array.
   */
  score: {
    player1: number[];
    player2: number[];
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
    /**
     * Who took a match the games do not decide — a retirement or a default,
     * where the side that stopped can be ahead. The key SwingVision imports
     * already write; `matchWon` reads it before counting sets.
     */
    winner?: "player1" | "player2";
  } | null;
  /**
   * How a match that did not finish ended, from `matches.result`: "Retired"
   * or "Defaulted". Null for a match played out. The score still stands —
   * it is the score when play stopped.
   */
  ending?: MatchEnding | null;
  opponentLabels: string[];
  /** Has a processing job, i.e. video was actually sent. */
  hasVideo: boolean;
  /**
   * `matches.duration` run through the matches list's own formatter ("1h 42m"),
   * so the event drawer reads the same length the Matches drawer does. Null or
   * empty when nobody recorded one. Optional so older fixtures need not state it.
   */
  duration?: string | null;
  /**
   * Waiting on a labeller (`showsVerificationPending`). Optional so fixtures
   * need not state it; set by the reader's own schedule read.
   */
  verificationPending?: boolean;
  /** Its people checked it, with nothing left (`matches.cleaned_at`). */
  checkedBy?: CleanedBy;
  /** `matches.source_provider` — a `providers` id, or null for a hand score. */
  sourceProvider?: string | null;
  /** `processing_jobs.id` from the analysis map — what a retry acts on. */
  jobId?: string | null;
  /** The job is a teammate's, from the analysis map: seen, never acted on. */
  uploadedByOther?: boolean;
  /** When the job row last moved, from the analysis map — `isSubmitStalled()`'s staleness input. */
  updatedAt?: string | null;
  /** The vendor's job reference, from the analysis map — an accepted job is never stalled. */
  jobReference?: string | null;
  /** Bytes moved, 0-100, only while the transfer runs — from the analysis map. */
  uploadPercent?: number | null;
  /** The failed job's note, from the analysis map. */
  failNote?: string | null;
  /** What can be done about a job that did not finish, from the analysis map. */
  recovery?: RecoveryClass | null;
  /** The stored note `showsStoredNote()` allows, from the analysis map. */
  note?: string | null;
  /** The job's raw error code, from the analysis map — `waitOrAskVariant()`'s input only. */
  errorCode?: string | null;
  /** Rows in the job's resubmission chain, from the analysis map — `waitOrAskVariant()`'s input only. */
  attemptsUsed?: number | null;
}

export interface EventEntry {
  id: string;
  eventId: string;
  discipline: Discipline;
  /** 'S1'…'D3' for a dual; null for a tournament entry, which has a draw. */
  slot: string | null;
  position: number;
  /** Where a tournament player STARTS — 'main', 'qualifying', a flight label. */
  draw: string | null;
  seed: number | null;
  playerUserIds: string[];
  /** Written at create, never re-derived. A lineup must survive a roster edit. */
  playerLabels: string[];
  opponentLabels: string[];
  opponentSchool: string | null;
  /**
   * The opponent's program, where the event resolved one. Optional only so
   * fixtures and specs written before it need not state it; the loader
   * always sets it.
   */
  opponentProgramId?: string | null;
  /**
   * Which side forfeited this line.
   *
   * `'ours'` — our player forfeited; the point goes to THEM.
   * `'theirs'` — opponent forfeited; the point goes to US.
   * `null` — normal line, not forfeited.
   *
   * A forfeited line must never mint a match, enter the analysis pipeline,
   * or carry an invented set score. Getting the side wrong silently awards the
   * point to the wrong team with nothing on screen looking broken — the same
   * class of silent corruption `docs/ui-revamp-guardrails.md` exists to prevent.
   */
  forfeit: "ours" | "theirs" | null;
  /** 0..1 for a dual line; 0..n for a tournament entry — that is its run. */
  matches: EntryMatch[];
  /** Optional during loader rollout. Clearing removes the relevant outcome. */
  outcomes?: EntryOutcome[];
}

/**
 * One line of a dual as the builder edits it — the draft that becomes an
 * `EventEntry` once `createDual` writes it.
 *
 * The pre-persist shape, on purpose distinct from `EventEntry` above and from
 * `LineupLineInput` in `actions.ts`: no id yet, a `key` for React, and both
 * sides carried as typed labels because a coach types names, not rows.
 * `static/dual-build-step.tsx` holds an array of these in state and its
 * `submit()` maps each onto `LineupLineInput` — `ourIds` → `playerUserIds`,
 * `ourLabels` → `playerLabels`, `theirLabels` → `opponentLabels`.
 * `fixtures.ts` states design `2b`'s nine rows in this shape too.
 */
export interface LineupLine {
  key: string;
  slot: string;
  discipline: Discipline;
  /** Roster ids where we know them; empty for a name typed in place. */
  ourIds: string[];
  ourLabels: string[];
  theirLabels: string[];
  /**
   * Our side has nobody for this court. `ourIds` and `ourLabels` are empty
   * whenever it is true, and saving the dual records a forfeit for our side —
   * the point goes to THEM. Kept with the court, like the opponent.
   */
  noPlayer: boolean;
  /**
   * The opponent has nobody for this court. `theirLabels` is empty whenever it
   * is true, and saving records a forfeit for THEIR side — the point goes to
   * us. Never true alongside `noPlayer`.
   */
  theirNoPlayer: boolean;
}

/** One row on the schedule page. Everything here is computed, nothing stored. */
export interface ScheduleRow {
  id: string;
  kind: EventKind;
  name: string;
  startsOn: string;
  endsOn: string;
  site: EventSite;
  entryCount: number;
  /** Entries with at least one decided match. */
  playedCount: number;
  /** Matches with something happening right now. */
  workingCount: number;
  /** Only for a dual, and only once every line is in. */
  teamScore: { us: number; them: number } | null;
}

export interface EventDetail {
  event: ProgramEvent;
  entries: EventEntry[];
}

/** A group in the upload wizard's first step — one event, its videoless lines. */
export interface UploadQueueGroup {
  event: ProgramEvent;
  /** Entries with no video yet. Never the whole event. */
  entries: EventEntry[];
  withVideo: number;
  total: number;
}
