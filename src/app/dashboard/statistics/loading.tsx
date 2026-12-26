import { PlayerProfileSkeleton } from "@/components/dashboard/loading/player-profile-pending";

/**
 * The personal Statistics page while its reads land: the roster profile's
 * skeleton (`player-profile-pending.tsx`), the two pages being one layout,
 * with the personal rail's block — avatar and name, no facts list — and the
 * pane for the view in `?tab=`.
 */
export default function Loading() {
  return <PlayerProfileSkeleton rail="personal" />;
}
