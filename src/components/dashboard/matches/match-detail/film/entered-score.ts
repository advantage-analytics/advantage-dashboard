import type { Match } from "@/lib/data/types";
import type { MatchScore } from "@/lib/services/labels/session";

/**
 * The match's entered score, as Check match reads it; null with none. The
 * tiebreak counts come too: only they say that a 1–0 deciding set was a match
 * tiebreak (`matchTiebreakSet`), whose points no other set may take.
 */
export function enteredMatchScore(
  sets: Match["score"]["sets"],
): MatchScore | null {
  if (sets.length === 0) return null;
  return {
    player1: sets.map((s) => s.player1),
    player2: sets.map((s) => s.player2),
    player1_tiebreaks: sets.map((s) => s.player1Tiebreak ?? null),
    player2_tiebreaks: sets.map((s) => s.player2Tiebreak ?? null),
  };
}
