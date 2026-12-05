/**
 * Re-uploading the video of a scouting match that already exists.
 *
 * An ordinary "add a video to this match" opens the wizard on an
 * `EventPreset`, which means "a match our player played". A scouting match
 * seats nobody of ours, so it opens the SCOUTING wizard instead (subject
 * `{ kind: "scouting" }`, both seats typed) with the stored answers filled in
 * and the match's own id carried beside them. Save then updates that row.
 *
 * The video check (`VIDEO_CHECK_FIELDS`) is never part of the seed. All four
 * answers describe the file being picked now, and a stored court end read as
 * an answer about the new recording would attribute every statistic to the
 * wrong player (`docs/ui-revamp-guardrails.md` §4).
 *
 * No JSX, no client and no Supabase, so the two upload pages' loader, the
 * hook and `tests/upload-scouting-refill.spec.ts` share one definition.
 */

import { matchDay } from "@/lib/data/match-day";
import { normalizedPersonName } from "@/lib/data/person-name";

import { legacyCourtType } from "./court-options";
import { opponentTeamColumns } from "./opponent-team";
import { isStoppedResult, presetTiebreaks } from "./score-state";
import { playerTeamColumns, type ScoutingSeatIds } from "./scouting-seats";
import type {
  EventPreset,
  FormData,
  MatchData,
  OpponentTeamProgram,
} from "./types";

/** An existing scouting match, as the wizard refills it. */
export interface ScoutingRefill {
  /** The row Save updates. Seat one stays `player1`, seat two `player2`. */
  matchId: string;
  /** The stored answers, over the workspace's defaults. */
  form: Partial<FormData>;
}

/** The columns a refill is seeded from. */
export interface ScoutingRefillRow {
  id: string;
  player1_name: string | null;
  player2_name: string | null;
  player1_school: string | null;
  opponent_school: string | null;
  player_hand: string | null;
  player_backhand: string | null;
  opponent_hand: string | null;
  opponent_backhand: string | null;
  tournament_name: string | null;
  round: string | null;
  date: string | null;
  court_type: string | null;
  match_type: string | null;
  result: string | null;
  stop_reason: string | null;
  format: {
    best_of?: number | null;
    ad_scoring?: boolean | null;
    play_on_lets?: boolean | null;
  } | null;
  score: EventPreset["score"];
}

const handOf = (value: string | null): FormData["playerHand"] =>
  value === "right" || value === "left" ? value : undefined;
const backhandOf = (value: string | null): FormData["playerBackhand"] =>
  value === "one-handed" || value === "two-handed" ? value : undefined;

/** How a stored match that stopped was answered on the score step. */
function stoppedAnswers(row: ScoutingRefillRow): Partial<FormData> {
  if (!row.result || !isStoppedResult(row.result)) return {};
  return {
    result: row.result,
    ...(row.stop_reason === "clinched" ||
    row.stop_reason === "time_weather" ||
    row.stop_reason === "retired"
      ? { stopReason: row.stop_reason }
      : {}),
    // `score.winner` is the side that did NOT retire.
    ...(row.result === "Retired" && row.score?.winner
      ? {
          retiredSide:
            row.score.winner === "player1"
              ? ("opponent" as const)
              : ("player" as const),
        }
      : {}),
  };
}

