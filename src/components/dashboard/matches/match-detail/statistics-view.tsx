"use client";

import { Info } from "lucide-react";

import { byClass } from "@/components/dashboard/matches/analysis-failure-copy";
import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { DifferentialCard } from "@/components/dashboard/matches/match-detail/differential-card";
import { HeadToHeadCard } from "@/components/dashboard/matches/match-detail/head-to-head-card";
import { MatchReport } from "@/components/dashboard/matches/match-detail/match-report";
import { NetGameCard } from "@/components/dashboard/matches/match-detail/net-game-card";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { PerformanceTrackerChart } from "@/components/dashboard/matches/match-detail/performance-tracker-chart";
import { PointEndingsCard } from "@/components/dashboard/matches/match-detail/point-endings-card";
import { RallyLengthCard } from "@/components/dashboard/matches/match-detail/rally-length-card";
import { StatisticsEmpty } from "@/components/dashboard/matches/match-detail/statistics-empty";
import { StatisticsLobKeysProvider } from "@/components/dashboard/matches/match-detail/statistics-lob-keys";
import { UnpublishedStatsNotice } from "@/components/dashboard/matches/match-detail/unpublished-stats-notice";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { surnameLabels } from "@/lib/data/match-utils";
import {
  ENTERED_SCORE_NOTE,
  showsUnverifiedStatsNote,
  UNVERIFIED_STATS_NOTE,
  VERIFIED_UPDATE_NOTE,
  WRONG_GAME_NOTE,
} from "@/lib/data/match-verification";
import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import { UnlessCheckFirst } from "@/components/dashboard/loading/check-first-pending";
import { useCheckFirstCount } from "@/components/dashboard/matches/match-detail/check-first-notice";
import { useJustVerified } from "@/components/dashboard/matches/match-detail/verification-watch";
import { NoticeSlot } from "@/components/ui/notice-slot";
import { cn } from "@/lib/utils";

/**
 * The Statistics view (design 04 F1), inside `MatchReport.When view="statistics"`:
 * the unpublished-stats notice when there is one, the Advantage Intelligence
 * insight, then the widgets row — the head-to-head table beside a column of
 * the four point-derived charts (performance tracker → how points ended →
 * rally length → net game), the two splitting the row evenly. Successor to the round-47f Statistics tab
 * panel; the KPI strip and the set-scope chips it drew are gone from the
 * settled design. The "Match data" caveats block that sat under the row on a
 * video-derived match was removed on 2026-09-27: it only ever said "Coming
 * soon" over a disabled button, and nothing used it.
 *
 * Takes no props: `statsPublished` and `isDerived` are `meta` on
 * `useMatchReport()`, decided once in `page.tsx`, so this view cannot be
 * handed a different answer than the rail or the title row got.
 *
 * One state the frames do not draw but the data has (spec › Decisions 8):
 * the notice, for a match with a verified point timeline and no published
 * aggregates — the head-to-head returns null then, so the chart column takes
 * the full width instead of sitting as a lone half-width strip.
 *
 * The ball-paths file's lobs (the head-to-head Lob points row, the Net game
 * card's Lobbed segment) are fetched ONCE here, silently, and handed down by
 * `StatisticsLobKeysProvider` so both cards read the same answer.
 *
 * `shrink-0` on the notice's slot and the widgets row: this view renders in a
 * flex column, and a flex item whose minimum height is not its content — the
 * notice's `overflow-hidden` card, a fixed-height row — gets squeezed the
 * moment that column is ever shorter than what it holds (a 44px row measured
 * 21.5px when `When` still carried `min-h-0`). F1 gives the row
 * `flex: 0 0 auto` for the same reason. The insight card carries its own.
 *
 * None of the cards take a player name or a points array: each reads
 * `points` from `MatchDataProvider` and its you/opp orientation from
 * `useMatchSides()`, the only thing allowed to decide it (guardrails §4).
 *
 * A match with NO points at all gets one honest zero (`StatisticsEmpty`) in
 * place of the row: every card in it is point-derived and each would
 * otherwise return null, leaving a title over blank space — and the notice
 * above, which promises "point-by-point analysis is ready", would be false.
 * The insight card is withheld too: with points it draws its own empty when
 * there is no summary, but a view with nothing says so once, not per card.
 * A match still analysing never gets here: `page.tsx` shows progress instead.
 *
 * One failure does get here (product decision 2026-09-27): a
 * `stats_unavailable` match — the video was analysed but our derivation
 * refused the data, so no statistics were saved and a retry cannot change
 * that. `page.tsx` renders the match rather than the progress card and sets
 * `meta.statsUnavailable`; this view then draws one quiet note in the
 * notice's slot and NOTHING else — no insight, no widgets row, no
 * `StatisticsEmpty` (whose "arrive with a video analysed by Advantage
 * Intelligence" would be false here). Any points the match carries are not
 * charted: a stat section over a refused derivation reads as a fact.
 *
 * A second, unrelated caveat (T18): `meta.foldUnreconciled` — the point
 * timeline derived, but didn't reproduce the score entered (T13's
 * `derivation_quality->fold`). Unlike `stats_unavailable` this does not stop
 * the rest of the view: the grey bar says some points may sit in the wrong
 * game, as a second sentence when the automatic-analysis note is up too, and
 * `UnpublishedStatsNotice` drops its "checked against the final score" clause
 * when both are true — the two notices would otherwise say opposite things
 * about the same points.
 * Jobs derived before T13 carry no `fold` key and never set this.
 *
 * A practice session (`match.isPractice`, canvas board 5) says the set counts
 * toward nobody's record (`PracticeNotice`), when no other note is up.
 *
 * All of these share one `NoticeSlot`: the view draws one grey bar at most.
 */
