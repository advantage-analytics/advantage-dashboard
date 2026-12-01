"use client";

import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { SAMPLE_MATCH_FIXTURE_ID } from "@/lib/sample-match/id";

/**
 * The workspace whose mark leads the points "you" won, or null when there is
 * none to show: the public share page has no workspace, and the sample match
 * is somebody else's, so its points must not carry the viewer's initials.
 */
export function useViewerMark() {
  const workspace = useOptionalWorkspace()?.active ?? null;
  const { match } = useMatchData();
  return match.id === SAMPLE_MATCH_FIXTURE_ID ? null : workspace;
}
