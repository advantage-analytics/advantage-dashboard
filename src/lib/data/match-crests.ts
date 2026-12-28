/**
 * Which team crest belongs to which seat of a match.
 *
 * A team match's own program is player one and `opponent_program_id` names the
 * team of player two — the rule `team-opponents.ts` states, checked live again
 * on 2026-10-31 (39/39 team matches hold a roster player in seat one). Crests
 * are handed out by seat and read through `useMatchSides()`, so whichever way
 * up the page draws the match, each crest stays beside its own player.
 *
 * A scouting match is the exception to "its own program is player one". The
 * program that uploaded it has no player in it, so seat one's crest comes from
 * `player1_program_id` (the scouted player's school, when the directory holds
 * it) and never from `program_id`: the uploader's crest beside a scouted
 * player's name would claim them for the wrong team. Seat two is still
 * `opponent_program_id`.
 *
 * A personal match has neither embed, and a program hidden from the reader by
 * RLS reads as no embed: that seat has no crest and keeps its initials.
 */

import { isScoutingMatch } from "@/lib/matches/match-type";

/** A to-one embed of `programs`, or the array an untyped client may hand back. */
type CrestEmbed =
  { crest_path: string | null } | { crest_path: string | null }[];

export interface MatchCrestEmbeds {
  program?: CrestEmbed | null;
  opponent_program?: CrestEmbed | null;
  /** `player1_program_id`'s program: seat one's school on a scouting match. */
  player1_program?: CrestEmbed | null;
  /** `matches.scouting`. Decides which embed is seat one's. */
  scouting?: boolean | null;
}

function crestPath(embed: CrestEmbed | null | undefined): string | null {
  return (Array.isArray(embed) ? embed[0] : embed)?.crest_path ?? null;
}

/** Each seat's crest URL, or null for a seat with none to draw. */
export function seatCrestUrls(
  row: MatchCrestEmbeds,
  publicUrl: (path: string) => string,
): { player1: string | null; player2: string | null } {
  const team = crestPath(
    isScoutingMatch(row) ? row.player1_program : row.program,
  );
  const opponent = crestPath(row.opponent_program);
  return {
    player1: team ? publicUrl(team) : null,
    player2: opponent ? publicUrl(opponent) : null,
  };
}

/** One seat's school as the upload wizard holds it, ready for `ProgramCrest`. */
export interface SeatSchool {
  /** The school's name — what the letters come from when there is no image. */
  name: string;
  crestUrl: string | null;
  shortCode: string | null;
}

/** A directory program as the wizard's team fields carry it. */
interface FormProgram {
  schoolName: string;
  crestUrl: string | null;
  shortCode: string | null;
}

/** A program, else typed school text, else nothing — one seat's answer. */
function formSeatSchool(
  program: FormProgram | null | undefined,
  school: string | null | undefined,
): SeatSchool | null {
  if (program?.schoolName.trim()) {
    return {
      name: program.schoolName,
      crestUrl: program.crestUrl,
      shortCode: program.shortCode,
    };
  }
  const typed = school?.trim();
  return typed ? { name: typed, crestUrl: null, shortCode: null } : null;
}

/**
 * Each seat's school on the upload wizard's form, by the same seat rule as
 * `seatCrestUrls` before the row exists: seat one is the recording program
 * (`teamProgram`, null in a personal workspace), except on a scouting match,
 * where it is seat one's own school (`playerTeam*`); seat two is always the
 * "their team" field (`opponentTeam*`), or the recording program again when
 * the opponent is a teammate from its roster. A typed school with no directory row
 * is a seat with a school and no image — `ProgramCrest` draws its letters.
 *
 * Purely a read: it never decides which row is which player, only what is
 * drawn beside the row each seat already is.
 */
export function wizardSeatSchools(input: {
  scouting: boolean;
  teamProgram: { name: string; crestUrl: string | null } | null;
  playerTeamProgram?: FormProgram | null;
  playerTeamSchool?: string;
  opponentTeamProgram?: FormProgram | null;
  opponentTeamSchool?: string;
  /** Seat two was picked from the recording program's own roster. */
  opponentIsTeammate?: boolean;
}): { player1: SeatSchool | null; player2: SeatSchool | null } {
  const team = input.teamProgram;
  const recording: SeatSchool | null = team?.name.trim()
    ? { name: team.name, crestUrl: team.crestUrl, shortCode: null }
    : null;
  const player1 = input.scouting
    ? formSeatSchool(input.playerTeamProgram, input.playerTeamSchool)
    : recording;
  return {
    player1,
    player2:
      input.opponentIsTeammate && !input.scouting
        ? recording
        : formSeatSchool(input.opponentTeamProgram, input.opponentTeamSchool),
  };
}
