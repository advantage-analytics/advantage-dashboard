"use client";

import { useParams, useSearchParams } from "next/navigation";
import { parseReportView } from "@/components/dashboard/matches/match-detail/report-view";
import { useRecalledFacts } from "@/components/dashboard/matches/match-detail/report-facts-memory";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { MatchReportPending } from "./match-report-pending";

/**
 * The report's route skeleton: `[matchId]/layout.tsx`'s `<Suspense>` fallback
 * while the match loads, when its status hint says the page will draw the
 * report (an analysing match gets `AnalysisStepsPending` instead; the group
 * `(detail)/loading.tsx` stays neutral). The view is in the URL before the
 * match is loaded, so the skeleton can promise the right pane: a stats table
 * under a "Video" title would be a promise the page then breaks. A `?cut=`
 * link draws the wall too: its lightbox opens over the wall once loaded.
 *
 * A match opened before draws the facts line it had (`useRecalledFacts`).
 *
 * Separate from `match-report-pending.tsx` so that module stays free of
 * `next/navigation` and renders anywhere (the offline spec, a harness).
 */
export function MatchReportSkeleton({
  checkBar = false,
}: {
  /** `MatchPageHint.checkBar`: the points list ends in the check bar. */
  checkBar?: boolean;
}) {
  const params = useSearchParams();
  const view = parseReportView(params.get("tab"));
  const { matchId } = useParams<{ matchId: string }>();
  const { active } = useWorkspace();
  const facts = useRecalledFacts(active.id, matchId);
  return <MatchReportPending view={view} facts={facts} checkBar={checkBar} />;
}
