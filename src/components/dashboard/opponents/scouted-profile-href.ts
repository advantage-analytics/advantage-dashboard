import type { TeamOpponent } from "@/lib/data/team-opponents";

/**
 * Where an opponent's scouting profile is, or null when they have none: only
 * a player this team holds film of and recorded (`scoutedPlayerId`) has one.
 */
export function scoutedProfileHref(
  opponent: Pick<TeamOpponent, "scoutedPlayerId">,
): string | null {
  return opponent.scoutedPlayerId
    ? `/dashboard/opponents/${opponent.scoutedPlayerId}`
    : null;
}

/**
 * Where pressing an opponent's ROW goes, or null when it opens the drawer.
 *
 * Containers peek, records open (`reference/tables.md`): somebody seen only
 * on film has one record, their scouting profile, and a drawer with nothing
 * else in it. Somebody the team has also met keeps the drawer, which holds
 * the head-to-head the profile does not; it links to the profile instead.
 */
export function opponentRowHref(
  opponent: Pick<TeamOpponent, "scoutingOnly" | "scoutedPlayerId">,
): string | null {
  return opponent.scoutingOnly ? scoutedProfileHref(opponent) : null;
}
