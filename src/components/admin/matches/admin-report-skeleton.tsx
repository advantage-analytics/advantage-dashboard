"use client";

import { useSearchParams } from "next/navigation";
import { usePublishHeaderSlot } from "@/components/dashboard/header-slot";
import { MatchReportPendingFrame } from "@/components/dashboard/loading/match-report-pending";
import {
  PendingBar,
  PendingFrame,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { ADMIN_REPORT_BOX } from "@/components/admin/matches/admin-report-box";
import { ReadOnlyRailNote } from "@/components/admin/matches/admin-report-header";
import {
  parseReportView,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import type { AdminReportHint } from "@/lib/data/admin-matches-server";

/** The names' place in the header; "Matches" beside it works already. */
const NAMES_PENDING = (
  <PendingRegion label="the match" className="min-w-0">
    <PendingBar className="h-3 w-24" />
  </PendingRegion>
);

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
  hint: AdminReportHint;
}) {
  return (
    <MatchReportPendingFrame
      view={view}
      {...hint}
      readOnly={{
        footer: <ReadOnlyRailNote />,
        actions: (
          <>
            <PendingBar className="mx-2.5 h-3 w-20" />
            <PendingBar className="size-8 rounded-[var(--radius-button)]" />
          </>
        ),
      }}
    />
  );
}

/**
 * `/admin/matches/[matchId]` while its match loads: the page's bounded box and
 * the report pending. The header keeps its way back and gets a bar for the
 * players.
 *
 * It draws the report. A match still analysing lands on its analysis steps
 * instead, which the hint does not look up.
 */
export function AdminMatchReportPageSkeleton({
  hint,
}: {
  hint: AdminReportHint;
}) {
  const search = useSearchParams();
  usePublishHeaderSlot(NAMES_PENDING);

  return (
    <div className={ADMIN_REPORT_BOX}>
      <AdminMatchReportPending
        view={parseReportView(search.get("tab"))}
        hint={hint}
      />
    </div>
  );
}

/**
 * The route's own wait (`[matchId]/loading.tsx`), which is only the hint's
 * read: the box's white ground and no shapes, as the dashboard's
 * `(detail)/loading.tsx` has, since a guess here would then be swapped.
 */
export function AdminMatchReportGround() {
  usePublishHeaderSlot(NAMES_PENDING);
  return (
    <div className={ADMIN_REPORT_BOX}>
      <PendingFrame label="match">{null}</PendingFrame>
    </div>
  );
}
