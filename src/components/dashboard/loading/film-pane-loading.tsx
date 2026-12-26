"use client";

import { useSearchParams } from "next/navigation";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  hasCheckBar,
  hasSavedChecks,
} from "@/components/dashboard/matches/match-detail/film/check-bar";
import { usePendingFilmCut } from "@/components/dashboard/matches/match-detail/film-cut-context";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { filmPaneShape } from "./film-pane-shape";
import { FilmPanePending, NoFilmPending } from "./match-report-pending";

/**
 * The Video pane's skeleton once the match is here and only the tab's code is
 * on its way: it knows whether there is a video, whether this viewer's list
 * ends in the check bar and what the card opens on. The route's own skeleton,
 * drawn before the match, goes by the page hint (`MatchPageHint.report`).
 */
export function FilmPaneLoading() {
  const { match, points } = useMatchData();
  const { meta } = useMatchReport();
  const workspace = useOptionalWorkspace();
  const search = useSearchParams();
  const cut = usePendingFilmCut();
  if (!meta.hasPlayableVideo) {
    return <NoFilmPending source={match.sourceProvider ?? null} />;
  }
  const { film } = filmPaneShape({
    match,
    viewer: workspace?.viewer,
    active: { kind: meta.workspaceKind, role: meta.workspaceRole },
    available: workspace?.available,
    search,
    headedForPoint: cut !== null,
    checkBar: hasCheckBar({
      canClean: meta.canClean,
      verified: Boolean(match.verification),
      points: points.length,
    })
      ? {
          allChecked: match.toCheck === 0,
          started: hasSavedChecks(match.scoringCorrected, points),
        }
      : null,
  });
  return <FilmPanePending {...film} />;
}
