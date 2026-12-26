"use client";

import { useSyncExternalStore } from "react";
import { ArrowRight, Flag } from "lucide-react";

import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  CHECK_INTRO_SEEN_EVENT,
  readCheckIntroSeen,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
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
  showsCheckIntro,
} from "@/lib/data/check-intro";
import {
  ownsPersonalMatch,
  WRONG_GAME_NOTE,
} from "@/lib/data/match-verification";
import { cn } from "@/lib/utils";

function subscribe(onChange: () => void) {
  window.addEventListener(CHECK_INTRO_SEEN_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHECK_INTRO_SEEN_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * How many points the notice below counts, or null when it is not on screen.
 * `StatisticsView` asks too: while this bar is up, its own grey notes stay
 * down, so the page never shows two.
 */
export function useCheckFirstCount(): number | null {
  const { meta, state } = useMatchReport();
  const { match } = useMatchData();
  const viewerId = useOptionalWorkspace()?.viewer.id;
  const seen = useSyncExternalStore(subscribe, readCheckIntroSeen, () => true);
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
 * The first-check notice (canvas "Check, verify, flag", board First time):
 * the wizard's grey note strip, one line, above the report's numbers. No
 * tour and no panel. It retires once the Check room has been opened on this
 * browser (`writeCheckIntroSeen`), and the server render never draws it (that
 * mark is the browser's), so it cannot flash for someone who has already been
 * in. Never on Video, whose points list ends in the same number and button
 * (`CleanPageBar`).
 */
export function CheckFirstNotice() {
  const { actions, meta, state } = useMatchReport();
  const toCheck = useCheckFirstCount();
  if (toCheck === null || state.view === "film") return null;
  return (
    <div
      className={cn(noteStripCls, "shrink-0")}
      data-testid="check-first-notice"
    >
      <Flag className={noteIconCls} strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium text-[var(--ink-900)]">
          {checkIntroLead(toCheck)}
        </span>{" "}
        {/* This bar stands in for Statistics' own notes, so it carries the
            one that must never go unsaid. */}
        {meta.foldUnreconciled ? WRONG_GAME_NOTE : CHECK_INTRO_REST}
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
