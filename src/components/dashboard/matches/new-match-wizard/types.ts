/**
 * Type definitions for the Upload Match wizard
 */

import type { ProviderKind } from "@/lib/services/upload";
import type { Step } from "@/lib/wizard/steps";
import type { VideoProbe } from "@/lib/video/probe";
import type { Discipline, EventSite, MatchEnding } from "@/lib/schedule/types";
import type { Workspace } from "@/lib/workspace/types";
import type { RetiredSide, StopReason } from "./score-state";
import type { StyleSaveChoice } from "./style-save-offer";
// Type-only, so the two files importing each other costs nothing at runtime.
import type { SeedSubject } from "./subject-eligibility";

/** Wizard step identifiers */
/**
 * Wizard step identifiers — defined in `lib/wizard/steps.ts`, where a pure
 * module can name a step without reaching into the component tree, and
 * re-exported here for the wizard's own callers.
 */
export type { Step };

/** Where a pre-filled value came from, for the "from …" provenance tag. */
export type ValueSource =
  | "file"
  | "export"
  | "event"
  | "profile"
  | "history"
  /** `opponentSource` only: a player the team has film of (`scouted_players`). */
  | "scouted"
  | "roster"
  | "new"
  /**
   * `opponentSource` only: the opponent was picked from the Teammates section
   * — the program's own roster (`teammates.ts`). `opponentPlayerId` is then
   * their roster row's id (`program_roster_full.player_id`), and the "their
   * team" keys are cleared. The save takes it back through `teammateSeat()`
   * rather than writing it as it stands.
   */
  | "teammate";

/**
 * A program as the wizard's "their team" field carries it: the id the match
 * row points at, plus the published facts a result or read-back row draws —
 * so neither a pick nor a resumed draft needs a second read.
 */
export interface OpponentTeamProgram {
  id: string;
  schoolName: string;
  /** `programs.school_abbrev` — "UCLA". Null where the directory has none. */
  shortCode: string | null;
  crestUrl: string | null;
  conference: string | null;
  division: string | null;
  /**
   * `programs.team` — the squad, so a chosen team can say "Women's" where both
   * squads were on offer. Optional: a reader that never selected it leaves it
   * out, and the field then shows no squad rather than guessing one.
   */
  team?: string | null;
}

/**
 * Where the "their team" answer came from: the scheduled `line` the match is
 * filed under, a directory row that was `picked`, a school that was `typed`,
 * or the `history` of matches against the same opponent.
 */
export type OpponentTeamSource = "line" | "picked" | "typed" | "history";

