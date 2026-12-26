"use client";

import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { hasCheckBar } from "@/components/dashboard/matches/match-detail/film/check-bar";
import { useCleanRequest } from "@/components/dashboard/matches/match-detail/film/clean/clean-request-context";
import { FilmPanePending } from "./match-report-pending";

/**
 * The Video pane's skeleton once the match is here and only the tab's code is
 * on its way: it knows whether this viewer's list ends in the check bar. The
 * route's own skeleton, drawn before the match, goes by the page hint
 * (`MatchPageHint.checkBar`).
 */
export function FilmPaneLoading() {
  const { match, points } = useMatchData();
  const { canClean } = useCleanRequest();
  return (
    <FilmPanePending
      checkBar={hasCheckBar({
        canClean,
        verified: Boolean(match.verification),
        points: points.length,
      })}
    />
  );
}
