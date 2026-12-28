import type { DisplayMatch } from "@/lib/data/matches-list-types";
import { normalizedPersonName } from "@/lib/data/person-name";

/**
 * The team Matches list's `?rosterPlayer=<player_id>` cut: every match that
 * names one roster player in EITHER seat — exactly the set the player
 * profile's "N matches" counts (`readPlayerMatchSides`), so the rail's link
 * lands on its own number (less any unscored match, which the list hides).
 *
 * It is also the list's All players pill (`player-picker.tsx`). It compares
 * the roster profile each seat's stored id resolves to (`withRosterProfiles`,
 * via `canonicalRosterIds`), so both of a claimed player's ids count, and a
 * name typed two ways cannot split it.
 *
 * Pure, and only meaningful on the team list: outside a team no seat carries
 * a `profileId`, so the cut keeps nothing — never everything.
 */
export const ROSTER_PLAYER_PARAM = "rosterPlayer";

type Seats = {
  player1: Pick<DisplayMatch["player1"], "name" | "profileId" | "photoUrl">;
  player2: Pick<DisplayMatch["player2"], "name" | "profileId" | "photoUrl">;
};

/** Whether either seat of `match` resolves to the roster player `playerId`. */
export function playedByRosterPlayer(match: Seats, playerId: string): boolean {
  return (
    match.player1.profileId === playerId || match.player2.profileId === playerId
  );
}

/** One of the program's own players, as the All players pill offers them. */
export interface RosterPlayerChoice {
  id: string;
  name: string;
  photoUrl?: string | null;
}

/**
 * The program's players these matches seat, by name. Each keeps the name their
 * newest match shows, so one spelled two ways over a season is one choice.
 * Scouting film seats nobody of ours: its players resolve to no profile.
 */
export function rosterPlayerChoices(
  matches: readonly Seats[],
): RosterPlayerChoice[] {
  const byId = new Map<string, RosterPlayerChoice>();
  for (const match of matches) {
    for (const { profileId, name, photoUrl } of [match.player1, match.player2])
      if (profileId && !byId.has(profileId))
        byId.set(profileId, { id: profileId, name, photoUrl });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** How many of `matches` each roster player is in. Two teammates across the
 *  net both count it. */
export function rosterPlayerCounts(
  matches: readonly Seats[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { player1, player2 } of matches) {
    const ids = new Set([player1.profileId, player2.profileId]);
    for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/**
 * The player an old `?player=<name>` link means: the Filters panel's Roster
 * section wrote those until the pill replaced it. Null when nobody fits.
 */
export function rosterPlayerNamed(
  matches: readonly Seats[],
  name: string,
): string | null {
  const wanted = normalizedPersonName(name);
  for (const { player1, player2 } of matches)
    for (const seat of [player1, player2])
      if (seat.profileId && normalizedPersonName(seat.name) === wanted)
        return seat.profileId;
  return null;
}
