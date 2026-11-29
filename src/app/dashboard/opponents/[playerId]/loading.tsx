import { PlayerProfileSkeleton } from "@/components/dashboard/loading/player-profile-pending";

/**
 * The scouting profile while its reads land: the roster profile's own
 * skeleton, since the two pages are one frame — the rail's bars, the real
 * Statistics · Visualizations rows, and the pane for the view in `?tab=`.
 */
export default function Loading() {
  return <PlayerProfileSkeleton scouted />;
}
