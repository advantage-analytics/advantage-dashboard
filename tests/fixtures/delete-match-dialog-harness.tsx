import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DeleteMatchDialog } from "@/components/dashboard/matches/match-actions/delete-match-dialog";
import { HarnessBoundary } from "./admin-team-harness-boundary";

/**
 * The match delete confirm in a real browser, open from the start. `?id=` is
 * the match it deletes; the address' path is the page it was opened on, which
 * `usePathname()` reads. The spec answers `DELETE /api/matches/:id` itself.
 * `tests/match-deleted-analytics.spec.ts` bundles this.
 */
const matchId = new URLSearchParams(location.search).get("id") ?? "";

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <DeleteMatchDialog
      matchId={matchId}
      matchLabel="Player vs Opponent"
      open={open}
      onOpenChange={setOpen}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <HarnessBoundary>
    <Harness />
  </HarnessBoundary>,
);
document.documentElement.dataset.hydrated = "true";
