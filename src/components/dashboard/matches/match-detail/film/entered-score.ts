import type { Match } from "@/lib/data/types";
import type { MatchScore } from "@/lib/services/labels/session";

/** The match's entered score, as Check match reads it; null with none. */
export function enteredMatchScore(
  sets: Match["score"]["sets"],
): MatchScore | null {
  if (sets.length === 0) return null;
  return {
    player1: sets.map((s) => s.player1),
    player2: sets.map((s) => s.player2),
  } as MatchScore;
}
