import { AdminMatchReportPageSkeleton } from "@/components/admin/matches/admin-report-skeleton";

/**
 * Covers one cheap read, the hint the page's own skeleton is drawn from
 * (`getAdminReportHint`). Without it the route inherited the Matches table's
 * (and before that Today's) rows, then jumped to a full-height report.
 */
export default function AdminMatchReportLoading() {
  return <AdminMatchReportPageSkeleton />;
}