/** Form data structure for match details */
export interface FormData {
  eventName: string;
  round: string;
  bestOf: string;
  /**
   * Advantage scoring. Optional because "not chosen" is a real state the
   * control already renders — it styles an undefined value as empty. It used to
   * default to `false`, which meant a player who never opened the field silently
   * declared no-ad, and the submit route silently declared the opposite.
   * The one deliberate default is a college workspace's No-Ad
   * (`workspaceFormatDefaults`, guardrails §3.1's recorded exception).
   */
  adScoring?: boolean;
  playOnLets: boolean;
  result: string;
  /**
   * Who stopped a Retired match — the follow-up to "Yes, a player retired".
   * Unset for every other result. Written as `score.winner` (the side that did
   * NOT retire), never as its own column.
   */
  retiredSide?: RetiredSide;
  /**
   * Why play stopped, as the "Did it end early?" answer gave it — detail on
   * `result`, never the answer itself. Unset until answered, and for a
   * SwingVision import that arrives "Unfinished". Words the settled line only.
   */
  stopReason?: StopReason;
  /**
   * "It was a match tiebreak" — the answer to a best of 3 whose third set
   * reads 1-0 with no tiebreak points (`bareMatchTiebreak`). Those games are
   * also how a match that stopped one game into a real third set looks, so the
   * set counts as won only once this says so, or once its points are entered.
   */
  matchTiebreakConfirmed?: boolean;
  date: string;
  time: string;
  playerName: string;
  opponentName: string;
  /**
   * TWO pairs on this form describe "the other side's school", and they are
   * not interchangeable:
   *
   * - `opponentProgramKey` / `opponentSchool` (directly below) are the
   *   scheduled dual LINE's. A preset or an accepted line offer seeds them,
   *   and they drive the opponent picker's roster and the pooled-identity
   *   contribution on save. Nothing about the "their team" field writes them.
   * - `opponentTeamProgram` / `opponentTeamSchool` / `opponentTeamSource`
   *   (after them) are the FIELD's — the optional "their team" answer about
   *   this one opponent, and the only pair that reaches
   *   `matches.opponent_program_id` / `matches.opponent_school`
   *   (`opponentTeamColumns`, `opponent-team.ts`).
   *
   * The opponent's program, when the uploader named one. Optional everywhere —
   * a hitting partner has no program, and the name alone stays the only
   * requirement.
   *
   * The KEY, not the uuid: `search_programs` returns `program_key` and widening
   * a shipped SECURITY DEFINER function's return shape to carry an id is the
   * change 20260822090500 warns lands two things broken at once. Resolved when
   * the match is written.
   */
  opponentProgramKey?: string;
  /** Display name for the above, so the field can render without a re-fetch. */
  opponentSchool?: string;
  /**
   * The opponent's team as the "their team" field holds it — a program from
   * the directory, with what a row needs to draw it. The FIELD's, not the
   * line's: see the note on `opponentProgramKey`. Saved as
   * `matches.opponent_program_id`.
   */
  opponentTeamProgram?: OpponentTeamProgram | null;
  /**
   * Their school as typed, for a team the directory does not hold. Saved as
   * `matches.opponent_school`, and only when no program is set — the column
   * pair is either/or (`matches_opponent_program_or_school_check`).
   */
  opponentTeamSchool?: string;
  /** How the two keys above were filled. Undefined while the field is empty. */
  opponentTeamSource?: OpponentTeamSource;
  /**
   * SCOUTING ONLY: seat one's school, the mirror of the "their team" trio
   * above for the player typed into seat one. A program from the directory
   * saves as `matches.player1_program_id`, a typed school as
   * `matches.player1_school` — either/or, the program winning
   * (`playerTeamColumns`, `scouting-seats.ts`). Read by the scouting row
   * writer and by nothing else: `matches_scouting_shape` keeps all three
   * seat-one columns NULL on a match one of ours played, so a value left
   * here by a subject change never reaches such a row.
   */
  playerTeamProgram?: OpponentTeamProgram | null;
  /** Seat one's school as typed, for one the directory does not hold. */
  playerTeamSchool?: string;
  /** How the two keys above were filled. Undefined while the field is empty. */
  playerTeamSource?: OpponentTeamSource;
  playerScores: (number | null)[];
  opponentScores: (number | null)[];
  playerTiebreaks: (number | null)[];
  opponentTiebreaks: (number | null)[];
  /** Number of set inputs to show (1–5). When undefined, defaults to bestOf. */
  numberOfSets?: number;
  matchType?: string;
  courtType?: string;
  duration?: number;
  /** Player dominant hand */
  playerHand?: "right" | "left";
  /** Opponent dominant hand */
  opponentHand?: "right" | "left";
  /** Player backhand style */
  playerBackhand?: "one-handed" | "two-handed";
  /** Opponent backhand style */
  opponentBackhand?: "one-handed" | "two-handed";

  // --- Video-analysis fields (processing providers only) ---

  /**
   * True when YOU were at the top of frame at the start of the video.
   *
   * Camera-relative, not player-relative: ends change every odd game, so this
   * describes the opening of the video and nothing else. It is what lets us map
   * the provider's per-player predictions back onto the right person.
   */
  initialTopPlayerIsPlayer1?: boolean;
  /** Camera stayed in one position for the whole recording. */
  fixedCamera?: boolean;
  /** Trim start, seconds into the original video. */
  videoStartSeconds?: number;
  /** Trim end, seconds into the original video. */
  videoEndSeconds?: number;

  // --- Provenance and identity, so the details step can say where a value
  // came from and the save can attribute the opponent. None are typed.

