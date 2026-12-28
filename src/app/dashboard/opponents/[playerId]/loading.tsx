"use client";

import { PlayerProfileSkeleton } from "@/components/dashboard/loading/player-profile-pending";
import { useWorkspace } from "@/components/dashboard/workspace-provider";

/**
 * The opponent profile while its reads land: the roster profile's own
 * skeleton, since the two pages are one layout, less what a personal
 * workspace's opponent does not have (`OpponentProfileRail`, `personal`).
 */
export default function Loading() {
  const { active } = useWorkspace();
  return (
    <PlayerProfileSkeleton
      rail={active.kind === "personal" ? "opponent" : "player"}
    />
  );
}
