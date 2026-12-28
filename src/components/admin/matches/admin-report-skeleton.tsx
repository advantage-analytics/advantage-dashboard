"use client";

import { useRecalledNetSides } from "@/components/dashboard/matches/match-detail/net-game-memory";
import { useParams, useSearchParams } from "next/navigation";
import { MatchReportPendingFrame } from "@/components/dashboard/loading/match-report-pending";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { ADMIN_REPORT_BOX } from "@/components/admin/matches/admin-report-box";
import { useRecalledAdminReport } from "@/components/admin/matches/admin-report-memory";
import { ReadOnlyRailNote } from "@/components/admin/matches/admin-report-header";
import {
  parseReportView,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import type { AdminReportHint } from "@/lib/data/admin-matches-server";

/**
 * The player's report pending, as the dashboard report's own skeleton draws it
 * (`MatchReportPendingFrame`), with the admin's two actions beside the title
 * and read-only rail foot. The page's skeleton below and the Suspense fallback
 * inside it both draw it, so one never swaps for something else.
 */
export function AdminMatchReportPending({
  view,
  hint,
}: {
  view: ReportView;
  hint?: AdminReportHint;
}) {
  const net = useRecalledNetSides(useParams<{ matchId?: string }>().matchId);
  // What this match drew here last time; a first visit guesses the fuller.
  const seen = useRecalledAdminReport();
  return (
    <MatchReportPendingFrame
      view={view}
      undecided={!hint}
      net={net}
      facts={seen?.facts}
      views={seen?.video === false ? ["statistics", "shots"] : undefined}
      {...hint}
      readOnly={{
        footer: <ReadOnlyRailNote />,
        actions: (
          <>
            {seen?.label !== false && (
              <PendingBar className="mx-2.5 h-3 w-20" />
            )}
            <PendingBar className="size-8 rounded-[var(--radius-button)]" />
          </>
        ),
      }}
    />
  );
}

/**
 * `/admin/matches/[matchId]` while its match loads: the page's bounded box and
 * the report pending. The header (`AdminHeader`) keeps its way back and holds
 * a bar for the players.
 *
 * The route's own wait (`[matchId]/loading.tsx`) is the hint's read, so it
 * draws this without one: the rail, the title and the view, and white where
 * Statistics' cards would only be a guess.
 *
 * It draws the report. A match still analysing lands on its analysis steps
 * instead, which the hint does not look up.
 */
export function AdminMatchReportPageSkeleton({
  hint,
}: {
  hint?: AdminReportHint;
}) {
  const search = useSearchParams();

  return (
    <div className={ADMIN_REPORT_BOX}>
      <AdminMatchReportPending
        view={parseReportView(search.get("tab"))}
        hint={hint}
      />
    </div>
  );
}