  /** Where `date`/`time` came from. Undefined when nothing set it. */
  dateSource?: ValueSource;
  /**
   * Where the opponent's name came from. Undefined for a typed name;
   * `"teammate"` for someone on this program's own roster.
   */
  opponentSource?: ValueSource;
  /**
   * The opponent's pooled identity when a roster row was picked or a program
   * player was created. Travels with the CLICK, never the text.
   */
  opponentPlayerId?: string | null;
  /** Where the player's hand and backhand came from. */
  playerStyleSource?: ValueSource;
  /** Where the opponent's hand and backhand came from. */
  opponentStyleSource?: ValueSource;
  /**
   * The coach's answer to "use for future matches" / "update their saved hand
   * and backhand", tagged with which of the two it answered — see
   * `style-save-offer.ts`. Undefined means the offer's own default.
   */
  saveStyleChoice?: StyleSaveChoice;
  /** Tournament, dual or a one-off — decides whether Round is asked. */
  eventKind?: "tournament" | "dual" | "other";
}

/**
 * Metadata read from a picked video, shown back to the user.
 *
 * Aliased rather than redeclared so adding a probed field (codec, rotation) is
 * one edit in probe.ts instead of three coordinated ones.
 */
export type VideoProbeSummary = VideoProbe;

/** Uploaded file metadata and data */
export interface UploadedFile {
  name: string;
  size: string;
  status: string;
  file?: File | null;
  data?: string;
  type?: string;
}

/** Winner/loser determination result */
export interface WinnerLoserResult {
  winner: WinnerLoserSide;
  loser: WinnerLoserSide;
}

/** One side of `determineWinner`'s answer. */
export interface WinnerLoserSide {
  id: string | null;
  name: string;
  scores: number[];
  /**
   * Whether this side is the match's player (seat one). `determineWinner`
   * always sets it; `buildMatchData` falls back to comparing names only when
   * it is absent — names are not identity: two players of one roster can
   * share a name, and a teammate opponent makes that easy to reach.
   */
  isPlayer?: boolean;
}

/** Match data structure for database insertion */
export interface MatchData {
  id: string;
  player1_id: string | null;
  player1_name: string;
  player2_id: string | null;
  player2_name: string;
  /**
   * The opponent's pooled identity, for aggregating an opponent profile across
   * every match against them. Read by nothing else, and in NO policy — unlike
   * `player2_id` directly above, which grants read access to this match.
   *
   * So an opponent's id goes here and `player2_id` stays null — except for a
   * TEAMMATE, an opponent on the match's own program roster, who gets both:
   * this column their `program_players` id, `player2_id` the id their own
   * matches carry. Safe because the read access `player2_id` grants is access
   * a program member already has; needed because the seat readers key on
   * `player2_id` alone. `MatchMetadata.teammateSeatId` (`utils.ts`) has the
   * long version.
   */
  opponent_player_id: string | null;
  /**
   * The opponent's team: a program we know, or the school as typed — never
   * both (`matches_opponent_program_or_school_check`). Both null when the
   * uploader named neither, which is every match before the field existed.
   */
  opponent_program_id: string | null;
  opponent_school: string | null;
  /**
   * The five scouting columns, present ONLY on a scouting row
   * (`MatchMetadata.scouting`). A match one of ours played does not carry
   * the keys at all, so its insert is byte-for-byte what it was before
   * scouting existed. On a scouting row `player1_id` and `player2_id` above
   * and `opponent_player_id` are all null (`matches_scouting_shape`), both
   * seats' identities and seat one's school are these, and seat two's school
   * is the `opponent_*` pair.
   */
  scouting?: true;
  /** Seat one's `scouted_players` row; null when the seat is name-only. */
  scouted_player1_id?: string | null;
  /** Seat two's `scouted_players` row; null when the seat is name-only. */
  scouted_player2_id?: string | null;
  /** Seat one's school: a directory program, or the text — never both. */
  player1_program_id?: string | null;
  player1_school?: string | null;
  /** Workspace the match belongs to. NULL = personal workspace. */
  program_id: string | null;
  tournament_name: string | null;
  round: string | null;
  format: {
    best_of: number;
    /** Null when the player never chose. Not the same as choosing no-ad. */
    ad_scoring: boolean | null;
    play_on_lets: boolean;
  };
  /** The caption over the score; null when there is none (never ""). */
  result: string | null;
  /**
   * Why a match stopped — detail on `result`, which keeps its caption
   * unchanged. `retired` whenever `result` is "Retired"; `clinched` or
   * `time_weather` with "Unfinished" when the wizard was told; null for a
   * decided match and for a SwingVision import, which is never asked.
   */
  stop_reason: StopReason | null;
  date: string;
  private: boolean;
  score: {
    player1: number[];
    player2: number[];
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
    /**
     * Set only when the score cannot decide the match: a retirement. The same
     * key and spelling SwingVision imports already write.
     */
    winner?: "player1" | "player2";
  };
  // New metadata fields
  created_by: string;
  source_provider: string;
  analysis_method: string;
  match_type?: string;
  court_type?: string;
  duration?: number;
  player_hand?: "right" | "left";
  player_backhand?: "one-handed" | "two-handed";
  opponent_hand?: "right" | "left";
  opponent_backhand?: "one-handed" | "two-handed";
}

