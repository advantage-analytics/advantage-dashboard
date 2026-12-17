import type { ProgramRole } from "@/lib/workspace/types";

/**
 * Which matches a team keeps from its players: a match staff hold
 * (`match_player_settings.held_from_players`). Every other match of the team
 * is open to its players. (A team-wide "only their own matches" setting
 * existed briefly and was removed on 2026-12-17, 20261217160000.)
 *
 * Row security applies the hold (20261217120000, `kept_from_me_ids()`):
 * every RLS-scoped read already leaves a held match out for the team's
 * players. This module is the same rule in TypeScript, for the loaders that
 * also decide what to draw (the match page answers "not found", the Matches
 * list counts). Change the two together.
 *
 * Pure and dependency-free, so the specs call it directly and a client module
 * may import it.
 */

/** The facts that decide whether one match is kept from one reader. */
export interface MatchAccessFacts {
  /** `matches.program_id`. Null for a personal match. */
  matchProgramId: string | null | undefined;
  /**
   * The reader's role ON THAT PROGRAM (`program_members`), as
   * `insightAccessForViewer` takes it. Null for a reader who is not a member.
   */
  role: ProgramRole | null | undefined;
  /** `match_player_settings.held_from_players`. No row is not held. */
  held: boolean | null | undefined;
}

/**
 * Is this match kept from this reader? True means the match is not there for
 * them: not found on its page, absent from a list, out of a total.
 *
 * Only a PLAYER of the match's own team is ever kept out, and only from a
 * held match:
 *
 * | reader                         | held |
 * |--------------------------------|------|
 * | owner, coach, staff            | sees |
 * | player                         | kept |
 * | not a member (role null)       | sees |
 * | anyone, personal match         | sees |
 *
 * A hold keeps the match from every player, the ones who played in it
 * included. A reader who is not a member of the team (one who claimed the
 * opponent's profile, say) is not one of its players, so the hold is not
 * about them and they see what row security lets them.
 */
export function matchKeptFromViewer({
  matchProgramId,
  role,
  held,
}: MatchAccessFacts): boolean {
  return Boolean(matchProgramId) && role === "player" && held === true;
}
