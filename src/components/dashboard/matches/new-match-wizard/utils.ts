/**
 * Utility functions for the Upload Match wizard
 */

import {
  FormData,
  WinnerLoserResult,
  MatchData,
  UploadedFile,
  withoutVideoCheck,
} from "./types";
import { storableTiebreaks } from "@/lib/ui/score-format";
import { opponentTeamColumns } from "./opponent-team";
import { playerTeamColumns } from "./scouting-seats";
import { lastEnteredSet, retiredWinner } from "./score-state";
import type { StopReason } from "./score-state";

/**
 * Get the number of sets to display/edit.
 * Uses numberOfSets when set; otherwise defaults to bestOf (1, 3, or 5).
 */
export function getNumberOfSets(bestOf: string, numberOfSets?: number): number {
  const maxSets = parseInt(bestOf);
  const defaultSets = isNaN(maxSets) ? 3 : maxSets;
  const requested = numberOfSets ?? defaultSets;
  return Math.max(1, Math.min(5, requested));
}

/**
 * Get player scores array adjusted to the correct number of sets
 */
export function getAdjustedScores(
  currentScores: (number | null)[],
  bestOf: string,
  numberOfSets?: number,
): (number | null)[] {
  const sets = getNumberOfSets(bestOf, numberOfSets);
  if (currentScores.length < sets) {
    return [...currentScores, ...Array(sets - currentScores.length).fill(null)];
  }
  return currentScores.slice(0, sets);
}

/**
 * How many sets to keep: the adjusted rows minus their trailing sets where
 * neither side entered anything, so a best-of-3 that ended in two is not saved
 * with a 0-0 third set. Nothing entered at all keeps every set.
 */
export function playedSetCount(
  player: readonly (number | null)[],
  opponent: readonly (number | null)[],
): number {
  return (
    lastEnteredSet(player, opponent) || Math.max(player.length, opponent.length)
  );
}

/**
 * Determine the winner and loser based on set scores
 */
export function determineWinner(
  playerScores: (number | null)[],
  opponentScores: (number | null)[],
  _bestOf: number, // Used for future validation of sets to win
  /**
   * The account behind `playerName` — NOT the signed-in uploader. Null when
   * the player has no account, which is an ordinary case in a team workspace
   * and must never be filled in with the uploader's id.
   */
  playerUserId: string | null,
  playerName: string,
  opponentName: string,
): WinnerLoserResult {
  let playerSetsWon = 0;
  let opponentSetsWon = 0;

  // Convert null to 0 for comparison and result
  const playerScoresNum = playerScores.map((s) => s ?? 0);
  const opponentScoresNum = opponentScores.map((s) => s ?? 0);

  for (
    let i = 0;
    i < Math.min(playerScoresNum.length, opponentScoresNum.length);
    i++
  ) {
    if (playerScoresNum[i] > opponentScoresNum[i]) {
      playerSetsWon++;
    } else if (opponentScoresNum[i] > playerScoresNum[i]) {
      opponentSetsWon++;
    }
  }

  const playerWon = playerSetsWon > opponentSetsWon;
  const player = {
    id: playerUserId,
    name: playerName,
    scores: playerScoresNum,
    isPlayer: true,
  };
  const opponent = {
    id: null,
    name: opponentName,
    scores: opponentScoresNum,
    isPlayer: false,
  };

  return {
    winner: playerWon ? player : opponent,
    loser: playerWon ? opponent : player,
  };
}