/** Default form data values */
export const DEFAULT_FORM_DATA: FormData = {
  eventName: "",
  round: "",
  bestOf: "3",
  adScoring: undefined,
  playOnLets: false,
  result: "",
  stopReason: undefined,
  matchTiebreakConfirmed: undefined,
  date: "",
  time: "",
  playerName: "",
  opponentName: "",
  // Unset, not defaulted: the details step reads "Not set" and offers Add.
  // A defaulted right hand claimed a fact about a player nobody had stated.
  playerHand: undefined,
  opponentHand: undefined,
  playerBackhand: undefined,
  opponentBackhand: undefined,
  playerScores: [null, null, null],
  opponentScores: [null, null, null],
  playerTiebreaks: [null, null, null],
  opponentTiebreaks: [null, null, null],
  matchType: "",
  courtType: "",
  duration: 0,
  initialTopPlayerIsPlayer1: undefined,
  fixedCamera: undefined,
  videoStartSeconds: undefined,
  videoEndSeconds: undefined,
};

/**
 * The video check — the trim window and both camera answers. Never persisted.
 *
 * All four describe ONE picked file, and a `File` survives neither
 * localStorage nor a draft row: the next pick resets the window to the whole
 * clip and, with no recording to match the answers to, clears both of them.
 * So a stored copy could only ever be put back over a live answer — which for
 * `initialTopPlayerIsPlayer1` attributes every statistic to the wrong player
 * (`docs/ui-revamp-guardrails.md` §4). Stripped on write, and on read for
 * copies saved before this rule.
 */
export const VIDEO_CHECK_FIELDS = [
  "videoStartSeconds",
  "videoEndSeconds",
  "fixedCamera",
  "initialTopPlayerIsPlayer1",
] as const satisfies readonly (keyof FormData)[];

/**
 * `formData` without {@link VIDEO_CHECK_FIELDS}. The keys are removed rather
 * than set to `undefined`: callers spread the result over a live form.
 */
export function withoutVideoCheck<T extends Partial<FormData>>(
  formData: T,
): Omit<T, (typeof VIDEO_CHECK_FIELDS)[number]> {
  const rest: Partial<FormData> = { ...formData };
  for (const field of VIDEO_CHECK_FIELDS) delete rest[field];
  return rest as Omit<T, (typeof VIDEO_CHECK_FIELDS)[number]>;
}

/** Only {@link VIDEO_CHECK_FIELDS} of `formData` — the live video check. */
export function videoCheckOf(
  formData: FormData,
): Pick<FormData, (typeof VIDEO_CHECK_FIELDS)[number]> {
  return {
    videoStartSeconds: formData.videoStartSeconds,
    videoEndSeconds: formData.videoEndSeconds,
    fixedCamera: formData.fixedCamera,
    initialTopPlayerIsPlayer1: formData.initialTopPlayerIsPlayer1,
  };
}

/**
 * The format answers a workspace pre-selects over `DEFAULT_FORM_DATA`.
 *
 * College tennis plays no-ad with lets played on, so a college team workspace
 * opens with both chosen. A default only — the player can change either, and
 * an event or export that declares its own scoring still wins. Every other
 * workspace keeps the empty Scoring and Replay lets.
 */
