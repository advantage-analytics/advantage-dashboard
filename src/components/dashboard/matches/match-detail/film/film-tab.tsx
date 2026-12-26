"use client";

import { track } from "@/lib/analytics";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";

import type { MatchPoint } from "@/lib/data/match-points-server";
import type { MatchVideo } from "@/lib/data/match-video-server";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { createClient } from "@/lib/supabase/client";
import type { DistanceUnit } from "@/lib/format/distance";
import {
  linkNamesPoint,
  parsePointSet,
  parsePointSetLabel,
  pointSetQuery,
  POINT_SET_LABEL_PARAM,
  POINT_SET_PARAM,
} from "@/lib/match-video/point-set";

import { FilmEmptyState } from "./film-empty-state";
import { FilmSkipDeadHint } from "./film-skip-dead-hint";
import { FilmPlayer, type FilmPlayerHandle } from "./film-player";
import { PointList } from "./point-list";
import { useReadPointNotes } from "./use-read-point-notes";
import { roomParam, writeCheckIntroSeen } from "./film-room-prefs";
import { scoreColumns } from "./film-score";
import {
  activeShotAt,
  shotStops as buildShotStops,
  stepShot,
  type ShotStop,
} from "./film-shots";
import {
  FilmPointCard,
  flaggedPointOf,
  type NotesThread,
} from "./film-point-card";
import { isCoverUp, useCoverRequest } from "./use-cover-request";
import { usePointNotes } from "./use-point-notes";
import { PointErrorTagsProvider } from "./point-error-tags";
import { useOptionalPointReport } from "@/components/dashboard/matches/match-detail/point-report-context";
import {
  activeStopAt,
  displayedPointId as displayedPointOf,
  nowPlayingOf,
  type PointFocus,
} from "./film-timeline";
import { usePublishFilmHead } from "@/components/dashboard/matches/match-detail/film-head-context";
import { useOptionalMatchPlaylists } from "@/components/dashboard/matches/match-playlists-context";
import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { playlistFilterStep } from "@/components/dashboard/matches/match-detail/report-view";
import { usePendingFilmCut } from "@/components/dashboard/matches/match-detail/film-cut-context";
import {
  bandLabelsOf,
  hasActiveMatchFilters,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  FILTER_RAIL_ID,
  FilterRail,
  FilterRailProvider,
  useFilterRailHost,
} from "@/components/dashboard/matches/match-detail/match-filters/filter-rail";
import {
  EMPTY_MATCH_FILTERS,
  filtersEqual,
  type MatchFilters,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import type { LandedFilmCut } from "@/components/dashboard/matches/match-detail/film-cut-context";
import { FilmFilterStrip } from "./film-filter-strip";
import { useAttachmentPlayback } from "./use-attachment-playback";
import {
  FilmReadOnlyContext,
  sharedNotesThread,
  useFilmReadOnly,
} from "./film-read-only";
import { useFilmFilterContext } from "./use-film-filter-context";
import {
  filmDraftCount,
  filmListPoints,
  landFilmCut,
  parseLegacyFilmQuery,
  stripLegacyFilmQuery,
  withLegacyFilters,
  type FilmListFilters,
  type FilmLocalFilters,
  type FilmPlaylistLayer,
} from "./film-list-filters";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import {
  sharedNotesByPoint,
  type SharedNote,
} from "@/lib/data/match-share-format";
import type { FilmRoomEntry } from "./film-fullscreen";
import {
  allPointsOpeningOf,
  playlistOpeningOf,
  staffRoleLabel,
} from "./film-room-opening";
import type { RoomNotes } from "./film-room-notes";
import { usePlaylistWrites } from "./add-to-playlist-menu";
import { PlaylistRemovalProvider } from "./playlist-removal";
import { usePlaylistNotes } from "@/components/dashboard/matches/playlist-notes-context";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { PhoneFilmPlayer } from "./phone-film-player";
import { useCleanRequest } from "./clean/clean-request-context";
import type { CleanKit } from "./clean/clean-kit";
import { isNotAPoint } from "./clean/not-a-point";
import { FilmFramePending } from "@/components/dashboard/loading/film-frame-pending";
import { hasCheckBar, hasSavedChecks as savedChecks } from "./check-bar";
import { packRows } from "@/lib/services/labels/clean-save-wire";

// The room is a screenful of its own — the overlay, the drawer, the transport
// and the track — and most visits to a match never open it. Loading it on the
// click keeps that weight off every match page's bundle.
const loadFilmFullscreen = () =>
  import("./film-fullscreen").then((m) => m.FilmFullscreen);
const FilmFullscreen = dynamic(loadFilmFullscreen, { ssr: false });

// Check match is most of the film room's code and only a match's checker (its
// owner, or an admin) uses it, so it is a chunk of its own: this wrapper owns
// the cleaning session and hands it, with the parts that draw it, to the
// same `FilmRoom` everyone else gets (`clean/clean-kit.ts`).
// `lazy`, not `dynamic`: its skeleton is the page's own (`pending`), which a
// `dynamic` loader has no props to draw.
const FilmRoomWithClean = lazy(() =>
  import("./clean/film-tab-clean").then(
    (m) => ({ default: m.FilmRoomWithClean }),
    // The chunk did not load (a flaky network, a retired deploy): the room
    // still plays, without Check match, which a reload brings back.
    () => ({ default: FilmRoom }),
  ),
);

/** One frozen `follow`, so re-following while following changes no identity. */
const FOLLOW: PointFocus = { mode: "follow" };

/**
 * The Film room tab (artboard 46c with a video, 46d without), plus the
 * fullscreen room it opens into.
 *
 * This component owns the state the player, the list and the fullscreen have
 * to agree on: the points and their saved flags, the applied filter, and the
 * report player's playhead. The children stay dumb about each other —
 * the list asks for a seek, the player reports where it got to, and the
 * mapping from a playhead position to "which row is playing" happens once,
 * over the whole timeline, in `film-timeline.ts`.
 *
 * Every time here is on the FILM clock (the trimmed file we serve); points
 * are converted from the recording's clock once, in `filmStops`.
 */

export function FilmTab({
  video,
  unit,
  readOnly: readOnlyProp = false,
  playbackEndpoint: playbackEndpointProp,
  sharedNotes,
  layout = "report",
  poster = null,
  onPlayed,
  pending,
}: {
  /**
   * The Video pane's skeleton, drawn while a checker's cleaning chunk loads
   * (`FilmRoomWithClean`): the same one the page shows while this tab's own
   * chunk loads, so the pane does not change shape between the two. The
   * match page passes `FilmPaneLoading`; without one the player's frame
   * stands in.
   */
  pending?: ReactNode;
  video: MatchVideo | null;
  /**
   * The public share page (`/m/[token]`): a reader with a link and no
   * account. The room plays, steps and filters as it does on the dashboard
   * and loses everything that writes or needs a session — bookmarks, the
   * ball-path fetch (`film-read-only.ts`).
   *
   * This prop is also what marks the room a SHARED LINK (plays are counted
   * for analytics, a refused renewal blames the link). A read-only mount that
   * is not one — the sample, the admin report — leaves it off and is
   * read-only through the report's `meta.readOnly` instead.
   */
  readOnly?: boolean;
  /**
   * Where the player renews its playback URL. Only the sample match has
   * one (`/api/sample-match/video`); a real match's URL is not renewed.
   */
  playbackEndpoint?: string;
  /**
   * The staff notes a share link carries (`getSharedMatchData().staffNotes`),
   * read in the This point card with no reply field. Only `/m/[token]` passes
   * them; everywhere else the card's notes come from the workspace's own read
   * (`usePointNotes`), or not at all on a read-only report.
   */
  sharedNotes?: readonly SharedNote[];
  /**
   * The viewer's Units preference (Stage 2C), from the match page. Threaded
   * as a PROP rather than read off `useMatchReport()`: the film subtree
   * deliberately REQUIRES no report context (its own browser harness
   * mounts it with only the workspace and match-data providers — the two
   * facts below are read through the non-throwing variant for that reason),
   * and shot speeds are the one film value the preference changes.
   */
  unit: DistanceUnit;
  /**
   * `phone`: the shared link's phone page. Only the film, as the phone's own
   * player (`PhoneFilmPlayer`), and the room it opens, at its phone sizes —
   * no list, card or filter rail beside it. The state underneath is this
   * tab's, unchanged.
   */
  layout?: "report" | "phone";
  /** The phone film's still before it plays. */
  poster?: string | null;
  /** Every play of the phone film, with its position, for the page's count. */
  onPlayed?: (positionSec: number) => void;
}) {
  // The two report facts the room needs, read ONCE here through the
  // non-throwing variant and handed down as props, the same way `unit` is:
  // the harness mounts this tab with no report provider, where both take a
  // real match's defaults. `readOnly` (the share page, the sample match)
  // turns every write off — the bookmark and the ball-paths fetch;
  // `playbackEndpoint` is where the sample's
  // credential is renewed, since its placeholder id names no `/api/matches`
  // row.
  // The share page says so by prop (it mounts no report provider of its
  // own meta); the sample says so through the report's meta.
  const report = useOptionalMatchReport();
  const readOnly = readOnlyProp || (report?.meta.readOnly ?? false);
  const playbackEndpoint =
    playbackEndpointProp ?? report?.meta.playbackEndpoint ?? null;
  // The open playlist (`?pl=`, the report's state) and the way back to All
  // points. Read here with the other report facts; with no report provider
  // (the harness, a bare mount) there is no playlist.
  const openPlaylist = report?.state.openPlaylist ?? null;
  const leavePlaylist = report?.actions.clearPlaylist;
  const playlistReopens = report?.state.playlistReopens ?? 0;
  const allPointsOpens = report?.state.allPointsOpens ?? 0;
  // Only a viewer who may check this match loads the cleaning model.
  const Room = useCleanRequest().canClean ? FilmRoomWithClean : FilmRoom;

  // The filters drawer's open state lives with the room, so a switch to
  // another view (which unmounts this tab) always leaves it shut.
  if (video) {
    return (
      <FilmReadOnlyContext value={readOnly}>
        <FilterRailProvider>
          {/* Only a checker's room is lazy; the boundary costs the rest
              nothing. */}
          <Suspense fallback={pending ?? <FilmFramePending />}>
            <PlaylistRemovalProvider playlist={openPlaylist}>
              <Room
                video={video}
                unit={unit}
                playbackEndpoint={playbackEndpoint}
                sharedLink={readOnlyProp}
                sharedNotes={sharedNotes}
                openPlaylist={openPlaylist}
                leavePlaylist={leavePlaylist}
                playlistReopens={playlistReopens}
                allPointsOpens={allPointsOpens}
                layout={layout}
                poster={poster}
                onPlayed={onPlayed}
              />
            </PlaylistRemovalProvider>
          </Suspense>
        </FilterRailProvider>
      </FilmReadOnlyContext>
    );
  }
  // The empty state honours `readOnly` the same way the room does: it keeps
  // its sentence and drops its offer.
  return <FilmEmptyState readOnly={readOnly} />;
}

/** `FilmRoom`'s props as `FilmTab` passes them: everything but the kit. */
export type FilmRoomProps = Omit<Parameters<typeof FilmRoom>[0], "cleanKit">;

export function FilmRoom({
  cleanKit = null,
  video,
  unit,
  playbackEndpoint,
  sharedLink,
  sharedNotes,
  openPlaylist,
  leavePlaylist,
  playlistReopens,
  allPointsOpens,
  layout,
  poster,
  onPlayed,
}: {
  /**
   * Check match, for a viewer who may check (`FilmRoomWithClean`); null for
   * everyone else, who then has no cleaning session at all.
   */
  cleanKit?: CleanKit | null;
  video: MatchVideo;
  /** `FilmTab`'s `sharedNotes`: a share link's staff notes. */
  sharedNotes?: readonly SharedNote[];
  /**
   * The open playlist, or null for All points (`MatchReportState`). Applied
   * as the list's fifth layer: only its points, in match order, under every
   * filter (`film-list-filters.ts`).
   */
  openPlaylist: MatchPlaylist | null;
  /** `clearPlaylist`: back to All points. Absent with no report. */
  leavePlaylist?: () => void;
  /** Moves when the open playlist is chosen again (`MatchReportState`). */
  playlistReopens: number;
  /** Presses of the rail's All points row (`allPointsOpens`). */
  allPointsOpens: number;
  layout: "report" | "phone";
  poster: string | null;
  onPlayed?: (positionSec: number) => void;
  unit: DistanceUnit;
  /**
   * The public share page (`FilmTab`'s own `readOnly` prop), as opposed to
   * a report that is read-only for another reason — the sample. Only a
   * shared link's refused renewal means "the link stopped carrying the
   * video"; the sample's means what it means anywhere else.
   */
  sharedLink: boolean;
  /**
   * Where the player renews its playback URL, resolved by `FilmTab`: the
   * sample's `/api/sample-match/video`, or `null` for a real match.
   */
  playbackEndpoint: string | null;
}) {
  const readOnly = useFilmReadOnly();
  // The points and their saved flags come from `MatchDataProvider`, not from
  // a `useState` here: `MatchReportWhen` UNMOUNTS this view when the viewer
  // switches to Statistics or Shots, so state held here would be re-seeded
  // from the page's original server render on the way back and every bookmark
  // toggled since would disappear. `pointsRef` is the provider's
  // always-current copy of the same array, for the write path below.
  const { match, points, pointsRef, setPoints, letPoints } = useMatchData();
  const sides = useMatchSides();
  const supabase = useMemo(() => createClient(), []);
  const playerRef = useRef<FilmPlayerHandle>(null);
  // `--film-t` is written here, so the player's bar and the list's playing
  // rule both move every frame.
  const clockRef = useRef<HTMLDivElement>(null);

  // `useSearchParams()` can be null outside a Next router (the playback
  // harness mounts this with a bare createRoot); the legacy parse tolerates
  // that.
  const searchParams = useSearchParams();

  /*
   * The list's filters, in three layers ANDed together
   * (`film-list-filters.ts`):
   *
   * - `shared` — the report's `MatchFilters`, held by `MatchFiltersProvider`
   *   ABOVE the view switch and mirrored to `?f=` there. The quick menu, the
   *   Advanced panel and a landed statistic's cut write it.
   * - `remainder` — a landed cut's Film-only extras and label, held by the
   *   same provider beside `shared`, so the two survive a trip to Statistics
   *   and back together.
   * - `savedOnly` — the viewer's bookmarks, Film only, and the one layer
   *   held here: `MatchReportWhen` unmounts this view on a switch, so it
   *   resets when the viewer leaves Video.
   */
  const {
    filters: shared,
    setFilters: setShared,
    clearFilters,
    filteredPoints: sharedPoints,
    filmRemainder: remainder,
    setFilmRemainder,
  } = useMatchFilters();
  // The shared context plus the match's lob shots, for a landed Net game or
  // Lob cut (`useFilmFilterContext`).
  const filterContext = useFilmFilterContext();
  // Stable across a playback tick, so the memo'd filter strip that reads it
  // does not re-render on every `currentTime` update.
  const bandLabels = useMemo(
    () => bandLabelsOf(filterContext),
    [filterContext],
  );
  const [savedOnly, setSavedOnly] = useState<boolean>(
    // Never on a shared link: its reader has no bookmarks, so a pasted
    // `?saved` would open on "You haven't saved a point yet".
    () => !readOnly && (parseLegacyFilmQuery(searchParams)?.savedOnly ?? false),
  );
  /*
   * The fourth layer (`film-list-filters.ts`): a point set — the Ask "Show
   * me" action's queue, or a shared link's preset — by point number
   * (`lib/match-video/point-set.ts`). Film only, like `savedOnly`, and held
   * here for the same reason; mirrored to `?pn=` while applied (the same
   * native-history write the room param uses, so the film never reloads)
   * and seeded from it on arrival below, so a reload or a forwarded link
   * opens the same points.
   */
  const [pointSet, setPointSetState] = useState<readonly number[] | null>(null);
  // The set's words, from `?pnl=` beside `?pn=`; any change to the set
  // drops them (`setPointSet`, `pointSetQuery`).
  const [pointSetLabel, setPointSetLabel] = useState<string | null>(null);
  const writePointSetParam = useCallback((next: readonly number[] | null) => {
    const current = window.location.search.replace(/^\?/, "");
    const after = pointSetQuery(current, next);
    if (after === current) return;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${after ? `?${after}` : ""}${window.location.hash}`,
    );
  }, []);
  const setPointSet = useCallback(
    (next: readonly number[] | null) => {
      setPointSetState(next && next.length > 0 ? next : null);
      setPointSetLabel(null);
      writePointSetParam(next);
    },
    [writePointSetParam],
  );
  /*
   * The fifth layer: the open playlist, as ids already loaded with the match
   * (`MatchPlaylist.pointIds`). Not state here and not in the URL by this
   * tab — the report owns `?pl=` — so choosing one asks nothing of the
   * server: the list filters through a `Set` of these ids during render
   * (`filmListPoints`). The layer keeps its identity while the playlist
   * does, so the memoized list and strip skip a playback tick.
   */
  const playlist = useMemo<FilmPlaylistLayer | null>(
    () =>
      openPlaylist
        ? {
            id: openPlaylist.id,
            name: openPlaylist.name,
            pointIds: openPlaylist.pointIds,
          }
        : null,
    [openPlaylist],
  );
  // The tab's own layers (Saved only, an Ask point set) follow the playlist
  // rule too: a playlist starts clean, All points gets them back on the way
  // out. The shared filters are swapped above the view switch
  // (`usePlaylistFilterSwap` in `MatchReportProvider`); these reset when the
  // tab unmounts anyway, so the copy lives here.
  const playlistId = playlist?.id ?? null;
  // The list just opened (a playlist, or null for All points), waiting to be
  // cued (below, once it is clean and the film can seek).
  const [cueFor, setCueFor] = useState<{ playlistId: string | null } | null>(
    null,
  );
  const shownPlaylistId = useRef(playlistId);
  // The rail's All points row pressed: its cover comes up. Already on All
  // points it starts clean too; coming out of a playlist, the effect below
  // brings back what the playlist set aside (so this one runs before it, while
  // the ref still names the playlist).
  const seenAllPointsOpens = useRef(allPointsOpens);
  useLayoutEffect(() => {
    if (seenAllPointsOpens.current === allPointsOpens) return;
    seenAllPointsOpens.current = allPointsOpens;
    if (shownPlaylistId.current === null) {
      setSavedOnly(false);
      setPointSet(null);
    }
    setCueFor({ playlistId: null });
  }, [allPointsOpens, setPointSet]);
  const keptLocal = useRef<{
    savedOnly: boolean;
    pointSet: readonly number[] | null;
    pointSetLabel: string | null;
  } | null>(null);
  useLayoutEffect(() => {
    const step = playlistFilterStep(shownPlaylistId.current, playlistId);
    shownPlaylistId.current = playlistId;
    if (step === null) return;
    if (step === "set-aside") {
      keptLocal.current ??= { savedOnly, pointSet, pointSetLabel };
      setSavedOnly(false);
      setPointSet(null);
      setCueFor({ playlistId });
    } else if (step === "restore") {
      const kept = keptLocal.current;
      keptLocal.current = null;
      setSavedOnly(kept?.savedOnly ?? false);
      setPointSetState(kept?.pointSet ?? null);
      setPointSetLabel(kept?.pointSetLabel ?? null);
      writePointSetParam(kept?.pointSet ?? null);
    } else {
      setSavedOnly(false);
      setPointSet(null);
      setCueFor({ playlistId });
    }
    // Only a change of playlist moves the layers; their own values are read
    // at that moment, not watched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistId]);
  // The open playlist's row pressed again: it starts over, as if just opened.
  // Read against the count this mount began with, so coming back from another
  // tab does not count as a press.
  const seenReopens = useRef(playlistReopens);
  useLayoutEffect(() => {
    if (seenReopens.current === playlistReopens) return;
    seenReopens.current = playlistReopens;
    setSavedOnly(false);
    setPointSet(null);
    setCueFor({ playlistId });
  }, [playlistReopens, playlistId, setPointSet]);
  // The pure input shape the list's rules take.
  const local = useMemo<FilmLocalFilters>(
    () => ({
      remainder,
      savedOnly,
      pointSet,
      playlistPointIds: playlist?.pointIds ?? null,
    }),
    [remainder, savedOnly, pointSet, playlist],
  );
  // Old links carry the pre-T7 quick cut as `cut=break|saved` and
  // `serve=you|opp`. They still open the same cut: Break points and the
  // server fold into the shared filters (which then mirror to `?f=`), saved
  // seeded `savedOnly` above — and the two params are stripped, as `?f=` owns
  // them now. Native history, no router call: Next keeps `useSearchParams`
  // in sync with `replaceState` and nothing refetches, so the film neither
  // pauses nor reloads (node_modules/next/dist/docs/01-app/02-guides/
  // single-page-applications.md, "Using the native History API"). `null`
  // state, as `MatchFiltersProvider` explains. Reads `window.location.search`
  // rather than the hook, so once stripped this is a no-op.
  useEffect(() => {
    const legacy = parseLegacyFilmQuery(
      new URLSearchParams(window.location.search),
    );
    if (!legacy) return;
    setShared(withLegacyFilters(shared, legacy));
    const next = stripLegacyFilmQuery(
      window.location.search.replace(/^\?/, ""),
    );
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`,
    );
  }, [shared, setShared]);
  const clearAll = useCallback(() => {
    clearFilters();
    setFilmRemainder(null);
    setSavedOnly(false);
    setPointSet(null);
  }, [clearFilters, setFilmRemainder, setPointSet]);
  // The cover in the This point card (`use-cover-request.ts`).
  const mainIdea = useOptionalMatchPlaylists()?.mainIdea;
  const coverAsk = useCoverRequest();
  const clearCoverAsk = coverAsk.clear;
  const showCover = coverAsk.showFor;
  // Opening Video shows All points' cover, unless this visit is on its way to
  // a point: a point's link, an Ask point set or a statistic's cut.
  const pendingCut = usePendingFilmCut();
  const [headedForPoint, setHeadedForPoint] = useState(
    () => pendingCut !== null || linkNamesPoint(searchParams),
  );
  // ONE object for both `PointList` mounts — this column and the room's
  // drawer — so the two can never show different cuts.
  const filmFilters = useMemo<FilmListFilters>(
    () => ({
      shared,
      setShared,
      remainder,
      savedOnly,
      setSavedOnly,
      pointSet,
      pointSetLabel,
      setPointSet,
      playlist,
      leavePlaylist,
      clearAll,
    }),
    [
      shared,
      setShared,
      remainder,
      savedOnly,
      pointSet,
      pointSetLabel,
      setPointSet,
      playlist,
      leavePlaylist,
      clearAll,
    ],
  );
  // Stable across a playback tick (`currentTime` re-renders this component
  // ~4x/second) so `FilmFilterStrip`'s own `memo` actually skips re-rendering
  // it between filter changes.
  const filmStripNames = useMemo(
    () => ({ you: sides.you.shortName, opponent: sides.opp.shortName }),
    [sides.you.shortName, sides.opp.shortName],
  );
  // "Advanced filters…" opens the 340px filters sheet on the window's edge
  // (`FilterRail`, rendered at the end of this view). The room's own drawer
  // keeps its in-column panel.
  const filterRail = useFilterRailHost();
  const [currentTime, setCurrentTime] = useState(0);
  const [room, setRoom] = useState<
    (FilmRoomEntry & { clean?: boolean; fromCover?: boolean }) | null
  >(null);
  // Clean match (prototype): the cleaner's edits, held here so they outlive
  // the room for this visit, and applied only while the room is cleaning — so
  // the stops, the board and the court follow them there, and the report
  // around it never sees them. Nothing is saved.
  const cleanRequest = useCleanRequest();
  // The session is the kit's (`FilmRoomWithClean`), which also reads the
  // vendor's ball calls once the room opens: told here when it does.
  const clean = cleanKit?.session ?? null;
  const roomIsOpen = room !== null;
  const reportRoomOpen = cleanKit?.onRoomOpen;
  useEffect(() => {
    reportRoomOpen?.(roomIsOpen);
  }, [reportRoomOpen, roomIsOpen]);
  const cleaning = room?.clean === true;
  const reportCleaning = cleanKit?.onCleaning;
  useEffect(() => {
    reportCleaning?.(cleaning);
  }, [reportCleaning, cleaning]);
  // The room's film follows the edits, cleaning or watching again after it;
  // the report around it stays Advantage's until edits are saved.
  // With nothing edited they are the report's own array, so starting to clean
  // hands the film nothing new to work out. Endings filled in for points
  // checked earlier count: their titles are what the room says it filled.
  const showsEdits =
    room !== null &&
    clean !== null &&
    (clean.changed > 0 || clean.filledIn.length > 0 || clean.compare !== null);
  // Done, what was called "not a point" is out of the match.
  const filmPoints = useMemo(() => {
    const edited = clean?.points;
    if (!showsEdits || !edited) return points;
    if (cleaning || !edited.some(isNotAPoint)) return edited;
    return edited.filter((p) => !isNotAPoint(p));
  }, [showsEdits, cleaning, clean?.points, points]);
  // Follow the film, or hold the point being read (T17 design). Owned HERE,
  // not by the room or the list: the room unmounts on exit and `PointList`
  // is mounted twice (shell column and room drawer), while this view is what
  // `MatchReportWhen` unmounts on tab-leave — so the state outlives the room
  // opening and closing and resets to `follow` with no reset code. Never
  // persisted: neither localStorage nor the URL.
  const [pointFocus, setPointFocus] = useState<PointFocus>(FOLLOW);
  const holdPoint = useCallback(
    (pointId: string | null) => setPointFocus({ mode: "held", pointId }),
    [],
  );
  const followPlayback = useCallback(() => setPointFocus(FOLLOW), []);
  // A Statistics click-through lands on a rally playing, so it starts without
  // a second press, and holds its row.
  const landOnStop = useCallback(
    (stop: { start: number; point: { id: string } }) => {
      playerRef.current?.seekTo(stop.start);
      playerRef.current?.play();
      setHeadedForPoint(true);
      holdPoint(stop.point.id);
    },
    [holdPoint],
  );
  // Fetch the room's code once the tab is idle, so the fullscreen glyph opens
  // it on the click rather than after a network round trip with nothing on
  // screen. Still off the page's first load. A failed fetch here changes
  // nothing on screen, so it is swallowed rather than left an unhandled
  // rejection. It is not retried: the bundler keeps a failed chunk load, so the
  // click then fails the same way through `dynamic` and reaches the route's
  // error boundary, which is where a load the viewer asked for should report.
  useEffect(() => {
    const warm = () => {
      loadFilmFullscreen().catch(() => {});
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = globalThis.setTimeout(warm, 1500);
    return () => globalThis.clearTimeout(id);
  }, []);

  /**
   * The credential, and the clock it implies.
   *
   * ONE hook for the whole room, not one per surface: a second controller
   * would be a second timer, a second recovery budget and — the part that
   * shows — a second `generation`, so the report player and the fullscreen
   * room could end up holding two different URLs for the same match.
   *
   * It is also the only clock now. `filmClock(video)` used to be built here
   * and `filmStops` derived from it, which was correct right up until a
   * correction arrived: the hook would rebuild its stops on the NEW offset
   * while this component kept deriving the old ones, and the two would
   * disagree about where every point is. The hook holds them both, and the
   * Advantage Intelligence lineage gets the same two values out of its
   * passthrough branch, built from exactly the same `filmClock` fields.
   */
  const playback = useAttachmentPlayback({
    matchId: match.id,
    video,
    points: filmPoints,
    endpoint: playbackEndpoint,
  });
  const problem = playback.problem;
  const clock = playback.clock;
  const stops = playback.stops;
  const {
    generation,
    resume,
    resumeApplied,
    reportTime,
    reportPlaying,
    reportLoadFailure,
    reportPlayRejected,
    retry,
  } = playback;

  // Whether the film is running, for the rail scoreboard's word. Whichever
  // player is being watched reports it: the report player goes silent while
  // the room is up (`background`). A refused play fires no `pause`, so it has
  // to say so too; an exit mid-hand-off is handled in `exitRoom`.
  const [filmPlaying, setFilmPlaying] = useState(false);
  const handlePlaybackPlaying = useCallback(
    (playing: boolean) => {
      setFilmPlaying(playing);
      reportPlaying(playing);
      // However it was started, the film playing is a point playing: the
      // playlist's cover gives way to it.
      if (playing) clearCoverAsk();
    },
    [reportPlaying, clearCoverAsk],
  );
  const handlePlayRejected = useCallback(() => {
    setFilmPlaying(false);
    reportPlayRejected();
  }, [reportPlayRejected]);

  /**
   * The first `play` of each loaded source, from whichever surface fired it.
   * Both players report their own first play per generation; this ref makes
   * it once per generation across the two, so opening the room on a film that
   * is already playing does not count it twice.
   */
  const analyticsGenerationRef = useRef<number | null>(null);
  const recordFirstPlay = useCallback(
    (played: number, positionSec: number) => {
      // Analytics counts shared-link plays too; only the sample (read-only
      // but not a shared link) is a demo, not a play anyone chose.
      if (
        (!readOnly || sharedLink) &&
        analyticsGenerationRef.current !== played
      ) {
        analyticsGenerationRef.current = played;
        track("video_played", {
          match_id: match.id,
          position_sec: Math.round(positionSec),
        });
      }
    },
    [match.id, readOnly, sharedLink],
  );

  /**
   * The resume intent: handed to the players, then given back to the hook.
   *
   * T25's note 1 — `resume` must be consumed with `resumeApplied()` or the
   * intent is re-offered on every render. It is consumed HERE rather than in a
   * player because both players may need it: the room mounts over a report
   * player that is still alive, and whichever called `resumeApplied()` first
   * would take it from the other. The order works out because child effects
   * run before the parent's: each player has already copied the intent into
   * its own landing ref by the time this runs. `install()` emits the new
   * `generation` and the intent in ONE snapshot, so the players receive both on
   * the same render — the remount and the instruction never arrive apart.
   *
   * T25's note 2 — `realign: true` means the stops were rebuilt and `filmTime`
   * is a resolved point start, so the point list's SELECTION has to move, not
   * just the playhead. It moves here rather than waiting for the element to
   * load and report back: a corrected alignment that took a while to fetch
   * would otherwise leave the list highlighting a row the new stops no longer
   * put the playhead inside.
   */
  useEffect(() => {
    if (!resume) return;
    if (resume.realign) {
      // The controller IS the external system this effect subscribes to, and
      // this is its update arriving — not a render cascading into itself. It
      // runs once per installed credential, never per frame.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCurrentTime(resume.filmTime);
    }
    resumeApplied();
  }, [resume, resumeApplied]);

  // The list, ↑/↓ and prev/next all walk this: the shared filters' points
  // AND the remainder's extras AND the saved toggle. A landed cut is the
  // same two predicates the report's cards count "Watch all N" with, so N
  // is what lands here when nothing else is applied.
  const filteredPoints = useMemo(
    () => filmListPoints(sharedPoints, local, filterContext),
    [sharedPoints, local, filterContext],
  );
  // The strip's "Add to playlist": the listed points' ids, kept stable
  // across playback renders so the memoised strip skips them.
  const filteredPointIds = useMemo(
    () => filteredPoints.map((p) => p.id),
    [filteredPoints],
  );
  // The filters drawer's live count: what this list would show if the draft
  // replaced the shared filters, under the same remainder and saved toggle.
  const countForDraft = useCallback(
    (draft: MatchFilters) =>
      filmDraftCount(points, draft, local, filterContext),
    [points, local, filterContext],
  );

  // A cut change that removes the held point leaves no row to hold: back to
  // following. A cut that keeps it changes nothing. An effect, not a derived
  // value: the hold is an event the viewer made, and the cut dropping its
  // point is the one thing that undoes it besides the viewer — it runs once
  // per cut change, never per frame.
  //
  // A null hold (a hand scroll with no point displayed, T25) survives every
  // cut: it has no row for the cut to drop, and what it holds — the scroll
  // position — is the viewer's, not the cut's.
  useEffect(() => {
    if (pointFocus.mode !== "held" || pointFocus.pointId === null) return;
    if (filteredPoints.some((p) => p.id === pointFocus.pointId)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    followPlayback();
  }, [filteredPoints, pointFocus, followPlayback]);

  // The cut the room lists: the report's, over the edited points. With
  // nothing cut, every edited point, a split's new one included.
  const roomPoints = useMemo(() => {
    if (!showsEdits) return filteredPoints;
    if (filteredPoints.length === points.length) return filmPoints;
    // A point the cut dropped stays out; one made by a split is in.
    const kept = new Set(filteredPoints.map((p) => p.id));
    const cut = new Set(points.map((p) => p.id).filter((id) => !kept.has(id)));
    return filmPoints.filter((p) => !cut.has(p.id));
  }, [showsEdits, filmPoints, filteredPoints, points]);
  const walkStops = useMemo(() => {
    const ids = new Set(roomPoints.map((p) => p.id));
    return stops.filter((s) => ids.has(s.point.id));
  }, [stops, roomPoints]);

  /**
   * A "watch this cut" intent from the report (T2, `film-cut-context.tsx`),
   * in two steps because the first admitted point is only known once the
   * filters it sets have been applied.
   *
   * 1. Take the pending cut and land it (`landFilmCut`): its `MatchFilters`
   *    half REPLACES the shared filters outright — an earlier cut or drawer
   *    pick never stacks under it — written through `setShared` (so the
   *    drawer's pills show it pressed and `?f=` carries it); its extras and
   *    label become the provider's remainder,
   *    replacing any earlier one, with `landed` = the shared filters just
   *    written; the saved toggle goes off, since the card counted every
   *    point. The same values are remembered as the `landing`, and the
   *    intent is CLEARED — leaving and re-entering the Video view finds
   *    nothing pending.
   * 2. Once the applied state IS that landing (the remainder by identity,
   *    the shared filters by value — the provider keeps its old object for
   *    an equal set — and saved off) and the media is playable, the shell
   *    player seeks to the first stop the list admits and the list holds
   *    that point. A cut that admits no point still applies; nothing seeks
   *    and nothing is held. A landing the viewer has already moved off (a
   *    filter change before the media resolved) is dropped rather than
   *    honoured late.
   *
   * The hook returns null outside a provider, so the playback harness — which
   * mounts this tab bare — never enters step 1. Sides are not decided here:
   * a cut's you/opponent fields resolve through the filter context's
   * `youIsPlayer1` (`useMatchSides()`, guardrails §4).
   */
  const [landing, setLanding] = useState<{
    shared: MatchFilters;
    remainder: LandedFilmCut | null;
  } | null>(null);
  useEffect(() => {
    if (!pendingCut) return;
    const next = landFilmCut(shared, pendingCut.intent);
    const landedRemainder: LandedFilmCut | null = next.remainder
      ? { ...next.remainder, landed: next.shared }
      : null;
    setShared(next.shared);
    setFilmRemainder(landedRemainder);
    // The provider's intent arriving is the external event; this runs once
    // per `watchCut`, never per frame.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedOnly(false);
    // A statistic's cut replaces a point set as it replaces every other layer.
    setPointSet(null);
    setLanding({ shared: next.shared, remainder: landedRemainder });
    pendingCut.clear();
  }, [pendingCut, shared, setShared, setFilmRemainder, setPointSet]);
  useEffect(() => {
    if (!landing) return;
    if (
      landing.remainder !== remainder ||
      savedOnly ||
      !filtersEqual(landing.shared, shared)
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLanding(null);
      return;
    }
    if (!playback.url) return;
    // The first listed point now; with Skip dead time on (the default) the
    // rest follow on their own, since it walks the cut (`film-sequence.ts`).
    const first = walkStops[0];
    if (first) landOnStop(first);
    setLanding(null);
  }, [
    landing,
    remainder,
    savedOnly,
    shared,
    walkStops,
    playback.url,
    landOnStop,
  ]);

  const columns = useMemo(() => scoreColumns(filmPoints), [filmPoints]);

  const active = useMemo(
    () => activeStopAt(stops, currentTime),
    [stops, currentTime],
  );

  // "Current point": the point under the playhead, its shots on the film clock
  // and the stroke being played. Shots are built from ALL points, like the
  // stops, so the card follows the film whether or not the cut admits it.
  //
  // The clock comes from the HOOK, not from `video.startTimeSeconds`. On an
  // attachment-backed match the controller owns it, and a corrected alignment
  // moves it — building shots off the server's original value would leave
  // every shot marker where the old alignment put it while the point stops
  // beside them moved, which reads as the shot data being wrong.
  const allShotStops = useMemo(
    () => buildShotStops(stops, clock),
    [stops, clock],
  );
  const activeShot = useMemo(
    () => activeShotAt(allShotStops, currentTime),
    [allShotStops, currentTime],
  );
  const activePoint = active?.stop.point ?? null;
  // What the shell list's well shows: the held point while held, else the
  // playing one. The card, the lit row, the board and the counters read
  // `activePoint`.
  const displayedPointId = displayedPointOf(
    pointFocus,
    activePoint?.id ?? null,
  );

  /*
   * Opening a playlist, or All points from the rail, shows its cover and pauses
   * the film (Cj, 2026-12-16). The selected point stays selected if the new
   * list holds it; otherwise the film waits on the list's first point, so the
   * card never sits on a point the list does not hold. In two steps like the
   * landing above: the open sets `cueFor`, and the cover is asked for once the
   * list is clean (so `walkStops[0]` is its first point) and the film can seek.
   * The cover gives way when another point plays or the viewer steps. A
   * playlist with no points just shows its cover.
   */
  const playlistPointIds = playlist?.pointIds;
  useEffect(() => {
    if (cueFor === null) return;
    if (cueFor.playlistId !== playlistId) {
      // All points was pressed and the URL still names the playlist it leaves.
      if (cueFor.playlistId === null) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCueFor(null);
      return;
    }
    // All points keeps the filters a playlist had set aside.
    const clean =
      playlistId === null ||
      (!hasActiveMatchFilters(shared) &&
        remainder === null &&
        !savedOnly &&
        pointSet === null);
    if (!clean) return;
    const first = walkStops[0] ?? null;
    if (first && playlistPointIds && !playlistPointIds.includes(first.point.id))
      return;
    // From the player itself: the state's clock can be a tick behind it.
    const time = playerRef.current?.snapshot().time ?? currentTime;
    const playingId = activeStopAt(stops, time)?.stop.point.id ?? null;
    const selectedId = displayedPointOf(pointFocus, playingId);
    const kept = walkStops.find((s) => s.point.id === selectedId);
    const cued = kept ?? first;
    if (first) {
      if (!playback.url) return;
      playerRef.current?.pause();
      if (!kept) followPlayback();
      if (cued !== null && cued.point.id !== playingId)
        playerRef.current?.seekTo(cued.start);
    }
    showCover(playlistId, cued?.point.id ?? null);
    setHeadedForPoint(false);
    setCueFor(null);
  }, [
    cueFor,
    playlistId,
    shared,
    remainder,
    savedOnly,
    pointSet,
    walkStops,
    playlistPointIds,
    playback.url,
    followPlayback,
    showCover,
    stops,
    pointFocus,
    currentTime,
  ]);

  // The rail scoreboard's live state reads the point under the head from here
  // — the same `activeStopAt` the list and This point read — so scrubbing
  // rewrites all three from one answer.
  const filmHead = useMemo(
    () =>
      activePoint
        ? {
            point: activePoint,
            time: currentTime,
            columns,
            playing: filmPlaying,
          }
        : null,
    [activePoint, currentTime, columns, filmPlaying],
  );
  usePublishFilmHead(filmHead);
  // The card always shows the PLAYING point (T22 reverts T20's hold): like the
  // scoreboard, court and transport counter beside it, it follows the film.
  // Only the shell list and the room drawer keep follow-or-hold — and the
  // list's well is where this point's shots now live.

  const handleSelectShot = useCallback(
    (stop: ShotStop) => {
      clearCoverAsk();
      playerRef.current?.seekTo(stop.start);
    },
    [clearCoverAsk],
  );

  /** The card's "Go to the first point": the applied cut's first stop, seeked
   * the way a list click seeks — not a step, whose cushion skips a point
   * that starts within half a second of the playhead. */
  const goToFirstPoint = useCallback(() => {
    const first = walkStops[0];
    if (!first) return;
    clearCoverAsk();
    followPlayback();
    playerRef.current?.seekTo(first.start);
  }, [walkStops, followPlayback, clearCoverAsk]);

  /** The cover's Play: the cut's first point, seeked and playing. */
  const playFirstPoint = useCallback(() => {
    const first = walkStops[0];
    if (!first) return;
    clearCoverAsk();
    followPlayback();
    playerRef.current?.seekTo(first.start);
    playerRef.current?.play();
  }, [walkStops, followPlayback, clearCoverAsk]);

  /** The transport's own step, handed to anything else that walks points. */
  const handleStep = useCallback(
    (direction: -1 | 1) => {
      // Stepping means "take me on": a step re-follows first, then walks
      // from the playing point — and leaves the cover.
      clearCoverAsk();
      followPlayback();
      playerRef.current?.step(direction);
    },
    [followPlayback, clearCoverAsk],
  );

  // "Point n / N" over the applied cut — the prev/next walk.
  const position = useMemo(() => {
    if (!activePoint) return null;
    const index = walkStops.findIndex((s) => s.point.id === activePoint.id);
    return index === -1 ? null : { index: index + 1, total: walkStops.length };
  }, [walkStops, activePoint]);
  // The same shape the room hands its drawer. The shell column's list takes
  // it and draws the same "Now playing" pill (T23: the card's header line is
  // gone, T22), shown whenever held and the lit row is out of view (T24).
  const nowPlaying = useMemo(
    () => nowPlayingOf(activePoint, position),
    [activePoint, position],
  );

  const handleSelect = useCallback(
    (point: MatchPoint) => {
      const stop = stops.find((s) => s.point.id === point.id);
      if (!stop) return;
      // The cover waits over the first point, whose row must open it too.
      clearCoverAsk();
      playerRef.current?.seekTo(stop.start);
    },
    [stops, clearCoverAsk],
  );

  /**
   * Bookmark a point, optimistically, and put it back if the write did not
   * land.
   *
   * A bookmark is a `point_bookmarks` row, shared per match: anyone who can
   * SEE the match reads every row on its points and may remove any of them;
   * INSERT is own-row, so `user_id` is never sent — the column default
   * supplies the caller. Saving inserts one row. Unsaving deletes every row
   * on the point, not just the caller's, because one surviving teammate row
   * would keep the point saved.
   *
   * The toggle asks for a desired state, not proof of a fresh row, so "the
   * database already agrees with you" counts as landed rather than as a
   * failure: an unsave whose DELETE matches zero rows (a teammate already
   * removed the last one) is landed, and a save whose INSERT hits the PK
   * conflict `23505` (a double-click, or a teammate saved it first) is
   * landed too — both leave the point in the state the caller asked for.
   * Only a save that fails with a different error (e.g. RLS refusing the
   * insert) reverts. This gives up UI-level detection of an RLS-refused
   * DELETE, which is fine: the loader only renders points from matches the
   * viewer can see, and T4's DELETE policy admits anyone who can see the
   * match.
   *
   * Read-only: no row to write and no control offers it (`onToggleSaved` is
   * withheld from every surface below), but the S key reaches here too, so
   * the guard sits on the write itself rather than only on the buttons.
   */
  const handleToggleSaved = useCallback(
    async (pointId: string) => {
      // No account, no bookmarks: the controls are not drawn
      // (`film-read-only.ts`), and this keeps the `S` key from flipping a
      // flag the database would refuse.
      if (readOnly) return;
      const before = pointsRef.current.find((p) => p.id === pointId);
      if (!before) return;
      const nextSaved = !before.saved;

      const optimistic = pointsRef.current.map((p) =>
        p.id === pointId ? { ...p, saved: nextSaved } : p,
      );
      // `setPoints` writes the provider's ref and its state together, so the
      // next read below is already the optimistic array.
      setPoints(optimistic);

      const { error } = nextSaved
        ? await supabase.from("point_bookmarks").insert({ point_id: pointId })
        : await supabase
            .from("point_bookmarks")
            .delete()
            .eq("point_id", pointId);

      const stored = nextSaved ? !error || error.code === "23505" : !error;
      if (stored) return;

      const reverted = pointsRef.current.map((p) =>
        p.id === pointId ? { ...p, saved: before.saved } : p,
      );
      setPoints(reverted);
    },
    [supabase, pointsRef, setPoints, readOnly],
  );
  /**
   * What the surfaces get: the toggle, or nothing. A surface given no
   * `onToggleSaved` draws no bookmark control at all — not a disabled one,
   * which would tell a reader of the share page or the sample that saving is
   * a thing this page does and that they are the wrong person.
   */
  const toggleSaved = readOnly ? undefined : handleToggleSaved;

  const activePointId = activePoint?.id ?? null;
  const toggleSavedActive = useCallback(() => {
    if (activePointId) void handleToggleSaved(activePointId);
  }, [activePointId, handleToggleSaved]);

  // Notes for the card under the player. Never on a read-only report (share
  // page, sample): nothing is loaded and the card draws no thread.
  const pointIds = useMemo(() => points.map((p) => p.id), [points]);
  const pointNotes = usePointNotes({
    supabase,
    matchId: match.id,
    pointIds,
    enabled: !readOnly,
  });
  const annotate = !readOnly && pointNotes.inWorkspace;
  // The card is on a cover: before any point, or asked for over the cued first
  // point. Fullscreen opened from here opens on the opening. All points has
  // one for the match's own workspace, as its notes do.
  const coverUp = isCoverUp({
    request: coverAsk.request,
    openPlaylistId: openPlaylist?.id ?? null,
    activePointId,
    allPoints:
      !annotate || mainIdea === undefined
        ? "none"
        : headedForPoint
          ? "asked"
          : "open",
  });
  const {
    status: noteStatus,
    authors: noteAuthors,
    viewerId: noteViewerId,
    forPoint,
    send: sendPointNote,
    resend: resendNote,
    remove: removeNote,
    retry: retryNotes,
  } = pointNotes;
  const activeNotes = useMemo(
    () => (activePointId ? forPoint(activePointId) : null),
    [forPoint, activePointId],
  );
  // A share link's staff notes, grouped once and read only
  // (`sharedNotesThread`).
  const linkNotes = useMemo(
    () => (sharedNotes ? sharedNotesByPoint(sharedNotes) : null),
    [sharedNotes],
  );
  // Its own memo: a link's thread changes only with its point, not with the
  // viewer's own notes below.
  const linkThread = useMemo(
    () => (linkNotes ? sharedNotesThread(linkNotes, activePointId) : undefined),
    [linkNotes, activePointId],
  );
  // Who has seen what the viewer wrote: asked for once, after the notes.
  const coverChat = usePlaylistNotes();
  const loadReaders = coverChat?.loadReaders;
  const pointReaders = coverChat?.pointReaders;
  const coverPeople = coverChat?.people;
  const coverRoles = coverChat?.roles;
  const clearPointReaders = coverChat?.clearPointReaders;
  const notesLoaded = annotate && noteStatus === "ready";
  useEffect(() => {
    if (notesLoaded) loadReaders?.();
  }, [notesLoaded, loadReaders]);
  const deletesAny = usePlaylistWrites() !== null;
  const sendNote = useCallback(
    (pointId: string, body: string) => {
      clearPointReaders?.(pointId);
      sendPointNote(pointId, body);
    },
    [clearPointReaders, sendPointNote],
  );
  const cardNotes = useMemo<NotesThread | undefined>(() => {
    if (linkNotes) return linkThread;
    if (!annotate || !activePointId || !activeNotes) return undefined;
    return {
      status: noteStatus,
      notes: activeNotes,
      authors: noteAuthors,
      viewerId: noteViewerId,
      onSend: (body) => sendNote(activePointId, body),
      onResend: (note) => resendNote(note.id),
      onDelete: (note) => void removeNote(note.id),
      deletesAny,
      readers: pointReaders?.get(activePointId),
      onRetry: retryNotes,
    };
  }, [
    linkNotes,
    linkThread,
    annotate,
    activePointId,
    activeNotes,
    noteStatus,
    noteAuthors,
    noteViewerId,
    resendNote,
    removeNote,
    retryNotes,
    sendNote,
    deletesAny,
    pointReaders,
  ]);
  /*
   * The fullscreen room's two overlays: the open playlist's opening (O1a) and
   * the playing point's notes. Both read what this tab already holds — the
   * notes above with their authors' roles (read in the same breath as the
   * names), and the open playlist.
   */
  const workspaceViewer = useOptionalWorkspace()?.viewer ?? null;
  const viewerId = workspaceViewer?.id ?? pointNotes.viewerId;
  // Forced or unforced (`point-error-tags.tsx`): on a match Verified by
  // Advantage, or one its owner has finished checking (nothing left to
  // check, `cleanedBy`), so never on a point that is still a question. Never
  // on a read-only report. Its menu's last row is the card's flag, where a
  // report may be sent (`point-report-context.tsx`): a verified match only.
  const reportMeta = useOptionalMatchReport()?.meta;
  const tagsOn =
    !readOnly && (match.verification != null || match.cleanedBy != null);
  const pointReport = useOptionalPointReport();
  const askReport = pointReport?.available ? pointReport.ask : null;
  // Read as strings and a flag: `sides` is a new object on every render, and
  // every row reads `flagPoint` through the tags' context.
  const { isPlayer1: youArePlayer1, name: youName } = sides.you;
  const oppName = sides.opp.name;
  const flagPoint = useMemo(
    () =>
      askReport
        ? (point: MatchPoint) =>
            askReport(
              flaggedPointOf(
                point,
                point.wonByPlayer1 === youArePlayer1 ? youName : oppName,
                filterContext,
              ),
            )
        : null,
    [askReport, youArePlayer1, youName, oppName, filterContext],
  );
  const roomNotes = useMemo<RoomNotes | undefined>(
    () =>
      annotate
        ? {
            status: pointNotes.status,
            notes: pointNotes.notes,
            authors: pointNotes.authors,
            viewerId: pointNotes.viewerId,
            onSend: sendNote,
            onResend: resendNote,
          }
        : undefined,
    [
      annotate,
      pointNotes.status,
      pointNotes.notes,
      pointNotes.authors,
      pointNotes.viewerId,
      sendNote,
      resendNote,
    ],
  );
  // The opening's byline, by the This point card's rule: the viewer's own
  // playlist reads "You"; anyone else's their name where the notes know it;
  // otherwise no byline rather than a guessed name. "· Coach" (or Staff,
  // Owner) follows when the author's role on the match is known.
  const playlistOpening = useMemo(() => {
    const writtenBy = openPlaylist
      ? (openPlaylist.noteBy ?? openPlaylist.createdBy ?? null)
      : (mainIdea?.writtenBy ?? null);
    const mine = writtenBy !== null && writtenBy === viewerId;
    const known =
      writtenBy && annotate
        ? (coverPeople?.get(writtenBy) ??
          pointNotes.authors.get(writtenBy) ??
          null)
        : null;
    const role =
      writtenBy && annotate
        ? staffRoleLabel(
            coverRoles?.get(writtenBy) ?? pointNotes.roles?.get(writtenBy),
          )
        : null;
    const author =
      mine && workspaceViewer
        ? {
            name: "You",
            initials: workspaceViewer.initials,
            photoUrl: workspaceViewer.avatarUrl,
            role,
          }
        : known?.name
          ? {
              name: known.name,
              initials: known.initials,
              photoUrl: known.avatarUrl,
              role,
            }
          : null;
    return openPlaylist
      ? playlistOpeningOf(openPlaylist, author)
      : allPointsOpeningOf(mainIdea?.body, points.length, author);
  }, [
    openPlaylist,
    mainIdea,
    points.length,
    viewerId,
    workspaceViewer,
    annotate,
    coverPeople,
    coverRoles,
    pointNotes.authors,
    pointNotes.roles,
  ]);

  /**
   * The room's keys, on the page while this view is open: ← → step to the
   * previous / next point, ↑ ↓ to the previous / next shot (across points,
   * over the same cut), Shift+← / Shift+→ move 5 seconds back / forward,
   * space plays and pauses, S saves the point on screen, D skip dead time,
   * L loop, M sound, < / > speed — the same set as the room.
   * Off while the room is open (it has its own), while something is typing
   * (an input, a textarea, anything editable), while a dialog or popover is
   * open (the filters panel wants its own arrows), whenever focus is on a
   * control — a point row, a shot row, any button — because those own their
   * own keys and a keyboard user must still be able to walk the list and
   * scroll the pane, and on any key with a modifier, which is the browser's.
   */
  const roomOpen = room !== null;
  // The card has them, unless its cover is up. The room says so for itself: it
  // has its own playhead (`film-room-notes.tsx`).
  const notesOnScreen =
    annotate && pointNotes.status === "ready" && !roomOpen && !coverUp;
  useReadPointNotes(notesOnScreen ? activePointId : null);
  const [skipDeadAnswered, setSkipDeadAnswered] = useState(false);
  const markSkipDeadAnswered = useCallback(() => setSkipDeadAnswered(true), []);
  // ↑ ↓: the previous / next shot over the applied cut. A shot step is a step,
  // so it re-follows first, like the point step does.
  const stepShotBy = useCallback(
    (direction: -1 | 1) => {
      const now = playerRef.current?.snapshot().time ?? currentTime;
      const shot = stepShot(buildShotStops(walkStops, clock), now, direction);
      if (!shot) return;
      followPlayback();
      playerRef.current?.seekTo(shot.start);
    },
    [walkStops, clock, currentTime, followPlayback],
  );
  // F opens the film room, like the maximize control. `enterRoom` is built
  // further down (it reads the player), so the keys reach it through a ref.
  const enterRoomRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (roomOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      // The filters drawer is an `<aside>`, not a dialog, and focuses its own
      // container on open — without its id here, Space would play the film
      // behind it, the arrows would step points and S would save one.
      if (
        target?.closest(
          `input, textarea, select, [contenteditable], [role=dialog], [data-radix-popper-content-wrapper], #${FILTER_RAIL_ID}`,
        )
      ) {
        return;
      }
      if (
        document.querySelector(
          "[role=dialog][data-state=open], [data-radix-popper-content-wrapper]",
        )
      ) {
        return;
      }
      // Focus belongs to a control, so its keys do too.
      //
      // These shortcuts are for someone WATCHING — focus on the body, hands
      // off the page. The point list's rows are `role="button"` and
      // `tabIndex={0}`, so a keyboard user tabs into them, and arrows there
      // mean "move through the list" and "scroll", not "seek five seconds".
      // Taking them on `window` and calling `preventDefault` would leave that
      // viewer with no way to walk the list or scroll the pane at all — the
      // fullscreen room can claim the arrows because it covers the screen and
      // has nothing to scroll; a tab beside a scrolling list cannot.
      if (target?.closest("button, [role=button], [role=slider], a[href]")) {
        return;
      }

      switch (e.key) {
        case " ":
          e.preventDefault();
          playerRef.current?.togglePlay();
          break;
        // The same keys as the fullscreen room (`film-fullscreen.tsx`), so a
        // viewer learns one set: Shift+arrows seek, L loops.
        case "ArrowRight":
          e.preventDefault();
          if (e.shiftKey) playerRef.current?.seekBy(5);
          else playerRef.current?.step(1);
          break;
        case "ArrowLeft":
          e.preventDefault();
          if (e.shiftKey) playerRef.current?.seekBy(-5);
          else playerRef.current?.step(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          stepShotBy(1);
          break;
        case "ArrowUp":
          e.preventDefault();
          stepShotBy(-1);
          break;
        case "l":
        case "L":
          e.preventDefault();
          playerRef.current?.toggleLoop();
          break;
        case "d":
        case "D":
          e.preventDefault();
          playerRef.current?.toggleSkipDead();
          break;
        case "m":
        case "M":
          e.preventDefault();
          playerRef.current?.toggleMute();
          break;
        case ">":
          e.preventDefault();
          playerRef.current?.cycleRate(1);
          break;
        case "<":
          e.preventDefault();
          playerRef.current?.cycleRate(-1);
          break;
        case "s":
        case "S":
          e.preventDefault();
          toggleSavedActive();
          break;
        case "f":
        case "F":
          e.preventDefault();
          enterRoomRef.current();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [roomOpen, toggleSavedActive, stepShotBy]);

  /**
   * `fullscreen=1` in the query string while the room is up, gone when it is
   * not (spec: "Settled mismatches" § URL).
   *
   * Same native-history pattern as the cut effect above, and for the same
   * reason: going through the router would re-render the route, and the film
   * would pause or reload mid-watch — the one thing the room must not do.
   * `roomParam` is the only writer, so the cut and `tab=film` are carried
   * through; the current query comes from `window.location.search` rather
   * than the hook (which is null in the playback harness, and a render behind
   * a `replaceState` everywhere else), and an already-correct URL is left
   * alone so the history entry is not rewritten for nothing.
   */
  const writeRoomParam = useCallback((open: boolean) => {
    const current = window.location.search.replace(/^\?/, "");
    const next = roomParam(current, open);
    if (next === current) return;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`,
    );
  }, []);

  // The param is never honoured on load: a refresh lands back in the shell, on
  // the point the film is on, and a link someone copied out of the room opens
  // the tab rather than a screen-covering overlay the recipient did not ask
  // for. So the only thing a `fullscreen` found on mount gets is stripped.
  useEffect(() => {
    writeRoomParam(false);
  }, [writeRoomParam]);

  // `watchPoint` (the performance tracker's click-through) carries the source
  // point ID, not a timestamp: `stops` owns the attachment/trim alignment.
  // Wait for playable media and the resolved clock, then land the shell
  // player on the point, playing, and hold its row — the same landing a
  // statistic's `watchCut` makes, so every Statistics card opens the tab,
  // never the screen-covering room. The intent is consumed once so later filter or
  // credential updates cannot restart the point.
  const pointToWatch = searchParams?.get("point") ?? null;
  useEffect(() => {
    if (!pointToWatch || !playback.url) return;
    const stop = stops.find((candidate) => candidate.point.id === pointToWatch);
    if (!stop) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    landOnStop(stop);
    const query = new URLSearchParams(window.location.search);
    query.delete("point");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?${query.toString()}${window.location.hash}`,
    );
  }, [pointToWatch, playback.url, stops, landOnStop]);

  /**
   * `?pn=` — a point set on arrival (`point-set.ts`): the Ask "Show me"
   * link, or a shared link with the preset. Unlike `?point=` it is a CUT,
   * so it is not stripped: it narrows the list, and it stays in the address
   * bar until the cut is cleared. It lands once per parameter value,
   * against whatever shared filters and remainder the report holds at that
   * moment (`?f=` beside it has already seeded the provider), playing the
   * first point with the rest queued — the landing effect above does the
   * seek once the media is playable, as it does for a statistic's cut.
   */
  const latestLayers = useRef({ shared, remainder });
  useEffect(() => {
    latestLayers.current = { shared, remainder };
  });
  const pointSetParam = searchParams?.get(POINT_SET_PARAM) ?? null;
  const pointSetLabelParam = searchParams?.get(POINT_SET_LABEL_PARAM) ?? null;
  useEffect(() => {
    const numbers = parsePointSet(pointSetParam);
    if (!numbers) return;
    // The URL arriving is the external event; this runs once per value.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPointSetState(numbers);
    setPointSetLabel(parsePointSetLabel(pointSetLabelParam));
    setLanding({ ...latestLayers.current });
  }, [pointSetParam, pointSetLabelParam]);

  /** Door one: the report player's maximize control, from wherever it is. */
  const enterRoom = useCallback(() => {
    const snapshot = playerRef.current?.snapshot() ?? {
      time: currentTime,
      playing: false,
    };
    // The room mirrors this player's element while its own one loads, and a
    // playing film is left playing for the room to take over from mid-frame —
    // so it is not paused here. The room pauses it once it has the picture.
    const source = playerRef.current?.videoElement() ?? null;
    if (!source) playerRef.current?.pause();
    setRoom({ ...snapshot, source, fromCover: coverUp });
    writeRoomParam(true);
  }, [currentTime, coverUp, writeRoomParam]);
  // Before paint: a cover on screen is one that F already opens the room on.
  useLayoutEffect(() => {
    enterRoomRef.current = enterRoom;
  }, [enterRoom]);

  /**
   * Door two: ⇧-click on a row of the shell's point list, which opens the room
   * on that point and plays it (spec § Doors) rather than seeking the report
   * player behind an overlay nobody is looking at.
   *
   * A point with no stop has nowhere to open to — an import predating video
   * timing — so it falls back to the ordinary select, which is itself a no-op
   * for exactly the same reason, and the room stays closed.
   */
  const openPointInRoom = useCallback(
    (point: MatchPoint) => {
      const stop = stops.find((s) => s.point.id === point.id);
      if (!stop) {
        handleSelect(point);
        return;
      }
      playerRef.current?.pause();
      setRoom({ time: stop.start, playing: true });
      writeRoomParam(true);
    },
    [stops, handleSelect, writeRoomParam],
  );

  /**
   * Door three (Clean match prototype): the first-check line or the ⋯ menu's
   * "Check match" asked for the room in clean mode. It opens paused on the
   * point the viewer has open, else on the match's first, and the ask is
   * cleared so a later visit to Video does not open it again.
   */
  const cleanRequested = cleanRequest.requested;
  const clearCleanRequest = cleanRequest.clear;
  const canClean = cleanRequest.canClean && clean !== null;
  const openCheckOn = useCallback(
    (pointId: string | null) => {
      const stop = stops.find((s) => s.point.id === pointId) ?? stops[0];
      // The first-check line has done its job, whichever door this was.
      writeCheckIntroSeen();
      playerRef.current?.pause();
      setRoom({ time: stop?.start ?? 0, playing: false, clean: true });
      writeRoomParam(true);
    },
    [stops, writeRoomParam],
  );
  useEffect(() => {
    if (!cleanRequested) return;
    clearCleanRequest();
    if (!canClean) return;
    // The ask is the external event, taken once: the clear above ends it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    openCheckOn(displayedPointId);
  }, [
    cleanRequested,
    clearCleanRequest,
    canClean,
    displayedPointId,
    openCheckOn,
  ]);
  /**
   * The button under the points list, and "Edit this point" on the card,
   * before and after a match is all checked. Never on a match Verified by
   * Advantage, where the card draws Flag in its place. As in the room,
   * checking is of every point: the cut goes.
   */
  const { clearAll: clearFilmFilters } = filmFilters;
  const checkFrom = useCallback(
    (pointId: string | null) => {
      leavePlaylist?.();
      clearFilmFilters();
      openCheckOn(pointId);
    },
    [leavePlaylist, clearFilmFilters, openCheckOn],
  );
  const editPoint = useCallback(
    (point: MatchPoint) => checkFrom(point.id),
    [checkFrom],
  );

  // The room hands the playhead back as its exit starts (so the report frame
  // is already on the right picture under the shrinking room), then unmounts.
  const handoff = useCallback((time: number) => {
    playerRef.current?.seekTo(time);
  }, []);
  const exitRoom = useCallback(() => {
    // An ordinary exit has already reported its pause. One mid-hand-off has
    // not: the film was the report player's, stopped while it was silent
    // (`background`), and the room's own element never ran. So ask that player,
    // and tell the hook too, or the next credential swap would resume the film.
    handlePlaybackPlaying(playerRef.current?.snapshot().playing ?? false);
    setRoom(null);
    writeRoomParam(false);
  }, [handlePlaybackPlaying, writeRoomParam]);
  const startCleaning = useCallback(() => {
    // Cleaning is of the whole match: an open playlist is left too (the
    // list's own filters are the room's to clear).
    leavePlaylist?.();
    setRoom((r) => (r ? { ...r, clean: true } : r));
  }, [leavePlaylist]);
  const stopCleaning = useCallback(
    () => setRoom((r) => (r ? { ...r, clean: false } : r)),
    [],
  );
  // Done saves what the cleaning changed, then ends it. A refusal keeps the
  // cleaning open with every edit still there, and says why on the bar.
  const router = useRouter();
  const saveClean = cleanRequest.save;
  const cleanSaves = saveClean !== null && clean !== null && clean.unsaved;
  const [cleanSave, setCleanSave] = useState<{
    busy: boolean;
    error: string | null;
    /** A save landed this visit: the bar offers to take it back. */
    saved?: boolean;
    undoing?: boolean;
  }>({ busy: false, error: null });
  const finishCleaning = useCallback(
    async (left: boolean): Promise<string | null> => {
      if (!saveClean || !clean || !clean.unsaved) {
        setCleanSave({ busy: false, error: null });
        stopCleaning();
        return null;
      }
      setCleanSave({ busy: true, error: null });
      const result = await saveClean({
        matchId: match.id,
        sourceIds: clean.source.map((point) => point.id),
        sourceKey: clean.beganFrom.exact,
        rows: packRows(clean.rows),
        adScoring: clean.adScoring,
        // Nothing left to check: the match is cleaned, and says so.
        complete: !left,
        startScore: clean.startScore,
      }).catch(() => ({
        ok: false as const,
        error: "Could not save. Check your connection and try again.",
      }));
      if (!result.ok) {
        setCleanSave({ busy: false, error: result.error });
        // The point it is about, for the room to go to.
        return ("pointId" in result && result.pointId) || null;
      }
      clean.saved();
      // The report, the list and the next cleaning read the saved points.
      router.refresh();
      setCleanSave({
        busy: false,
        saved: result.changed > 0 || clean.checked > 0,
        error: result.statsRebuilt
          ? null
          : "Saved, but the stats could not be rebuilt.",
      });
      stopCleaning();
      return null;
    },
    [saveClean, clean, match.id, router, stopCleaning],
  );
  // Undo last save: the match goes back to its backup from before that save,
  // and the list starts over from those points when they arrive. Offered on
  // a match with a saved cleaning and no edit waiting, which an undo would
  // drop.
  const undoSaveAction = cleanRequest.undoSave;
  const cleanSource = clean?.source;
  const hasSavedChecks = useMemo(
    () => savedChecks(match.scoringCorrected, cleanSource ?? []),
    [match.scoringCorrected, cleanSource],
  );
  const canUndoSave =
    undoSaveAction !== null &&
    clean !== null &&
    !clean.unsaved &&
    clean.compare === null &&
    hasSavedChecks;
  const checkStarted = hasSavedChecks || clean?.unsaved === true;
  const undoCleaning = useCallback(async () => {
    if (!undoSaveAction || !clean) return;
    setCleanSave({ busy: false, error: null, undoing: true });
    const result = await undoSaveAction(match.id).catch(() => ({
      ok: false as const,
      error: "Could not undo. Check your connection and try again.",
    }));
    if (!result.ok) {
      setCleanSave({ busy: false, error: result.error });
      return;
    }
    clean.saved();
    router.refresh();
    setCleanSave({ busy: false, error: null });
  }, [undoSaveAction, clean, match.id, router]);
  const cleanRoom =
    canClean && clean && cleanKit
      ? {
          session: clean,
          ui: cleanKit.ui,
          guide: cleanKit.guide,
          started: checkStarted,
          active: cleaning,
          onStart: startCleaning,
          onDone: finishCleaning,
          saves: cleanSaves,
          saving: cleanSave.busy,
          saveError: cleanSave.error,
          justSaved: cleanSave.saved === true && canUndoSave,
          undoing: cleanSave.undoing === true,
          onUndoSave: canUndoSave ? () => void undoCleaning() : undefined,
        }
      : null;
  // The list's foot: how much is left and the way in. One element while
  // nothing it says has changed, so the list beside a playing film is not
  // drawn again for it.
  const CheckBar = hasCheckBar({
    canClean,
    verified: Boolean(match.verification),
    points: points.length,
  })
    ? cleanKit?.ui.PageBar
    : undefined;
  const checkLeft = cleanKit?.counted ? (cleanKit.guide?.left ?? null) : null;
  // Until then the number saved with the match, unless something is already
  // found that it says is not there.
  const looksChecked = match.toCheck === 0 && !cleanKit?.guide?.left;
  const checkPointId = coverUp ? null : displayedPointId;
  const checkBar = useMemo(
    () =>
      CheckBar && (
        <CheckBar
          left={checkLeft}
          looksChecked={looksChecked}
          started={checkStarted}
          pointOpen={checkPointId !== null}
          onOpen={() => checkFrom(checkPointId)}
        />
      ),
    [CheckBar, checkLeft, looksChecked, checkStarted, checkPointId, checkFrom],
  );
  const originRect = useCallback(
    () => playerRef.current?.frameRect() ?? null,
    [],
  );

  if (layout === "phone") {
    return (
      <>
        <PhoneFilmPlayer
          ref={playerRef}
          url={playback.url}
          poster={poster}
          duration={clock.duration}
          generation={generation}
          resume={resume}
          problem={problem}
          stops={walkStops}
          onLoadFailure={reportLoadFailure}
          onEnterFullscreen={enterRoom}
          onPlayed={onPlayed}
        />
        {room && (
          <FilmFullscreen
            url={playback.url}
            generation={generation}
            resume={resume}
            problem={problem}
            passthrough={playback.passthrough}
            onPlaybackTime={reportTime}
            onPlaybackPlaying={handlePlaybackPlaying}
            onLoadFailure={reportLoadFailure}
            onPlayRejected={handlePlayRejected}
            onFirstPlay={recordFirstPlay}
            onRetry={retry}
            clock={clock}
            initial={room}
            stops={stops}
            walkStops={walkStops}
            columns={columns}
            allPoints={points}
            // One cut, one array: the room's drawer is the same list this
            // column draws (`PointList tone="dark"`), so it is handed the same
            // filter-applied points rather than a tab-scoped slice of its own.
            visiblePoints={filteredPoints}
            filmFilters={filmFilters}
            onToggleSaved={toggleSaved}
            // The room derives its own displayed point from its own playhead
            // — `displayedPointId` here is the shell's, and the shell's clock
            // does not move while the room is open.
            pointFocus={pointFocus}
            onHoldPoint={holdPoint}
            onFollow={followPlayback}
            onExit={exitRoom}
            onHandoff={handoff}
            originRect={originRect}
            phone
          />
        )}
      </>
    );
  }

  const view = (
    // Design canvas "Video B4": the player on the left with "Current point"
    // under it, the point list beside them in a fixed 320px column (the
    // room's own panel width) running the pane's full height, so finding a
    // point, watching it and reading its shots happen side by side. The view
    // fills the pane's height (`flex-1`); the list column is a stretched
    // flex item with no content height of its own — its card is absolutely
    // positioned inside it — so it inherits that height and its rows scroll
    // within the card.
    // Under 720px of pane (the `@container` breakpoint `statistics-view.tsx`
    // stacks at) the columns stack and the list takes what is left. Stacked,
    // the player column keeps its content height (`flex-none`): as a
    // shrinkable `flex-1` beside a list hundreds of rows tall it was squeezed
    // to nothing, and "This point" with it (0–20px at 1024×768). The pane
    // (`@container … overflow-y-auto`) scrolls what no longer fits.
    // No `min-h-0` here, on the row below or on the panel above
    // (`MatchReportWhen`): the three fill the pane and grow together when
    // the window is too short for their content, which keeps the pane's
    // bottom padding under the last card at every width.
    <div className="flex flex-1 flex-col gap-4">
      {/* The cut in words, above the video and the list (never inside the
          list's card), while anything is applied — the Matches page's
          strip, v3's Data Table rule 6. */}
      <FilmFilterStrip
        filmFilters={filmFilters}
        names={filmStripNames}
        shown={filteredPoints.length}
        total={points.length}
        pointIds={filteredPointIds}
        focusAfterClear={filterRail.focusTrigger}
        bandLabels={bandLabels}
      />
      <div
        ref={clockRef}
        // The row never shrinks under the player column's content: "This
        // point" has a floor, and when the window is too short for it the
        // row grows past the pane — which scrolls — and the point list,
        // stretched to the row, grows with it, so the two columns always
        // end on the same line.
        className="flex flex-1 flex-col gap-4 @min-[720px]:flex-row"
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 @max-[720px]:flex-none">
          <FilmPlayer
            ref={playerRef}
            clockTargetRef={clockRef}
            url={playback.url}
            generation={generation}
            resume={resume}
            problem={problem}
            passthrough={playback.passthrough}
            // While the room is up it is the surface being watched: this player
            // keeps its playhead through a refresh but stays silent, and the room
            // is what reports to the hook.
            background={roomOpen}
            stops={walkStops}
            allStops={stops}
            onSkipDeadToggled={markSkipDeadAnswered}
            onTimeChange={setCurrentTime}
            onPlaybackTime={reportTime}
            onPlaybackPlaying={handlePlaybackPlaying}
            onLoadFailure={reportLoadFailure}
            onPlayRejected={handlePlayRejected}
            onFirstPlay={recordFirstPlay}
            onRetry={retry}
            onEnterFullscreen={enterRoom}
            // Every point step — the transport's two glyphs, the arrow keys
            // above, the card's stepper — runs the player's own `step`, which
            // calls this first: stepping re-follows the film.
            onStep={followPlayback}
          />
          <FilmPointCard
            point={activePoint}
            matchId={match.id}
            onToggleSaved={readOnly ? undefined : toggleSavedActive}
            // The link is to the dashboard report, which a share-page or
            // sample reader cannot open.
            canCopyLink={!readOnly}
            onEdit={canClean && !match.verification ? editPoint : undefined}
            onGoToFirst={walkStops.length > 0 ? goToFirstPoint : undefined}
            onPlayFirst={walkStops.length > 0 ? playFirstPoint : undefined}
            notes={cardNotes}
            coverUp={coverUp}
          />
        </div>

        <div className="relative flex min-h-0 w-full shrink-0 flex-col @min-[720px]:w-[320px] @min-[720px]:self-stretch">
          {/* Side by side this box is out of flow, so the column contributes
            no height and inherits the row's (see the note on the row). */}
          <div className="flex min-h-0 flex-1 flex-col @min-[720px]:absolute @min-[720px]:inset-0">
            <PointList
              allPoints={points}
              // Neither list is split into Points/Saved tabs any more: "Saved
              // only" is a layer of the list's filters (`local.savedOnly`), so
              // both render exactly what the filters admit — this column and
              // the room's drawer off the very same array and filter object.
              visiblePoints={filteredPoints}
              filmFilters={filmFilters}
              onOpenFilters={filterRail.toggle}
              filtersTriggerRef={filterRail.registerTrigger}
              activePointId={active?.stop.point.id ?? null}
              activeStart={active?.stop.start ?? 0}
              activeEnd={active?.stop.end ?? 0}
              onSelect={handleSelect}
              onToggleSaved={toggleSaved}
              // The playing point unfolds its shots in place, as the room's
              // drawer does — the shot table no longer lives in a card under
              // the player (canvas "W-E chat").
              shotStops={allShotStops}
              activeShotId={activeShot?.stop.shot.id ?? null}
              onSelectShot={handleSelectShot}
              // Only this column gets the door; the room's own drawer renders
              // the same component without it.
              onOpenInRoom={openPointInRoom}
              // The same hold as the drawer's: a row click holds and the
              // keep-in-view stops while held. The same "Now playing" pill
              // (T23) and the same hand-scroll hold sources (T24) — though an
              // arrow on a focused row here is a scroll that holds, not a step.
              pointFocus={pointFocus}
              displayedPointId={displayedPointId}
              onHoldPoint={holdPoint}
              onFollow={followPlayback}
              nowPlaying={nowPlaying}
              letPoints={letPoints}
              footer={checkBar}
            />
          </div>
        </div>

        {/* Skip dead time is on by default: the one card that says so, on the
            player's glyph, once. The glyph pressed answers it. */}
        <FilmSkipDeadHint when={!roomOpen} resolved={skipDeadAnswered} />

        {room && (
          <FilmFullscreen
            url={playback.url}
            generation={generation}
            resume={resume}
            problem={problem}
            passthrough={playback.passthrough}
            onPlaybackTime={reportTime}
            onPlaybackPlaying={handlePlaybackPlaying}
            onLoadFailure={reportLoadFailure}
            onPlayRejected={handlePlayRejected}
            onFirstPlay={recordFirstPlay}
            onRetry={retry}
            clock={clock}
            initial={room}
            stops={stops}
            walkStops={walkStops}
            columns={columns}
            allPoints={filmPoints}
            // One cut, one array: the room's drawer is the same list this
            // column draws (`PointList tone="dark"`), so it is handed the same
            // filter-applied points rather than a tab-scoped slice of its own.
            // Cleaning shows every point, edited.
            visiblePoints={roomPoints}
            clean={cleanRoom}
            filmFilters={filmFilters}
            onToggleSaved={toggleSaved}
            // The room derives its own displayed point from its own playhead
            // — `displayedPointId` here is the shell's, and the shell's clock
            // does not move while the room is open.
            pointFocus={pointFocus}
            onHoldPoint={holdPoint}
            onFollow={followPlayback}
            onExit={exitRoom}
            onHandoff={handoff}
            originRect={originRect}
            // All points' only when the room was opened from its cover: any
            // other way in is on its way to a point.
            playlistOpening={
              openPlaylist || (room.fromCover && !cleaning)
                ? playlistOpening
                : null
            }
            coverPointId={
              coverUp ? (activePointId ?? walkStops[0]?.point.id ?? null) : null
            }
            roomNotes={roomNotes}
          />
        )}
      </div>

      {/* The filters drawer: 340px over the list column, anchored to the
          report pane's right edge — its absolute box resolves to the pane
          (see filter-rail.tsx › Placement), so nothing here reflows. */}
      <FilterRail countFor={countForDraft} />
    </div>
  );
  return (
    <PointErrorTagsProvider
      supabase={supabase}
      matchId={match.id}
      pointIds={pointIds}
      enabled={tagsOn}
      canTag={reportMeta?.canTagErrors === true}
      judged={filterContext.errorSplitJudged === true}
      viewerId={viewerId}
      flag={flagPoint}
    >
      {view}
    </PointErrorTagsProvider>
  );
}
