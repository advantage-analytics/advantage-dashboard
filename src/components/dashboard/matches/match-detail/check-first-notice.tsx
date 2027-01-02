"use client";

import { ArrowRight, Flag } from "lucide-react";

import {
  CheckFirstPending,
  useCheckIntroSeen,
} from "@/components/dashboard/loading/check-first-pending";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import {
  CHECK_INTRO_ACTION,
  CHECK_INTRO_REST,
  checkIntroLead,
  checkIntroShort,
  showsCheckIntro,
} from "@/lib/data/check-intro";
import {
  ownsPersonalMatch,
  WRONG_GAME_NOTE,
} from "@/lib/data/match-verification";
import { cn } from "@/lib/utils";

/** How many points the notice would count for someone who had `seen` it or not. */
function useCountFor(seen: boolean): number | null {
  const { meta, state } = useMatchReport();
  const { match } = useMatchData();
  const viewerId = useOptionalWorkspace()?.viewer.id;
  const toCheck = state.checkLeft ?? match.toCheck;
  return typeof toCheck === "number" &&
    showsCheckIntro({
      canCheck: meta.canClean,
      owner: ownsPersonalMatch(viewerId, {
        createdBy: match.createdBy,
        programId: match.programId,
        scouting: match.isScouting,
      }),
      toCheck,
      seen,
    })
    ? toCheck
    : null;
}

/**
 * How many points the notice below counts, null when it is not on screen, or
 * undefined in the server render of a match that may show it: only the browser
 * knows. `StatisticsView` asks too: while this bar is up, its own grey notes
 * stay down, so the page never shows two.
 */
export function useCheckFirstCount(): number | null | undefined {
  const seen = useCheckIntroSeen();
  const count = useCountFor(seen ?? false);
  return seen === null && count !== null ? undefined : count;
}

/**
 * The first-check notice (canvas "Check, verify, flag", board First time):
 * the wizard's grey note strip, one line, above the report's numbers. No
 * tour and no panel. It retires once the Check room has been opened on this
 * browser (`writeCheckIntroSeen`). That mark is the browser's, so the server
 * render draws only its place (`CheckFirstPending`), which is gone before the
 * first paint for someone who has already been in. Never on Video, whose
 * points list ends in the same number and button (`CleanPageBar`).
 */
export function CheckFirstNotice() {
  const { actions, meta, state } = useMatchReport();
  const seen = useCheckIntroSeen();
  const toCheck = useCountFor(seen ?? false);
  if (toCheck === null || state.view === "film") return null;
  if (seen === null) return <CheckFirstPending />;
  return (
    <div
      className={cn(noteStripCls, "shrink-0")}
      data-testid="check-first-notice"
    >
      <Flag className={noteIconCls} strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {/* The pane's column is under 384px in a 768px window: the count
            alone fits there, still on one line. */}
        <span className="hidden font-medium text-[var(--ink-900)] @max-sm:inline">
          {checkIntroShort(toCheck)}
        </span>
        <span className="@max-sm:hidden">
          <span className="font-medium text-[var(--ink-900)]">
            {checkIntroLead(toCheck)}
          </span>{" "}
          {/* This bar stands in for Statistics' own notes, so it carries the
              one that must never go unsaid. */}
          {meta.foldUnreconciled ? WRONG_GAME_NOTE : CHECK_INTRO_REST}
        </span>
      </span>
      <button
        type="button"
        onClick={actions.openCleaning}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--blue)] hover:underline"
      >
        {CHECK_INTRO_ACTION}
        <ArrowRight className="size-3" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