export type WorkspaceFormatDefaults = Partial<
  Pick<FormData, "adScoring" | "playOnLets">
>;

// Module-level so the result is referentially stable across renders — the
// wizard hook lists it as an effect dependency.
const COLLEGE_FORMAT_DEFAULTS: WorkspaceFormatDefaults = {
  adScoring: false,
  playOnLets: true,
};
export const NO_FORMAT_DEFAULTS: WorkspaceFormatDefaults = {};

export function workspaceFormatDefaults(
  workspace: Pick<Workspace, "kind" | "orgType">,
): WorkspaceFormatDefaults {
  return workspace.kind === "team" && workspace.orgType === "college"
    ? COLLEGE_FORMAT_DEFAULTS
    : NO_FORMAT_DEFAULTS;
}

/**
 * Step order, per provider kind.
 *
 * Both kinds drop their file on a step of its own — step 2 asks for one thing.
 * An import provider's export is read there, so the details step opens
 * pre-filled. A processing provider's video then needs a check of its own:
 * the trim window and the two camera answers, none of which can be inferred
 * from the file, and all of which the vendor refuses a job without.
 */
export const STEP_ORDER_BY_KIND: Record<ProviderKind, Step[]> = {
  import: ["provider", "file", "match"],
  processing: ["provider", "file", "trim", "match"],
};

/** Step configuration for titles and descriptions */
export const STEP_CONFIG: Record<Step, { title: string; description: string }> =
  {
    provider: {
      title: "Where this match lives, and what it's made from.",
      description:
        "Four facts before the file. Once we know whose match it is, the schedule fills the rest.",
    },
    // The import copy; the video copy is the processing override below.
    file: {
      title: "The export.",
      description:
        "The XLSX the app shares. Its numbers are already computed — we read them, nothing is processed.",
    },
    // Only a processing provider reaches this step, so there is no import copy.
    trim: {
      title: "Keep every point.",
      description:
        "Cut the warm-up and the handshake, nothing in between. The window has to match the score you enter next. Nothing uploads until you save the match.",
    },
    // The import copy; the video copy is the processing override below.
    match: {
      title: "Score and context.",
      description:
        "Read from the export. Change anything that's wrong — the file won't be.",
    },
  };

/**
 * Field-wise overrides for processing providers, merged over STEP_CONFIG.
 *
 * Deliberately Partial at both levels: only the differing fields are listed, so
 * editing a base title cannot leave a stale duplicate here.
 */
export const STEP_CONFIG_PROCESSING: Partial<
  Record<Step, Partial<{ title: string; description: string }>>
> = {
  file: {
    title: "The file.",
    description:
      "One full match from one camera. Leave the warm-up in — you'll trim it off next.",
  },
  match: {
    title: "Score and context.",
    description:
      "The score is the one thing the video can't tell us. The rest fills what it can.",
  },
};

/** Continue-button label per step. */
export const CONTINUE_LABEL: Record<Step, string> = {
  provider: "Continue",
  file: "Continue",
  trim: "Continue",
  match: "Save match",
};

/** File parsing state for auto-population */
export interface ParsingState {
  isParsing: boolean;
  parseError: string | null;
  parseWarnings: string[];
  parseSuccess: boolean;
}

/** One side of an import identity comparison, preserving attribution ids. */
export interface IdentityMatchSnapshot {
  /** The athlete this match flow is being uploaded for. */
  athleteId: string | null;
  /** A parsed/parsed-identity id when one exists in future flows. */
  importedAthleteId: string | null;
  athleteName: string;
  importedName: string;
}

/** Result for `evaluateImportedIdentityMatch()`. */
export interface IdentityMatchStatus extends IdentityMatchSnapshot {
  normalizedAthleteName: string;
  normalizedImportedName: string;
  matchesByName: boolean;
  /**
   * True when the flow must ask for explicit user confirmation.
   *
   * This is true for missing values and every non-`normalizedPersonName`
   * match, including initials, nicknames and punctuation differences.
   */
  requiresConfirmation: boolean;
  /**
   * Why confirmation is required, when required. `name-match` means no
   * confirmation gate is needed.
   */
  reason: "name-match" | "missing-name" | "name-mismatch";
}