/** Match metadata for database insertion */
export interface MatchMetadata {
  userId: string;
  sourceProvider: string;
  analysisMethod: string;
  matchType?: string;
  courtType?: string;
  /**
   * The workspace this match belongs to. NULL is the personal workspace — see
   * migration `20260817074043`. `/api/splitstep/jobs` reads it back to decide
   * which allowance the analysis is billed against, so a team upload that
   * leaves it null quietly spends the uploader's own 2 hours instead of the
   * program's 75.
   */
  programId?: string | null;
  /**
   * The opposing player's pooled identity, when the uploader named their
   * program. Resolved before the row is written.
   *
   * Lands in `matches.opponent_player_id` and NOT in `player2_id`: that column
   * is one arm of the `matches` SELECT policy, so putting an opponent's id
   * there would hand them this match — and, through `visible_match_ids()`, both
   * players' `match_stats` — the day they claim the profile. Migration
   * 20260823090000 carries the long version.
   *
   * The one exception is a TEAMMATE — see `teammateSeatId` below.
   */
  opponentPlayerId?: string | null;
  /**
   * Seat two's id, for an opponent who is on this program's own roster — a
   * practice set between teammates. `teammateSeat()` (`teammates.ts`) is the
   * only thing that may fill it, from the live roster; null or absent for
   * every other opponent, and `player2_id` is then what it always was.
   *
   * Why the rule above does not apply. It keeps a RIVAL from reading the
   * match by claiming a profile. A teammate is a member of the program the
   * match is filed under, and the program arm of the same SELECT policy
   * already shows them the match and its statistics; `player2_id` adds the
   * seat, not the access. (It does keep that access after they leave the
   * program — known and accepted.) The seat is what puts the practice on
   * their own profile turned to their side: `playerSeat` / `viewerSide` /
   * `youSeat`, `ask.my_side()` and the roster readers all key on this column
   * and none reads `opponent_player_id` for a seat.
   *
   * It is the id the teammate's own matches carry
   * (`program_roster_full.player_id`). `opponentPlayerId` carries the same
   * person's `program_players` id — equal to this for every roster row but a
   * safety-arm one, where it is null because there is no profile to point at.
   *
   * Nothing else moves: seat one, both names, the score and the camera
   * answers are written as for any opponent, and `points`, `shots` and
   * `match_stats` stay keyed on the seat. A report is turned, never
   * re-attributed.
   */
  teammateSeatId?: string | null;
  /**
   * The program behind the dual line this match is filed under, already
   * resolved from the line's `opponentProgramKey`. Used only when the "their
   * team" field is empty — see `opponentTeamColumns`.
   */
  lineOpponentProgramId?: string | null;
  /**
   * Set — to an object, even an empty-handed one — ONLY for a scouting
   * subject: film of two players who are both somebody else's. Absent or
   * null for every match one of ours played, whose row is then exactly what
   * it always was.
   *
   * When set, `buildMatchData` writes `scouting: true`, forces `player1_id`
   * and `player2_id` to NULL whatever `determineWinner` or a teammate pick
   * carried (`matches_scouting_shape`), forces `opponent_player_id` to NULL
   * whatever `opponentPlayerId` above says (the same check: that column is a
   * played match's), and adds the scouting columns: `scouted_player1_id` and
   * `scouted_player2_id` from here, `player1_program_id` / `player1_school`
   * from the form (`playerTeamColumns`). Seat two's school keeps the columns
   * every opponent uses. The caller owes the last NULL the shape check
   * wants: `event_entry_id`.
   *
   * Each id is the team's own `scouted_players` row, as
   * `record_scouted_player` answered it, or null for a name-only seat
   * (`resolveScoutingSeats`).
   */
  scouting?: {
    scoutedPlayer1Id: string | null;
    scoutedPlayer2Id: string | null;
  } | null;
}

/**
 * Build match data object for database insertion
 */
