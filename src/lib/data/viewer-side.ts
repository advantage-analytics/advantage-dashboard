import { isScoutingMatch } from "@/lib/matches/match-type";

/**
 * The columns the seat questions read. `scouting` is optional so a select that
 * left it out still type-checks, but a reader that can be handed a scouting
 * row MUST select it: without the flag such a row is two null ids and nothing
 * else, which is exactly what the uploader fallback in `viewerSide` reads as
 * "the creator is player one".
 */
export interface SeatRow {
  player1_id: string | null;
  player2_id?: string | null;
  scouting?: boolean | null;
}

/**
 * Which SEAT of a match a player occupies — player one, player two, or neither
 * — decided from the id columns alone.
 *
 * A seat is where the recorder put the player, not a fact about the player: the
 * same person is entered as player one in one match and player two in the next.
 * So the only evidence for a seat is a player id actually sitting in that
 * column. Seat two is NEVER inferred from an empty seat one — `player2_id` is
 * null in bulk (team schedule rows, doubles, scrubbed uploads), so "not seat
 * one" is not "seat two", it is "no evidence either way".
 *
 * Who is ever IN seat two: a player entered there, and — the one opponent the
 * upload wizard writes an id for — a teammate, in a practice set between two
 * players of one program (`teammateSeat()` in `new-match-wizard/teammates.ts`).
 * That row carries the subject's id in `player1_id` and the teammate's in
 * `player2_id`, so asked about the teammate's ids this answers `player2` and
 * their profile turns the report to their side. Any other opponent's id goes
 * to `opponent_player_id`, which this never reads.
 *
 * This is the two-id half of `viewerSide` below, pulled out so a caller that
 * has no viewer to speak of — a loader assembling one player's own history —
 * can ask only the seat question without tripping the uploader fallback, which
 * would hand a both-null row back as "player1".
 *
 * A scouting match (`isScoutingMatch`) has no seat for anyone: both players
 * are somebody else's. It answers null before an id is looked at, so a stray
 * id on such a row cannot seat a viewer either.
 */
export function playerSeat(
  match: SeatRow,
  playerIds: readonly string[],
): "player1" | "player2" | null {
  if (isScoutingMatch(match)) return null;
  if (match.player1_id && playerIds.includes(match.player1_id))
    return "player1";
  if (match.player2_id && playerIds.includes(match.player2_id))
    return "player2";
  return null;
}

/**
 * Which side of a match a viewer is on — the three-state resolution every
 * caller must use before treating a match row as "mine".
 *
 * Extracted out of `performance-server.ts` (a `*-server.ts` file, which
 * imports `@/lib/supabase/server` and therefore pulls `next/headers` into any
 * client bundle that touches it) into its own dependency-free module so a
 * `"use client"` caller can use it too — `recent-activity.tsx` needs exactly
 * this question and cannot import the server file to get it. Same reasoning
 * that already consolidated `STATUS_MAP`/`resolveAnalysisStatus` into
 * `match-analysis.ts` for a server loader and a client realtime hook.
 *
 * Two states, not three, is the bug this exists to prevent: a caller that
 * only checks "is this player1" and falls back to "assume player2" silently
 * misattributes a match where the viewer is neither — a stranger's name,
 * score orientation and win/loss rendered as the viewer's own, with nothing
 * on screen to say so.
 *
 * The seat is decided by `playerSeat` first; only a row with NEITHER id set
 * falls through to the uploader clause, which reads an unassigned personal
 * upload as the uploader's own.
 *
 * A scouting match never reaches that clause. Its ids are both null by
 * constraint (`matches_scouting_shape`) and its creator is the coach who
 * uploaded it, so the fallback would call a scouted player "you". It has no
 * viewer side: null, whoever asks.
 */
export function viewerSide(
  match: SeatRow,
  playerIds: readonly string[],
  viewerId: string,
  createdBy?: string | null,
): "player1" | "player2" | null {
  if (isScoutingMatch(match)) return null;
  const seat = playerSeat(match, playerIds);
  if (seat) return seat;
  if (
    !match.player1_id &&
    !match.player2_id &&
    (createdBy ?? viewerId) === viewerId
  ) {
    return "player1";
  }
  return null;
}

/**
 * Which seat the match page calls "you" — the row the scoreboard prints first
 * and the side the workspace crest marks.
 *
 * The viewer's own seat wins. Failing that, a seat held by a player on the
 * match's program roster: a coach reading an athlete's match is in neither
 * seat, and orienting from seat two there put the OPPONENT on top with the
 * team's crest beside their name. Only a row that names neither falls back to
 * seat two, which is what the page has always drawn for legacy rows.
 *
 * A scouting match is pinned to seat one. Nobody is "you" there, and the page
 * still has to draw one seat first: seat one is the subject, the side
 * `points`, `shots` and `match_stats` call player one. The seat-two fallback
 * would turn the report to the other scouted player for no reason.
 */
export function youSeat(
  match: SeatRow,
  myPlayerIds: readonly string[],
  rosterIds: readonly string[],
): "player1" | "player2" {
  if (isScoutingMatch(match)) return "player1";
  return (
    playerSeat(match, myPlayerIds) ?? playerSeat(match, rosterIds) ?? "player2"
  );
}