/**
 * Inputs that stay stable if a confirmation can be reused.
 *
 * The file generation is the file's identity; changing it invalidates any
 * previous confirmation with this same match and workspace.
 */
export interface IdentityConfirmationScope {
  workspaceId: string;
  athleteId: string | null;
  importedAthleteId: string | null;
  athleteName: string;
  importedName: string;
  fileGenerationId: string;
}

/**
 * Inputs for `collectMatchCompletionRequirements()`.
 *
 * This covers the common match-step requirements independent of surface.
 */
export interface MatchCompletionRequirementInput {
  isProcessingProvider: boolean;
  hasAnySetScore: boolean;
  playerSubjectIsRoster: boolean;
  /**
   * A scouting match: both seats are somebody else's players, typed on the
   * details step. The missing answers are then named by seat ("player 1
   * name", "player 2 hand") — never "your name" and never "opponent", since
   * neither seat is the uploader and both are opponents. Seat one's name is
   * required whatever the provider: it is a field on that step.
   */
  scouting?: boolean;
  opponentName: string;
  date: string;
  playerName: string;
  playerHand?: "right" | "left";
  playerBackhand?: "one-handed" | "two-handed";
  opponentHand?: "right" | "left";
  opponentBackhand?: "one-handed" | "two-handed";
  adScoring?: boolean;
  fixedCamera?: boolean;
  initialTopPlayerIsPlayer1?: boolean;
}

/** Missing-fields payload read by the match footer and callers. */
export interface MissingMatchRequirements {
  labels: string[];
  /**
   * When only vendor video fields are missing, UX can treat it as a one-line
   * state even though multiple labels are present.
   */
  onlyVideoAnswers: boolean;
}

/**
 * What an event already knows about a line, handed to the wizard so it can
 * pre-answer everything except the video.
 *
 * This is what makes the team flow the SAME wizard rather than a second one.
 * In a personal workspace step 1 asks "where do the numbers come from?"; in a
 * team workspace the lineup already minted the line and the result already
 * named the players, so the only open question is which match this file is —
 * and that arrives answered.
 *
 * A check here is a fact the EVENT owns. Wrong ones are corrected on the event,
 * never re-typed in the wizard, or the two disagree and the event loses.
 *
 * ── THE BAR A PRESET HAS TO CLEAR ───────────────────────────────────────────
 * A preset does not pre-fill step 1, it REPLACES it: `firstStep` opens the
 * flow on the file step and `handleBack` floors there, so every question step
 * 1 would have asked is answered from these fields or not at all. It may
 * therefore only be built where each of those answers is a FACT.
 *
 * The source is the one that bites, because it is answered here implicitly by
 * `supportsVideo` rather than by a named field. Two rails once supplied it by
 * default rather than by fact and so locked every one-off match to video with
 * no way back; both are retired (see the `next.config.ts` redirect and
 * `team/upload`'s `?player=` note). Where a source is genuinely open, send the
 * person to `/dashboard/matches/new`, whose step 1 asks all three questions,
 * rather than presetting a guess.
 *
 * There is deliberately no `kind` discriminant. It carried one live value and
 * discriminated nothing, which made it a label a construction site could get
 * wrong without the compiler noticing.
 */