export function buildMatchData(
  matchId: string,
  formData: FormData,
  winner: WinnerLoserResult["winner"],
  loser: WinnerLoserResult["loser"],
  isPrivate: boolean,
  metadata: MatchMetadata,
): MatchData {
  // Validate bestOf - only 1, 3, or 5 are allowed
  const bestOfValue = parseInt(formData.bestOf);
  const validBestOf = [1, 3, 5];
  const bestOf = validBestOf.includes(bestOfValue) ? bestOfValue : 3;

  // Determine if the player (playerName) won — by the side
  // `determineWinner` marked, not by name: equal names would otherwise put
  // the player in seat two whenever the opponent won.
  const playerWon = winner.isPlayer ?? formData.playerName === winner.name;

  // Use adjusted scores (respects numberOfSets when user reduced sets)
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
  const adjustedPlayerTiebreaks = getAdjustedScores(
    formData.playerTiebreaks,
    formData.bestOf,
    formData.numberOfSets,
  );
  const adjustedOpponentTiebreaks = getAdjustedScores(
    formData.opponentTiebreaks,
    formData.bestOf,
    formData.numberOfSets,
  );

  const sets = playedSetCount(adjustedPlayerScores, adjustedOpponentScores);
  const playerScoresNum = adjustedPlayerScores
    .slice(0, sets)
    .map((s) => s ?? 0);
  const opponentScoresNum = adjustedOpponentScores
    .slice(0, sets)
    .map((s) => s ?? 0);
  const tiebreaks = storableTiebreaks(
    playerScoresNum,
    opponentScoresNum,
    adjustedPlayerTiebreaks.slice(0, sets),
    adjustedOpponentTiebreaks.slice(0, sets),
  );

  const player1Id = playerWon ? winner.id : loser.id;
  // A teammate opponent takes seat two (`MatchMetadata.teammateSeatId`).
  // Never the id already in seat one: the caller rules that out, and this
  // keeps it ruled out for any caller.
  const teammateSeatId =
    metadata.teammateSeatId && metadata.teammateSeatId !== player1Id
      ? metadata.teammateSeatId
      : null;

  // Scouting: nobody of ours played, so neither seat carries an id — not the
  // subject's, not a teammate's, not one `determineWinner` was handed.
  const scouting = metadata.scouting ?? null;

  return {
    id: matchId,
    // player1 is always playerName (Host Team), player2 is always opponentName (Guest Team)
    player1_id: scouting ? null : player1Id,
    player1_name: formData.playerName,
    player2_id: scouting
      ? null
      : (teammateSeatId ?? (playerWon ? loser.id : winner.id)),
    player2_name: formData.opponentName,
    // Never on a scouting row: its seats are `scouted_players` rows, below.
    opponent_player_id: scouting ? null : (metadata.opponentPlayerId ?? null),
    // Always both keys, null included: an upload that named no team writes
    // null/null, so the row's shape never depends on the answer.
    ...opponentTeamColumns(formData, metadata.lineOpponentProgramId),
    // Both seats' identities and seat one's school, on a scouting row only.
    // Spread, not null-filled: a played match must not carry these keys at
    // all.
    ...(scouting
      ? {
          scouting: true as const,
          scouted_player1_id: scouting.scoutedPlayer1Id ?? null,
          scouted_player2_id: scouting.scoutedPlayer2Id ?? null,
          ...playerTeamColumns(formData),
        }
      : {}),
    program_id: metadata.programId ?? null,
    tournament_name: formData.eventName || null,
    round: formData.round || null,
    format: {
      best_of: bestOf,
      ad_scoring: formData.adScoring ?? null,
      play_on_lets: formData.playOnLets,
    },
    // The caption over the score ("X Wins", "Retired"), not an outcome. No
    // caption is stored as null, never "": readers fall back to "Final Score".
    result: formData.result || null,
    // Why it stopped, read off the result the caller settled on — never off
    // the answer alone, so a reason left over from before the score was
    // finished does not ride along with a decided match. "Retired" is its own
    // reason; "Unfinished" carries the wizard's pick, when it made one.
    stop_reason: stopReasonFor(formData.result, formData.stopReason),
    // Store the picked local date as the leading YYYY-MM-DD so it survives the
    // timestamptz round-trip (PostgREST returns timestamptz normalized to UTC, and the
    // heatmap buckets by date.slice(0,10)). getCurrentDate() already defaults this to
    // the user's LOCAL day, so the blue square lands on the day they actually played.
    date: formData.time
      ? `${formData.date}T${formData.time}:00`
      : formData.date,
    private: isPrivate,
    score: {
      player1: playerScoresNum,
      player2: opponentScoresNum,
      // T30: own points in own slot, null where no tiebreak could have been.
      player1_tiebreaks: tiebreaks.player1,
      player2_tiebreaks: tiebreaks.player2,
      // Reads the result the caller settled on, so an early-end answer left
      // over from before the score was finished never names a winner.
      ...(formData.result === "Retired" && formData.retiredSide
        ? { winner: retiredWinner(formData.retiredSide) }
        : {}),
    },
    // New metadata fields
    created_by: metadata.userId,
    source_provider: metadata.sourceProvider,
    analysis_method: metadata.analysisMethod,
    match_type: formData.matchType || metadata.matchType || undefined,
    court_type: formData.courtType || metadata.courtType || undefined,
    duration: formData.duration,
    player_hand: formData.playerHand,
    player_backhand: formData.playerBackhand,
    opponent_hand: formData.opponentHand,
    opponent_backhand: formData.opponentBackhand,
  };
}

