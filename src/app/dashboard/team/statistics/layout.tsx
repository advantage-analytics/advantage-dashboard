import type { ReactNode } from "react";
import { ProfileBodyCache } from "@/components/dashboard/team/player-profile/profile-body-deferred";

/**
 * Holds the team Statistics page's tab bodies across `?tab=` switches,
 * exactly as the roster profile's layout does
 * (`team/roster/[playerId]/layout.tsx`): the page segment is keyed by its
 * search params, this one lives until the reader leaves the page.
 */
export default function TeamStatisticsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <ProfileBodyCache>{children}</ProfileBodyCache>;
}