export interface EventPreset {
  /** Null where the preset is an existing match by id rather than a line. */
  entryId: string | null;
  eventId: string | null;
  /** Opponent school for a dual, tournament name for a tournament. */
  eventName: string | null;
  /** The match this line already produced, when somebody has scored it. */
  matchId: string | null;
  /** 'S1' for a dual line, 'R16' for a tournament round. */
  round: string | null;
  /** Our side. `player1` everywhere downstream — see job-request.ts. */
  playerName: string;
  /**
   * The ACCOUNT behind `playerName`, when there is one. Written to
   * `matches.player1_id`.
   *
   * This has to travel separately from the name because in a team workspace
   * the uploader and the player are different people. The wizard used to write
   * the signed-in uploader's id here, so a coach uploading for a roster
   * athlete produced `{player1_name: "<athlete>", player1_id: <coach>}` — and
   * every consumer that keys on the id rather than the label then attributed
   * the athlete's match to the coach, with nothing on screen looking wrong.
   *
   * NULL is a real answer and the only safe default. A player with no account,
   * a doubles line, a name typed by hand — all of them get null. `player1_id`
   * is also half of the `matches` SELECT policy, so a wrong id is not merely a
   * mislabelled row: it hands read access to the wrong person.
   */
  playerUserId: string | null;
  opponentName: string;
  /** YYYY-MM-DD, from the event. */
  date: string;
  surface: string | null;
  bestOf: number;
  /**
   * Games in a set: 6, or 8 on a doubles line whose dual plays an 8-game
   * pro-set. Optional — only the schedule's score page reads it.
   */
  gamesTo?: number;
  /**
   * Ad or no-ad, from the event's format. Nullable because the pipeline
   * refuses a job without a real answer and a `false` default would be a wrong
   * answer that looks like a real one.
   */
  adScoring: boolean | null;
  /**
   * Already recorded courtside, so the wizard does not ask again. `winner` is
   * set when the line stopped (retired or defaulted) — the games alone would
   * name the wrong side, so a fill keeps it.
   *
   * GAMES in `player1` / `player2`; tiebreak POINTS in the `_tiebreaks`
   * arrays, stored against whoever lost the set (a 7-6(5) set is `7`/`6` with
   * the `5` in the loser's array) — guardrails §4.3. Never mix the two. The
   * tiebreak arrays are optional: a match scored before the tiebreak cells
   * existed has neither.
   */
  score: {
    player1: number[];
    player2: number[];
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
    winner?: "player1" | "player2";
  } | null;
  /** How the line's match ended when it stopped — "retired" or "defaulted". */
  ending?: MatchEnding | null;
  /** The line's discipline; a doubles line names two opponents. */
  discipline?: Discipline;
  /** Doubles lines cannot be video-analysed — job-request.ts refuses them. */
  supportsVideo: boolean;
  /** Where Cancel and success return to. */
  eventHref: string;
  /** Home, away or neutral — the bar's map-pin fact. */
  site: EventSite | null;
  /** What kind of event the line belongs to. */
  eventKind: "dual" | "tournament" | null;
  /**
   * The opponent program behind a dual, so the opponent picker can offer its
   * roster and a new name can be saved to it. Null where the event named no
   * program, and for every tournament.
   */
  opponentProgramKey: string | null;
  opponentSchool: string | null;
  /**
   * The event's other lines, for the pinned bar's Change menu — picking one
   * re-seeds the line and clears the answers about its players (see
   * `PinnedLineBar`), but the file already dropped stays, with its trim
   * window. Only on a preset that came from an event.
   */
  lineup?: LineChoice[];
}

/** Which line a preset fills — what tells a swap from a re-run of the seed. */
export function presetLineKey(preset: EventPreset): string | null {
  return preset.entryId ?? preset.matchId;
}

/**
 * The preset to hold after the server hands `UploadMatchFlow` a fresh one, or
 * null to keep the one it holds.
 *
 * The flow copies its first preset into state (the pinned bar swaps lines
 * without leaving the page), so a later server render — the event's format
 * edited on the schedule and the page revalidated — would otherwise be
 * ignored, and the wizard would score the match under the old Ad/No-Ad and
 * best-of. Only the SAME line is followed, and only its format: the result
 * keeps the held preset's identity fields, so the hook's seed sees a re-run
 * for the same line (nothing in `LINE_SWAP_FIELDS` is cleared, the file and a
 * typed score stay) rather than a swap. A fresh preset for a different line —
 * the URL still names the line the bar swapped away from — is not a reason to
 * swap back, and is ignored. The lineup comes along so a later swap from the
 * bar lands on the new format too.
 *
 * `adScoring` is copied as the event has it, `null` included — never
 * defaulted (`docs/ui-revamp-guardrails.md` §3.1).
 */