/**
 * The `matches.stop_reason` a settled result writes. Only a stopped result
 * carries one, and "Unfinished" only the two reasons that ride with it — a
 * SwingVision import that arrives "Unfinished" has no `stopReason` and so
 * writes null without the parser knowing the column exists.
 */
export function stopReasonFor(
  result: string,
  stopReason: StopReason | undefined,
): StopReason | null {
  if (result === "Retired") return "retired";
  if (result === "Unfinished")
    return stopReason === "clinched" || stopReason === "time_weather"
      ? stopReason
      : null;
  return null;
}

/**
 * Convert base64 data URL to Blob for file upload
 */
export function base64ToBlob(base64Data: string, mimeType: string): Blob {
  const base64Content = base64Data.split(",")[1];
  const byteCharacters = atob(base64Content);
  const byteNumbers = new Array(byteCharacters.length);

  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }

  const byteArray = new Uint8Array(byteNumbers);
  return new Blob([byteArray], { type: mimeType });
}

/**
 * Format a byte count for display, KB → MB → GB.
 *
 * Replaces an earlier KB-only version. That was written for ~2 MB xlsx exports
 * and rendered a 4 GB video as "4194304 KB".
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Format a duration in SECONDS as a compact human string ("42s", "3m 12s",
 * "1h 30m").
 *
 * For a match length or an allowance in hours and minutes, see
 * `@/lib/format/duration`.
 */
export function formatClipLength(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}m ${Math.ceil(seconds % 60)}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.ceil((seconds % 3600) / 60)}m`;
}

/**
 * Format a transfer rate in BYTES PER SECOND ("820 KB/s", "12.4 MB/s").
 *
 * Sibling to formatFileSize on purpose: an upload panel shows both, and a size
 * reading in GB beside a rate reading in bytes/s is unreadable.
 */
export function formatTransferSpeed(bytesPerSecond: number): string {
  return bytesPerSecond < 1024 * 1024
    ? `${(bytesPerSecond / 1024).toFixed(0)} KB/s`
    : `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
}

/**
 * Format a position in SECONDS as a clock ("2:05", "1:02:05").
 *
 * `tenths` adds a decimal place for frame-accurate trim handles, where a whole
 * second is too coarse to place a cut against a serve.
 */
