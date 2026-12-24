"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { Flag, MessageSquare } from "lucide-react";
import { gamesNeedingLook } from "@/lib/data/games-needing-look";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ScoutingBadge } from "@/components/ui/scouting-badge";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { REPORT_VIEWS } from "@/components/dashboard/matches/match-detail/report-view";
import { useMatchAskHref } from "@/components/dashboard/matches/match-detail/use-match-ask-href";

/**
 * The pane's title row (design 04 F1/F4/F5/F6): the view's name in display
 * type with the match facts under it on the left, the actions on the right,
 * both sitting on the facts line's baseline.
 *
 *   <MatchReport.TitleRow>
 *     <div className="min-w-0"><MatchReport.Title /><MatchReport.Facts /></div>
 *     <MatchReport.TitleActions>
 *       <MatchReport.AskLink /> <MatchReport.MoreMenu />
 *     </MatchReport.TitleActions>
 *   </MatchReport.TitleRow>
 *
 * Layout only — the parts inside decide what to draw. The left block wants
 * `min-w-0` (the frame's), so a long facts line wraps rather than pushing
 * the actions out of the row.
 */
export function MatchReportTitleRow({ children }: { children: ReactNode }) {
  return <div className="flex items-end gap-2.5">{children}</div>;
}

/**
 * The page's first heading in the scroll body (DS › Title Slot), and it names
 * the active view — "Statistics", "Visualizations" or "Video" — from
 * `REPORT_VIEWS`, so it can never disagree with the rail switcher's row.
 *
 * `.text-title-lg` is 24px / 300 and already paints ink-900 — the same size as
 * Team Home's "Team season" title (`team-season-title.tsx`), so the two
 * dashboards' page titles read alike. Team Home overrides the class's −0.4px
 * tracking to −0.3px inline (the class is unlayered, so a utility would lose),
 * and this does the same.
 *
 * A scouting match (`match.isScouting`) carries `ScoutingBadge` beside the
 * heading and outside it (design frame 3a), laid out as the scouting
 * profile's `ProfileTitle` lays out its own. Every other match gets the bare
 * `<h1>` it always had.
 */
export function MatchReportTitle() {
  const { state } = useMatchReport();
  const { match } = useMatchData();
  const label =
    REPORT_VIEWS.find((view) => view.value === state.view)?.label ??
    REPORT_VIEWS[0].label;

  const heading = (
    <h1
      className="text-title-lg whitespace-nowrap"
      style={{ letterSpacing: "-0.3px" }}
    >
      {label}
    </h1>
  );
  if (!match.isScouting) return heading;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {heading}
      <ScoutingBadge />
    </div>
  );
}

/**
 * "Ask about this match": one chat glyph in the title row, the sidebar's own
 * `MessageSquare` so it reads as the same Ask everywhere, and one behaviour
 * on every view — a link into Ask with this match already tagged
 * (`askEntryHref`, `/dashboard/ask?match=…`, or the team page's when the
 * match is read in a team workspace). An answer's film links bring the
 * reader back to the Video tab on the points they counted, so nothing asks
 * beside the film: a drawer there was built and taken out on 2026-10-15,
 * the same icon doing two things being worse than one page swap. Icon-only,
 * so it carries its label and the dark tooltip. Absent on a read-only
 * report (the public link, the sample match): there is nothing of the
 * reader's to ask about.
 */
export function MatchReportAskLink() {
  const href = useMatchAskHref();
  if (!href) return null;
  return (
    <ChromeTooltip label="Ask about this match">
      <Link
        href={href}
        aria-label="Ask about this match"
        data-ask-about="match"
        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]"
      >
        <MessageSquare
          className="size-4"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Link>
    </ChromeTooltip>
  );
}

/**
 * Clean match (prototype, Match Cleaning canvas board FlagCta option D): a
 * grey flag beside Ask with a small count in the yellow of the Check room's own flags:
 * what is left to check there (`match.toCheck`). Clicking it opens the Video
 * view with the film room in clean mode. Admins and internal accounts only
 * (`meta.canClean`), and absent at 0 — the ⋯ menu's "Clean match" row is
 * always there for them. A count of 0 never means the match is clean: the
 * rule catches about a quarter of the wrong games.
 */
export function MatchReportCleanFlag() {
  const { meta, actions } = useMatchReport();
  const { match, points } = useMatchData();
  const count = useMemo(
    () =>
      !meta.canClean
        ? 0
        : // The server's own count, which is the list's "N to check" and
          // falls to zero as the room's does. Before it has counted, the
          // games that don't add up.
          (match.toCheck ??
          gamesNeedingLook(points, {
            // The match's own format; null (not recorded) accepts either rule.
            adScoring: match.adScoring ?? null,
            enteredSets: match.score.sets,
          })),
    [meta.canClean, points, match.adScoring, match.score.sets, match.toCheck],
  );
  if (!meta.canClean) return null;
  // Shown at 0 too while this is a prototype, so a cleaner can always reach
  // it; the count badge alone is what 0 hides.
  const label =
    count === 0
      ? "Check match"
      : match.toCheck != null
        ? `${count} to check. Check match`
        : `${count} ${count === 1 ? "game doesn't" : "games don't"} add up. Check match`;
  return (
    <ChromeTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        data-clean-flag
        onClick={actions.openCleaning}
        className="relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]"
      >
        <Flag className="size-4" strokeWidth={1.5} aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 inline-flex h-[13px] min-w-[13px] items-center justify-center rounded-full bg-[rgb(252,211,77)] px-[3px] text-[9px] leading-none font-semibold text-[var(--ink-900)] tabular-nums"
          >
            {count}
          </span>
        )}
      </button>
    </ChromeTooltip>
  );
}

/**
 * The right end of the row: a spacer that takes the free width, then the
 * cluster of actions. Children are the actions; one that has nothing to offer
 * (Compare on a first match) renders null and the cluster closes up.
 */
export function MatchReportTitleActions({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="flex-1" />
      {/* `shrink-0`: when the title block runs long, the facts line gives up
          width (it wraps to a second line), never the actions — which stay
          at the row's end, on its last line (`items-end`). */}
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </>
  );
}
