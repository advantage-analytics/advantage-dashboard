import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { cleanGuide } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { CleanRail } from "@/components/dashboard/matches/match-detail/film/clean/clean-rail";
import { useCleanSession } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { INERT_FILM_LIST_FILTERS } from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { PointList } from "@/components/dashboard/matches/match-detail/film/point-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { MatchPoint } from "@/lib/data/match-points-server";
import type { Match } from "@/lib/data/types";

import { UNSEEN_POINTS } from "./clean-unseen-points";

/** Check match's own list and menus, on two games of a match. */
const MATCH = {
  id: "unseen",
  tournamentName: "Nonthaburi 3",
  date: "2026-12-10",
  matchType: "Singles",
  player1: { name: "Spencer Johnson" },
  player2: { name: "Marat Sharipov" },
  score: { sets: [{ player1: 6, player2: 4 }], winner: "player1" },
  won: true,
  isUserPlayer1: true,
} as unknown as Match;

const noop = () => {};

function Room() {
  const session = useCleanSession(
    UNSEEN_POINTS as MatchPoint[],
    true,
    "unseen",
    undefined,
    false,
    null,
  );
  const [open, setOpen] = useState<string | null>("g1p1");
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    document.documentElement.dataset.openPoint = open ?? "";
    document.documentElement.dataset.openShot = shot ?? "";
  }, [open, shot]);
  const points = session.points;
  const guide = useMemo(
    () => cleanGuide(session, null, { p1: "Johnson", p2: "Sharipov" }, open),
    [session, open],
  );
  const pick = useCallback((id: string) => {
    setOpen(id);
    setShot(null);
  }, []);
  return (
    <CleanRail
      on
      keys
      session={session}
      openPointId={open}
      playingPointId={null}
      playingShotId={null}
      selectedShotId={shot}
      guide={guide}
      onCheckedOn={(id) =>
        pick(points[points.findIndex((p) => p.id === id) + 1]?.id ?? id)
      }
      onSelectPoint={pick}
      onGoToPoint={pick}
      onSelectShot={setShot}
      onChecked={noop}
      onToggleTarget={noop}
      onLetGo={null}
    >
      {(tools) => (
        <PointList
          tone="dark"
          tools={tools}
          allPoints={points}
          visiblePoints={points}
          filmFilters={INERT_FILM_LIST_FILTERS}
          activePointId={null}
          displayedPointId={open}
          activeStart={0}
          activeEnd={0}
          onSelect={(p) => setOpen(p.id)}
          onToggleSaved={noop}
        />
      )}
    </CleanRail>
  );
}

// The app's Inter comes from next/font, which this page has not got.
document.body.style.fontFamily = "Inter, Helvetica, Arial, sans-serif";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <MatchDataProvider match={MATCH} statsResult={null} points={UNSEEN_POINTS}>
      <div
        style={{
          width: 380,
          height: 760,
          background: "#0d0d0d",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Room />
      </div>
    </MatchDataProvider>
  </TooltipProvider>,
);
