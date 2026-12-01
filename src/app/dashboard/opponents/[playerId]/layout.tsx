import type { ReactNode } from "react";
import { ProfileBodyCache } from "@/components/dashboard/team/player-profile/profile-body-deferred";

/**
 * Holds the opponent profile's tab bodies across `?tab=` switches, exactly as
 * the roster profile's layout does (`team/roster/[playerId]/layout.tsx`): the
 * page segment is keyed by its search params, this one by `[playerId]` alone.
 */
export default function OpponentProfileLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <ProfileBodyCache>{children}</ProfileBodyCache>;
}