export function formatClock(
  seconds: number | undefined,
  { tenths = false }: { tenths?: boolean } = {},
): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
    return tenths ? "0:00.0" : "—";
  }
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const base = `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
  return tenths ? `${base}.${Math.floor((seconds - whole) * 10)}` : base;
}

/**
 * Format a position in SECONDS as a full timecode — "0:03:41", "1:51:13".
 *
 * The trim step's register. `formatClock` drops the hour when there is none,
 * which is right for a chip and wrong for a start and an end that sit on one
 * line: the two readouts have to be the same width to read as a pair.
 */
export function formatTimecode(seconds: number | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0)
    return "0:00:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * A video's resolution the way a camera names it — "1080p", "4K".
 *
 * By the short side, so a portrait recording reads the same as the landscape
 * one it came from.
 */
export function formatResolution(width: number, height: number): string {
  const short = Math.min(width, height);
  if (short >= 2160) return "4K";
  return `${short}p`;
}

/**
 * Who is ahead on sets.
 *
 * Lives here rather than in a component because BOTH the Match step's WON tag
 * and the Confirm step's readback have to answer it the same way — a rule
 * enforced by one function instead of by remembering to copy it.
 *
 * Deliberately looser than `deriveOutcome`: this reports who is ahead right
 * now, which is what a tag beside a name means, while that one refuses to name
 * a winner until the sets actually decide the match.
 */
export function leadingOnSets(
  playerScores: (number | null)[],
  opponentScores: (number | null)[],
): "player" | "opponent" | null {
  let p = 0;
  let o = 0;
  for (let i = 0; i < playerScores.length; i++) {
    const ps = playerScores[i] ?? 0;
    const os = opponentScores[i] ?? 0;
    if (ps > os) p++;
    else if (os > ps) o++;
  }
  if (p > o) return "player";
  if (o > p) return "opponent";
  return null;
}

/**
 * Play a one-shot ring pulse on an element.
 *
 * The `void offsetWidth` is a forced reflow, and it is load-bearing: without it
 * re-adding the class mid-animation does nothing, so a second pulse would be
 * silent. Shared because that subtlety survives exactly one copy-paste.
 */
export function pulseOnce(el: HTMLElement): void {
  el.classList.remove("animate-chord-pulse");
  void el.offsetWidth;
  el.classList.add("animate-chord-pulse");
  const onEnd = () => {
    el.classList.remove("animate-chord-pulse");
    el.removeEventListener("animationend", onEnd);
  };
  el.addEventListener("animationend", onEnd);
}

/**
 * Validate a single set's score pair against standard tennis rules.
 * Allowed completed sets: 6-0..6-4, 7-5, 7-6, and the mirror images.
 * Returns null when the set is empty/incomplete (no error to show yet).
 */
export function validateSetScore(
  p: number | null,
  o: number | null,
  /** The set's length — 6, or 8 for a doubles pro-set. */
  gamesTo = 6,
): { kind: "ok" | "incomplete" | "invalid"; message?: string } {
  const n = gamesTo;
  if (p === null && o === null) return { kind: "incomplete" };
  if (p === null || o === null) return { kind: "incomplete" };
  if (p < 0 || o < 0 || p > n + 1 || o > n + 1) {
    return { kind: "invalid", message: `Games must be 0–${n + 1}.` };
  }
  const [hi, lo] = p >= o ? [p, o] : [o, p];
  // Valid completed combinations
  if (hi === n && lo <= n - 2) return { kind: "ok" };
  if (hi === n + 1 && (lo === n - 1 || lo === n)) return { kind: "ok" };
  // In-progress (e.g. 4-3, 5-5), and the transitional n-(n-1) and n-n
  if (hi < n || (hi === n && lo >= n - 1)) return { kind: "incomplete" };
  return {
    kind: "invalid",
    message: `Set must end ${n}-0..${n}-${n - 2}, ${n + 1}-${n - 1}, or ${n + 1}-${n}.`,
  };
}

/**
 * Derive the outcome string from completed sets: a clean winner under best-of
 * rules, or "Unfinished" for a score that has stopped without deciding the
 * match — a retirement, a curfew, a practice set that ran out of court time.
 * Returns null while the score is still mid-entry and says nothing yet.
 *
 * "Unfinished" is the same literal the Result menu offers and the SwingVision
 * parser writes, so an entered score and an imported one land on one value.
 *
 * The three states, in order:
 *
 *  - decided — a side reached `setsToWin`. Unchanged, and checked first, so a
 *    complete score can never come back as Unfinished.
 *  - stopped — the entry is in a settled state (every set with anything in it
 *    is a legal finished set) and either every rendered set is filled, or the
 *    completed sets are LEVEL with at least two played. Level sets are the tell
 *    that no further set is coming: 6-4 4-6 in a best-of-3 is a match that
 *    stopped, not a match one set from being won.
 *  - undecidable — anything else, including a half-typed set and the ordinary
 *    lead a partial entry produces (6-4 with two empty boxes is someone typing,
 *    not a walkover).
 */
export function deriveOutcome(
  playerName: string,
  opponentName: string,
  playerScores: (number | null)[],
  opponentScores: (number | null)[],
  bestOf: number,
): string | null {
  const setsToWin = Math.ceil(bestOf / 2);
  let pSets = 0;
  let oSets = 0;
  let completed = 0;
  /** A rendered set carrying data that is not (yet) a legal finished set. */
  let midEntry = false;
  let allRenderedFilled = true;
  for (let i = 0; i < playerScores.length; i++) {
    const p = playerScores[i];
    const o = opponentScores[i];
    if (validateSetScore(p, o).kind === "ok") {
      completed++;
      if ((p ?? 0) > (o ?? 0)) pSets++;
      else oSets++;
      continue;
    }
    allRenderedFilled = false;
    if (p !== null || o !== null) midEntry = true;
  }
  if (pSets >= setsToWin && pSets > oSets) return `${playerName} Wins`;
  if (oSets >= setsToWin && oSets > pSets) return `${opponentName} Wins`;
  if (midEntry || completed === 0) return null;
  if (allRenderedFilled || (completed >= 2 && pSets === oSets))
    return "Unfinished";
  return null;
}

/**
 * True when a given set index has any user-entered data (score or tiebreak).
 * Used to warn before the sets stepper drops it.
 */
export function setHasData(
  formData: Pick<
    FormData,
    "playerScores" | "opponentScores" | "playerTiebreaks" | "opponentTiebreaks"
  >,
  index: number,
): boolean {
  return (
    formData.playerScores[index] != null ||
    formData.opponentScores[index] != null ||
    formData.playerTiebreaks[index] != null ||
    formData.opponentTiebreaks[index] != null
  );
}

/**
 * Storage keys for localStorage persistence
 */
export const STORAGE_KEYS = {
  FORM_DATA: "uploadFormData",
  /**
   * `kind:id` of the workspace that autosaved `FORM_DATA`. A workspace
   * pre-selects its own format answers (`workspaceFormatDefaults`), so a form
   * saved under one must not carry them into another — see
   * `loadFormDataFromStorage`.
   */
  FORM_DATA_WORKSPACE: "uploadFormDataWorkspace",
  /**
   * "scouting" when `FORM_DATA` was answered for a scouting subject, absent
   * otherwise. The subject itself is never stored, and the form cannot say:
   * without this, two strangers and their score restore under whoever is
   * chosen next — see `storedScoutingForm`.
   */
  FORM_DATA_SUBJECT: "uploadFormDataSubject",
  UPLOADED_FILE: "uploadedFile",
  SELECTED_PROVIDER: "selectedProvider",
  /**
   * Step 1's Format answer: "singles" once step 1 was continued past, and
   * "doubles" the moment Doubles is chosen (so a reload reopens step 1 still
   * refused). A stored source alone used to be enough to resume on the file
   * step, which skipped the Format question entirely: pick Doubles, reload,
   * and the wizard opened past the refusal with Singles assumed. Resume now
   * needs "singles" here too (`resumesPastSource`).
   */
  FORMAT_ANSWERED: "uploadFormatAnswered",
  /**
   * Set by the footer's "Save draft", read by `DashboardShell`. The shell
   * clears the three keys above the moment the path leaves the wizard, which
   * is right for a Cancel and wrong for a draft the person asked to keep. The
   * wizard removes this flag when it next mounts, so a later plain departure
   * clears storage exactly as before.
   */
  DRAFT_KEPT: "uploadDraftKept",
} as const;

/**
 * Clear all upload-related data from localStorage
 */
export function clearStorageData(): void {
  localStorage.removeItem(STORAGE_KEYS.FORM_DATA);
  localStorage.removeItem(STORAGE_KEYS.FORM_DATA_WORKSPACE);
  localStorage.removeItem(STORAGE_KEYS.FORM_DATA_SUBJECT);
  localStorage.removeItem(STORAGE_KEYS.UPLOADED_FILE);
  localStorage.removeItem(STORAGE_KEYS.SELECTED_PROVIDER);
  localStorage.removeItem(STORAGE_KEYS.FORMAT_ANSWERED);
  localStorage.removeItem(STORAGE_KEYS.DRAFT_KEPT);
}

/**
 * Seconds as hours to one decimal — "5.5", "71.8", "70.0".
 *
 * The footer meter's register: it prices a video against a monthly allowance,
 * and tenths of an hour is the resolution a person can act on. Always one
 * decimal for a remainder or a cost so the figures line up across steps; see
 * `formatHoursCap` for the allowance itself.
 */
export function formatHoursTenths(seconds: number): string {
  return (Math.max(0, seconds) / 3600).toFixed(1);
}

/**
 * A span of allowance, either side of the line — "10 sec", "2 min", "1.3 h".
 *
 * Minutes under an hour, because tenths of an hour cannot say a small number:
 * two minutes rounds to "0.0 h", and a refusal whose own figures read as
 * nothing is a refusal nobody believes. Seconds under a minute, for the same
 * reason one step down: rounded up to a minute, ten seconds left and sixty
 * seconds over both read "1 min". Never less than one second. `long` is the
 * spoken form for an `aria-label`.
 *
 * Used for BOTH figures in the over-allowance refusal — how far over the trim
 * is, and how much is left — because a sentence that says "5 min over the
 * 0.0 h left" contradicts itself in its own second clause.
 */
export function formatAllowanceSpan(seconds: number, long = false): string {
  const whole = Math.max(1, Math.ceil(seconds));
  if (whole < 60) {
    return long
      ? `${whole} ${whole === 1 ? "second" : "seconds"}`
      : `${whole} sec`;
  }
  if (seconds < 3600) {
    const minutes = Math.ceil(seconds / 60);
    return long
      ? `${minutes} ${minutes === 1 ? "minute" : "minutes"}`
      : `${minutes} min`;
  }
  return `${formatHoursTenths(seconds)} ${long ? "hours" : "h"}`;
}

/**
 * The allowance — "8.0", "75.0". One decimal like the remainder beside it,
 * so "69.9 of 75.0" reads as two figures of one kind.
 */
export function formatHoursCap(seconds: number): string {
  return (Math.max(0, seconds) / 3600).toFixed(1);
}

/**
 * Load form data from localStorage.
 *
 * A form saved under a different workspace — or before
 * the save was tagged — loses its Scoring and Lets answers, so the current
 * workspace's own defaults apply. Otherwise a college workspace's pre-selected
 * No-Ad would reach a personal upload as an answer nobody gave (guardrails
 * §3.1), and a personal visit's Replay would override the college Play on.
 */
export function loadFormDataFromStorage(workspaceKey: string): FormData | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.FORM_DATA);
    if (!stored) return null;
    // A copy saved before the video check stopped being stored still carries
    // it — see `VIDEO_CHECK_FIELDS`.
    const formData = withoutVideoCheck(JSON.parse(stored) as FormData);
    if (localStorage.getItem(STORAGE_KEYS.FORM_DATA_WORKSPACE) === workspaceKey)
      return formData as FormData;
    // Removed rather than set to undefined: the caller spreads this over the
    // defaults, and an own `undefined` key would still overwrite them.
    const {
      adScoring: _adScoring,
      playOnLets: _playOnLets,
      // The opponent's team goes too: the field only shows in a team
      // workspace, so one carried into a personal upload would be saved with
      // nothing on screen to show or clear it.
      opponentTeamProgram: _opponentTeamProgram,
      opponentTeamSchool: _opponentTeamSchool,
      opponentTeamSource: _opponentTeamSource,
      ...rest
    } = formData;
    return rest as FormData;
  } catch (e) {
    console.error("Error parsing form data:", e);
    return null;
  }
}

/**
 * Was the stored form answered for a scouting subject, and in this workspace?
 * A scouted pair belongs to the team that typed it, so a scouting form from
 * another workspace (`"elsewhere"`) restores nowhere, Scouting included.
 */
export function storedScoutingForm(
  workspaceKey: string,
): "none" | "here" | "elsewhere" {
  try {
    if (localStorage.getItem(STORAGE_KEYS.FORM_DATA_SUBJECT) !== "scouting")
      return "none";
    return localStorage.getItem(STORAGE_KEYS.FORM_DATA_WORKSPACE) ===
      workspaceKey
      ? "here"
      : "elsewhere";
  } catch {
    return "none";
  }
}

/** Persisted file metadata — the actual `File` can't survive localStorage. */
export type StoredUploadedFile = Pick<
  UploadedFile,
  "name" | "size" | "status" | "type"
>;

/**
 * Load uploaded file metadata from localStorage. Note: the underlying `File`
 * object is intentionally not restored — callers must prompt the user to
 * re-select the file when actually creating the match.
 */
export function loadUploadedFileFromStorage(): StoredUploadedFile | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.UPLOADED_FILE);
    return stored ? (JSON.parse(stored) as StoredUploadedFile) : null;
  } catch (e) {
    console.error("Error parsing file data:", e);
    return null;
  }
}

/**
 * Save form data to localStorage, tagged with the workspace it was answered
 * in (see `loadFormDataFromStorage`) and with whether it is a scouting form
 * (see `storedScoutingForm`). The video check is left out — see
 * `VIDEO_CHECK_FIELDS`.
 */
export function saveFormDataToStorage(
  formData: FormData,
  workspaceKey: string,
  scouting: boolean,
): void {
  // First: a write that fails part-way must leave a form tagged scouting that
  // is not, never the reverse.
  if (scouting)
    localStorage.setItem(STORAGE_KEYS.FORM_DATA_SUBJECT, "scouting");
  localStorage.setItem(
    STORAGE_KEYS.FORM_DATA,
    JSON.stringify(withoutVideoCheck(formData)),
  );
  localStorage.setItem(STORAGE_KEYS.FORM_DATA_WORKSPACE, workspaceKey);
  if (!scouting) localStorage.removeItem(STORAGE_KEYS.FORM_DATA_SUBJECT);
}