export function StatisticsView() {
  const { meta } = useMatchReport();
  const { points, match } = useMatchData();
  const hasPoints = points.length > 0;
  const justVerified = useJustVerified(
    match.id,
    match.verification?.verifiedAt ?? null,
  );
  const checkFirst = useCheckFirstCount();
  const unverified =
    hasPoints &&
    showsUnverifiedStatsNote({
      verification: match.verification,
      verificationPending: match.verificationPending,
    });

  if (meta.statsUnavailable) {
    return (
      <div className="shrink-0">
        <StatsUnavailableNotice />
      </div>
    );
  }

  const notes = (
    <NoticeSlot
      notes={[
        // Numbers that moved under a reader never move silently: the tab
        // that watched the check land (`VerificationWatch`) says so.
        hasPoints && match.verification && justVerified && (
          <div
            className={cn(noteStripCls, "shrink-0")}
            data-testid="verified-update-note"
            role="status"
          >
            <span className={cn(noteIconCls, "inline-flex")}>
              <VerifiedMark />
            </span>
            <span>{VERIFIED_UPDATE_NOTE}</span>
          </div>
        ),
        unverified && (
          <GreyNote testId="unverified-stats-note">
            {UNVERIFIED_STATS_NOTE}
            {meta.foldUnreconciled && ` ${WRONG_GAME_NOTE}`}
          </GreyNote>
        ),
        meta.foldUnreconciled && (
          <GreyNote testId="wrong-game-note">
            {`${WRONG_GAME_NOTE} ${ENTERED_SCORE_NOTE}`}
          </GreyNote>
        ),
        // Last: the facts line under the title already reads "Practice".
        match.isPractice && (
          <PracticeNotice teammate={match.opponentIsTeammate === true} />
        ),
      ]}
    />
  );

  return (
    <>
      {/* One grey bar at most, the most important first. While "points to
          check" is up above the title (`CheckFirstNotice`), none here. */}
      {checkFirst === undefined ? (
        <UnlessCheckFirst>{notes}</UnlessCheckFirst>
      ) : (
        checkFirst === null && notes
      )}

      {!meta.statsPublished && hasPoints && (
        <div className="shrink-0">
          <UnpublishedStatsNotice foldUnreconciled={meta.foldUnreconciled} />
        </div>
      )}

      {hasPoints ? <MatchReport.Insight /> : <StatisticsEmpty />}

      {/* F1, revised 2026-11-06: from 720px of pane (the `@container` on
          `MatchReport.Pane`) the head-to-head and the chart column split the
          row 1:1 — `flex-1 min-w-0` each — rather than the chart column's
          old fixed 416px, which the fourth chart (Net game) outgrew. Kept
          over design board 2b's fixed 360px head-to-head by choice
          (2026-11-07). Charts in reading order: who led, how points
          ended, how the rallies ran, the net game. Under 720px the row stacks:
          head-to-head first, the charts under it, both full width.

          Side by side, the two columns end on one line. The row stretches
          (flex's default); whichever column is shorter takes up the slack.
          On the chart side Rally length (a mosaic of at least 120px) and Net
          game split it evenly, so neither towers nor sits half empty; under
          the head-to-head the Differential card spreads it between its rows.
          The head-to-head card keeps its natural height. */}
      {hasPoints && (
        <StatisticsLobKeysProvider>
          <div className="flex shrink-0 flex-col gap-4 @min-[720px]:flex-row">
            {meta.statsPublished && (
              // The differential sits under the head to head, below the
              // Winners and Unforced errors rows it is computed from.
              <div className="flex min-w-0 flex-1 flex-col gap-4 *:shrink-0">
                <HeadToHeadCard />
                <DifferentialCard isDerived={meta.isDerived} />
              </div>
            )}

            {/* `*:shrink-0`: the column only ever gains height from the row,
              never gives it up — a card squeezed below its content clips. */}
            <div className="flex min-w-0 flex-1 flex-col gap-4 *:shrink-0">
              <PerformanceTrackerChart />
              <PointEndingsCard isDerived={meta.isDerived} />
              <RallyLengthCard />
              <NetGameCard />
            </div>
          </div>
        </StatisticsLobKeysProvider>
      )}
    </>
  );
}

