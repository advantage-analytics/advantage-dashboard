"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { SearchX } from "lucide-react";
import { ErrorState } from "@/components/dashboard/matches/error-state";
import { isUuid } from "@/lib/admin/validation";
import { track } from "@/lib/analytics";

/**
 * Also the `(detail)` group's not-found (`../not-found.tsx` re-exports it),
 * which is the one a missing or unreadable match reaches: `layout.tsx` raises
 * it. `useParams()` reads the whole URL's params, so `matchId` is there either
 * way.
 */
export default function NotFound() {
  const matchId = useParams<{ matchId?: string }>()?.matchId;

  useEffect(() => {
    track("match_not_found", { match_id: isUuid(matchId) ? matchId : null });
  }, [matchId]);

  return (
    <ErrorState
      icon={SearchX}
      title="Match not found"
      description="This match doesn't exist or has been removed from your library."
      primaryAction={{
        type: "link",
        label: "Back to matches",
        href: "/dashboard/matches",
      }}
    />
  );
}
