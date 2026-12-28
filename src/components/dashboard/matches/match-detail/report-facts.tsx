"use client";

import type { ReactNode } from "react";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { shortMonthDate } from "@/components/dashboard/matches/match-detail/format-clock";
import { totalGames } from "@/components/dashboard/matches/match-detail/set-scope";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  FACT_ICONS,
  type FactKind,
} from "@/components/dashboard/matches/match-detail/report-fact-icons";
import { StepMark } from "@/components/dashboard/shared/vertical-steps";
import { CleanedFact } from "@/components/dashboard/matches/match-detail/cleaned-fact";
import { PendingFact } from "@/components/dashboard/matches/match-detail/pending-fact";
import { VerifiedFact } from "@/components/dashboard/matches/match-detail/verified-fact";
import { savedViewsCountFact } from "@/lib/data/saved-views-logic";
import { cn } from "@/lib/utils";

/**
 * The facts line under the title (design 04 F1/F4/F5/F6): what was played,
 * when, where, on what, and whether it is Verified by Advantage. One line (Cj
 * 2026-12-25): the event's name is the one fact of any length, so it gives way
 * with an ellipsis. On a narrow row the words said elsewhere go first: the games
 * and "by Advantage", then the points, which the rail counts too. It wraps
 * only where all that is not enough (a phone).
 *
 * What the match is comes last, in the same type (Cj 2026-12-25): "Scouting",
 * then at most one word for where its numbers stand: verified, pending,
 * checked, or "Imported" for a file's. "Analyzed" is left to the lists, since
 * the report being open already says it, and what is left to check to the
 * flag beside Ask.
 *
 * Each fact draws only when the match carries it, so a sparse match gets a
 * shorter line rather than an icon beside nothing. Two of the frame's facts
 * are left out on purpose (spec › Decisions 7): "Away" (`MapPin`), because
 * `Match` has no home/away field, and the `GraduationCap` "vs Ridgeline
 * University", an opponent school `Match` does not carry — the tournament
 * name takes that slot with the tournament icon.
 *
 * The games count is the sum of both players' games, taken from the score
 * through `totalGames`: a total has no side to get wrong (guardrails §4
 * governs who a figure belongs to, not a sum of both).
 *
 * Task 9 step 4: the same fact also names how many saved views the
 * Visualizations tab holds, via `savedViewsCountFact` (`saved-views-logic.ts`)
 * — `""` when there are none, so a match with no saved views doesn't
 * advertise a feature it has nothing in; singular at exactly one, plural
 * otherwise (round-2 review fix: this used to read "1 saved views").
 */
export function MatchReportFacts() {
  const { match, points } = useMatchData();
  const { meta } = useMatchReport();

  const games = totalGames(match.score.sets);
  const savedViewCount = meta.savedViews.length;

  return (
    <div
      data-report-facts=""
      className="mt-[9px] flex min-h-[18px] min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1"
    >
      {points.length > 0 ? (
        <Fact kind="points" tabular className="@max-[680px]/title:hidden">
          {points.length} points
          <span className="@max-[820px]/title:hidden"> · {games} games</span>
          {savedViewsCountFact(savedViewCount)}
        </Fact>
      ) : null}

      {match.date ? (
        <Fact kind="date" tabular>
          {shortMonthDate(match.date)}
        </Fact>
      ) : null}

      {/* A practice session's event item reads "Practice" (canvas board 5),
          in the event's own slot and icon, in place of any event name. */}
      {match.isPractice || match.tournamentName ? (
        <Fact kind="event" truncate>
          {match.isPractice ? "Practice" : match.tournamentName}
        </Fact>
      ) : null}

      {match.courtType ? <Fact kind="court">{match.courtType}</Fact> : null}

      {/* The film is of two players who are both somebody else's. */}
      {match.isScouting ? <Fact kind="scouting">Scouting</Fact> : null}

      {/* Verified by Advantage: the line's last fact, and the one place the
          report states it. */}
      {match.verification ? (
        <VerifiedFact
          matchId={match.id}
          verification={match.verification}
          canReport={!meta.readOnly}
        />
      ) : match.verificationPending ? (
        /* Verification pending: the same slot, until the check is made. */
        <PendingFact />
      ) : match.cleanedBy ? (
        /* Cleaned by its own people, with nothing left to check, and not
           verified: said as that. A cleaning part-way says nothing. */
        <CleanedFact by={match.cleanedBy} />
      ) : match.sourceProvider && match.sourceProvider !== "splitstep" ? (
        /* The figures came in a file, not from our analysis of the video.
           The mark is the Matches list's own for the same word. */
        <Fact kind="status" icon={<StepMark state="done" size="compact" />}>
          Imported
        </Fact>
      ) : null}
    </div>
  );
}

function Fact({
  kind,
  icon = kind === "status" ? null : FACT_ICONS[kind],
  tabular = false,
  truncate = false,
  className,
  children,
}: {
  kind: FactKind;
  /** The kind's own unless given. */
  icon?: ReactNode;
  /** Figures that should line up — counts and dates. */
  tabular?: boolean;
  /**
   * Free text of any length (the tournament name). It asks the line for
   * 64px and grows into whatever is left, up to its own words, so it is cut
   * short before anything wraps. The breadcrumb above has the whole name.
   */
  truncate?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    // `shrink-0` is the frame's `flex:0 0 auto`: the short facts never
    // squeeze. The truncating one is sized by its basis when the line decides
    // whether to wrap, and by `max-w-max` when it grows.
    <span
      data-fact={kind}
      className={cn(
        "inline-flex items-center gap-1.5",
        truncate ? "max-w-max min-w-0 flex-[1_1_64px]" : "shrink-0",
        className,
      )}
    >
      {icon}
      {/* `.text-micro` is an unlayered DS class that paints ink-500, and
          unlayered CSS beats a Tailwind colour utility — so ink-700 goes
          inline. */}
      <span
        className={cn(
          "text-micro whitespace-nowrap",
          tabular && "tabular",
          truncate && "min-w-0 truncate",
        )}
        style={{ color: "var(--ink-700)" }}
      >
        {children}
      </span>
    </span>
  );
}
