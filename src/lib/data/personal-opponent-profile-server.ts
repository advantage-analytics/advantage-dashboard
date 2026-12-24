import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { opponentFirstName } from "@/lib/data/opponent-name";
import { findOpponent } from "@/lib/data/opponent-profile";
import type { OpponentMatchesCut } from "@/lib/data/opponent-profile";
import {
  opponentRecord,
  type OpponentProfile,
} from "@/lib/data/opponent-profile-server";
import {
  currentSeason,
  groupPersonalOpponents,
  personalOpponentKey,
  type PersonalOpponent,
  type PersonalOpponentMatchInput,
} from "@/lib/data/personal-opponents";
import {
  readPersonalMatchSides,
  type PersonalMatchSide,
} from "@/lib/data/personal-season-server";
import { getMyPlayerIdsOrThrow } from "@/lib/data/player-identity-server";
import {
  countedSides,
  type PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import {
  requestPersonalCaching,
  type PlayerSeason,
  type PlayerSeasonCourts,
} from "@/lib/data/player-season-server";
import {
  loadScoutedSeasonCourts,
  loadSidesSeason,
} from "@/lib/data/scouted-player-server";

/**
 * An opponent's profile in a PERSONAL workspace: the team opponent profile
 * (`opponent-profile-server.ts`) over the viewer's own matches.
 *
 * ── Who, and which matches ──────────────────────────────────────────────────
 * The personal Opponents page's own grouping (`groupPersonalOpponents`) over
 * the same matches (`created_by = me AND program_id IS NULL`, the viewer in a
 * seat, practice and scouting left out), so the profile and the list cannot
 * disagree about who somebody is or which matches are theirs.
 *
 * ── Whose seat ──────────────────────────────────────────────────────────────
 * Every figure is the OPPONENT's (guardrails §4), so each side is the seat
 * ACROSS from the one `viewerSide()` gave the viewer. Unlike a team meeting,
 * that is not always seat two. A match whose viewer seat is unknown never
 * gets here (`readPersonalMatchSides` drops it); no seat is read from a name.
 *
 * ── The record ──────────────────────────────────────────────────────────────
 * Theirs: 2-3 where the Opponents table prints the viewer's 3-2.
 *
 * ── No service role ─────────────────────────────────────────────────────────
 * Every read is the viewer's, as on the team profile.
 */
export interface PersonalOpponentProfile extends Omit<
  OpponentProfile,
  "sides" | "opponent" | "scouted"
> {
  sides: PlayerMatchSide[];
  /** A personal opponent has no team to edit and no recorded lineup. */
  opponent: null;
  scouted: null;
}

export interface PersonalOpponentRows {
  opponents: PersonalOpponent[];
  /** Each opponent's matches from THEIR seat, by `PersonalOpponent.key`, newest first. */
  sidesByKey: ReadonlyMap<string, PlayerMatchSide[]>;
}

/**
 * The viewer's sides grouped by who was across the net. Pure: the seat flip is
 * the one thing here that could put the wrong player's figures under a name.
 */
export function personalOpponentRows(
  own: readonly PersonalMatchSide[],
  now: Date = new Date(),
): PersonalOpponentRows {
  const sidesByKey = new Map<string, PlayerMatchSide[]>();
  const inputs = countedSides(own).map(
    ({ match, isPlayer1 }): PersonalOpponentMatchInput => {
      const input: PersonalOpponentMatchInput = {
        id: match.id,
        date: match.date,
        isUserPlayer1: isPlayer1,
        player1_name: match.player1_name,
        player2_name: match.player2_name,
        opponent_player_id: match.opponent_player_id,
        opponent_hand: match.opponent_hand,
        opponent_backhand: match.opponent_backhand,
        tournament_name: match.tournament_name,
        score: match.score,
        // The profile folds the points; the table's averages are not read.
        values: null,
      };
      const key = personalOpponentKey(input);
      if (key !== null) {
        const theirs = { match, isPlayer1: !isPlayer1 };
        const group = sidesByKey.get(key);
        if (group) group.push(theirs);
        else sidesByKey.set(key, [theirs]);
      }
      return input;
    },
  );
  return {
    opponents: groupPersonalOpponents(inputs, currentSeason(now)),
    sidesByKey,
  };
}

/** The profile an address names among those opponents, or null. */
export function personalOpponentProfileFrom(
  { opponents, sidesByKey }: PersonalOpponentRows,
  profileId: string,
): PersonalOpponentProfile | null {
  const opponent = findOpponent(opponents, profileId);
  if (!opponent) return null;
  const sides = sidesByKey.get(opponent.key) ?? [];
  return {
    profileId,
    name: opponent.name,
    firstName: opponentFirstName(opponent.name),
    school: null,
    hand: opponent.hand,
    backhand: opponent.backhand,
    scoutingOnly: false,
    ...opponentRecord(sides),
    sides,
    // Every match here is against the viewer.
    opponentsCount: 1,
    opponent: null,
    scouted: null,
  };
}

/** The Matches list's cut to one opponent (`?versus=`), or null. */
export function personalOpponentMatchesCut(
  rows: PersonalOpponentRows,
  profileId: string,
): OpponentMatchesCut | null {
  const profile = personalOpponentProfileFrom(rows, profileId);
  return (
    profile && {
      profileId,
      name: profile.name,
      matchIds: profile.sides.map((side) => side.match.id),
    }
  );
}

/** Reads the rows on the client it is handed, so a spec can pass a fake. */
export async function loadPersonalOpponentRows(
  supabase: SupabaseClient,
  viewerId: string,
  myPlayerIds: readonly string[],
): Promise<PersonalOpponentRows> {
  return personalOpponentRows(
    await readPersonalMatchSides(supabase, viewerId, myPlayerIds),
  );
}

/* ── Request-time wrappers ───────────────────────────────────────────────── */

/** The viewer's opponents for the request: the address, the walk, the cut. */
export const getPersonalOpponentRows = cache(
  async function getPersonalOpponentRows(
    viewerId: string,
  ): Promise<PersonalOpponentRows> {
    const [supabase, myPlayerIds] = await Promise.all([
      createClient(),
      getMyPlayerIdsOrThrow(),
    ]);
    return loadPersonalOpponentRows(supabase, viewerId, myPlayerIds);
  },
);

/** The profile an address names, or null: the page's 404. */
export const getPersonalOpponentProfile = cache(
  async function getPersonalOpponentProfile(
    viewerId: string,
    profileId: string,
  ): Promise<PersonalOpponentProfile | null> {
    return personalOpponentProfileFrom(
      await getPersonalOpponentRows(viewerId),
      profileId,
    );
  },
);

async function seasonInputs(viewerId: string, profileId: string) {
  const profile = await getPersonalOpponentProfile(viewerId, profileId);
  if (!profile) return null;
  const [supabase, caching] = await Promise.all([
    createClient(),
    requestPersonalCaching(),
  ]);
  return { profile, supabase, caching };
}

/** The Statistics body's season. A request calls this or the courts, not both. */
export const getPersonalOpponentSeason = cache(
  async function getPersonalOpponentSeason(
    viewerId: string,
    profileId: string,
  ): Promise<PlayerSeason | null> {
    const inputs = await seasonInputs(viewerId, profileId);
    if (!inputs) return null;
    const { profile, supabase, caching } = inputs;
    return {
      ...(await loadSidesSeason(supabase, profile.sides, caching)),
      opponentsCount: profile.opponentsCount,
    };
  },
);

/** The Visualizations body's season. */
export const getPersonalOpponentSeasonCourts = cache(
  async function getPersonalOpponentSeasonCourts(
    viewerId: string,
    profileId: string,
  ): Promise<PlayerSeasonCourts | null> {
    const inputs = await seasonInputs(viewerId, profileId);
    if (!inputs) return null;
    return loadScoutedSeasonCourts(
      inputs.supabase,
      inputs.profile.sides,
      inputs.caching,
    );
  },
);