/** The stored match as the wizard's answers. */
export function scoutingRefillFrom(
  row: ScoutingRefillRow,
  schools: {
    playerOne: OpponentTeamProgram | null;
    playerTwo: OpponentTeamProgram | null;
  },
): ScoutingRefill {
  const bestOf = row.format?.best_of;
  const form: Partial<FormData> = {
    playerName: row.player1_name ?? "",
    playerHand: handOf(row.player_hand),
    playerBackhand: backhandOf(row.player_backhand),
    opponentName: row.player2_name ?? "",
    opponentHand: handOf(row.opponent_hand),
    opponentBackhand: backhandOf(row.opponent_backhand),
    ...(schools.playerOne
      ? { playerTeamProgram: schools.playerOne, playerTeamSource: "picked" }
      : row.player1_school
        ? { playerTeamSchool: row.player1_school, playerTeamSource: "typed" }
        : {}),
    ...(schools.playerTwo
      ? { opponentTeamProgram: schools.playerTwo, opponentTeamSource: "picked" }
      : row.opponent_school
        ? {
            opponentTeamSchool: row.opponent_school,
            opponentTeamSource: "typed",
          }
        : {}),
    eventName: row.tournament_name ?? "",
    round: row.round ?? "",
    date: matchDay(row.date) ?? "",
    // Only the day is real; the time beside it means nothing.
    time: "",
    // As a preset marks it: the new file's own clock must not move the day.
    dateSource: "event",
    ...(row.court_type ? { courtType: legacyCourtType(row.court_type) } : {}),
    ...(row.match_type ? { matchType: row.match_type } : {}),
    ...(bestOf === 1 || bestOf === 3 || bestOf === 5
      ? { bestOf: String(bestOf) }
      : {}),
    // An answer nobody gave is left to the workspace's own default, never
    // read as `false` (guardrails §3.1).
    ...(typeof row.format?.ad_scoring === "boolean"
      ? { adScoring: row.format.ad_scoring }
      : {}),
    ...(typeof row.format?.play_on_lets === "boolean"
      ? { playOnLets: row.format.play_on_lets }
      : {}),
    ...(row.score
      ? {
          playerScores: row.score.player1,
          opponentScores: row.score.player2,
          numberOfSets: row.score.player1.length,
          ...presetTiebreaks(row.score),
        }
      : {}),
    ...stoppedAnswers(row),
  };
  return { matchId: row.id, form };
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  normalizedPersonName(a ?? "") === normalizedPersonName(b ?? "");

/** Is this seat still the person at the school the refill opened with? */
function seatUnchanged(
  seat: "one" | "two",
  before: Partial<FormData>,
  now: FormData,
): boolean {
  if (seat === "one") {
    const was = playerTeamColumns(before);
    const is = playerTeamColumns(now);
    return (
      sameText(before.playerName, now.playerName) &&
      was.player1_program_id === is.player1_program_id &&
      sameText(was.player1_school, is.player1_school)
    );
  }
  const was = opponentTeamColumns(before);
  const is = opponentTeamColumns(now);
  return (
    sameText(before.opponentName, now.opponentName) &&
    was.opponent_program_id === is.opponent_program_id &&
    sameText(was.opponent_school, is.opponent_school)
  );
}

/**
 * What a refill writes on the match it was opened on: every answer the
 * details step shows, and nothing that says which match it is.
 *
 * An allowlist. `id`, `created_by`, `program_id`, `event_entry_id`,
 * `scouting`, the two login seats, `opponent_player_id`, `private` and the
 * source columns are settled when a match is created and are not in it: the
 * database refuses an update that changes `scouting` or `program_id`.
 *
 * Both schools are written even when empty. They were on screen, filled from
 * this row, so an empty one was cleared. (A preset's update leaves an empty
 * team alone, because a preset never showed it the stored one.)
 *
 * A seat whose record failed keeps its stored id while it is still the same
 * name at the same school, and gives it up otherwise.
 */
export function scoutingRefillUpdate(input: {
  refill: ScoutingRefill;
  form: FormData;
  /** This pass's row, as an insert would have written it. */
  row: MatchData & {
    fixed_camera?: boolean | null;
    initial_top_player_is_player1?: boolean | null;
  };
  seats: ScoutingSeatIds;
  /** The score answered this time stopped before it was decided. */
  stopped: boolean;
}) {
  const { refill, form, row, seats, stopped } = input;
  const seatId = (id: string | null, seat: "one" | "two") =>
    id !== null || !seatUnchanged(seat, refill.form, form);
  return {
    score: row.score,
    player1_name: row.player1_name,
    player2_name: row.player2_name,
    ...(seatId(seats.scoutedPlayer1Id, "one")
      ? { scouted_player1_id: seats.scoutedPlayer1Id }
      : {}),
    ...(seatId(seats.scoutedPlayer2Id, "two")
      ? { scouted_player2_id: seats.scoutedPlayer2Id }
      : {}),
    ...playerTeamColumns(form),
    ...opponentTeamColumns(form),
    player_hand: row.player_hand,
    player_backhand: row.player_backhand,
    opponent_hand: row.opponent_hand,
    opponent_backhand: row.opponent_backhand,
    tournament_name: row.tournament_name,
    round: row.round,
    date: row.date,
    match_type: row.match_type,
    court_type: row.court_type,
    format: row.format,
    // `result` and `stop_reason` travel together, as on every other write. A
    // match that stopped and no longer does must not keep the old label; one
    // that never stopped keeps the caption it has.
    ...(stopped
      ? { result: row.result, stop_reason: row.stop_reason }
      : refill.form.result
        ? { result: row.result || "Final Score", stop_reason: row.stop_reason }
        : {}),
    // About the new file.
    duration: row.duration,
    fixed_camera: row.fixed_camera ?? null,
    initial_top_player_is_player1: row.initial_top_player_is_player1 ?? null,
  };
}
