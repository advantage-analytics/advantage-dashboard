"use client";

import { useRecalledNetSides } from "@/components/dashboard/matches/match-detail/net-game-memory";
import { useParams, useSearchParams } from "next/navigation";
import { parseReportView } from "@/components/dashboard/matches/match-detail/report-view";
import { useRecalledReport } from "@/components/dashboard/matches/match-detail/report-facts-memory";
import { askableFrom } from "@/components/dashboard/matches/match-detail/use-match-ask-href";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { mayManageMatch } from "@/lib/matches/manage-match";
import { playersSeeInsightsRefusal } from "@/lib/workspace/players-see-insights";
import type { MatchReportHint } from "@/lib/data/match-page-hint-server";
import { filmPaneShape } from "./film-pane-shape";
import { IMPORTED_FACTS, MatchReportPending } from "./match-report-pending";

/**
 * The report's route skeleton: `[matchId]/layout.tsx`'s `<Suspense>` fallback
 * while the match loads, when its status hint says the page will draw the
 * report (an analysing match gets `AnalysisStepsPending` instead; the group
 * `(detail)/loading.tsx` stays neutral). The view is in the URL before the
 * match is loaded, so the skeleton can promise the right pane: a stats table
 * under a "Video" title would be a promise the page then breaks. A `?cut=`
 * link draws the wall too: its lightbox opens over the wall once loaded.
 *
 * A match opened before draws the facts line and as many playlists as it had
 * (`useRecalledReport`). What else depends on the match, its owner, its video
 * and whether it has points to check, comes with the page hint.
 *
 * Separate from `match-report-pending.tsx` so that module stays free of
 * `next/navigation` and renders anywhere (the offline spec, a harness).
 */
export function MatchReportSkeleton({
  hint,
}: {
  /** Absent on the sample report, which is read-only and nobody's own. */
  hint?: MatchReportHint;
}) {
  const params = useSearchParams();
  const view = parseReportView(params.get("tab"));
  const { matchId } = useParams<{ matchId: string }>();
  const { active, available, viewer } = useWorkspace();
  const seen = useRecalledReport(active.id, matchId);
  const net = useRecalledNetSides(matchId);
  if (!hint)
    return (
      <MatchReportPending
        view={view}
        sample
        saved={false}
        judged={false}
        flight={false}
      />
    );
  const { match } = hint;
  const { film, playlists } = filmPaneShape({
    match,
    viewer,
    active,
    available,
    search: params,
    playlistCount: seen?.playlists,
    // Whether any of it was checked is on its points, so the last visit says.
    checkBar: hint.checkBar
      ? { allChecked: hint.allChecked, started: seen?.checking === true }
      : null,
  });
  // The title row's two icons: `useMatchAskHref`'s rule, then
  // `MatchReportMoreMenu`'s.
  const asks = askableFrom(match.programId, active.kind);
  const role = available.find((w) => w.id === match.programId)?.role;
  const menu = hint.checkBar || mayManageMatch(viewer.id, match, role);
  return (
    <MatchReportPending
      view={view}
      facts={
        seen?.facts ??
        (match.sourceProvider === "swing-vision" ? IMPORTED_FACTS : undefined)
      }
      net={net}
      film={film}
      noFilm={hint.hasVideo ? null : { source: match.sourceProvider }}
      playlists={hint.hasVideo ? playlists : null}
      eye={role !== undefined && playersSeeInsightsRefusal(role) === null}
      checkFirst={hint.checkFirst}
      summary={hint.hasSummary}
      noPoints={seen?.points === false}
      asks={asks}
      judged={hint.errorsJudged}
      flight={match.sourceProvider === "splitstep"}
      actionCount={Number(asks) + Number(menu)}
    />
  );
}
