import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { INERT_FILM_LIST_FILTERS } from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { PointErrorTagsProvider } from "@/components/dashboard/matches/match-detail/film/point-error-tags";
import { PointList } from "@/components/dashboard/matches/match-detail/film/point-list";
import { LET_ROW_MATCH, LET_ROW_POINTS } from "./let-row-points";

/**
 * The Video tab's list on a verified match, with the forced/unforced tags
 * provider over a database that lives in this page. `?tagged`: p4 already
 * carries a coach's tag. `?player`: the viewer may read tags, not set them.
 * `?refuse`: the database refuses every write. `?off`: no provider at all.
 */
const query = new URLSearchParams(window.location.search);
const calls: unknown[] = [];
(window as unknown as { tagCalls: unknown[] }).tagCalls = calls;
// `?stale`: a tag left on p1, which a later check turned into a winner.
const rows = query.has("stale")
  ? [
      {
        point_id: "p1",
        kind: "forced",
        tagged_by: "u2",
        tagged_at: "2026-12-22T10:00:00Z",
      },
    ]
  : query.has("tagged")
    ? [
        {
          point_id: "p4",
          kind: "forced",
          tagged_by: "u2",
          tagged_at: "2026-12-22T10:00:00Z",
        },
      ]
    : [];
const supabase = {
  from: () => ({
    select: () => ({ in: async () => ({ data: rows, error: null }) }),
  }),
  rpc: async (name: string, args: unknown) => {
    calls.push([name, args]);
    if (name === "point_error_tag_authors") {
      return {
        data: [{ user_id: "u2", display_name: "Sam Lee" }],
        error: null,
      };
    }
    return { error: query.has("refuse") ? { message: "refused" } : null };
  },
} as unknown as SupabaseClient;

const flagged: string[] = [];
(window as unknown as { flagged: string[] }).flagged = flagged;

const list = (
  <PointList
    allPoints={LET_ROW_POINTS}
    visiblePoints={LET_ROW_POINTS}
    filmFilters={INERT_FILM_LIST_FILTERS}
    activePointId={null}
    activeStart={0}
    activeEnd={0}
    onSelect={() => {
      document.documentElement.setAttribute("data-selected", "1");
    }}
    onToggleSaved={() => {}}
  />
);

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider
    match={LET_ROW_MATCH}
    statsResult={null}
    points={LET_ROW_POINTS}
    letPoints={[]}
  >
    {query.has("off") ? (
      list
    ) : (
      <PointErrorTagsProvider
        supabase={supabase}
        matchId={LET_ROW_MATCH.id}
        pointIds={LET_ROW_POINTS.map((p) => p.id)}
        enabled
        canTag={!query.has("player")}
        judged
        viewerId="u1"
        flag={(point) => flagged.push(point.id)}
      >
        {list}
      </PointErrorTagsProvider>
    )}
  </MatchDataProvider>,
);
