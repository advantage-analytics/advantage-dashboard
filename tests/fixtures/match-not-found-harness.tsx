import { createRoot } from "react-dom/client";
import NotFound from "@/app/dashboard/matches/(detail)/not-found";
import { HarnessBoundary } from "./admin-team-harness-boundary";

/**
 * The match detail's "Match not found" screen in a real browser, through the
 * `(detail)` group's file: the one `[matchId]/layout.tsx` raises not-found
 * into for a match the viewer cannot read. The address' last segment stands
 * in for `matchId`. `tests/match-not-found-analytics.spec.ts` bundles this.
 */
(window as unknown as { harnessParams: Record<string, string> }).harnessParams =
  { matchId: decodeURIComponent(location.pathname.split("/").pop() ?? "") };

createRoot(document.getElementById("root")!).render(
  <HarnessBoundary>
    <NotFound />
  </HarnessBoundary>,
);
document.documentElement.dataset.hydrated = "true";
