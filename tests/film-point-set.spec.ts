import { expect, test } from "@playwright/test";
import * as framerMotion from "framer-motion";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  filmDrawerName,
  filmListActive,
  filmListName,
  filmListPoints,
  filmListSentence,
  filmPlaylistStrip,
  filmStripAction,
  hasPlaylist,
  hasPointSet,
  INERT_FILM_LIST_FILTERS,
  PLAYLIST_EMPTY,
  playlistCount,
  pointSetPhrase,
  type FilmListFilters,
  type FilmPlaylistLayer,
} from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { draftCountLine } from "@/components/dashboard/matches/match-detail/match-filters/panel-draft";
import { deletedOpenPlaylist } from "@/components/dashboard/matches/match-detail/report-view";
import {
  sequenceStep,
  endOfCutSettle,
  skipDeadAction,
  type SkipDeadMemo,
  stopForPointNumber,
} from "@/components/dashboard/matches/match-detail/film/film-sequence";
import {
  activeStopAt,
  type FilmStop,
} from "@/components/dashboard/matches/match-detail/film/film-timeline";
import {
  EMPTY_MATCH_FILTERS,
  serializeMatchFilters,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import {
  filmSharePresetOf,
  withFilmSharePreset,
} from "@/lib/data/match-share-format";
import {
  matchFilmPointsHref,
  MAX_POINT_SET,
  parsePointSet,
  parsePointSetLabel,
  playlistPointSet,
  pointSetQuery,
  serializePointSet,
} from "@/lib/match-video/point-set";
import { pt } from "./fixtures/film-point";
import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * The Video tab's point set (`?pn=`), the walk Skip dead time makes over it,
 * and the two links that carry it — an answer's "Show me" and a shared
 * link's preset. Pure: the URL contract, the list's fourth layer, the
 * playback walk, the drawer's href reader and the share popover's helpers,
 * none of them needing a browser.
 */

const MATCH = "3f1c2a9e-6b7d-4c1a-9e55-0a1b2c3d4e5f";

test.describe("the URL contract", () => {
  test("parses positive integers, folds duplicates, sorts, caps, and reads nothing as null", () => {
    expect(parsePointSet("12, 7,12,x,0,-3,7")).toEqual([7, 12]);
    expect(parsePointSet("")).toBeNull();
    expect(parsePointSet(null)).toBeNull();
    expect(parsePointSet("a,b")).toBeNull();
    const many = Array.from(
      { length: MAX_POINT_SET + 50 },
      (_, i) => i + 1,
    ).join(",");
    expect(parsePointSet(many)).toHaveLength(MAX_POINT_SET);
  });

  test("serializes the same way back", () => {
    expect(serializePointSet([12, 7, 7, 0, 2.5])).toBe("7,12");
    expect(serializePointSet([])).toBe("");
    expect(parsePointSet(serializePointSet([40, 3, 15]))).toEqual([3, 15, 40]);
  });

  test("sets and removes `pn` and carries every other parameter through", () => {
    expect(pointSetQuery("tab=film&f=sp.y", [3, 7])).toBe(
      "tab=film&f=sp.y&pn=3%2C7",
    );
    expect(pointSetQuery("tab=film&pn=3%2C7&f=sp.y", null)).toBe(
      "tab=film&f=sp.y",
    );
    expect(pointSetQuery("tab=film&pn=3", [])).toBe("tab=film");
  });

  test("a set's words (`pnl`) travel beside it and go when the set changes", () => {
    expect(pointSetQuery("tab=film", [3, 7], "First serves · Deuce T")).toBe(
      "tab=film&pn=3%2C7&pnl=First+serves+%C2%B7+Deuce+T",
    );
    // A set written without words drops an older set's.
    expect(pointSetQuery("tab=film&pn=3&pnl=Old", [4])).toBe("tab=film&pn=4");
    expect(pointSetQuery("tab=film&pn=3&pnl=Old", null)).toBe("tab=film");
    // Words without a set are never written.
    expect(pointSetQuery("tab=film", null, "Words")).toBe("tab=film");
    expect(parsePointSetLabel("  ")).toBeNull();
    expect(parsePointSetLabel("x".repeat(500))).toHaveLength(120);
  });

  test("the film link: tab, then the filters, then the points", () => {
    expect(matchFilmPointsHref(MATCH, [7, 3])).toBe(
      `/dashboard/matches/${MATCH}?tab=film&pn=3%2C7`,
    );
    expect(matchFilmPointsHref(MATCH, [7], "sp.y")).toBe(
      `/dashboard/matches/${MATCH}?tab=film&f=sp.y&pn=7`,
    );
    expect(matchFilmPointsHref(MATCH, [], null)).toBe(
      `/dashboard/matches/${MATCH}?tab=film`,
    );
  });
});

test.describe("the list's fourth layer", () => {
  const points = [
    pt({ id: "a", pointNumber: 3, saved: true }),
    pt({ id: "b", pointNumber: 7 }),
    pt({ id: "c", pointNumber: 12, saved: true }),
  ];

  test("narrows to the numbers named, ANDed with the saved toggle; an empty set is no layer", () => {
    expect(
      filmListPoints(
        points,
        {
          remainder: null,
          savedOnly: false,
          pointSet: [7, 12, 99],
        },
        { youIsPlayer1: true },
      ).map((p) => p.id),
    ).toEqual(["b", "c"]);
    expect(
      filmListPoints(
        points,
        {
          remainder: null,
          savedOnly: true,
          pointSet: [7, 12],
        },
        { youIsPlayer1: true },
      ).map((p) => p.id),
    ).toEqual(["c"]);
    expect(
      filmListPoints(
        points,
        {
          remainder: null,
          savedOnly: false,
          pointSet: [],
        },
        { youIsPlayer1: true },
      ),
    ).toBe(points);
    expect(
      filmListPoints(
        points,
        { remainder: null, savedOnly: false },
        { youIsPlayer1: true },
      ),
    ).toBe(points);
    expect(hasPointSet({ pointSet: null })).toBe(false);
    expect(hasPointSet({ pointSet: [1] })).toBe(true);
  });

  test("is active, named, and worded as 'N chosen points' after the cut it narrows", () => {
    const names = { you: "G. Revelli", opponent: "M. Reid" };
    const base = {
      shared: EMPTY_MATCH_FILTERS,
      remainder: null,
      savedOnly: false,
    };
    expect(filmListActive(base)).toBe(false);
    expect(filmListActive({ ...base, pointSet: [3] })).toBe(true);
    expect(filmListName({ ...base, pointSet: [3] }, names)).toBe("Filtered");
    expect(pointSetPhrase(1)).toBe("1 chosen point");
    expect(filmListSentence({ ...base, pointSet: [3, 7] }, names)).toBe(
      "2 chosen points",
    );
    expect(
      filmListSentence(
        {
          ...base,
          shared: { ...EMPTY_MATCH_FILTERS, serveType: ["second"] },
          pointSet: [3, 7],
          savedOnly: true,
        },
        names,
      ),
    ).toBe("Second serve · 2 chosen points · Saved");
    // Named by its sender (the Visualizations lightbox), the set reads in
    // those words instead.
    expect(
      filmListSentence(
        { ...base, pointSet: [3, 7], pointSetLabel: "First serves · Deuce T" },
        names,
      ),
    ).toBe("First serves · Deuce T");
  });

  test("the strip's action is 'Clear filter' while a set is in force, even over a landed cut", () => {
    const landed = {
      ...EMPTY_MATCH_FILTERS,
      scoreType: ["breakpoint" as const],
    };
    const remainder = {
      label: "Break points",
      extras: { serveIn: true as const },
      landed,
    };
    expect(
      filmStripAction({ shared: landed, remainder, savedOnly: false }),
    ).toBe("Back to all points");
    expect(
      filmStripAction({
        shared: landed,
        remainder,
        savedOnly: false,
        pointSet: [3],
      }),
    ).toBe("Clear filter");
  });
});

test.describe("skip dead time over the cut", () => {
  const stop = (
    id: string,
    pointNumber: number,
    start: number,
    end: number,
  ): FilmStop<{
    id: string;
    setNumber: number | null;
    pointNumber: number;
  }> => ({
    point: { id, setNumber: 1, pointNumber },
    start,
    serve: start + 1.5,
    end,
  });
  const stops = [
    stop("a", 3, 10, 20),
    stop("b", 7, 30, 40),
    stop("c", 12, 40, 50),
  ];

  test("jumps to the next window from the lead-in or the dead time, plays inside one, ends after the last", () => {
    expect(sequenceStep(stops, 2)).toEqual({ kind: "jump", stop: stops[0] });
    expect(sequenceStep(stops, 15)).toEqual({ kind: "playing" });
    expect(sequenceStep(stops, 25)).toEqual({ kind: "jump", stop: stops[1] });
    // Two windows that touch: never 'between' at the boundary.
    expect(sequenceStep(stops, 40)).toEqual({ kind: "playing" });
    expect(sequenceStep(stops, 55)).toEqual({ kind: "end" });
    expect(sequenceStep([], 0)).toEqual({ kind: "end" });
    // A seek that landed a hair before its window counts as inside it.
    expect(sequenceStep(stops, 29.95)).toEqual({ kind: "playing" });
  });

  test("skipDeadAction seeks once per window, pauses once past the last, then lets the film run", () => {
    const memo: SkipDeadMemo<(typeof stops)[number]> = {
      inside: null,
      lastJump: null,
    };
    // Before the first window: one seek, then the lead-in plays on its own.
    expect(skipDeadAction(stops, 2, memo)).toEqual({ kind: "seek", to: 10 });
    expect(skipDeadAction(stops, 9.2, memo)).toBeNull();
    // Inside a window: nothing.
    expect(skipDeadAction(stops, 15, memo)).toBeNull();
    // Dead time (or an unlisted point) after one: seek to the next.
    expect(skipDeadAction(stops, 25, memo)).toEqual({ kind: "seek", to: 30 });
    expect(skipDeadAction(stops, 29.3, memo)).toBeNull();
    // Scrubbed back before a window already jumped to: it is asked again.
    expect(skipDeadAction(stops, 22, memo)).toEqual({ kind: "seek", to: 30 });
    // Crossing the last window's end: one pause, then the film runs on.
    expect(skipDeadAction(stops, 45, memo)).toBeNull();
    expect(skipDeadAction(stops, 50.2, memo)).toEqual({ kind: "pause" });
    expect(skipDeadAction(stops, 50.4, memo)).toBeNull();
    expect(skipDeadAction(stops, 70, memo)).toBeNull();
    // Landing past the end without having been inside the last window
    // (a scrub) is not a crossing: nothing to pause.
    const fresh: SkipDeadMemo<(typeof stops)[number]> = {
      inside: null,
      lastJump: null,
    };
    expect(skipDeadAction(stops, 50.2, fresh)).toBeNull();
    // An empty cut asks nothing.
    expect(skipDeadAction([], 5, fresh)).toBeNull();
  });

  test("a cut's end that overran into the next point's window settles back on its last point", () => {
    // A point with no recorded length: its window ends where the next opens.
    const listed = stop("ace", 1, 10, 20);
    const next = stop("next", 2, 20, 30);
    const all = [listed, next];
    const cut = [listed];
    const memo: SkipDeadMemo<typeof listed> = { inside: null, lastJump: null };

    expect(skipDeadAction(cut, 15, memo)).toBeNull();
    // `timeupdate` notices the crossing already inside `next`.
    expect(skipDeadAction(cut, 20.11, memo)).toEqual({ kind: "pause" });
    const rest = endOfCutSettle(all, cut, 20.11);
    expect(rest).toBe(19.75);
    expect(activeStopAt(all, rest!)?.stop).toBe(listed);

    // Play from there runs on through the end, and past it asks nothing.
    expect(skipDeadAction(cut, 19.9, memo)).toBeNull();
    expect(skipDeadAction(cut, 20.15, memo)).toBeNull();
    expect(skipDeadAction(cut, 25, memo)).toBeNull();
    // Replaying the point earns the pause back.
    expect(skipDeadAction(cut, 10, memo)).toBeNull();
    expect(skipDeadAction(cut, 20.05, memo)).toEqual({ kind: "pause" });
  });

  test("a cut's end followed by dead time stays where it paused", () => {
    const listed = stop("a", 1, 10, 20);
    const all = [listed, stop("b", 2, 40, 50)];
    expect(endOfCutSettle(all, [listed], 20.2)).toBeNull();
    // The cut's last point is under the head: nothing to correct.
    expect(endOfCutSettle(all, [listed], 15)).toBeNull();
    expect(endOfCutSettle(all, [], 20.2)).toBeNull();
  });

  test("a window shorter than the rest settles on its own start", () => {
    const listed = stop("a", 1, 10, 10.1);
    const all = [listed, stop("b", 2, 10.1, 20)];
    expect(endOfCutSettle(all, [listed], 10.3)).toBe(10);
  });

  test("finds a stop by its point's number", () => {
    expect(stopForPointNumber(stops, 7)).toBe(stops[1]);
    expect(stopForPointNumber(stops, 8)).toBeNull();
  });
});

test.describe("the share popover's preset", () => {
  test("is read off the Video tab's query only, and only while a cut is applied", () => {
    expect(filmSharePresetOf("?tab=film&f=sp.y&pn=3%2C7")).toEqual({
      filters: "sp.y",
      points: "3,7",
    });
    expect(filmSharePresetOf("tab=film&pn=3")).toEqual({
      filters: null,
      points: "3",
    });
    expect(filmSharePresetOf("?tab=film")).toBeNull();
    expect(filmSharePresetOf("?f=sp.y")).toBeNull();
    expect(filmSharePresetOf("?tab=shots&f=sp.y")).toBeNull();
  });

  test("goes onto the public link as the share page reads it", () => {
    expect(
      withFilmSharePreset("https://app.example/m/abc123", {
        filters: "sp.y",
        points: "3,7",
      }),
    ).toBe("https://app.example/m/abc123?tab=film&f=sp.y&pn=3%2C7");
    expect(
      withFilmSharePreset("https://app.example/m/abc123?x=1#top", {
        filters: null,
        points: "3",
      }),
    ).toBe("https://app.example/m/abc123?x=1&tab=film&pn=3#top");
  });
});

test.describe("an open playlist", () => {
  // Match order is point number; the playlist names its points by id, in
  // the order they were added — never the order they play in.
  const points = [
    pt({ id: "a", pointNumber: 1, saved: true }),
    pt({ id: "b", pointNumber: 2 }),
    pt({ id: "c", pointNumber: 3, serverIsPlayer1: false }),
    pt({ id: "d", pointNumber: 4, saved: true }),
  ];
  const ctx = { youIsPlayer1: true };
  const names = { you: "G. Revelli", opponent: "M. Reid" };
  const playlist = (
    pointIds: string[],
    name = "Dictating with the backhand",
  ): FilmPlaylistLayer => ({ id: "pl-1", name, pointIds });
  const base = {
    shared: EMPTY_MATCH_FILTERS,
    remainder: null,
    savedOnly: false,
  };

  test("is a set of point ids; empty is a set that admits nothing, null is no layer", () => {
    expect(playlistPointSet(null)).toBeNull();
    expect(playlistPointSet(undefined)).toBeNull();
    expect([...playlistPointSet(["c", "a", "c"])!]).toEqual(["c", "a"]);
    expect(playlistPointSet([])!.size).toBe(0);
  });

  test("lists only its points, in match order, whatever order they were added", () => {
    expect(
      filmListPoints(
        points,
        {
          remainder: null,
          savedOnly: false,
          playlistPointIds: ["d", "a", "c"],
        },
        ctx,
      ).map((p) => p.id),
    ).toEqual(["a", "c", "d"]);
    // An id that is not this match's point is simply not listed.
    expect(
      filmListPoints(
        points,
        { remainder: null, savedOnly: false, playlistPointIds: ["zz", "b"] },
        ctx,
      ).map((p) => p.id),
    ).toEqual(["b"]);
    // An empty playlist lists nothing — not every point.
    expect(
      filmListPoints(
        points,
        { remainder: null, savedOnly: false, playlistPointIds: [] },
        ctx,
      ),
    ).toEqual([]);
    // No playlist open is no layer: the same array back.
    expect(
      filmListPoints(
        points,
        { remainder: null, savedOnly: false, playlistPointIds: null },
        ctx,
      ),
    ).toBe(points);
  });

  test("the filters still apply inside it", () => {
    const inside = ["a", "b", "c", "d"];
    // Saved only, inside the playlist.
    expect(
      filmListPoints(
        points,
        { remainder: null, savedOnly: true, playlistPointIds: ["b", "d"] },
        ctx,
      ).map((p) => p.id),
    ).toEqual(["d"]);
    // A point set (`?pn=`) ANDs with it.
    expect(
      filmListPoints(
        points,
        {
          remainder: null,
          savedOnly: false,
          pointSet: [1, 2],
          playlistPointIds: inside,
        },
        ctx,
      ).map((p) => p.id),
    ).toEqual(["a", "b"]);
    // The shared filters narrow `sharedPoints` before the playlist does: the
    // list is whatever of their result the playlist holds.
    const sharedPoints = points.filter((p) => p.id !== "c");
    expect(
      filmListPoints(
        sharedPoints,
        { remainder: null, savedOnly: false, playlistPointIds: ["c", "d"] },
        ctx,
      ).map((p) => p.id),
    ).toEqual(["d"]);
  });

  test("is not a filter: nothing reads as filtered and clearing filters keeps it", () => {
    const f = { ...base, playlist: playlist(["a"]) };
    expect(hasPlaylist(f)).toBe(true);
    expect(hasPlaylist({ ...base, playlist: null })).toBe(false);
    expect(filmListActive(f)).toBe(false);
    expect(INERT_FILM_LIST_FILTERS.playlist).toBeUndefined();
  });

  test("the strip reads 'Playlist · name · N of M points', no action", () => {
    const f = { ...base, playlist: playlist(["a", "c"]) };
    expect(filmPlaylistStrip(f, names)).toEqual({
      name: "Dictating with the backhand",
      filters: "",
    });
    // The strip's count is the list's under every layer, of the match.
    expect(draftCountLine(9, 87)).toBe("9 of 87 points");
    // A filter applied inside the playlist reads after its name.
    expect(
      filmPlaylistStrip(
        {
          ...f,
          shared: { ...EMPTY_MATCH_FILTERS, serveType: ["second"] },
          savedOnly: true,
        },
        names,
      )?.filters,
    ).toBe("Second serve · Saved");
    // No playlist: the ordinary filter strip.
    expect(filmPlaylistStrip(base, names)).toBeNull();
  });

  test("an empty playlist: '0 of M points' and its zero state's words", () => {
    const f = { ...base, playlist: playlist([], "Net approaches") };
    expect(filmPlaylistStrip(f, names)).toEqual({
      name: "Net approaches",
      filters: "",
    });
    expect(draftCountLine(0, 87)).toBe("0 of 87 points");
    expect(PLAYLIST_EMPTY).toEqual({
      title: "No points yet",
      body: "Play a point and use Add to playlist. Or filter the points and add them all at once.",
      action: "Go to All points",
    });
  });

  test("the list header names the playlist and counts within it", () => {
    const f = {
      ...base,
      shared: { ...EMPTY_MATCH_FILTERS, scoreType: ["breakpoint" as const] },
      playlist: playlist(["a"]),
    };
    // Where "Filters" or the quick menu's name would be, filtered or not.
    expect(filmListName(f, names)).toBe("Dictating with the backhand");
    expect(filmListName({ ...f, playlist: null }, names)).toBe("Break points");
    // The room's drawer, whose trigger otherwise reads "Filters".
    expect(filmDrawerName(f)).toBe("Dictating with the backhand");
    expect(filmDrawerName({ ...base, playlist: null })).toBe("Filters");
    // "2 / 9" while the second listed point plays; "9" with none of them
    // playing; "0" on an empty playlist.
    expect(playlistCount(9, 2)).toEqual({ index: 2, listed: 9 });
    expect(playlistCount(9, null)).toEqual({ index: null, listed: 9 });
    expect(playlistCount(0, null)).toEqual({ index: null, listed: 0 });
  });

  test("a playlist deleted while open is told apart from one closed", () => {
    const open = { id: "pl-1", name: "Net approaches" };
    const other = { id: "pl-2", name: "Returns" };
    // Deleted: it was open and is no longer loaded.
    expect(deletedOpenPlaylist(open, null, [other])).toBe(open);
    // Closed (All points, Back): still loaded.
    expect(deletedOpenPlaylist(open, null, [open, other])).toBeNull();
    // Another chosen, or nothing was open.
    expect(deletedOpenPlaylist(open, other, [other])).toBeNull();
    expect(deletedOpenPlaylist(null, null, [])).toBeNull();
  });
});

test.describe("the fullscreen drawer on a playlist", () => {
  const DRAWER =
    "src/components/dashboard/matches/match-detail/film/film-room-drawer.tsx";
  const side = (name: string, isPlayer1: boolean) => ({
    name,
    shortName: name,
    initials: name.slice(0, 2).toUpperCase(),
    isPlayer1,
    player: { crestUrl: null },
  });
  const points = [
    pt({ id: "p-1", pointNumber: 1 }),
    pt({ id: "p-2", pointNumber: 2, gameNumber: 2 }),
    pt({ id: "p-3", pointNumber: 3, gameNumber: 3 }),
  ];
  const passThrough = ({ children }: React.PropsWithChildren) => children;
  const menu = ({ trigger }: { trigger: React.ReactNode }) => trigger;

  /** The real drawer, list and header, rendered offline on `filmFilters`. */
  function renderDrawer(filmFilters: FilmListFilters): string {
    const loader = createLoader({
      markUnknown: true,
      stubs: {
        "next/link": marker("Link"),
        // Real: the list is drawn inside it, and a marker would swallow it.
        "framer-motion": framerMotion,
        "@/components/dashboard/matches/match-data-provider": {
          useMatchData: () => ({}),
        },
        "@/components/dashboard/matches/match-detail/use-match-sides": {
          useMatchSides: () => ({
            you: side("G. Revelli", true),
            opp: side("M. Reid", false),
          }),
        },
        "@/components/dashboard/matches/match-detail/match-filters/provider": {
          useMatchFilters: () => ({
            context: { isDerived: false, errorSplitJudged: true },
          }),
        },
        "@/components/dashboard/matches/match-detail/film/use-follow-scroll": {
          useFollowScroll: () => {},
        },
        "@/components/dashboard/matches/match-detail/film/use-viewer-mark": {
          useViewerMark: () => null,
        },
        "@/components/dashboard/matches/match-detail/film/film-dark-menu": {
          FilmDarkMenu: menu,
          FilmDarkMenuDivider: marker("Divider"),
          FilmDarkMenuItem: marker("Item"),
          FilmDarkMenuLabel: marker("Label"),
          FilmDarkMenuNote: marker("Note"),
        },
        "@/components/ui/float-menu": {
          FloatMenu: menu,
          FloatMenuCaption: marker("Caption"),
          FloatMenuDivider: marker("Divider"),
          FloatMenuItem: marker("Item"),
          FloatMenuNote: marker("Note"),
        },
        "@/components/dashboard/shared/chrome-tooltip": {
          ChromeTooltip: passThrough,
        },
        "@/components/dashboard/workspace-mark": {
          WorkspaceMark: marker("WorkspaceMark"),
        },
      },
    });
    const { FilmRoomDrawer } = loader.load(DRAWER) as {
      FilmRoomDrawer: React.ComponentType<Record<string, unknown>>;
    };
    const noop = () => {};
    return renderToStaticMarkup(
      React.createElement(FilmRoomDrawer, {
        state: "open",
        onExited: noop,
        onCollapse: noop,
        allPoints: points,
        visiblePoints: filmListPoints(
          points,
          {
            remainder: null,
            savedOnly: false,
            playlistPointIds: filmFilters.playlist?.pointIds ?? null,
          },
          { youIsPlayer1: true },
        ),
        filmFilters,
        activePointId: null,
        activeStart: 0,
        activeEnd: 0,
        onSelect: noop,
        shotStops: [],
        activeShotId: null,
        onSelectShot: noop,
        pointFocus: { mode: "follow" },
        displayedPointId: null,
        onHoldPoint: noop,
        onFollow: noop,
        nowPlaying: null,
      }),
    );
  }

  const listed = (html: string) =>
    [...html.matchAll(/data-point-id="([^"]+)"/g)].map((m) => m[1]);

  test("names the playlist in its header and lists only its points", () => {
    const html = renderDrawer({
      ...INERT_FILM_LIST_FILTERS,
      playlist: {
        id: "pl-1",
        name: "Dictating with the backhand",
        pointIds: ["p-3", "p-1"],
      },
    });
    expect(html).toContain("Dictating with the backhand");
    expect(html).not.toMatch(/>Filters</);
    expect(listed(html)).toEqual(["p-1", "p-3"]);
  });

  test("on All points it reads 'Filters' and lists every point", () => {
    const html = renderDrawer(INERT_FILM_LIST_FILTERS);
    expect(html).toMatch(/>Filters</);
    expect(listed(html)).toEqual(["p-1", "p-2", "p-3"]);
  });

  test("an empty playlist shows its zero state with the way back", () => {
    const html = renderDrawer({
      ...INERT_FILM_LIST_FILTERS,
      playlist: { id: "pl-2", name: "Net approaches", pointIds: [] },
      leavePlaylist: () => {},
    });
    expect(html).toContain("Net approaches");
    expect(html).toContain(PLAYLIST_EMPTY.title);
    expect(html).toContain(PLAYLIST_EMPTY.body);
    expect(html).toContain(PLAYLIST_EMPTY.action);
    expect(listed(html)).toEqual([]);
  });
});
