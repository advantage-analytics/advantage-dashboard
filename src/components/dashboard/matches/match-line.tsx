import { ScoreLine } from "@/components/dashboard/score-line";
import type { ScoreLineSet } from "@/lib/ui/score-format";

/**
 * The title of a stepper page — the upload wizard's final screen and the
 * match page's analysis column. One constant so the two titles cannot drift,
 * and so the off-scale 24px lives in one place (design-drift counts copies).
 */
export const PAGE_STEPPER_TITLE =
  "text-[24px] leading-[1.2] font-light tracking-[-0.3px] text-[var(--ink-900)]";

export interface MatchLineProps {
  player: string;
  opponent: string;
  /** Null when the score decides nobody — a stopped or unfinished match. */
  won: boolean | null;
  /** Played sets only, oriented to `player`. */
  sets: ScoreLineSet[];
}

/**
 * The result word a match line carries, from the first-named side's seat, or
 * null for none: `sets` are that side's games first, `won` what the
 * scoreboard says about it.
 *
 * No word when the played sets are level — a stopped or unfinished match
 * decides nobody — and never one on scouting film: the first name there is
 * seat one, somebody else's player, and "Won" would read as the team's own
 * result. The score still prints, in the order the two names do.
 */
export function matchLineResult({
  sets,
  won,
  scouting,
}: {
  /** Played sets only, oriented to the first-named side. */
  sets: readonly ScoreLineSet[];
  won: boolean;
  /** `matches.scouting` (`isScoutingMatch`). */
  scouting: boolean;
}): boolean | null {
  if (scouting) return null;
  const first = sets.filter((s) => s.player1 > s.player2).length;
  const second = sets.filter((s) => s.player2 > s.player1).length;
  return first === second ? null : won;
}

/**
 * The one line under a task screen's title that says which match it is about:
 * "{player} vs {opponent} · Won 6-4, 6-3". Drawn by the upload wizard's final
 * screen and the match page's analysis column, so the two read the same.
 */
export function MatchLine({ player, opponent, won, sets }: MatchLineProps) {
  const result = won === null ? null : won ? "Won" : "Lost";
  return (
    <p className="text-[13px] text-[var(--ink-600)]">
      {player} vs {opponent}
      {sets.length > 0 && (
        <>
          {" · "}
          {result && `${result} `}
          <ScoreLine sets={sets} />
        </>
      )}
    </p>
  );
}
