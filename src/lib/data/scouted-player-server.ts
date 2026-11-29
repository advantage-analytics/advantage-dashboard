import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/admin/validation";
import {
  groupFilmSeats,
  type FilmSeatIdentity,
} from "@/lib/data/team-opponents";
import { isScoutingMatch } from "@/lib/matches/match-type";
import type {
  DbPlayerMatchRow,
  PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import {
  readAnalyzedMatches,
  requestCaching,
  toCourtsMatches,
  type PlayerSeason,
  type PlayerSeasonCourts,
} from "@/lib/data/player-season-server";
import { foldSeasonRows, foldSeasonTallies } from "@/lib/data/player-season";
import type { SeasonPointsCaching } from "@/lib/data/season-points-cache";

/**
 * A scouted player's profile (`/dashboard/opponents/[playerId]`, plan step
 * F2): who they are, and their season folded from scouting film.
 *
 * ── The one way in ──────────────────────────────────────────────────────────
 * A scouted player is a `scouted_players` row owned by the team that scouted
 * them (`20261129090000_scouted_players.sql`): one row per scouting team per
 * player, read by that team's owner, coach and staff and by nobody else —
 * not its players, not another team scouting the same person, not the
 * player's own school. The row is read through `scouted_player()`, which
 * applies that rule and adds the school's directory fields. No row is
 * "nobody you may see" — an unknown id, a player on the same program, a
 * stranger — and the page 404s on it. There is no service-role client in this
 * file and there must never be: the function is the boundary.
 *
 * ── Which matches, whose seat ───────────────────────────────────────────────
 * The active program's scouting matches that seat the player, read as the
 * viewer under RLS (`can_read_match`: owner, coach or staff of the program).
 * A scouting row has no roster seat (`player1_id` and `player2_id` are null
 * by constraint), so the seat is the scouted id's column and nothing else:
 *
 *   `scouted_player1_id` = the player  → seat one  (`isPlayer1: true`)
 *   `scouted_player2_id` = the player  → seat two  (`isPlayer1: false`)
 *
 * `scoutedSeat()` is that rule, and every figure on the page is read from the
 * seat it returns (guardrails §4): a player in seat two gets seat two's
 * statistics row and seat two's side of every point. Nothing here guesses a
 * seat from a name.
 *
 * ── The season ──────────────────────────────────────────────────────────────
 * The roster profile's own read and fold (`readAnalyzedMatches`,
 * `foldSeasonRows`, `foldSeasonTallies`) over those sides. `countedSides()`
 * is deliberately not on this path: it is the test for "counts as ours", and
 * scouting never does. No ball-paths file is read — that download is the
 * roster profile's one service-role read — so every match's lob keys are
 * unknown and the Net game card says "Passed or lobbed".
 */

/** `scouted_player()`'s one row, as the function returns it. */
export interface DbScoutedPlayerRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  hand: string | null;
  backhand: string | null;
  lineup_spot: number | null;
  /** When `lineup_spot` last changed; null when it was never set. */
  lineup_as_of: string | null;
  updated_at: string | null;
  /** The scouting team that owns the row — not the player's school. */
  program_id: string | null;
  /** The player's school when the directory holds it. */
  school_program_id: string | null;
  /** The directory school's name, or the school as typed. */
  school_name: string | null;
  school_abbrev: string | null;
  conference: string | null;
  crest_path: string | null;
  can_set_lineup: boolean | null;
}

export interface ScoutedPlayer {
  playerId: string;
  /**
   * The scouting team that owns the row, never the player's school. Null only
   * when the function sent none, which `scoutedPlayerIn()` reads as nobody's.
   */
  programId: string | null;
  name: string;
  /** Just the given name, for a sentence about them. */
  firstName: string;
  /** Raw hand and backhand ("right", "two-handed"), or null. */
  hand: string | null;
  backhand: string | null;
  lineupSpot: number | null;
  /** The date the Lineup last changed — printed beside it. Null when never set. */
  lineupAsOf: string | null;
  schoolName: string | null;
  schoolAbbrev: string | null;
  conference: string | null;
  /** Public URL of the school's crest; null when it has none. */
  crestUrl: string | null;
  /** `set_scouted_lineup`'s rule for this viewer (plan step F3). */
  canSetLineup: boolean;
}

/** A scouting match row: the profile's columns plus the two seat ids. */
export interface DbScoutedMatchRow extends DbPlayerMatchRow {
  scouting: boolean | null;
  scouted_player1_id: string | null;
  scouted_player2_id: string | null;
  /** The scouting team, whose own players are never counted as scouted. */
  program_id?: string | null;
  /** Where each seat plays: a directory program, else a school as typed. */
  player1_program_id?: string | null;
  player1_school?: string | null;
  opponent_program_id?: string | null;
  opponent_school?: string | null;
  player1_program?: DbSeatProgram | DbSeatProgram[] | null;
  opponent_program?: DbSeatProgram | DbSeatProgram[] | null;
}

