import { PlayerProfileSkeleton } from "@/components/dashboard/loading/player-profile-pending";

/**
 * The team Statistics page while its reads land: the roster profile's
 * skeleton (`player-profile-pending.tsx`), the two pages being one layout,
 * with the team rail's block — the crest square, name and squad line, Record
 * and Roster — its three links, and the pane for the view in `?tab=`.
 */
export default function Loading() {
  return <PlayerProfileSkeleton rail="team" />;
}
