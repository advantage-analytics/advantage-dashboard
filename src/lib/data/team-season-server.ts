import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { lazyAdminClient } from "@/lib/supabase/admin";
import { supabaseBallPathsBody } from "@/lib/services/splitstep/ball-paths-access";
import { matchOutcome } from "@/lib/data/match-utils";
import {
  PLAYER_MATCH_COLUMNS,
  type DbPlayerMatchRow,
  type PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import {
  loadPlayerSeason,
  loadPlayerSeasonCourts,
  requestCaching,
  seasonOpponentCount,
  type PlayerSeason,
  type PlayerSeasonCourts,
} from "@/lib/data/player-season-server";
import { canonicalRosterIds } from "@/lib/data/roster-ids";
import { getRosterRows } from "@/lib/data/roster-rows-server";
import { countsTowardRecord } from "@/lib/matches/match-type";
import {
  playersSee,
  teamShows,
  type PlayerInsightView,
} from "@/lib/workspace/players-see-insights";
import type { ProgramRole } from "@/lib/workspace/types";

/**
 * A PROGRAM's season, for the team Statistics page: the season loaders of the
 * team player profile (`player-season-server.ts`) over every match the team
 * played, with the program as the subject — "you" is the Team, "opp" is the
 * Opponents. This file only says WHICH matches and WHOSE seat; every other
 * read (job state, stats rows, points, lob files) and the whole fold are
 * `loadPlayerSeason` / `loadPlayerSeasonCourts`, unchanged — the split
 * `personal-season-server.ts` makes for a personal workspace.
 *
 * ── Which matches ───────────────────────────────────────────────────────────
 * One read on the viewer's own client: `program_id = <program>`, the team
 * Opponents page's predicate (`loadTeamOpponents`, `opponents-load.ts`).
 * Which of those rows the viewer may see is RLS's answer
 * (`visible_match_ids()`), never restated here, and no service-role client
 * reads `matches`.
 *
 * ── Whose seat ──────────────────────────────────────────────────────────────
 * Seat one, on every match — the rule `groupTeamOpponents`
 * (`team-opponents.ts`) attributes a team match by, and checked the way it
 * checks: `player1_id`, folded through `canonicalRosterIds` over the roster's
 * PLAYERS, must name somebody on this roster. A row whose seat one names
 * nobody on it is not guessed at; it is left out, as that page leaves it out
 * ("unattributed"). Each side is folded with `isPlayer1: true`
 * (guardrails §4): no point is flipped, and no seat is read from a name.
 *
 * ── What is left out, before anything is read ───────────────────────────────
 * The sides this file returns are already the counted ones, so a row dropped
 * here is never asked about — no job, stats, points or file read:
 *
 * - a practice session and a scouting film (`countsTowardRecord`);
 * - a TEAMMATE v TEAMMATE match — the other side is on this roster, by a
 *   roster id in seat two or in `opponent_player_id`
 *   (`PlayerMatchSide.opponentOnRoster`'s rule). Team vs Opponents has no
 *   meaning when both seats are the team's, and the Opponents page leaves
 *   the same rows out, whatever their match type;
 * - a doubles line (`match_type` "Doubles", what `writes-server.ts` stores
 *   for a doubles entry). Singles only: every reader below folds one player
 *   per seat. The live database held no such row on 2026-12-15 — and no
 *   `program_event_entries` at all — so this is a guard, read off the column
 *   the row already carries rather than through an entries read.
 *
 * ── The one service-role read ───────────────────────────────────────────────
 * As on the player profile: the ball-paths reader is handed to
 * `loadPlayerSeason`, which asks it only for matches in the sides it was
 * given — ids this viewer's RLS-scoped matches read returned.
 *
 * ── Cost ────────────────────────────────────────────────────────────────────
 * This is a whole program's points where the profile reads one player's.
 * They come through the season-points cache under the profile's own scope
 * (`requestCaching(programId)`), so a match a player profile already read
 * for this viewer is not read again, `SEASON_READ_CONCURRENCY` at a time.
 * The summary awaits none of it.
 *
 * ── Failing closed ──────────────────────────────────────────────────────────
 * A failed matches read or roster read throws: an empty season looks exactly
 * like a team that has recorded nothing, and with an empty roster every
 * match would read as unattributed.
 */

/** The two id columns and the role of a `program_roster_full` row. */
interface DbTeamRosterRow {
  player_id: string | null;
  user_id: string | null;
  role: string;
}

/** A stored `match_type` of Doubles (any case, any padding). */
function isDoublesMatch(matchType: string | null): boolean {
  return matchType?.trim().toLowerCase() === "doubles";
}

/** What the team's surfaces start from: the counted sides and the squad's size. */
export interface TeamMatchSides {
  /**
   * The team's counted matches, newest first, undated last — each from seat
   * one. Practice, scouting, teammate v teammate, doubles and unattributed
   * rows are already gone (see "What is left out").
   */
  sides: PlayerMatchSide[];
  /**
   * `program_roster_full` rows carrying the player role — the count the
   * Roster page and Team Home print (`playerCount`, `team-home-server.ts`).
   */
  rosterPlayers: number;
}

/**
 * The program's matches as the season loaders read them, through `supabase`
 * (RLS as the viewer), and the roster that says which seats are the team's.
 *
 * Takes the client so a spec can hand in a fake and watch what is asked;
 * `getTeamMatchSides` is the request-time wrapper.
 */
export async function readTeamMatchSides(
  supabase: SupabaseClient,
  programId: string,
  /** The roster read, when the request already has one (`getRosterRows`). */
  rosterRead?: PromiseLike<{
    data: unknown;
    error: { message: string } | null;
  }>,
): Promise<TeamMatchSides> {
  const [
    { data: rosterRows, error: rosterError },
    { data: matchRows, error: matchesError },
  ] = await Promise.all([
    rosterRead ??
      supabase.rpc("program_roster_full", { p_program_id: programId }),
    supabase
      .from("matches")
      .select(PLAYER_MATCH_COLUMNS)
      .eq("program_id", programId)
      // NULLs last, or an undated row would head the list.
      .order("date", { ascending: false, nullsFirst: false }),
  ]);
  if (rosterError) {
    throw new Error(`Could not read the roster: ${rosterError.message}`);
  }
  // A failed read is not "no matches".
  if (matchesError) {
    throw new Error("Could not read the team's matches", {
      cause: matchesError,
    });
  }

  // Players only, as the Opponents page builds its roster
  // (`rosterPlayerOptions`): a staff seat plays no match.
  const players = ((rosterRows ?? []) as DbTeamRosterRow[]).filter(
    (row) => row.role === "player",
  );
  const canonical = canonicalRosterIds(players);
  const onRoster = (id: string | null) => id !== null && canonical.has(id);

  const sides = ((matchRows ?? []) as unknown as DbPlayerMatchRow[]).flatMap(
    (match): PlayerMatchSide[] => {
      if (!countsTowardRecord(match)) return [];
      if (isDoublesMatch(match.match_type)) return [];
      // A teammate is never an opponent.
      if (onRoster(match.opponent_player_id) || onRoster(match.player2_id)) {
        return [];
      }
      // Seat one names nobody on this roster: not ours to attribute.
      if (!onRoster(match.player1_id)) return [];
      return [{ match, isPlayer1: true, opponentOnRoster: false }];
    },
  );

  return { sides, rosterPlayers: players.length };
}

/** The counts a team page prints before (or without) the season. */
export interface TeamSeasonSummary {
  /** Counted matches the team won, from its seat (`matchOutcome`). */
  wins: number;
  /** Counted matches it lost. A match no score decides is in neither. */
  losses: number;
  /** The team's counted matches (`TeamMatchSides.sides`). */
  matchesPlayed: number;
  /** Players on the roster; staff are not counted. */
  rosterPlayers: number;
  /**
   * Distinct opponents across the counted matches, by the key the team
   * Opponents page groups on (`personalOpponentKey` from seat one, through
   * `seasonOpponentCount` — the same number `PlayerSeason.opponentsCount`
   * carries). A match naming no opponent counts nobody.
   */
  opponentsCount: number;
}

/** `read` (`readTeamMatchSides`) as its counts. Reads nothing. */
export function teamSeasonSummary(read: TeamMatchSides): TeamSeasonSummary {
  let wins = 0;
  let losses = 0;
  for (const { match, isPlayer1 } of read.sides) {
    const won = matchOutcome(match.score, isPlayer1);
    if (won === true) wins += 1;
    else if (won === false) losses += 1;
  }
  return {
    wins,
    losses,
    matchesPlayed: read.sides.length,
    rosterPlayers: read.rosterPlayers,
    opponentsCount: seasonOpponentCount(read.sides),
  };
}

/**
 * `readTeamMatchSides` for the request, on the cookie client — `cache()`d so
 * the summary and whichever season loader the page calls share one matches
 * read, and the roster RPC is the request's own (`getRosterRows`).
 */
/**
 * `sides` without the matches whose `view` staff keep from players, for a
 * viewer who IS a player; everyone else gets `sides` back and nothing is
 * read. "Players see Statistics and Visualizations" (the team's default,
 * `programs.players_see_insights`) and a match's own override
 * (`match_player_settings`) decide a match report's views; a season page
 * built from the same matches must not show a player what those reports
 * withhold. The Record in the rail is not narrowed: who won is on the
 * Matches list for every member.
 *
 * Fails closed: a setting that cannot be read hides the match.
 */
export async function sidesPlayersMaySee(
  supabase: SupabaseClient,
  programId: string,
  role: ProgramRole | null | undefined,
  view: PlayerInsightView,
  sides: readonly PlayerMatchSide[],
): Promise<PlayerMatchSide[]> {
  if (role !== "player" || sides.length === 0) return [...sides];
  const column =
    view === "statistics"
      ? "players_see_statistics"
      : "players_see_visualizations";
  const [program, settings] = await Promise.all([
    supabase
      .from("programs")
      .select("players_see_insights")
      .eq("id", programId)
      .maybeSingle<{ players_see_insights: boolean | null }>(),
    supabase
      .from("match_player_settings")
      .select(`match_id, ${column}`)
      .in(
        "match_id",
        sides.map((side) => side.match.id),
      )
      .returns<Record<string, unknown>[]>(),
  ]);
  if (program.error || settings.error) return [];
  const team = teamShows(program.data?.players_see_insights);
  const override = new Map(
    (settings.data ?? []).map((row) => [
      row.match_id as string,
      (row[column] as boolean | null) ?? null,
    ]),
  );
  return sides.filter(({ match }) =>
    playersSee(team, override.get(match.id) ?? null),
  );
}

const getTeamMatchSides = cache(async function getTeamMatchSides(
  programId: string,
): Promise<TeamMatchSides> {
  const supabase = await createClient();
  return readTeamMatchSides(supabase, programId, getRosterRows(programId));
});

/**
 * The team's counts, from the sides alone: it awaits the matches and roster
 * reads and nothing of the season, so a header can print before the points
 * arrive.
 */
export const getTeamSeasonSummary = cache(async function getTeamSeasonSummary(
  programId: string,
): Promise<TeamSeasonSummary> {
  return teamSeasonSummary(await getTeamMatchSides(programId));
});

/**
 * The team's season, for the request. The RLS-scoped matches read comes
 * first; only then, with the sides it returned, is the service-role file
 * reader handed in.
 */
export const getTeamSeason = cache(async function getTeamSeason(
  programId: string,
  /** The viewer's role: a player's season leaves out what staff withhold. */
  role: ProgramRole | null,
): Promise<PlayerSeason> {
  const [{ sides: every }, supabase, caching] = await Promise.all([
    getTeamMatchSides(programId),
    createClient(),
    requestCaching(programId),
  ]);
  const sides = await sidesPlayersMaySee(
    supabase,
    programId,
    role,
    "statistics",
    every,
  );
  return loadPlayerSeason(
    supabase,
    sides,
    { loadBallPathsBody: supabaseBallPathsBody(lazyAdminClient()) },
    caching,
  );
});

/**
 * The courts' season, for a request that renders the Visualizations tab
 * alone: no lob file, nothing folded. A request calls this or
 * `getTeamSeason`, not both (`getPlayerSeasonCourts`).
 */
export const getTeamSeasonCourts = cache(async function getTeamSeasonCourts(
  programId: string,
  /** The viewer's role: a player's courts leave out what staff withhold. */
  role: ProgramRole | null,
): Promise<PlayerSeasonCourts> {
  const [{ sides: every }, supabase, caching] = await Promise.all([
    getTeamMatchSides(programId),
    createClient(),
    requestCaching(programId),
  ]);
  const sides = await sidesPlayersMaySee(
    supabase,
    programId,
    role,
    "visualizations",
    every,
  );
  return loadPlayerSeasonCourts(supabase, sides, caching);
});
