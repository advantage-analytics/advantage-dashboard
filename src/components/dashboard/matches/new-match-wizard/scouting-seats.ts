/**
 * The two seats of a scouting match, as pure rules: what seat one's school
 * saves as, and how each typed player gets an identity on save.
 *
 * A scouting match (`matches.scouting`) is film of two players who are both
 * somebody else's. Neither is "you" or a roster player, so `player1_id` and
 * `player2_id` stay NULL (`matches_scouting_shape`) and each seat is a typed
 * name plus, optionally, a school:
 *
 *   seat one  `player1_name` · `scouted_player1_id` · `player1_program_id` / `player1_school`
 *   seat two  `player2_name` · `scouted_player2_id` · `opponent_program_id` / `opponent_school`
 *
 * Seat two's school is the existing "their team" field
 * (`opponentTeamColumns`, `opponent-team.ts`); seat one's is its mirror here.
 * Both ids are rows of `scouted_players`, which the scouting team owns
 * (`20261129090000_scouted_players.sql`); `opponent_player_id` is a played
 * match's column and stays null on a scouting row.
 *
 * No JSX, no client and no Supabase: the write is handed in
 * (`RecordScoutedPlayer`), so `tests/upload-scouting-subject.spec.ts`
 * drives every branch without a database.
 */

import { normalizedPersonName } from "@/lib/data/person-name";

import type { ScoutingSeatNames } from "./court-end-question";
import {
  EMPTY_OPPONENT_TEAM,
  opponentTeamColumns,
  type OpponentTeamFields,
} from "./opponent-team";
import type { FormData } from "./types";

/** The form keys seat one's school lives in. */
export type PlayerTeamFields = Pick<
  FormData,
  "playerTeamProgram" | "playerTeamSchool" | "playerTeamSource"
>;

/** Seat one's school with nothing in it. */
export const EMPTY_PLAYER_TEAM = {
  playerTeamProgram: undefined,
  playerTeamSchool: undefined,
  playerTeamSource: undefined,
} as const satisfies PlayerTeamFields;

/** The two `matches` columns seat one's school saves as. */
export interface PlayerTeamColumns {
  player1_program_id: string | null;
  player1_school: string | null;
}

/**
 * What a scouting row records about seat one's school — the same either/or
 * `opponentTeamColumns()` writes for seat two. A directory program wins over
 * a typed school and nulls it: the text is the same answer said less
 * precisely. Neither given is null/null, never an empty string.
 */
export function playerTeamColumns(
  form: Pick<PlayerTeamFields, "playerTeamProgram" | "playerTeamSchool">,
): PlayerTeamColumns {
  const programId = form.playerTeamProgram?.id || null;
  if (programId) return { player1_program_id: programId, player1_school: null };
  const school = form.playerTeamSchool?.trim() || null;
  return { player1_program_id: null, player1_school: school };
}

/** The two names a parsed export carries, as the hook holds them. */
export interface ImportedSeatNames {
  /** The export's player 1 — every statistic in the file is from this side. */
  playerName: string;
  opponentName: string;
}

/**
 * The two seats of a scouting IMPORT: the export's own, in the export's order.
 *
 * A SwingVision export writes every point, shot and statistic from its
 * player 1's side, and a scouting match has no selected athlete to check that
 * against — so seat one IS the export's player 1 and seat two its opponent.
 * A name already typed is replaced, never kept: a typed seat one over another
 * person's numbers is the silent swap `docs/ui-revamp-guardrails.md` §4
 * describes. Only a name the export leaves blank keeps what was typed.
 */
export function scoutingImportSeatNames(
  typed: ScoutingSeatNames,
  imported: ImportedSeatNames,
): ScoutingSeatNames {
  return {
    playerOne: imported.playerName.trim() || typed.playerOne,
    playerTwo: imported.opponentName.trim() || typed.playerTwo,
  };
}

/** Everything the form holds about one seat besides its name. */
type SeatOneAnswers = PlayerTeamFields &
  Pick<FormData, "playerHand" | "playerBackhand" | "playerStyleSource">;
type SeatTwoAnswers = OpponentTeamFields &
  Pick<
    FormData,
    | "opponentHand"
    | "opponentBackhand"
    | "opponentStyleSource"
    | "opponentSource"
    | "opponentPlayerId"
  >;

const sameName = (a: string, b: string) =>
  normalizedPersonName(a) === normalizedPersonName(b);

/**
 * The form keys a scouting import's seats are written to, over whatever they
 * hold.
 *
 * A seat's school, hand and backhand were answered for the person named
 * there. When the export puts a DIFFERENT name in a seat — another person by
 * `normalizedPersonName`, the same compare the refusal below uses — those
 * answers go with the old name, exactly as `chooseMatchSubject` drops them
 * when the subject changes: "B" must never be saved with A's school and
 * style because A was typed first and a second file named B. Seat two's
 * remembered identity (an id or a "teammate" mark from before Scouting was
 * chosen) goes the same way, as it does when the field is typed in
 * (`ScoutingPlayers`).
 *
 * A seat whose name only changes case or spacing, or that the export leaves
 * blank, keeps everything: its keys are not in the result at all.
 */
