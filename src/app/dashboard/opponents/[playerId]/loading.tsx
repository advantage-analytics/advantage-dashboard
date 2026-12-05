import { PlayerProfileSkeleton } from "@/components/dashboard/loading/player-profile-pending";

/**
 * The opponent profile while its reads land: the roster profile's own
 * skeleton, since the two pages are one layout.
 */
export default function Loading() {
  return <PlayerProfileSkeleton />;
}
