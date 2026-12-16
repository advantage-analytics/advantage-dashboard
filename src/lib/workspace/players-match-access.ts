import { playerSeat, type SeatRow } from "@/lib/data/viewer-side";
import { isScoutingMatch } from "@/lib/matches/match-type";
import type { ProgramRole } from "@/lib/workspace/types";

/**
 * Which matches a team keeps from its players: a match staff hold
 * (`match_player_settings.held_from_players`), and, when the team's
 * `programs.players_match_scope` is 'own', every match the player did not
 * play in.
 *
 * Row security does not read either value (design Decision 6): a player can
 * still read the row, and each loader that shows or totals matches has to
 * leave it out. This module is the one statement of the rule, so the loaders
 * that apply it cannot disagree.
 * `work/saved-point-folders/05_build/references/held-match-loaders.md` lists
 * those loaders and which apply it so far.
 *
 * Pure and dependency-free (it imports only `viewer-side.ts` and
 * `match-type.ts`, which are the same), so the specs call it directly and a client module may import it.
 */

/** `programs.players_match_scope`. */
export type PlayersMatchScope = "all" | "own";

/** The column's value as a scope. Anything but 'own' is the default, 'all'. */
export function playersMatchScope(
  value: string | null | undefined,
): PlayersMatchScope {
  return value === "own" ? "own" : "all";
}

/** The columns `playedInMatch` reads. */
export interface PlayedInRow extends SeatRow {
  created_by?: string | null;
}

/**
 * Did this viewer play in the match? The "own" of `players_match_scope`.
 *
 * The same three steps as `viewerSide` (`viewer-side.ts`), the question every
 * page already asks before calling a row "mine", so the scope cannot hide a
 * match the report would turn to the viewer as "you". Exactly:
 *
 * 1. `player1_id` or `player2_id` is one of `myPlayerIds`. Those are every
 *    id that names the viewer as a player (`my_player_ids()`): their login
 *    and each roster profile they have claimed. Both seat columns hold either
 *    kind of id, so a login-only comparison would miss every match recorded
 *    against the profile.
 * 2. Else, a row with NEITHER seat id set whose `created_by` is the viewer's
 *    login: an upload made before seat ids were written, where the uploader
 *    is the only evidence of whose match it is. Stricter than `viewerSide`
 *    in one respect: a row with no `created_by` is nobody's, where that
 *    function reads a missing creator as the viewer.
 * 3. A scouting match is never played in: both seats are other teams'
 *    players.
 *
 * What it deliberately does not count: uploading a teammate's match
 * (`created_by` on a row that seats somebody), and `opponent_player_id`,
 * which names the other side.
 */
export function playedInMatch(
  row: PlayedInRow,
  myPlayerIds: readonly string[],
  viewerId: string,
): boolean {
  if (isScoutingMatch(row)) return false;
  if (playerSeat(row, myPlayerIds)) return true;
  return (
    !row.player1_id &&
    !row.player2_id &&
    Boolean(viewerId) &&
    row.created_by === viewerId
  );
}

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
  /** That program's `players_match_scope`. */
  scope: string | null | undefined;
  /** `playedInMatch` for this reader. Read only under scope 'own'. */
  playedIn: boolean;
}

/**
 * Is this match kept from this reader? True means the match is not there for
 * them: not found on its page, absent from a list, out of a total.
 *
 * Only a PLAYER of the match's own team is ever kept out:
 *
 * | reader                         | held | scope own, not played in |
 * |--------------------------------|------|--------------------------|
 * | owner, coach, staff            | sees | sees                     |
 * | player                         | kept | kept                     |
 * | not a member (role null)       | sees | sees                     |
 * | anyone, personal match         | sees | sees                     |
 *
 * A hold keeps the match from every player, the ones who played in it
 * included. A reader who is not a member of the team (one who claimed the
 * opponent's profile, say) is not one of its players, so neither setting is
 * about them and they see what row security lets them.
 */
export function matchKeptFromViewer({
  matchProgramId,
  role,
  held,
  scope,
  playedIn,
}: MatchAccessFacts): boolean {
  if (!matchProgramId || role !== "player") return false;
  if (held === true) return true;
  return playersMatchScope(scope) === "own" && !playedIn;
}