/** The wizard's grey note strip with its Info glyph. */
function GreyNote({
  testId,
  children,
}: {
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(noteStripCls, "shrink-0")} data-testid={testId}>
      <Info aria-hidden className={`${noteIconCls} text-[var(--ink-400)]`} />
      <span>{children}</span>
    </div>
  );
}

/**
 * The practice notice (canvas board 5): the wizard's grey note strip, an Info
 * glyph and a bold "Practice." lead. Names come from `useMatchSides()` — the
 * report's one orientation, viewer first — as the last names the report
 * prints (`surnameLabels`). Against a teammate both players are named and the
 * second sentence says both can read it; against anyone else the player is
 * named alone, since the opponent has no record here to keep it out of.
 */
function PracticeNotice({ teammate }: { teammate: boolean }) {
  const sides = useMatchSides();
  const [you, opp] = surnameLabels(sides.you.name, sides.opp.name);
  return (
    <GreyNote testId="practice-notice">
      <strong className="font-semibold text-[var(--ink-900)]">Practice.</strong>{" "}
      {teammate
        ? `Not in ${you}'s or ${opp}'s record or season statistics. Both players see this report; their profiles list it under Practice.`
        : `Not in ${you}'s record or season statistics.`}
    </GreyNote>
  );
}

/**
 * The `stats_unavailable` note: `UnpublishedStatsNotice`'s shell (the same
 * card, icon, type and tokens — no new colour), carrying the failure copy's
 * own title and body so the match page and the progress card/drawer never
 * word the same fact two ways. An honest statement in place of the stat
 * sections: no skeleton, no sample figure, no action — nothing on this match
 * would change on a retry.
 */
function StatsUnavailableNotice() {
  const copy = byClass.stats_unavailable;
  return (
    <section
      aria-label="Statistics unavailable"
      data-testid="stats-unavailable-notice"
      className="surface-card overflow-hidden"
    >
      <div className="flex items-start gap-3 px-5 py-4 sm:px-6 sm:py-5">
        <Info
          aria-hidden
          className="mt-0.5 h-4 w-4 shrink-0 text-[#3B82F6]"
          strokeWidth={1.5}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-[13px] leading-[19.5px] font-medium text-[var(--ink-900)]">
            {copy.title}
          </p>
          <p className="text-[12px] leading-[19.8px] font-normal text-[var(--text-body)]">
            {copy.cardBody}
          </p>
        </div>
      </div>
    </section>
  );
}
