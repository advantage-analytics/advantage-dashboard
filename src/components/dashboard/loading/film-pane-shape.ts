import {
  managesMatchPlaylists,
  type PlaylistWorkspace,
} from "@/components/dashboard/matches/match-detail/report-playlist-rows";
import type { CheckStanding } from "@/components/dashboard/matches/match-detail/film/check-bar";
import { PLAYLIST_PARAM } from "@/components/dashboard/matches/match-detail/report-view";
import { linkNamesPoint } from "@/lib/match-video/point-set";
import type { FilmPaneShape, PlaylistsShape } from "./match-report-pending";

/** Whose match it is, which is all of the match the shape turns on. */
export interface MatchOwner {
  createdBy?: string | null;
  programId?: string | null;
}

/**
 * How the Video view opens, from what is known before it is here: the link
 * and whose match it is. The same rules as `film-tab.tsx`'s (`isCoverUp`,
 * `headedForPoint`): a playlist's link opens on it, a point's on the point,
 * and anything else on All points, for the match's own workspace.
 */
export function filmPaneShape({
  match,
  viewer,
  active,
  available,
  search,
  headedForPoint = false,
  playlistCount = 0,
  checkBar,
}: {
  match: MatchOwner;
  viewer: { id: string } | undefined;
  active: Pick<PlaylistWorkspace, "kind" | "role">;
  available: readonly PlaylistWorkspace[] | undefined;
  search: Pick<URLSearchParams, "get"> | null;
  /** A statistic's cut is on its way to the tab, which no link says. */
  headedForPoint?: boolean;
  playlistCount?: number;
  checkBar: CheckStanding | null;
}): { film: FilmPaneShape; playlists: PlaylistsShape } {
  const manages = managesMatchPlaylists(match.programId, active, available);
  // `point_in_my_workspace`: the match's creator, or anyone on its team.
  const inWorkspace =
    (viewer !== undefined && match.createdBy === viewer.id) ||
    Boolean(
      match.programId && available?.some((w) => w.id === match.programId),
    );
  const playlist = Boolean(search?.get(PLAYLIST_PARAM));
  const point = headedForPoint || linkNamesPoint(search);
  const opening = point
    ? "point"
    : playlist
      ? "playlist"
      : inWorkspace
        ? "all-points"
        : "none";
  return {
    film: {
      checkBar,
      opening,
      writes: opening === "point" ? inWorkspace : opening !== "none" && manages,
    },
    playlists: { count: playlistCount, manages, open: playlist },
  };
}