export function scoutingImportSeatFields(
  prev: Pick<FormData, "playerName" | "opponentName">,
  imported: ImportedSeatNames,
): Pick<FormData, "playerName" | "opponentName"> &
  Partial<SeatOneAnswers & SeatTwoAnswers> {
  const seats = scoutingImportSeatNames(
    { playerOne: prev.playerName, playerTwo: prev.opponentName },
    imported,
  );
  return {
    playerName: seats.playerOne,
    opponentName: seats.playerTwo,
    ...(sameName(prev.playerName, seats.playerOne)
      ? {}
      : {
          ...EMPTY_PLAYER_TEAM,
          playerHand: undefined,
          playerBackhand: undefined,
          playerStyleSource: undefined,
        }),
    ...(sameName(prev.opponentName, seats.playerTwo)
      ? {}
      : {
          ...EMPTY_OPPONENT_TEAM,
          opponentHand: undefined,
          opponentBackhand: undefined,
          opponentStyleSource: undefined,
          opponentSource: undefined,
          opponentPlayerId: undefined,
        }),
  };
}

/**
 * Why a scouting import cannot be saved under the names typed now — or null.
 *
 * The export's names are pre-filled (`scoutingImportSeatNames`) and the two
 * fields stay editable, so this is what holds them: a seat the export names
 * must still read as that name, compared the way every identity check here
 * compares (`normalizedPersonName` — case and spacing are noise, anything
 * else is another person). A seat the export leaves blank is not held, and
 * the sentence names only the seats that are: it never prints a blank name.
 */
export function scoutingImportSeatsRefusal(
  typed: ScoutingSeatNames,
  imported: ImportedSeatNames,
): string | null {
  const one = imported.playerName.trim();
  const two = imported.opponentName.trim();
  const oneOff = one !== "" && !sameName(typed.playerOne, one);
  const twoOff = two !== "" && !sameName(typed.playerTwo, two);
  if (!oneOff && !twoOff) return null;
  if (one && two)
    return `Player 1 must be ${one} and player 2 ${two}: this export's stats follow them in that order.`;
  return one
    ? `Player 1 must be ${one}: this export's stats follow its player 1.`
    : `Player 2 must be ${two}: this export names them as the opponent.`;
}

/**
 * The write, as the save hands it in: `record_scouted_player` for one name
 * at one school, answering the team's own `scouted_players` row id — or null
 * when the function refused or the call failed. It must not throw for a
 * refusal; `resolveScoutingSeats()` survives one that does anyway.
 */
export type RecordScoutedPlayer = (player: {
  /** The seat's school when the directory holds it; either/or with `school`. */
  schoolProgramId: string | null;
  /** The seat's school as typed, when the directory does not hold it. */
  school: string | null;
  /** Everything before the last word; null for a single-token name. */
  firstName: string | null;
  lastName: string;
  hand: "right" | "left" | null;
  backhand: "one-handed" | "two-handed" | null;
}) => Promise<string | null>;

/** The `scouted_players` ids a scouting row carries. Null is a name-only seat. */
export interface ScoutingSeatIds {
  /** Seat one → `matches.scouted_player1_id`. */
  scoutedPlayer1Id: string | null;
  /** Seat two → `matches.scouted_player2_id`. */
  scoutedPlayer2Id: string | null;
}

/** One seat as the form holds it, with its school already as it will save. */
interface ScoutingSeat {
  name: string;
  schoolProgramId: string | null;
  school: string | null;
  hand: "right" | "left" | undefined;
  backhand: "one-handed" | "two-handed" | undefined;
}

/**
 * One seat's identity: a single `record_scouted_player` call for a seat that
 * names somebody.
 *
 * The row is the scouting team's own, so the seat needs no directory school:
 * a typed school, or none, is recorded too, and so is a single-token name
 * ("Kim" is the last name, with no first). The function converges within the
 * team on school plus name, so the same player on a second film is the same
 * row. It no longer matters whether the player's school runs its own roster:
 * nothing is written there.
 *
 * Name-only (null), with no call made, when:
 * - the seat names nobody;
 * - the school is the recording program itself. Our own players are roster
 *   rows, never scouted ones, and the function refuses it too.
 *
 * Name-only, after the call, when the function refuses or fails. The match is
 * the record; an identity is an enrichment and never a precondition, so
 * nothing here throws.
 */
