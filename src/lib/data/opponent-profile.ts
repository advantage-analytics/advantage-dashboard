import type { TeamOpponent } from "@/lib/data/team-opponents";

/**
 * Which opponent a profile is about, and where it lives
 * (`/dashboard/opponents/[playerId]`).
 *
 * An opponent, a team's or a player's own, has no row of their own: they are a
 * group of matches (`groupTeamOpponents`, `groupPersonalOpponents`), told apart by a key that holds a typed name
 * ("name:jake sterling") whenever no match carries an id. The URL carries a
 * short hash of that key instead, so a person's name is not in an address, an
 * analytics path or a log, and nothing in it needs escaping.
 *
 * Somebody seen only on scouting film and recorded by the team keeps the
 * address they already had, their `scouted_players` id, so links saved from
 * before every opponent had a profile still open it.
 *
 * Pure: the table builds hrefs with it in the browser, and the page resolves
 * them with it on the server.
 */

/** The route's base, and the list it comes back to. */
export const OPPONENTS_PATH = "/dashboard/opponents";

/** The Matches list's cut to one opponent's matches (`?versus=<profile id>`). */
export const OPPONENT_MATCHES_PARAM = "versus";

/**
 * A 53-bit hash (cyrb53), in base 36. Deterministic across browser and
 * server, and far wider than any program's opponents list; not a secret.
 */
function hashKey(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** What names an opponent; the scouting half is a team opponent's alone. */
type Identity = Pick<TeamOpponent, "key"> &
  Partial<Pick<TeamOpponent, "scoutingOnly" | "scoutedPlayerId">>;

/**
 * The id in an opponent's address. A player the team has met is addressed by
 * their match group whatever film there is of them too, so a coach's link
 * opens for a player on the team, who reads no film and no film id.
 */
export function opponentProfileId(opponent: Identity): string {
  return opponent.scoutingOnly && opponent.scoutedPlayerId
    ? opponent.scoutedPlayerId
    : `o-${hashKey(opponent.key)}`;
}

/** Where an opponent's profile is. */
export function opponentProfileHref(opponent: Identity): string {
  return `${OPPONENTS_PATH}/${opponentProfileId(opponent)}`;
}

/** The Matches list, cut to exactly the matches the profile is about. */
export function opponentProfileMatchesHref(profileId: string): string {
  return `/dashboard/matches?${OPPONENT_MATCHES_PARAM}=${encodeURIComponent(profileId)}`;
}

/**
 * The opponent an address names, or null. `scoutedPlayerId` is matched for
 * everyone who has one, so a link saved while somebody was only on film still
 * opens them after the team has played them.
 */
export function findOpponent<T extends Identity>(
  opponents: readonly T[],
  address: string,
): T | null {
  // Every id here is lower case; an address somebody typed may not be.
  const profileId = address.toLowerCase();
  return (
    opponents.find((o) => opponentProfileId(o) === profileId) ??
    opponents.find((o) => o.scoutedPlayerId === profileId) ??
    null
  );
}

/** One opponent's matches, as the Matches list cuts to them. */
export interface OpponentMatchesCut {
  profileId: string;
  /** Who, for the applied strip. */
  name: string;
  /** Meetings and film alike: what the profile's "Matches" counts. */
  matchIds: string[];
}

/** The cut an address's id names, or null for nobody on the list. */
export function opponentMatchesCut(
  opponents: readonly (Identity &
    Pick<TeamOpponent, "name" | "matchIds" | "scoutingMatchIds">)[],
  profileId: string,
): OpponentMatchesCut | null {
  const opponent = findOpponent(opponents, profileId);
  return opponent
    ? {
        profileId,
        name: opponent.name,
        matchIds: [...opponent.matchIds, ...opponent.scoutingMatchIds],
      }
    : null;
}
