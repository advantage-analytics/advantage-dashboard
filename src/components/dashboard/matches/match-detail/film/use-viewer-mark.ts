"use client";

import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { SAMPLE_MATCH_FIXTURE_ID } from "@/lib/sample-match/id";

/**
 * The workspace whose mark leads the points "you" won, or null when there is
 * none to show: the public share page has no workspace, and the sample match
 * is somebody else's, so its points must not carry the viewer's initials.
 * A scouting match seats no player of the viewer's: seat one stands in for
 * "you" only to orient the page, so its points draw seat one's own school
 * crest (`player1_program_id`, `match-crests.ts`) or initials, never the
 * uploading team's mark.
 */
export function useViewerMark() {
  const workspace = useOptionalWorkspace()?.active ?? null;
  const { match } = useMatchData();
  if (match.id === SAMPLE_MATCH_FIXTURE_ID || match.isScouting) return null;
  return workspace;
}
