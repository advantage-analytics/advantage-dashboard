import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-user-server";
import { normalizedPersonName } from "@/lib/data/person-name";
import type {
  DbPlayerMatchRow,
  PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import {
  readAnalyzedMatches,
  type PlayerSeason,
  type PlayerSeasonCourts,
} from "@/lib/data/player-season-server";
import { foldSeasonRows, foldSeasonTallies } from "@/lib/data/player-season";
import {
  seasonPointsCache,
  type SeasonPointsCaching,
} from "@/lib/data/season-points-cache";

/**
 * A scouted player's profile (`/dashboard/opponents/[playerId]`, plan step
 * F2): who they are, and their season folded from scouting film.
 *
 * ── The one way in ──────────────────────────────────────────────────────────
 * A scouted player is a `program_players` row under the player's OWN program,
 * which this viewer is not a member of, so no table read returns it. The row
 * is read through `scouted_player()` and nothing else: a SECURITY DEFINER
 * function that answers only a caller who can read at least one scouting
 * match seating the player (`20261125210000_scouted_player_read.sql`). No row
 * is "nobody you may see" — an unknown id, a player on the same program, a
 * stranger — and the page 404s on it. There is no service-role client in this
 * file and there must never be: the function is the boundary.
 *
 * ── Which matches, whose seat ───────────────────────────────────────────────
 * The active program's scouting matches that seat the player, read as the
 * viewer under RLS (`can_read_match`: owner, coach or staff of the program).
 * A scouting row has no roster seat (`player1_id` and `player2_id` are null
 * by constraint), so the seat is the registry id's column and nothing else:
 *
 *   `scouted_player1_id` = the player  → seat one  (`isPlayer1: true`)
 *   `opponent_player_id` = the player  → seat two  (`isPlayer1: false`)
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
  updated_at: string | null;
  program_id: string | null;
  school_name: string | null;
  school_abbrev: string | null;
  conference: string | null;
  crest_path: string | null;
  can_set_lineup: boolean | null;
}

export interface ScoutedPlayer {
  playerId: string;
  name: string;
  /** Just the given name, for a sentence about them. */
  firstName: string;
  /** Raw hand and backhand ("right", "two-handed"), or null. */
  hand: string | null;
  backhand: string | null;
  lineupSpot: number | null;
  /** When the registry row last changed — the date printed beside Lineup. */
  lineupAsOf: string | null;
  schoolName: string | null;
  schoolAbbrev: string | null;
  conference: string | null;
  /** `set_scouted_lineup`'s rule for this viewer (plan step F3). */
  canSetLineup: boolean;
}

/** A scouting match row: the profile's columns plus the two seat ids. */
export interface DbScoutedMatchRow extends DbPlayerMatchRow {
  scouting: boolean | null;
  scouted_player1_id: string | null;
}

/** One scouting match and the seat the scouted player sat in. */
export interface ScoutedMatchSide extends PlayerMatchSide {
  match: DbScoutedMatchRow;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `DbPlayerMatchRow`'s columns (`readPlayerMatchSides`) and the seat ids. */
const SCOUTED_MATCH_COLUMNS =
  "id, player1_id, player2_id, player1_name, player2_name, score, date, tournament_name, event_entry_id, round, result, match_type, court_type, verified, verified_at, errors_judged_at, duration, source_provider, created_by, opponent_player_id, player_hand, opponent_hand, scouting, scouted_player1_id";

/**
 * The seat a scouting match gives this player: `true` for seat one
 * (`scouted_player1_id`), `false` for seat two (`opponent_player_id`), `null`
 * when the match seats them in neither or is not scouting at all.
 */
export function scoutedSeat(
  match: Pick<
    DbScoutedMatchRow,
    "scouting" | "scouted_player1_id" | "opponent_player_id"
  >,
  playerId: string,
): boolean | null {
  if (match.scouting !== true) return null;
  if (match.scouted_player1_id === playerId) return true;
  if (match.opponent_player_id === playerId) return false;
  return null;
}

/**
 * The registry row, through `scouted_player()` — the only read of it there
 * is. `null` when the function returns no row. An id that is not a uuid never
 * reaches the database (it arrives from a URL), and reads the same way.
 * Thrown on a failed call: an error is not "no such player".
 */
export async function readScoutedPlayer(
  supabase: SupabaseClient,
  playerId: string,
): Promise<ScoutedPlayer | null> {
  if (!UUID.test(playerId)) return null;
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
    name,
    firstName: firstName || name,
    hand: row.hand,
    backhand: row.backhand,
    lineupSpot: row.lineup_spot,
    lineupAsOf: row.updated_at,
    schoolName: row.school_name,
    schoolAbbrev: row.school_abbrev,
    conference: row.conference,
    canSetLineup: row.can_set_lineup === true,
  };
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
  if (!UUID.test(playerId)) return [];
  const { data, error } = await supabase
    .from("matches")
    .select(SCOUTED_MATCH_COLUMNS)
    .eq("program_id", programId)
    .eq("scouting", true)
    .or(`scouted_player1_id.eq.${playerId},opponent_player_id.eq.${playerId}`)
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

/**
 * Distinct players across the net in those matches, told apart by the other
 * seat's registry id, else its normalised typed name. A seat naming nobody
 * counts nobody.
 */
export function scoutedOpponentCount(
  sides: readonly ScoutedMatchSide[],
): number {
  const keys = new Set<string>();
  for (const { match, isPlayer1 } of sides) {
    const id = isPlayer1 ? match.opponent_player_id : match.scouted_player1_id;
    const name = normalizedPersonName(
      isPlayer1 ? match.player2_name : match.player1_name,
    );
    if (id) keys.add(`id:${id}`);
    else if (name) keys.add(`name:${name}`);
  }
  return keys.size;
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
    perMatch: perMatch.map(
      ({
        matchId,
        points,
        isPlayer1,
        isDerived,
        errorSplitJudged,
        date,
        opponent,
        opponentHand,
        playerHand,
        won,
        score,
        courtType,
      }) => ({
        matchId,
        points,
        isPlayer1,
        isDerived,
        errorSplitJudged,
        date,
        opponent,
        opponentHand,
        playerHand,
        won,
        score,
        courtType,
      }),
    ),
  };
}

/* ── Request-time wrappers ───────────────────────────────────────────────── */

async function requestCaching(
  programId: string,
): Promise<SeasonPointsCaching | null> {
  const user = await getAuthUser();
  if (!user) return null;
  return {
    cache: seasonPointsCache,
    scope: { viewerId: user.id, programId },
  };
}

/** The registry row for the request; `null` is the page's 404. */
export const getScoutedPlayer = cache(async function getScoutedPlayer(
  playerId: string,
): Promise<ScoutedPlayer | null> {
  const supabase = await createClient();
  return readScoutedPlayer(supabase, playerId);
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