/** A seat's program, as embedded. */
interface DbSeatProgram {
  id: string;
  school_name: string;
}

/** One scouting match and the seat the scouted player sat in. */
export interface ScoutedMatchSide extends PlayerMatchSide {
  match: DbScoutedMatchRow;
}

/** `DbPlayerMatchRow`'s columns (`readPlayerMatchSides`), the seat ids and the seats' schools. */
const SCOUTED_MATCH_COLUMNS =
  "id, player1_id, player2_id, player1_name, player2_name, score, date, tournament_name, event_entry_id, round, result, match_type, court_type, verified, verified_at, errors_judged_at, duration, source_provider, created_by, opponent_player_id, player_hand, opponent_hand, scouting, scouted_player1_id, scouted_player2_id, program_id, player1_program_id, player1_school, opponent_program_id, opponent_school, player1_program:programs!matches_player1_program_id_fkey(id, school_name), opponent_program:programs!matches_opponent_program_id_fkey(id, school_name)";

/** The public crest bucket — `CRESTS_BUCKET` in `programs-server.ts`, as `opponents-load.ts` restates it. */
const CRESTS_BUCKET = "program-crests";

/**
 * The seat a scouting match gives this player: `true` for seat one
 * (`scouted_player1_id`), `false` for seat two (`scouted_player2_id`), `null`
 * when the match seats them in neither or is not scouting at all.
 */
export function scoutedSeat(
  match: Pick<
    DbScoutedMatchRow,
    "scouting" | "scouted_player1_id" | "scouted_player2_id"
  >,
  playerId: string,
): boolean | null {
  if (!isScoutingMatch(match)) return null;
  if (match.scouted_player1_id === playerId) return true;
  if (match.scouted_player2_id === playerId) return false;
  return null;
}

/**
 * The team's row, through `scouted_player()` — the one read of it this page
 * makes. `null` when the function returns no row. An id that is not a uuid never
 * reaches the database (it arrives from a URL), and reads the same way.
 * Thrown on a failed call: an error is not "no such player".
 */
export async function readScoutedPlayer(
  supabase: SupabaseClient,
  playerId: string,
): Promise<ScoutedPlayer | null> {
  if (!UUID_RE.test(playerId)) return null;
  const { data, error } = await supabase.rpc("scouted_player", {
    p_player_id: playerId,
  });
  if (error) {
    throw new Error(`Could not read the scouted player: ${error.message}`);
  }
  const row = ((data ?? []) as DbScoutedPlayerRow[])[0];
  if (!row) return null;
  const firstName = row.first_name?.trim() ?? "";
  const lastName = row.last_name?.trim() ?? "";
  const name = [firstName, lastName].filter(Boolean).join(" ") || "Unnamed";
  return {
    playerId: row.id,
    programId: row.program_id,
    name,
    firstName: firstName || name,
    hand: row.hand,
    backhand: row.backhand,
    lineupSpot: row.lineup_spot,
    // The lineup's own date, not the row's: recording a hand must not make an
    // old lineup read as fresh.
    lineupAsOf: row.lineup_as_of,
    schoolName: row.school_name,
    schoolAbbrev: row.school_abbrev,
    conference: row.conference,
    // The bucket is public and the URL a function of the key, built on the
    // client in hand as `loadTeamOpponents` does.
    crestUrl: row.crest_path
      ? supabase.storage.from(CRESTS_BUCKET).getPublicUrl(row.crest_path).data
          .publicUrl
      : null,
    canSetLineup: row.can_set_lineup === true,
  };
}

/**
 * The player, when the team that owns the row is `programId`; otherwise null.
 *
 * `scouted_player()` answers staff of the OWNING program, whichever workspace
 * the viewer has open. Someone on staff at two teams would otherwise open team
 * A's player while team B is active: A's identity over B's (empty) film, and
 * an Edit lineup that writes to A. Null is the page's 404, the same answer a
 * stranger gets, and a row that names no owner is nobody's.
 */
export function scoutedPlayerIn(
  player: ScoutedPlayer | null,
  programId: string,
): ScoutedPlayer | null {
  if (!player || !player.programId) return null;
  return player.programId === programId ? player : null;
}

/**
 * The program's scouting matches that seat this player, newest first, each
 * with the seat `scoutedSeat()` reads. RLS decides which rows come back; the
 * seat is re-derived per row here rather than trusted from the filter.
 */
export async function readScoutedMatchSides(
  supabase: SupabaseClient,
  programId: string,
  playerId: string,
): Promise<ScoutedMatchSide[]> {
  if (!UUID_RE.test(playerId)) return [];
  const { data, error } = await supabase
    .from("matches")
    .select(SCOUTED_MATCH_COLUMNS)
    .eq("program_id", programId)
    .eq("scouting", true)
    .or(`scouted_player1_id.eq.${playerId},scouted_player2_id.eq.${playerId}`)
    .order("date", { ascending: false, nullsFirst: false });
  if (error) {
    throw new Error(
      `Could not read this player's scouting matches: ${error.message}`,
    );
  }
  return ((data ?? []) as unknown as DbScoutedMatchRow[]).flatMap(
    (match): ScoutedMatchSide[] => {
      const isPlayer1 = scoutedSeat(match, playerId);
      return isPlayer1 === null ? [] : [{ match, isPlayer1 }];
    },
  );
}

