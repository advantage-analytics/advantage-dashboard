"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Flag, MessageSquare } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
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
 * `min-w-0` (the frame's), so a long facts line gives way rather than pushing
 * the actions out of the row. The facts read the row's width (`/title`) to
 * decide what to leave out.
 */
export function MatchReportTitleRow({ children }: { children: ReactNode }) {
  return (
    <div className="@container/title flex items-end gap-2.5">{children}</div>
  );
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
 * The heading stands alone: "Scouting" is a fact of the line under it
 * (`MatchReportFacts`), with the match's other words.
 */
export function MatchReportTitle() {
  const { state } = useMatchReport();
  const label =
    REPORT_VIEWS.find((view) => view.value === state.view)?.label ??
    REPORT_VIEWS[0].label;

  return (
    <h1
      className="text-title-lg whitespace-nowrap"
      style={{ letterSpacing: "-0.3px" }}
    >
      {label}
    </h1>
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
 * grey flag beside Ask with a small blue count of what is left to check there
 * (`match.toCheck`): a circle for one digit, an oval for two. Clicking it opens the Video
 * view with the film room in clean mode. Admins and internal accounts only
 * (`meta.canClean`), and absent at 0 — the ⋯ menu's "Clean match" row is
 * always there for them.
 */
export function MatchReportCleanFlag({
  countLeft,
}: {
  /** Counts a match nobody has counted yet, and keeps the number. */
  countLeft?: (matchId: string) => Promise<number | null>;
}) {
  const { meta, actions } = useMatchReport();
  const { match } = useMatchData();
  const counted = match.toCheck ?? null;
  const [fetched, setFetched] = useState<{ id: string; left: number } | null>(
    null,
  );
  const missing = meta.canClean && counted === null;
  useEffect(() => {
    if (!missing || !countLeft) return;
    let live = true;
    countLeft(match.id)
      .then((left) => {
        if (live && left !== null) setFetched({ id: match.id, left });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [missing, countLeft, match.id]);
  if (!meta.canClean) return null;
  // No number until there is a true one: points and games together, as the
  // room and the Matches list count them.
  const count = counted ?? (fetched?.id === match.id ? fetched.left : 0);
  // Shown at 0 too while this is a prototype, so a cleaner can always reach
  // it; the count badge alone is what 0 hides.
  const label = count === 0 ? "Check match" : `${count} to check. Check match`;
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
            className="absolute top-0.5 right-0.5 inline-flex h-[13px] min-w-[13px] items-center justify-center rounded-full bg-[var(--blue)] px-[3px] text-[9px] leading-none font-semibold text-white tabular-nums"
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