export function followServerPreset(
  held: EventPreset | null,
  incoming: EventPreset | null | undefined,
): EventPreset | null {
  if (!held || !incoming) return null;
  const line = presetLineKey(held);
  if (line === null || line !== presetLineKey(incoming)) return null;
  if (
    held.bestOf === incoming.bestOf &&
    held.adScoring === incoming.adScoring
  ) {
    return null;
  }
  return {
    ...held,
    bestOf: incoming.bestOf,
    adScoring: incoming.adScoring,
    ...(incoming.lineup ? { lineup: incoming.lineup } : {}),
  };
}

/** One row of the pinned bar's lineup menu (design 10a). */
export interface LineChoice {
  /** 'S1'…'D3', or `#n` for a tournament entry — its position, never a round. */
  slot: string;
  /** Who holds the line. Null where nobody is assigned. */
  playerName: string | null;
  /** The slot's own state, as the row's trailing word. */
  state: "result" | "video" | "open" | "unset";
  /** The preset to switch to. Null for an unset line, which cannot be picked. */
  preset: EventPreset | null;
}

/**
 * A saved draft, as `match_drafts` holds it and the Matches table lists it.
 *
 * The File never survives — it is re-picked on resume — so `fileName` is only
 * a label. `preset` is carried whole so a draft started from an event line
 * resumes with its bar; `attachedLine` is the schedule offer the person
 * accepted on the details step.
 */
export interface MatchDraft {
  id: string;
  step: Step;
  stepCount: number;
  stepIndex: number;
  provider: string | null;
  formData: FormData;
  fileName: string | null;
  preset: EventPreset | null;
  attachedLine: LineOffer | null;
  /**
   * Who the match is for, in a team workspace — the For answer from step one.
   *
   * Optional because rows saved before it was stored (and connector drafts)
   * carry none. A HINT, never a fact: both upload pages re-check it against
   * the active program's roster before seeding it (`resolveRosterSubject()`),
   * exactly as they check a `?player=` link, so an archived or removed player
   * resumes onto the picker instead of onto a stranger's `player1_id`.
   *
   * `{ kind: "scouting" }` is the same kind of hint for a scouting draft,
   * re-checked against the viewer's role (`draftScoutingSubject()`): a draft
   * whose author may no longer scout resumes onto the picker too.
   */
  subject?: SeedSubject | null;
  /**
   * Step 1's Format answer — "singles", present only once step 1 was
   * continued past (Doubles is refused there and never saved). Optional
   * because rows saved before Format existed carry none, and neither does a
   * connector draft that was not told; those resume ON step 1 so the
   * question is asked (`draftResumeStep`).
   */
  discipline?: "singles";
  /**
   * The existing scouting match this draft uploads a new video for
   * (`ScoutingRefill`). Absent on every other draft. A payload the viewer
   * wrote, so both upload pages re-resolve it (`getScoutingRefillTarget()`)
   * and never open the draft as a new match instead.
   */
  scoutingMatchId?: string | null;
  updatedAt: string;
}

/**
 * A lineup slot the schedule OFFERS on the details step — the file's date
 * matched an open line for this player within two days (design 3d/7a), and
 * the strip shows it only once the opponent name or the score also matches
 * (`rankLineOffers`, `offer-match.ts`). Accepting fills opponent, date, court, format and scoring from the line and
 * the event; Detach empties them again.
 */
export interface LineOffer {
  entryId: string;
  /** The match this line already produced, when somebody scored it. */
  matchId: string | null;
  eventId: string;
  eventName: string;
  eventKind: "dual" | "tournament";
  slot: string | null;
  playerName: string;
  opponentName: string;
  opponentProgramKey: string | null;
  opponentSchool: string | null;
  /** YYYY-MM-DD. */
  date: string;
  site: EventSite;
  surface: string | null;
  bestOf: number;
  adScoring: boolean | null;
  /**
   * The line's recorded games, when its match was scored — `player1` is our
   * side, games only (no tiebreak points, no `winner`). Null when the line has
   * no match or no score. Optional: a draft saved before this field existed
   * carries an `attachedLine` without it.
   */
  score?: { player1: number[]; player2: number[] } | null;
  /**
   * Whole days between the file's date and the event — 0 inside the event's
   * dates. Optional for the same older drafts.
   */
  daysFromFile?: number;
}