/** Who the other seat of a side is, or null when it is one of our own. */
function acrossTheNet({
  match,
  isPlayer1,
}: ScoutedMatchSide): FilmSeatIdentity | null {
  const programId = isPlayer1
    ? match.opponent_program_id
    : match.player1_program_id;
  if (programId && programId === match.program_id) return null;
  const embed = isPlayer1 ? match.opponent_program : match.player1_program;
  const program = (Array.isArray(embed) ? embed[0] : embed) ?? null;
  return {
    playerId: isPlayer1 ? match.scouted_player2_id : match.scouted_player1_id,
    name: isPlayer1 ? match.player2_name : match.player1_name,
    // RLS may keep the program's name back; its id still tells schools apart.
    program: programId
      ? { id: programId, schoolName: program?.school_name ?? "" }
      : null,
    school: (isPlayer1 ? match.opponent_school : match.player1_school) ?? null,
  };
}

/**
 * Distinct players across the net in those matches, told apart as the
 * Opponents page tells them (`groupFilmSeats`): the other seat's
 * `scouted_players` id, else its normalised name at its school. A seat naming
 * nobody counts nobody, and neither does one of our own players.
 */
export function scoutedOpponentCount(
  sides: readonly ScoutedMatchSide[],
): number {
  return groupFilmSeats(sides.flatMap((side) => acrossTheNet(side) ?? [])).size;
}

/**
 * The Statistics tab's season over `sides`, each match folded from the seat
 * it carries. `opponentsCount` is the scouting count, not
 * `seasonOpponentCount`, which leaves seat-two matches out.
 */
export async function loadScoutedSeason(
  supabase: SupabaseClient,
  sides: readonly ScoutedMatchSide[],
  caching: SeasonPointsCaching | null = null,
): Promise<PlayerSeason> {
  const perMatch = await readAnalyzedMatches(supabase, sides, null, caching);
  return {
    analyzed: perMatch.length,
    verified: perMatch.filter((m) => m.verified).length,
    matchesPlayed: sides.length,
    opponentsCount: scoutedOpponentCount(sides),
    groups: foldSeasonRows(perMatch),
    tallies: foldSeasonTallies(perMatch),
    perMatch,
  };
}

/** The Visualizations tab's season over `sides`: the points, nothing folded. */
export async function loadScoutedSeasonCourts(
  supabase: SupabaseClient,
  sides: readonly ScoutedMatchSide[],
  caching: SeasonPointsCaching | null = null,
): Promise<PlayerSeasonCourts> {
  const perMatch = await readAnalyzedMatches(supabase, sides, null, caching);
  return {
    analyzed: perMatch.length,
    verified: perMatch.filter((m) => m.verified).length,
    matchesPlayed: sides.length,
    perMatch: toCourtsMatches(perMatch),
  };
}

/* ── Request-time wrappers ───────────────────────────────────────────────── */

/**
 * The registry row for the request, for the active program alone
 * (`scoutedPlayerIn`); `null` is the page's 404.
 */
export const getScoutedPlayer = cache(async function getScoutedPlayer(
  programId: string,
  playerId: string,
): Promise<ScoutedPlayer | null> {
  const supabase = await createClient();
  return scoutedPlayerIn(
    await readScoutedPlayer(supabase, playerId),
    programId,
  );
});

/** The request's scouting sides, shared by the rail and both season loaders. */
export const getScoutedMatchSides = cache(async function getScoutedMatchSides(
  programId: string,
  playerId: string,
): Promise<ScoutedMatchSide[]> {
  const supabase = await createClient();
  return readScoutedMatchSides(supabase, programId, playerId);
});

/** The Statistics body's season. A request calls this or the courts, not both. */
export const getScoutedSeason = cache(async function getScoutedSeason(
  programId: string,
  playerId: string,
): Promise<PlayerSeason> {
  const [sides, supabase, caching] = await Promise.all([
    getScoutedMatchSides(programId, playerId),
    createClient(),
    requestCaching(programId),
  ]);
  return loadScoutedSeason(supabase, sides, caching);
});

/** The Visualizations body's season. */
export const getScoutedSeasonCourts = cache(
  async function getScoutedSeasonCourts(
    programId: string,
    playerId: string,
  ): Promise<PlayerSeasonCourts> {
    const [sides, supabase, caching] = await Promise.all([
      getScoutedMatchSides(programId, playerId),
      createClient(),
      requestCaching(programId),
    ]);
    return loadScoutedSeasonCourts(supabase, sides, caching);
  },
);
