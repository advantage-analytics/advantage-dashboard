import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/admin/validation";
import { findOpponent } from "@/lib/data/opponent-profile";
import { opponentFirstName } from "@/components/dashboard/opponents/opponent-drawer-shared";
import type { PlayerIdentitySchool } from "@/components/dashboard/team/player-identity";
import {
  profileResultsFrom,
  type PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import { profileFormBar, RECENT_WINDOW } from "@/lib/data/player-profile";
import {
  requestCaching,
  type PlayerSeason,
  type PlayerSeasonCourts,
} from "@/lib/data/player-season-server";
import {
  getScoutedPlayer,
  loadScoutedSeason,
  loadScoutedSeasonCourts,
  OPPONENT_FOLD_COLUMNS,
  readScoutedMatchSides,
  scoutedOpponentCount,
  type DbScoutedMatchRow,
  type ScoutedMatchSide,
  type ScoutedPlayer,
} from "@/lib/data/scouted-player-server";
import { loadTeamOpponentRows } from "@/lib/data/opponents-load";
import type { TeamOpponent } from "@/lib/data/team-opponents";
import { isScoutingMatch } from "@/lib/matches/match-type";
import { UNKNOWN_OPPONENT_NAME } from "@/lib/data/personal-opponents";
import type { FormBar } from "@/lib/data/form-bar";

/**
 * A team opponent's profile: who they are, and their season folded from every
 * match the program holds of them.
 *
 * ── Who, and which matches ──────────────────────────────────────────────────
 * The Opponents page's own row (`getOpponentRows`, `findOpponent`), so the
 * profile and the list cannot disagree about who somebody is or which matches
 * are theirs: `matchIds` are the meetings, `scoutingMatchIds` the film. Both
 * were read as the viewer under RLS, so a player on the team, who reads no
 * scouting film, gets the same page over the meetings alone, and a person
 * seen only on film is nobody to them: a 404.
 *
 * ── Whose seat ──────────────────────────────────────────────────────────────
 * Every figure is the OPPONENT's, from the seat they sat in (guardrails §4):
 *
 *   a meeting → seat two. The team's side of a team match is always player
 *               one; `groupTeamOpponents` attributes no other match.
 *   film      → the seat the grouping found them in (`scoutingSeats`).
 *
 * Nothing here guesses a seat from a name.
 *
 * ── The record ──────────────────────────────────────────────────────────────
 * Theirs, from the meetings alone (`profileResultsFrom` drops film by
 * `countsTowardRecord`): 2-3 where the Opponents table prints the team's 3-2.
 *
 * ── No service role ─────────────────────────────────────────────────────────
 * Every read is the viewer's. The roster profile's one service-role read, the
 * ball-paths file, is not made, so the Net game card says "Passed or lobbed".
 */

export interface OpponentProfile {
  /** The id in the address the page was opened on. */
  profileId: string;
  name: string;
  firstName: string;
  school: PlayerIdentitySchool | null;
  hand: string | null;
  backhand: string | null;
  /** Film alone: the team has never met them. */
  scoutingOnly: boolean;
  /** Their record against the team, and its form, from their side. */
  wins: number;
  losses: number;
  form: FormBar[];
  /** Every match of theirs the program holds and the viewer may read. */
  sides: ScoutedMatchSide[];
  /** Distinct people across the net in those matches, the team's own included. */
  opponentsCount: number;
  /** The Opponents row, or null for a recorded player no film names yet. */
  opponent: TeamOpponent | null;
  /** The team's `scouted_players` row, for staff; null for anyone else. */
  scouted: ScoutedPlayer | null;
}

/** The Opponents row's school, or null when nobody said. */
function rowSchool(opponent: TeamOpponent): PlayerIdentitySchool | null {
  if (opponent.program) {
    return {
      name: opponent.program.schoolName,
      abbrev: opponent.program.shortCode,
      conference: opponent.program.conference,
      crestUrl: opponent.program.crestUrl,
    };
  }
  return opponent.school
    ? {
        name: opponent.school,
        abbrev: null,
        conference: null,
        crestUrl: null,
      }
    : null;
}

/** The team's recorded player's school, or null. */
function scoutedSchool(
  scouted: ScoutedPlayer | null,
): PlayerIdentitySchool | null {
  return scouted?.schoolName
    ? {
        name: scouted.schoolName,
        abbrev: scouted.schoolAbbrev,
        conference: scouted.conference,
        crestUrl: scouted.crestUrl,
      }
    : null;
}

/**
 * The opponent's matches among the program's `rows`, each from the opponent's
 * own seat, in the order given (newest first).
 */
export function opponentSides(
  rows: readonly DbScoutedMatchRow[],
  opponent: Pick<
    TeamOpponent,
    "matchIds" | "scoutingMatchIds" | "scoutingSeats"
  >,
): ScoutedMatchSide[] {
  const meetings = new Set(opponent.matchIds);
  const film = new Set(opponent.scoutingMatchIds);
  return rows.flatMap((match): ScoutedMatchSide[] => {
    if (!meetings.has(match.id) && !film.has(match.id)) return [];
    const seat = opponent.scoutingSeats[match.id];
    // Fail closed: a row whose seat is not known is the wrong player's
    // statistics under this name, with nothing on screen to say so.
    if (isScoutingMatch(match) ? !seat : !meetings.has(match.id)) {
      throw new Error(`No seat for this opponent in match ${match.id}`);
    }
    return [{ match, isPlayer1: isScoutingMatch(match) && seat === 1 }];
  });
}

/** The record half of the header, from the opponent's side of the meetings. */
export function opponentRecord(sides: readonly PlayerMatchSide[]): {
  wins: number;
  losses: number;
  form: FormBar[];
} {
  const decided = profileResultsFrom(sides).filter((r) => r.won !== null);
  const wins = decided.filter((r) => r.won).length;
  return {
    wins,
    losses: decided.length - wins,
    // Newest first in, oldest first out: the strip reads left to right.
    form: decided.slice(0, RECENT_WINDOW).reverse().map(profileFormBar),
  };
}

/**
 * The program's opponents and their matches' rows for the request: what an
 * address is resolved with, what the profile folds, the header's walk, and the
 * Matches list's cut.
 */
export const getOpponentRows = cache(async function getOpponentRows(
  programId: string,
  viewerId: string,
) {
  return loadTeamOpponentRows<DbScoutedMatchRow>(
    await createClient(),
    programId,
    viewerId,
    OPPONENT_FOLD_COLUMNS,
  );
});

/**
 * The profile an address names in the active program, or null: the page's
 * 404, and the same answer for a stranger's id and for somebody the viewer
 * may not see.
 */
export const getOpponentProfile = cache(async function getOpponentProfile(
  programId: string,
  viewerId: string,
  profileId: string,
): Promise<OpponentProfile | null> {
  // An address that is a recorded player's id needs their row whoever it turns
  // out to be, so that read goes with the list's rather than after it.
  const addressed = UUID_RE.test(profileId)
    ? getScoutedPlayer(programId, profileId)
    : null;
  addressed?.catch(() => {});
  const { opponents, rows } = await getOpponentRows(programId, viewerId);
  const opponent = findOpponent(opponents, profileId);

  // The team's own row for them: the lineup and who may edit it. An address
  // that is a uuid may name a recorded player whose last film was deleted.
  const scoutedId = opponent ? opponent.scoutedPlayerId : null;
  const [scouted, sides] = await Promise.all([
    scoutedId && scoutedId !== profileId
      ? getScoutedPlayer(programId, scoutedId)
      : (addressed ?? null),
    opponent
      ? opponentSides(rows, opponent)
      : addressed
        ? readScoutedMatchSides(await createClient(), programId, profileId)
        : [],
  ]);
  if (!opponent && !scouted) return null;

  const meetings = new Set(opponent?.matchIds ?? []);
  const scoutingOnly = opponent?.scoutingOnly ?? true;
  // Who they are is the Opponents row's answer, so the page a row opens never
  // contradicts it. The recorded player answers only where there is no row.
  const name = opponent?.name ?? scouted?.name ?? UNKNOWN_OPPONENT_NAME;
  const plays = opponent ?? scouted;
  return {
    profileId,
    name,
    firstName: opponentFirstName(name),
    school: opponent ? rowSchool(opponent) : scoutedSchool(scouted),
    hand: plays?.hand ?? null,
    backhand: plays?.backhand ?? null,
    scoutingOnly,
    ...opponentRecord(sides),
    sides,
    opponentsCount:
      (opponent?.facedBy.length ?? 0) +
      scoutedOpponentCount(sides.filter((s) => !meetings.has(s.match.id))),
    opponent,
    scouted,
  };
});

/** What either season fold reads: the profile's sides, the client and the cache. */
async function seasonInputs(
  programId: string,
  viewerId: string,
  profileId: string,
) {
  const profile = await getOpponentProfile(programId, viewerId, profileId);
  if (!profile) return null;
  const [supabase, caching] = await Promise.all([
    createClient(),
    requestCaching(programId),
  ]);
  return { profile, supabase, caching };
}

/** The Statistics body's season. A request calls this or the courts, not both. */
export const getOpponentSeason = cache(async function getOpponentSeason(
  programId: string,
  viewerId: string,
  profileId: string,
): Promise<PlayerSeason | null> {
  const inputs = await seasonInputs(programId, viewerId, profileId);
  if (!inputs) return null;
  const { profile, supabase, caching } = inputs;
  return {
    ...(await loadScoutedSeason(supabase, profile.sides, caching)),
    opponentsCount: profile.opponentsCount,
  };
});

/** The Visualizations body's season. */
export const getOpponentSeasonCourts = cache(
  async function getOpponentSeasonCourts(
    programId: string,
    viewerId: string,
    profileId: string,
  ): Promise<PlayerSeasonCourts | null> {
    const inputs = await seasonInputs(programId, viewerId, profileId);
    if (!inputs) return null;
    return loadScoutedSeasonCourts(
      inputs.supabase,
      inputs.profile.sides,
      inputs.caching,
    );
  },
);