async function seatIdentity(
  seat: ScoutingSeat,
  recordingProgramId: string,
  record: RecordScoutedPlayer,
): Promise<string | null> {
  if (seat.schoolProgramId === recordingProgramId) return null;
  const parts = seat.name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  try {
    return (
      (await record({
        schoolProgramId: seat.schoolProgramId,
        school: seat.schoolProgramId ? null : seat.school,
        firstName: parts.slice(0, -1).join(" ") || null,
        lastName: parts[parts.length - 1],
        hand: seat.hand ?? null,
        backhand: seat.backhand ?? null,
      })) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Both seats' `scouted_players` ids for a scouting save — exactly one
 * `record_scouted_player` call per named seat.
 *
 * Seat one first, then seat two, never at once: one after the other is the
 * order the rows are created in, and a failure in one must not cost the other.
 *
 * Each seat's school is read through the same function that writes it to the
 * match (`playerTeamColumns`, `opponentTeamColumns`), so the scouted row and
 * the film agree about where the player plays. Its hand and backhand go with
 * it; the function keeps a style the team already recorded.
 *
 * Only the typed names, the two schools and the two styles are read. An id
 * the form remembers from the opponent menu (`opponentPlayerId`, or a teammate
 * pick) is deliberately not: scouting's seats are typed, a teammate is one of
 * ours and cannot be scouted, and that id is a `program_players` row, which a
 * scouting seat never points at.
 */
export async function resolveScoutingSeats(input: {
  form: Pick<
    FormData,
    | "playerName"
    | "opponentName"
    | "playerTeamProgram"
    | "playerTeamSchool"
    | "opponentTeamProgram"
    | "opponentTeamSchool"
    | "opponentTeamSource"
    | "playerHand"
    | "playerBackhand"
    | "opponentHand"
    | "opponentBackhand"
  >;
  /** The program recording the film — the active team workspace. */
  programId: string;
  record: RecordScoutedPlayer;
}): Promise<ScoutingSeatIds> {
  const { form, programId, record } = input;
  const one = playerTeamColumns(form);
  const two = opponentTeamColumns(form);
  const scoutedPlayer1Id = await seatIdentity(
    {
      name: form.playerName,
      schoolProgramId: one.player1_program_id,
      school: one.player1_school,
      hand: form.playerHand,
      backhand: form.playerBackhand,
    },
    programId,
    record,
  );
  const scoutedPlayer2Id = await seatIdentity(
    {
      name: form.opponentName,
      schoolProgramId: two.opponent_program_id,
      school: two.opponent_school,
      hand: form.opponentHand,
      backhand: form.opponentBackhand,
    },
    programId,
    record,
  );
  return { scoutedPlayer1Id, scoutedPlayer2Id };
}

/**
 * The two seat names as they stood when the court-end answer was given, in a
 * form two spellings of one name compare equal in. `""` is a seat that had no
 * name yet — the question then called it "Player 1" or "Player 2".
 */
export type CourtEndAnsweredFor = readonly [string, string];

/** What to remember beside a scouting court-end answer. */
export function courtEndAnsweredFor(
  names: ScoutingSeatNames,
): CourtEndAnsweredFor {
  return [
    normalizedPersonName(names.playerOne),
    normalizedPersonName(names.playerTwo),
  ];
}

/**
 * Does a scouting court-end answer still describe the seats it was given for?
 *
 * The answer was read as "Jake is at the top of the frame". If either of those
 * seats is later retyped or the two are swapped, the stored boolean silently
 * points at a different person — seat one is whoever is typed there now. So a
 * seat that was NAMED when the answer was given must still hold that name.
 *
 * A seat that was unnamed then is free to be typed: that is the ordinary
 * first pass, where the question is answered about "Player 1" a step before
 * the names exist. Only spelling that survives trimming, case and spacing
 * counts as the same name.
 */
export function courtEndAnswerOutdated(
  answeredFor: CourtEndAnsweredFor | null,
  names: ScoutingSeatNames,
): boolean {
  if (!answeredFor) return false;
  const now = courtEndAnsweredFor(names);
  return answeredFor.some((shown, seat) => shown !== "" && shown !== now[seat]);
}

/**
 * The snapshot to keep when the details step is left — Continue, or Back to
 * the trim step.
 *
 * `courtEndAnswerOutdated` cannot guard a seat that had no name when the
 * question was answered, and the ordinary first pass answers it about
 * "Player 1" and "Player 2" a step before either is typed. Leaving the
 * details step with both seats named is the moment those two become people:
 * the answer in hand is re-bound to the names as they stand, so any rename or
 * swap after it clears the answer through the same rule.
 *
 * Unchanged when there is no answer to bind, or a seat is still unnamed —
 * that seat stays free to be typed.
 */
export function courtEndAnsweredForOnLeave(
  answeredFor: CourtEndAnsweredFor | null,
  names: ScoutingSeatNames,
  answered: boolean,
): CourtEndAnsweredFor | null {
  if (!answered) return answeredFor;
  const now = courtEndAnsweredFor(names);
  return now[0] !== "" && now[1] !== "" ? now : answeredFor;
}
