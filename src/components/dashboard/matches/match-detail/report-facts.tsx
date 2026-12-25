"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import { Binoculars, Calendar, Import, Swords } from "lucide-react";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { shortMonthDate } from "@/components/dashboard/matches/match-detail/format-clock";
import { totalGames } from "@/components/dashboard/matches/match-detail/set-scope";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { CleanedFact } from "@/components/dashboard/matches/match-detail/cleaned-fact";
import { PendingFact } from "@/components/dashboard/matches/match-detail/pending-fact";
import { VerifiedFact } from "@/components/dashboard/matches/match-detail/verified-fact";
import { savedViewsCountFact } from "@/lib/data/saved-views-logic";
import { cn } from "@/lib/utils";

/** 13px lucide glyph at stroke 1.5 in ink-700 — the frame's fact icon. */
const FACT_ICON = "size-[13px] shrink-0 text-[var(--ink-700)]";

/**
 * The facts line under the title (design 04 F1/F4/F5/F6): what was played,
 * when, where, on what, and whether it is Verified by Advantage. One line when it
 * fits; when the title row's actions take the width (the Ask glyph, Compare,
 * ⋯ at 1024), a fact wraps whole to a second line rather than the venue
 * truncating to "Universit…". Only a tournament name longer than the whole
 * line still ends in an ellipsis.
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
    <div className="mt-[9px] flex min-h-[18px] min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1">
      {points.length > 0 ? (
        <Fact
          tabular
          icon={
            <Swords
              className={FACT_ICON}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          }
        >
          {points.length} points · {games} games
          {savedViewsCountFact(savedViewCount)}
        </Fact>
      ) : null}

      {match.date ? (
        <Fact
          tabular
          icon={
            <Calendar
              className={FACT_ICON}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          }
        >
          {shortMonthDate(match.date)}
        </Fact>
      ) : null}

      {/* The two asset icons carry their own stroke colour; an <img> cannot
          take `currentColor`, so they draw as `match-rail.tsx` drew them. */}
      {/* A practice session's event item reads "Practice" (canvas board 5),
          in the event's own slot and icon, in place of any event name. */}
      {match.isPractice || match.tournamentName ? (
        <Fact
          truncate
          icon={
            <Image
              src="/icons/tournament-icon.svg"
              width={13}
              height={13}
              alt=""
              aria-hidden="true"
              className="shrink-0"
            />
          }
        >
          {match.isPractice ? "Practice" : match.tournamentName}
        </Fact>
      ) : null}

      {match.courtType ? (
        <Fact
          icon={
            <Image
              src="/icons/tennis-court-icon.svg"
              width={13}
              height={13}
              alt=""
              aria-hidden="true"
            />
          }
        >
          {match.courtType}
        </Fact>
      ) : null}

      {/* The film is of two players who are both somebody else's. */}
      {match.isScouting ? (
        <Fact
          icon={
            <Binoculars
              className={FACT_ICON}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          }
        >
          Scouting
        </Fact>
      ) : null}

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
        /* The figures came in a file, not from our analysis of the video. */
        <Fact
          icon={
            <Import
              className={FACT_ICON}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          }
        >
          Imported
        </Fact>
      ) : null}
    </div>
  );
}

function Fact({
  icon,
  tabular = false,
  truncate = false,
  children,
}: {
  icon: ReactNode;
  /** Figures that should line up — counts and dates. */
  tabular?: boolean;
  /**
   * Free text of any length (the tournament name). The line wraps before
   * this gives anything up; it truncates only when the name alone is wider
   * than the whole line, so it can never push past the title row's actions.
   */
  truncate?: boolean;
  children: ReactNode;
}) {
  return (
    // `shrink-0` is the frame's `flex:0 0 auto`: the short facts never
    // squeeze — they wrap. A truncating fact is `min-w-0 max-w-full`, so on
    // a line of its own it still fits the line.
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        truncate ? "max-w-full min-w-0" : "shrink-0",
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
