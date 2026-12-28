"use client";

import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Minus,
  PanelRightClose,
  VideoOff,
} from "lucide-react";

import type { MatchPoint } from "@/lib/data/match-points-server";
import type { Workspace } from "@/lib/workspace/types";
import {
  bandLabelsOf,
  handOf,
  pointResultLabel,
  type FilterBandLabels,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import type { Hand } from "@/components/dashboard/matches/match-detail/match-filters/shot-geometry";
import type { MatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
import { ListChange } from "./list-change";
import {
  PointErrorMenu,
  usePointErrorMenuShown,
  usePointErrorTagLine,
} from "./point-error-tags";
import { useFilmReadOnly } from "./film-read-only";
import { usePlaylistRemoval } from "./playlist-removal-context";
import { cn } from "@/lib/utils";
import { pointScoreLabel } from "@/lib/ui/score-format";

import { filmProgressWidth } from "./film-clock";
import { FilmAdvancedPanel } from "./film-advanced-panel";
import { FilmQuickFilters } from "./film-quick-filters";
import {
  pointDetail,
  rallyNumbering,
  shotRowAriaLabel,
  shotRowCells,
  shotRowRevealDelay,
  type ShotStop,
} from "./film-shots";
import {
  FILM_ROW_ACTION_HELD,
  FILM_ROW_ACTION_ON_REACH,
  FILM_ROW_ACTION_TRANSITION,
  FILM_ROW_SCORE_OUT_ON_REACH,
  FILM_ROW_SECOND_ACTION,
  FILM_ROW_SLIDE_HELD,
  FILM_ROW_SLIDE_HELD_TWO,
  FILM_ROW_SLIDE_ON_REACH,
  FILM_ROW_SLIDE_ON_REACH_TWO,
} from "./film-row-reveal";
import {
  followAffordance,
  type FollowAffordance,
  type PointFocus,
} from "./film-timeline";
import {
  readGameScore,
  readPointScore,
  scoreColumns,
  UNREAD_SCORE,
  youFirstScore,
} from "./film-score";
import {
  filmListActive,
  filmListSentence,
  INERT_FILM_LIST_FILTERS,
  lastNameOf,
  PLAYLIST_EMPTY,
  playlistCount,
  type FilmListFilters,
} from "./film-list-filters";
import { FilmPlaylistEmptyState } from "./film-playlist-empty";
import {
  followScrollTarget,
  scrollToPoint,
  useFollowScroll,
} from "./use-follow-scroll";
import { usePointSwitch } from "./use-point-switch";
import { useWellTurn } from "./use-well-turn";
import { isNotAPoint } from "./clean/not-a-point";
import { ChangedWord } from "./clean/clean-shot-motion";
import {
  LIST_TONE,
  ROW_TONE,
  WELL_TONE,
  type FilmListTone,
  SHOT_TRACKS,
  SHOT_WELL_CONTAINER,
} from "./point-list-tone";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchNews } from "@/components/dashboard/matches/match-news-context";
import { useViewerMark } from "./use-viewer-mark";

// The keep-in-view and hold-intent constants moved with their effects into
// `use-follow-scroll.ts`; re-exported so the specs that read them here still do.
export {
  REFOLLOW_JUMP_INSET_PX,
  REFOLLOW_JUMP_WINDOW_MS,
} from "./use-follow-scroll";

/**
 * The Film room's point list (artboard 46c, lines 845–1131).
 *
 * Rows are grouped by GAME and headed the way the fullscreen room's drawer
 * heads them: "SET 3 · GAME 7" on the left, the
 * you-first game score and "Reid serves" on the right. Two things about that
 * header are load-bearing:
 *
 * - the server's name comes from `serverIsPlayer1` resolved through
 *   `useMatchSides()`, never from player order;
 * - `gameScore` and `pointScore` are written SERVER-FIRST by the parser
 *   (`process-match/index.ts`: `serverIsPlayer1 ? host-guest : guest-host`).
 *   The header's game score is read you-first through `youFirstScore`, which
 *   absolutizes on the server first and orients on the viewer second; the
 *   row's point score stays server-first, as the umpire calls it.
 *
 * The mark is the point's WINNER, not who hit the last shot: the workspace's
 * mark (profile photo on personal, crest on a team) when the viewer won the
 * point, the opponent's team crest when they did and have one, otherwise an
 * initials chip on `--surface-subtle`. With no workspace (the public share
 * page) the viewer's side reads the same way as the opponent's: its team crest,
 * else initials. Crests and initials come from `sides`, so neither is a
 * hardcoded artboard value. The winner is `won_by_player1`, which the Advantage
 * Intelligence pipeline derives from consecutive point scores
 * (`resolveWinner` in `derivation/winners.ts`, walking the ladder / game /
 * set counts and deliberately ignoring the last stroke's `in` flag) and the
 * SwingVision parser reads straight from the export. It disagrees with "who
 * hit last" on any point flagged `winner_disputed` — that is exactly the set
 * this mark exists to get right. The row's hover, the score sliding aside for
 * the bookmark, is the room's (handoff F3) in the light treatment.
 *
 * ── Two tones, one list ─────────────────────────────────────────────────────
 *
 * `tone="dark"` is the fullscreen room's points drawer (H2 frame R3): the same
 * rows, the same header, the same menu and the same three zero states, painted
 * on the dark scope. It is NOT a second list — every behaviour, every string
 * and every piece of geometry below is shared, and only the paint is looked up
 * per tone through `LIST_TONE` / `ROW_TONE` / `EMPTY_TONE`.
 *
 * Two rules the lookups exist to keep honest:
 *
 * - the light values are the shipped ones, byte for byte; a dark value is
 *   added BESIDE its light twin, never by rewriting it;
 * - on the dark scope the alphas are the frame's literals
 *   (`rgba(255,255,255,…)`), because `--ink-*` / `--surface-*` /
 *   `--border-hairline` are the light scope's tokens and resolve to light
 *   greys over the film. `--blue`, the radii, the easing and the focus ring
 *   are scope-independent and stay tokens in both.
 *
 * The DS type classes (`.text-micro`, `.text-scoreboard-sm`) carry a colour of
 * their own and are unlayered, so a Tailwind colour utility cannot override
 * them. The dark branch therefore spells its own size and sets the colour
 * inline rather than trying to re-paint a DS class.
 *
 * ── The playing point's shots, unfolded in place ────────────────────────────
 *
 * Given `shotStops` / `activeShotId` / `onSelectShot`, the row the playhead is
 * in is followed by a recessed well of that point's shots (H2 frame R3) — and
 * only that point's, so stepping to the next point refolds the last one. It is
 * not a second list and not a tab: the well is a sibling of the row inside the
 * point's own fragment, so it inherits the row's 14px side padding and runs
 * edge to edge under it. Without those props there is no well. Both tones
 * draw one, recessed: the room's is a dark strip, the report column's
 * (`WELL_TONE.light`) a strip one step darker than the row's
 * `--surface-subtle` wash.
 *
 * ── Follow the film, or hold the point you are reading ──────────────────────
 *
 * `pointFocus` (T17 design, `2026-09-22-film-follow-hold-design.md`) splits
 * exactly two reads in here. The WELL reads `displayedPointId` — the held
 * point while held, else the playing one — and so does the keep-in-view
 * effect, which stops entirely while held. The LIT ROW (`isActive`,
 * `data-playing`, the 2px progress rule) keeps reading `activePointId`, so
 * the row that is playing stays named while the well stays put. A row or
 * shot click holds that point (or re-follows, when it is the playing one) and
 * still seeks; on either tone a hand scroll of the list holds too (T24).
 * Nothing animates on hold — holding is the absence of a scroll. Both tones
 * draw the "Now playing" pill as the way back (T23), whenever held and the
 * lit row is not wholly inside the scroller's box — including when the held
 * point IS the playing one, scrolled out of view (T24).
 */

// The two tone tables and their type live in `point-list-tone.ts` (a leaf,
// so the Ask answer's point list can borrow the row's paint); the type is
// re-exported here for the files that always took it from this one.
export type { FilmListTone } from "./point-list-tone";

/** One frozen empty slice, so "no well" never re-renders a memoized row. */
const NO_STOPS: ShotStop[] = [];
const NO_LETS: MatchPoint[] = [];

/** A list with no owner of the focus state simply follows. */
const FOLLOW: PointFocus = { mode: "follow" };
const NOOP = () => {};
/** A flag's amber, the room's one warning ink. */
const FLAG_STYLE = { color: "rgb(252,211,77)" } as const;

/**
 * How long the pill's 100ms exit may take before it unmounts anyway: a page
 * that stops painting never delivers `transitionend`.
 */
const PILL_EXIT_FALLBACK_MS = 150;

interface PointListProps {
  /** Every point on the match — the filter universe and the denominator. */
  allPoints: MatchPoint[];
  /** The applied cut: what actually renders, and the count's numerator. */
  visiblePoints: MatchPoint[];
  /**
   * The list's three filter layers and their writers — the shared match
   * filters, a statistic's cut and the saved toggle (`film-list-filters.ts`).
   * `film-tab.tsx` hands the SAME object to this column and to the room's
   * drawer. Absent, nothing is filtered and the controls change nothing (a
   * fixture that mounts the list alone). Stable identity, please.
   */
  filmFilters?: FilmListFilters;
  /**
   * The report column's "Advanced filters…": opens the 340px filters drawer
   * over this column (`FilterRail`). Given, the quick menu's Advanced row
   * calls it and nothing swaps into the column.
   */
  onOpenFilters?: () => void;
  /** The quick-filters trigger's element, for the drawer's focus return. */
  filtersTriggerRef?: (element: HTMLButtonElement | null) => void;
  /**
   * Without `onOpenFilters` (the fullscreen room's drawer), Advanced takes
   * this column instead; the state is the host's, so it survives the list
   * re-rendering.
   */
  advancedOpen?: boolean;
  onAdvancedOpenChange?: (open: boolean) => void;
  /** Point whose window contains the playhead, and how far through it is. */
  activePointId: string | null;
  /** Film-clock window of the playing point; its rule reads `--film-t`. */
  activeStart: number;
  activeEnd: number;
  /** Stable identity, please — `PointRow` is memoized on it. */
  onSelect: (point: MatchPoint) => void;
  /**
   * Absent on a read-only report (the share page, the sample): the rows then
   * draw no bookmark button at all, rather than one that would write nothing.
   */
  onToggleSaved?: (pointId: string) => void;
  /**
   * The second door into the fullscreen room (spec § Doors): given only by the
   * shell's column, a ⇧-click on a seekable row opens that point in the room
   * instead of seeking the report player. The room's own drawer does not pass
   * it — there is nowhere further to open into. Stable identity, please, for
   * the same reason `onSelect` wants one.
   */
  onOpenInRoom?: (point: MatchPoint) => void;
  /** Paint only. "dark" is the fullscreen room's drawer (frame R3). */
  tone?: FilmListTone;
  /**
   * Space belongs to the host, so a focused row answers only Enter. The room
   * takes Space on `window` as play/pause whatever has focus: a row that also
   * seeked on Space sent the film back to the focused point, however far the
   * arrows had walked since.
   */
  spaceIsPlayPause?: boolean;
  /** Drawn only when given: the drawer's 26px collapse glyph in the header. */
  onCollapse?: () => void;
  /** The whole film's shot feed. Only the playing point's slice is drawn. */
  shotStops?: ShotStop[];
  /** The one shot that is lit, anywhere in the feed. */
  activeShotId?: string | null;
  /** Stable identity, please — the well's rows are memoized on it. */
  onSelectShot?: (stop: ShotStop) => void;
  /**
   * Follow-or-hold, owned by `FilmRoom` (film-tab.tsx) and shared by the
   * shell column and the room's drawer. Absent, the list follows — the
   * fixtures that mount it alone keep the list they had.
   */
  pointFocus?: PointFocus;
  /**
   * The point whose well is open: the held one while held, else the playing
   * one. Absent, it is `activePointId`.
   */
  displayedPointId?: string | null;
  /** The displayed point's shots are folded away (Clean match: checked). */
  folded?: boolean;
  /** Stable identity, please — the click wrappers below are memoized on both. */
  /** `null` holds with no well: a hand scroll with nothing displayed (T25). */
  onHoldPoint?: (pointId: string | null) => void;
  onFollow?: () => void;
  /**
   * The playing point and its 1-based place in the walk over the applied cut
   * (`position.index`, the number the counters print) — null in dead time,
   * `index: null` when the cut excludes it. The pill's inputs, in both
   * tones (T23: the shell column draws the drawer's pill too).
   * Stable identity, please — the list is memoized on it.
   */
  nowPlaying?: { id: string; index: number | null } | null;
  /**
   * Replayed lets (`letReplayed`, let-points.ts), drawn among the points as
   * "Let · Replayed" while nothing is filtered. Never in `allPoints` or
   * `visiblePoints`, so no count, filter or walk sees one. Stable identity.
   */
  letPoints?: MatchPoint[];
  /**
   * Clean match (prototype): given to whoever may clean, in both states, so
   * one list watches and cleans. `on` adds the tools to the rows already
   * drawn (`PointListTools`); nothing is swapped for another list. Stable
   * identity while nothing it holds has changed.
   */
  tools?: PointListTools;
  /**
   * The report column's foot, under the rows and inside the card: how much is
   * left to check (`CleanPageBar`). The room's drawer has a foot of its own.
   * Stable identity while it says the same.
   */
  footer?: React.ReactNode;
}

/**
 * What cleaning adds to the list. Every part sits in or beside an element the
 * watching list draws too, so turning it on moves nothing but the edges.
 */
export interface PointListTools {
  on: boolean;
  /** The header's own, before the count. */
  header: React.ReactNode;
  /**
   * What the list is, said where the Filters control stands when watching:
   * cleaning has no cut to choose, and a header with nothing on its left
   * reads as something missing.
   */
  title?: string;
  /** Beside the title: the one or two keys worth knowing, as a quiet hint. */
  hint?: React.ReactNode;
  /** Under the header, outside the scroller. */
  strip: React.ReactNode;
  /** What the checks ask about a point, in place of its grey line. */
  flags: ReadonlyMap<string, string>;
  /** "40-Game" for a point past its game's end, in place of its score. */
  pastScores: ReadonlyMap<string, string>;
  /** After the score: the point's ⋯, on hover, and the tick. Stable identity. */
  RowEnd: React.ComponentType<{ pointId: string; open: boolean }>;
  /** Just before the score: the flag. Stable identity. */
  RowLead: React.ComponentType<{ pointId: string; open: boolean }>;
  /** The open point's shots, as menus. `still`: already open, no unfolding. */
  Shots: React.ComponentType<{ pointId: string; still: boolean }>;
  /** A game header's drag handlers, by its first point. */
  bandProps: (pointId: string) => React.HTMLAttributes<HTMLDivElement>;
  /** Above a game's header: what is true of the set from here on. */
  bandAbove: (pointId: string) => React.ReactNode;
  /** The header's handle, under the rows' badges; greyed on the first game. */
  bandLead: (pointId: string) => React.ReactNode;
  /** The game's name as a menu: what can be done to the whole game. */
  bandName: (pointId: string, name: string) => React.ReactNode;
  /** A game none of whose points can be seen, as one row; else null. */
  unseenGame: (pointId: string) => { detail: string } | null;
  /** The end of that one row: checked, and nothing more to press. */
  UnseenGameEnd: React.ComponentType<{ pointId: string; open: boolean }>;
  /** A question about the game: a flag beside its score, the words on hover. */
  bandEnd: (pointId: string) => React.ReactNode;
  /** Before a row while a game is dragged: where it would land. */
  gap: (pointId: string) => React.ReactNode;
  scroller: Pick<
    React.HTMLAttributes<HTMLDivElement>,
    "onDragEnter" | "onDragOver" | "onDrop"
  >;
}

/** A row whose film can't be seen, and a whole game of them. */
export const CANT_SEE = "Can’t see";

/** The let rows' title: what the labeller called it, and nothing more. */
export const LET_ROW_TITLE = "Let · Replayed";

/** Under a row called "Not a point", in place of the shot that ended it. */
const NOT_COUNTED = "Won’t count";

/**
 * The points with the replayed lets slotted in where they were played, by
 * `pointNumber`. Only for an unfiltered list: a let matches no filter.
 */
export function withLetRows(
  points: MatchPoint[],
  lets: readonly MatchPoint[],
): MatchPoint[] {
  if (lets.length === 0) return points;
  return [...points, ...lets].sort((a, b) => a.pointNumber - b.pointNumber);
}

export interface GameGroup {
  key: string;
  setNumber: number;
  gameNumber: number;
  serverName: string;
  /** You-first, en-dashed, or null when the column is empty. */
  gameScore: string | null;
  /** A tiebreak: the server changes inside the one game. */
  tiebreak: boolean;
  points: MatchPoint[];
}

/**
 * Memoized, because the playhead re-renders the tab about four times a second
 * and none of this list's props move at that rate: the point arrays are
 * memoized upstream, the callbacks are stable, and `activePointId` changes
 * only when the film crosses into another point — roughly once every ten
 * seconds. Without the memo every tick re-allocates a row element per point
 * and re-renders each game header, whose subtrees are inline and so cannot
 * bail out on their own; `PointRow`'s own memo stops the row bodies but not
 * the work of offering them.
 */
/**
 * The list's game groups: `visiblePoints` grouped by set and game, in order,
 * each headed "Set 1 · Game 3" with the you-first game score and who served.
 * Exported for the Visualizations lightbox's Points column, which heads its
 * rows exactly as this list does.
 *
 * A tiebreak is the one game whose server changes mid-game. Read off ALL the
 * points, so a filtered list that happens to keep one server's points still
 * heads it as a tiebreak — and still names who served FIRST, which the first
 * visible point need not be. Grouped on `gameNumber`, not on the game score:
 * the score is the label, and on a match that has none every group would
 * collapse into one.
 */
export function groupPointsByGame(
  visiblePoints: MatchPoint[],
  allPoints: MatchPoint[],
  youIsPlayer1: boolean,
  youName: string,
  oppName: string,
  showGameScore: boolean,
): GameGroup[] {
  const tiebreakFirstServer = new Map<string, boolean>();
  const firstServer = new Map<string, boolean>();
  for (const point of allPoints) {
    const key = `${point.setNumber}-${point.gameNumber}`;
    const seen = firstServer.get(key);
    if (seen === undefined) firstServer.set(key, point.serverIsPlayer1);
    else if (seen !== point.serverIsPlayer1) tiebreakFirstServer.set(key, seen);
  }

  const out: GameGroup[] = [];
  let current: GameGroup | undefined;
  for (const point of visiblePoints) {
    const key = `${point.setNumber}-${point.gameNumber}`;
    const firstServerIsPlayer1 = tiebreakFirstServer.get(key);
    const serverIsYou =
      (firstServerIsPlayer1 ?? point.serverIsPlayer1) === youIsPlayer1;
    if (
      !current ||
      current.setNumber !== point.setNumber ||
      current.gameNumber !== point.gameNumber
    ) {
      current = {
        key: `${point.setNumber}-${point.gameNumber}-${point.id}`,
        setNumber: point.setNumber,
        gameNumber: point.gameNumber,
        serverName: lastNameOf(serverIsYou ? youName : oppName),
        // You-first for a header under the viewer's name, the way the room
        // reads it; null when the match has no real game score column, and
        // "—" on a game whose score the stream never read (`score_frozen`).
        gameScore: showGameScore
          ? (youFirstScore(
              readGameScore(point) ?? "",
              point.serverIsPlayer1,
              youIsPlayer1,
            ) ?? UNREAD_SCORE)
          : null,
        tiebreak: firstServerIsPlayer1 !== undefined,
        points: [],
      };
      out.push(current);
    }
    current.points.push(point);
  }
  return out;
}

export const PointList = memo(function PointList({
  allPoints,
  visiblePoints,
  filmFilters = INERT_FILM_LIST_FILTERS,
  onOpenFilters,
  filtersTriggerRef,
  advancedOpen = false,
  onAdvancedOpenChange = NOOP,
  activePointId,
  activeStart,
  activeEnd,
  onSelect,
  onToggleSaved,
  onOpenInRoom,
  tone = "light",
  spaceIsPlayPause = false,
  onCollapse,
  shotStops,
  activeShotId = null,
  onSelectShot,
  pointFocus = FOLLOW,
  displayedPointId: displayedPointIdProp,
  folded = false,
  onHoldPoint = NOOP,
  onFollow = NOOP,
  nowPlaying = null,
  letPoints = NO_LETS,
  tools,
  footer,
}: PointListProps) {
  const t = LIST_TONE[tone];
  const cleaning = tools?.on === true;
  const displayedPointId =
    displayedPointIdProp === undefined ? activePointId : displayedPointIdProp;
  const held = pointFocus.mode === "held";
  const sides = useMatchSides();
  // The viewer's rows lead with the workspace's own mark — the profile photo
  // on personal, the program's crest on a team — so a point you decided reads
  // as yours at a glance; the opponent's rows lead with their team's crest,
  // or their initials without one. Null on the public share page, which has no
  // workspace: the viewer's rows then read like the opponent's.
  const workspace = useViewerMark();
  // A row's words are the filters' own: an unreturned serve is named "Ace"
  // on a derived match (`pointResultLabel`), as the head-to-head Aces row
  // that opens it counts it, and its direction reads Inside Out / Inside In
  // by the hitter's hand (`pointDetail`), as Custom › Direction selects it.
  const { context: labelContext } = useMatchFilters();

  const filtered = filmListActive(filmFilters);
  // The open playlist (layer 5): the header names it and counts within it,
  // and an empty one gets its own zero state (board 3c).
  const playlist = filmFilters.playlist ?? null;
  // The report column only: the room's drawer has nowhere to say what left
  // and offer Undo.
  const removal = usePlaylistRemoval();
  const removePoint =
    removal && tone === "light" && !cleaning ? removal.remove : undefined;
  const playlistHasPoints = useMemo(() => {
    if (!playlist) return false;
    const ids = new Set(playlist.pointIds);
    return allPoints.some((point) => ids.has(point.id));
  }, [playlist, allPoints]);

  // `useMatchSides()` returns a fresh object each render, so the memo keys off
  // the three primitives it actually reads rather than the object identity.
  const youIsPlayer1 = sides.you.isPlayer1;
  const youName = sides.you.name;
  const oppName = sides.opp.name;
  // Who hit a shot is `shot.isPlayer1` read against the viewer's own side —
  // never player1/player2 order (guardrails §4). Resolved once here so the
  // well's memoized rows take a plain string and re-render on nothing else.
  const youLastName = lastNameOf(youName);
  const oppLastName = lastNameOf(oppName);

  const { hasGameScore: showGameScore, hasPointScore: showPointScore } =
    useMemo(() => scoreColumns(allPoints), [allPoints]);

  // The rows drawn: the cut, with the replayed lets back among them while
  // nothing is filtered and there are points to sit between — lets alone
  // leave the list to its empty state. A playlist holds points, never a let.
  // The count still reads `visiblePoints`.
  const rowPoints = useMemo(
    () =>
      filtered || playlist || visiblePoints.length === 0
        ? visiblePoints
        : withLetRows(visiblePoints, letPoints),
    [filtered, playlist, visiblePoints, letPoints],
  );

  const groups = useMemo(
    () =>
      groupPointsByGame(
        rowPoints,
        allPoints,
        youIsPlayer1,
        youName,
        oppName,
        showGameScore,
      ),
    [allPoints, rowPoints, youIsPlayer1, youName, oppName, showGameScore],
  );

  const clearAll = filmFilters.clearAll;

  // The DISPLAYED point's shots, and nobody else's: the feed the room hands
  // over covers the whole film, and one open well at a time is the rule —
  // stepping to another point refolds the last one because this slice moves
  // with `displayedPointId` rather than accumulating. While held that id is
  // the held point, so the well stays put as the film moves on.
  const wellStops = useMemo(() => {
    if (!shotStops || !displayedPointId) return NO_STOPS;
    return shotStops.filter((stop) => stop.point.id === displayedPointId);
  }, [shotStops, displayedPointId]);
  // A feed with no handler is a feed nothing can be done with, so it draws
  // nothing: the well's rows are seek targets before they are text.
  const wellOpen = onSelectShot != null && wellStops.length > 0;

  // The click wrappers below read the playing id through a ref, written after
  // each commit, so their identity never moves with the film: `PointRow` and
  // `ShotWellRow` are memoized on the callbacks they get, and a wrapper
  // re-made on every point crossing would re-render every row of a 174-point
  // match roughly once every ten seconds. Written in an effect rather than
  // during render — the handlers run on a later event, never inside the
  // render that changed the value. (The hold-intent listeners do the same for
  // the displayed id, inside `useFollowScroll`.)
  const activePointRef = useRef(activePointId);
  useEffect(() => {
    activePointRef.current = activePointId;
  }, [activePointId]);

  // A click holds its point — or re-follows, when it is the one already
  // playing: that click is the way back without the pill, and the seek still
  // happens as a restart of the point. Shared by a row click and a shot click
  // (which holds the shot's own point), by the same rule.
  const holdOrFollow = useCallback(
    (pointId: string) => {
      if (pointId === activePointRef.current) onFollow();
      else onHoldPoint(pointId);
    },
    [onFollow, onHoldPoint],
  );
  // The seek itself is untouched: the hold lands first, then `onSelect` as it
  // always did.
  const selectPoint = useCallback(
    (point: MatchPoint) => {
      holdOrFollow(point.id);
      onSelect(point);
    },
    [holdOrFollow, onSelect],
  );
  const selectShot = useCallback(
    (stop: ShotStop) => {
      holdOrFollow(stop.point.id);
      onSelectShot?.(stop);
    },
    [holdOrFollow, onSelectShot],
  );

  // Keep whatever is lit in view as the film moves on, jump the playing row
  // to the top on a re-follow (T26), and read the viewer's own scrolling —
  // wheel, touch drag, a press on the scroller's gutter, a scrolling key — as
  // intent to hold the displayed point (T24/T25). All of it is
  // `useFollowScroll`, shared with the labelling console's points rail; the
  // hook's file carries the rules.
  //
  // Two things about the keys are this list's own. `ArrowUp`/`ArrowDown`
  // with focus on a drawer row hold here, and the room's window handler
  // (film-fullscreen.tsx) then steps on the same key with `preventDefault`,
  // which re-follows — both updates land in one native event and batch, so
  // the net result of an arrow is `follow`, as the design wants for a step.
  // On the shell column an arrow on a focused row is a SCROLL, not a step:
  // the tab's window handler (film-tab.tsx) returns early for `[role=button]`
  // targets, so nothing re-follows and the net result there is `held`.
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useWidening(cleaning);
  const scrollerMounted = !advancedOpen && groups.length > 0;
  useFollowScroll({
    scroller: listRef,
    mounted: scrollerMounted,
    held,
    activePointId,
    activeShotId,
    wellOpen,
    displayedPointId,
    onHoldPoint,
  });
  // After the follow: while one point gives way to another, this has the
  // scroller. Only in a list that can be cleaned, for now.
  const closing = usePointSwitch({
    on: tools !== undefined,
    scroller: listRef,
    openId: displayedPointId ?? null,
    held,
  });
  const closingStops = useMemo(
    () =>
      closing === null || !shotStops
        ? NO_STOPS
        : shotStops.filter((stop) => stop.point.id === closing),
    [shotStops, closing],
  );

  useFindOpenPoint(listRef, cleaning, displayedPointId ?? null);

  // Going between watching and cleaning, or from one list to another, the open
  // point's shots are already open: they unfold only for a point opened
  // afterwards.
  const listId = playlist?.id ?? null;
  const [turned, setTurned] = useState<{
    on: boolean;
    listId: string | null;
    still: string | null;
  }>({ on: cleaning, listId, still: null });
  if (turned.on !== cleaning || turned.listId !== listId) {
    setTurned({ on: cleaning, listId, still: displayedPointId });
  } else if (turned.still !== null && turned.still !== displayedPointId) {
    setTurned({ on: cleaning, listId, still: null });
  }

  // The return affordance, on every `PointList` surface (T23: the shell's
  // card header line is gone, so the pill is the way back there too), while
  // held and a point is playing — the pill itself hides while the lit row is
  // in view (T24).
  const affordance = followAffordance(pointFocus, nowPlaying);
  // Checking keeps the hold it began with, so there the pill only scrolls.
  const goToPlaying = useCallback(() => {
    if (!cleaning) onFollow();
    else if (activePointRef.current)
      scrollToPoint(listRef.current, activePointRef.current);
  }, [cleaning, onFollow]);

  return (
    <section
      aria-label="Point list"
      // What turns every row's end on and off: one attribute here, read by
      // their classes, so going between watching and cleaning draws the
      // open point again and no other row.
      ref={rootRef}
      data-cleaning={cleaning ? "" : undefined}
      className={cn(t.root, "group/list relative")}
      style={t.rootStyle}
    >
      <ColumnSwap view={advancedOpen ? "advanced" : "list"}>
        {advancedOpen ? (
          // The room's drawer: Advanced takes the list's own column, in this
          // same section and on this same tone (frame R4: never a modal over
          // the film). "Show N points" commits the draft and returns to the
          // list, the X returns without touching the cut. The report column
          // opens the filters drawer instead (`onOpenFilters`).
          <FilmAdvancedPanel
            filmFilters={filmFilters}
            onClose={() => onAdvancedOpenChange(false)}
            tone={tone}
          />
        ) : (
          <>
            {/* The header (handoff P1/P2, frame E): one 28px trigger naming the
          cut and `matched / total` on the right. No chips under it — the
          design system bans accumulating filter chips (tables.md, Data
          Table rule 6): in the report the cut is stated in words by the
          filter strip ABOVE the video and this column (film-tab.tsx), and
          the room's drawer keeps its header "Clear all".

          It sits OUTSIDE the scroller and outside the zero-state branch
          below, so the frame the column always has stays drawn while the
          rows are empty (P5: furniture, never a skeleton). */}
            <div className={t.header}>
              {/* The quick menu owns the trigger and already branches on tone —
            `light` is the in-shell set of tokens, `dark` is the room's own
            menu. Its Advanced row opens the filters drawer where the host
            gives one, else swaps the panel into this column. */}
              {/* Cleaning is of the whole match: no cut to choose, and none
            applied (the room clears them as cleaning starts). */}
              {cleaning ? (
                tools.title ? (
                  <span
                    className={cn(
                      "inline-flex h-[26px] min-w-0 items-center gap-2.5 px-2 text-[12px]",
                      tone === "dark"
                        ? "mb-[7px] text-[var(--on-dark)]"
                        : "text-[var(--ink-700)]",
                    )}
                  >
                    <span data-list-title="" className="shrink-0">
                      {tools.title}
                    </span>
                    {tools.hint}
                  </span>
                ) : null
              ) : (
                <FilmQuickFilters
                  filmFilters={filmFilters}
                  sides={sides}
                  tone={tone}
                  triggerRef={filtersTriggerRef}
                  onOpenAdvanced={
                    onOpenFilters ?? (() => onAdvancedOpenChange(true))
                  }
                />
              )}

              {/* The room's drawer only: one control clears every axis at once,
            Advanced included, drawn only while something is applied. A text
            action, no glyph: an X beside a "Filters" trigger reads as "close
            the menu". White, where blue is progress. The report column has
            no clear here — the filter strip above it carries "Clear filter",
            and a second one a few inches away would be two answers. */}
              {filtered && tone === "dark" && !cleaning && (
                <button type="button" onClick={clearAll} className={t.clear}>
                  Clear all
                </button>
              )}

              <div className="flex-1" />

              {cleaning && tools.header}

              {/* Always both numbers. A count that dropped its denominator once the
            cut emptied the list would leave the zero states saying nothing
            about how much film they are hiding. In the report, though, a cut
            is stated once: the filter strip above (film-tab.tsx, v3 Data
            Table rule 6) already says "N of M points" while anything is
            applied, so this count steps aside until the list is unfiltered.
            The room's drawer has no strip and keeps it. */}
              {playlist ? (
                // Inside a playlist the strip above already says "N of M
                // points" against the match; the header counts within the
                // playlist: the playing point's place, "2 / 9", or how many it
                // lists when none of them is playing (board 3c's "0"). The
                // room's drawer reads it the same way.
                <PlaylistCount
                  className={t.count}
                  slashColor={t.countSlash}
                  {...playlistCount(
                    visiblePoints.length,
                    nowPlaying?.index ?? null,
                  )}
                />
              ) : (
                !(filtered && tone === "light") && (
                  <span className={t.count}>
                    {visiblePoints.length}{" "}
                    <span style={{ color: t.countSlash }}>/</span>{" "}
                    {allPoints.length}
                  </span>
                )
              )}

              {/* The drawer's own control (frame R3): a 26px collapse glyph on
            the count's right. It exists only where a host can be collapsed —
            the report column has nowhere to collapse to, so it passes no
            handler and the header ends at the count. */}
              {onCollapse && (
                <ChromeTooltip label="Collapse point list" shortcut="P">
                  <button
                    type="button"
                    onClick={onCollapse}
                    aria-label="Collapse point list"
                    className={t.collapse}
                  >
                    <PanelRightClose
                      className={t.collapseIcon}
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  </button>
                </ChromeTooltip>
              )}
            </div>

            {cleaning && tools.strip}

            <ListChange
              listId={listId}
              scroller={listRef}
              openId={displayedPointId ?? null}
            >
              {groups.length === 0 ? (
                <EmptyList
                  filmFilters={filmFilters}
                  sides={sides}
                  bandLabels={bandLabelsOf(labelContext)}
                  hasAnyPoints={allPoints.length > 0}
                  hasAnySaved={allPoints.some((p) => p.saved)}
                  playlistHasPoints={playlistHasPoints}
                  onClear={clearAll}
                  tone={tone}
                />
              ) : (
                // The pill's positioning wrapper. It sits around the scroller, not
                // on the drawer: the drawer has no padding, and Advanced replaces
                // the scroller in this same section, so the pill goes with the
                // scroller it belongs to — pinned to the list's bottom edge, and
                // not inside the scroller, where it would scroll away.
                <div className="relative flex min-h-0 flex-1 flex-col">
                  {/* The one scroller in the card: the header stays put while the rows
            scroll, the way the room's panel scrolls its list under a fixed
            header. It makes room under its last row for a pill no scroll can
            clear (`FollowPill`). */}
                  <div
                    ref={listRef}
                    className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [&:has(+[data-follow-pill-room])]:pb-12"
                    {...(cleaning ? tools.scroller : undefined)}
                  >
                    {groups.map((group) => {
                      const unseenGame = cleaning
                        ? tools.unseenGame(group.points[0].id)
                        : null;
                      return (
                        <div key={group.key} className="flex flex-col">
                          {cleaning && tools.bandAbove(group.points[0].id)}
                          {/* The game header: "SET 1 · GAME 3" in tracked mono on the
                  left, the you-first game score and the server on the right.
                  No rule under it — the rows' own spacing separates the games.
                  The same header in both tones; only the inks are looked up. */}
                          <div
                            data-game={group.key}
                            {...(cleaning
                              ? tools.bandProps(group.points[0].id)
                              : undefined)}
                            className={cn(
                              t.gameHeader,
                              cleaning &&
                                "group/band relative [&[data-dragging]]:opacity-40 [&[draggable=true]]:cursor-grab [&[draggable=true]]:active:cursor-grabbing",
                            )}
                          >
                            {/* Cleaning, the header takes the rows' own columns:
                          the handle (greyed on the first game) under their
                          badges, 34px and the 12px gap, and the name under
                          their titles. */}
                            {tools && (
                              <span
                                data-band-lead=""
                                className="flex w-0 shrink-0 overflow-hidden transition-[width] duration-[420ms] ease-[var(--ease-out-expo)] group-data-[cleaning]/list:w-[46px] motion-reduce:transition-none"
                              >
                                <span className="flex w-[34px] shrink-0 items-center justify-center">
                                  {cleaning &&
                                    tools.bandLead(group.points[0].id)}
                                </span>
                              </span>
                            )}
                            {cleaning ? (
                              tools.bandName(
                                group.points[0].id,
                                `Set ${group.setNumber} · Game ${group.gameNumber}`,
                              )
                            ) : (
                              <span className={t.gameLabel}>
                                Set {group.setNumber} · Game {group.gameNumber}
                              </span>
                            )}
                            <div className="flex-1" />
                            {/* A game's question is a flag beside the score at
                          rest; who serves is read on every game. */}
                            {cleaning && tools.bandEnd(group.points[0].id)}
                            <span
                              className={cn(
                                t.gameMeta,
                                // The game's question sits here while the pointer
                                // is on the header (`data-game-question`), and
                                // always where there is no pointer to hover with.
                                cleaning &&
                                  "transition-opacity duration-[var(--duration-hover)] ease-[var(--ease-primary)] group-has-[[data-game-question]]/band:group-focus-within/band:opacity-0 group-has-[[data-game-question]]/band:group-focus-within/band:delay-75 group-has-[[data-game-question]]/band:group-hover/band:opacity-0 group-has-[[data-game-question]]/band:group-hover/band:delay-75 group-has-[[data-game-question]]/band:touch:opacity-0",
                              )}
                            >
                              {group.gameScore ? `${group.gameScore} · ` : ""}
                              {group.serverName} serves
                              {group.tiebreak ? " first" : ""}
                            </span>
                          </div>

                          {(unseenGame
                            ? group.points.slice(0, 1)
                            : group.points
                          ).map((point) => {
                            // Cleaning, a let is a row like any other: it can be
                            // counted again.
                            if (point.letReplayed && !cleaning) {
                              return (
                                <LetRow
                                  key={point.id}
                                  point={point}
                                  showPointScore={showPointScore}
                                  tone={tone}
                                />
                              );
                            }
                            const isYou = point.wonByPlayer1 === youIsPlayer1;
                            // One row for the game stands for each of its points.
                            const isActive = unseenGame
                              ? group.points.some((p) => p.id === activePointId)
                              : point.id === activePointId;
                            const isOpen =
                              point.id === displayedPointId &&
                              (wellOpen || cleaning);
                            const flag = cleaning
                              ? (tools.flags.get(point.id) ?? null)
                              : null;
                            const out = cleaning && isNotAPoint(point);
                            const unseen =
                              unseenGame?.detail ??
                              (point.offVideo
                                ? `${isYou ? youLastName : oppLastName} won`
                                : undefined);
                            // Light: the open point is one card — the row and its
                            // shots share a wrapper and its wash. Dark keeps the bare
                            // fragment below.
                            const openWrap = isOpen
                              ? WELL_TONE[tone].wrap
                              : null;
                            const Group = openWrap ? "div" : Fragment;
                            return (
                              // A fragment, not a wrapper: the well is the row's
                              // SIBLING in the game's own column, so it spans the
                              // drawer edge to edge under the row rather than being
                              // boxed beside it. With no well the DOM is the row alone.
                              <Group
                                key={point.id}
                                {...(openWrap
                                  ? {
                                      className: openWrap,
                                      "data-open-point": "",
                                    }
                                  : {})}
                              >
                                {cleaning && tools.gap(point.id)}
                                <PointRow
                                  point={point}
                                  title={
                                    unseen !== undefined
                                      ? CANT_SEE
                                      : point.letReplayed
                                        ? LET_ROW_TITLE
                                        : pointResultLabel(point, labelContext)
                                  }
                                  detail={
                                    flag ??
                                    unseen ??
                                    (out
                                      ? NOT_COUNTED
                                      : pointDetail(point, labelContext.hands))
                                  }
                                  flagged={flag !== null}
                                  out={out}
                                  replayed={
                                    cleaning &&
                                    (point.letReplayed === true ||
                                      // Saved before the save flagged its lets.
                                      point.resultType === "Let")
                                  }
                                  pastScore={
                                    cleaning
                                      ? tools.pastScores.get(point.id)
                                      : undefined
                                  }
                                  unseen={unseen !== undefined}
                                  lead={tools?.RowLead}
                                  end={
                                    unseenGame
                                      ? tools?.UnseenGameEnd
                                      : tools?.RowEnd
                                  }
                                  open={isOpen}
                                  isYou={isYou}
                                  initials={
                                    isYou
                                      ? sides.you.initials
                                      : sides.opp.initials
                                  }
                                  crestUrl={
                                    (isYou ? sides.you : sides.opp).player
                                      .crestUrl ?? null
                                  }
                                  workspace={workspace}
                                  showPointScore={showPointScore && !unseenGame}
                                  isActive={isActive || (cleaning && isOpen)}
                                  showProgress={isActive}
                                  activeStart={isActive ? activeStart : 0}
                                  activeEnd={isActive ? activeEnd : 0}
                                  onSelect={selectPoint}
                                  onToggleSaved={onToggleSaved}
                                  onRemove={removePoint}
                                  onOpenInRoom={onOpenInRoom}
                                  tone={tone}
                                  spaceIsPlayPause={spaceIsPlayPause}
                                />
                                {/* Under the DISPLAYED row, not the lit one: while
                            held the well stays here as `isActive` moves on.
                            The lit shot inside it is the playing shot, which
                            is in this well only when the displayed point is
                            the playing point. */}
                                {unseen === undefined &&
                                  (isOpen || point.id === closing) && (
                                    <WellFold
                                      on={tools !== undefined}
                                      pointId={point.id}
                                      folded={!isOpen || folded}
                                    >
                                      {cleaning ? (
                                        <tools.Shots
                                          pointId={point.id}
                                          still={turned.still === point.id}
                                        />
                                      ) : (
                                        <ShotWell
                                          still={turned.still === point.id}
                                          cleanable={tools !== undefined}
                                          stops={
                                            isOpen ? wellStops : closingStops
                                          }
                                          activeShotId={activeShotId}
                                          youIsPlayer1={youIsPlayer1}
                                          youLastName={youLastName}
                                          oppLastName={oppLastName}
                                          onSelectShot={selectShot}
                                          tone={tone}
                                        />
                                      )}
                                    </WellFold>
                                  )}
                              </Group>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                  {/* After the scroller in DOM order, so Tab reaches it after the
            last row and before the transport. */}
                  <FollowPill
                    affordance={affordance}
                    listRef={listRef}
                    nowPlaying={nowPlaying}
                    onFollow={goToPlaying}
                    tone={tone}
                  />
                </div>
              )}
            </ListChange>
          </>
        )}
      </ColumnSwap>
      {footer}
    </section>
  );
});

/* ── The "Now playing" pill ──────────────────────────────────────────────── */

type PillEdge = "top" | "bottom";

/**
 * Where the lit row sits against the scroller's box, as the pill reads it.
 * `edge` is the edge the pill is pinned to; `remembered` says whether that
 * edge is a live memory (the pill has been placed since the row was last
 * fully in view) or only what the last pill used, kept so an exit fade does
 * not jump across the list. `inView` is `null` until read for this episode.
 */
type PillPlace = {
  edge: PillEdge;
  remembered: boolean;
  inView: boolean | null;
};

const PLACE_UNREAD: PillPlace = {
  edge: "bottom",
  remembered: false,
  inView: null,
};

/**
 * The next place from the lit row's box against the scroller's (T21). The
 * edge changes only once the row is wholly beyond one — `row.bottom <=
 * box.top` pins top, `row.top >= box.bottom` pins bottom — and while the row
 * straddles an edge the remembered edge holds, so the pill cannot flip-flop
 * as a row slides past. With no memory (the row was fully in view, or this is
 * the episode's first read), a straddling row takes the edge it crosses.
 * Fully in view clears the memory: the pill is unmounted then, and the row
 * leaving the box re-seeds it from the side it leaves by.
 */
function nextPillPlace(prev: PillPlace, row: DOMRect, box: DOMRect): PillPlace {
  let next: PillPlace;
  if (row.bottom <= box.top) {
    next = { edge: "top", remembered: true, inView: false };
  } else if (row.top >= box.bottom) {
    next = { edge: "bottom", remembered: true, inView: false };
  } else if (row.top >= box.top && row.bottom <= box.bottom) {
    next = { edge: prev.edge, remembered: false, inView: true };
  } else {
    next = {
      edge: prev.remembered ? prev.edge : row.top < box.top ? "top" : "bottom",
      remembered: true,
      inView: false,
    };
  }
  return next.edge === prev.edge &&
    next.remembered === prev.remembered &&
    next.inView === prev.inView
    ? prev
    : next;
}

/**
 * The drawer's return affordance while held (T17 design, frame B1): "Now
 * playing · Point 14", and a chevron toward the lit row. Pressing it follows
 * the film again — the keep-in-view effect does the smooth scroll and the
 * well unfolds under the playing row; this does nothing else.
 *
 * The "Points" trigger's recipe (film-fullscreen.tsx) plus the drawer's own
 * 10% inset hairline, so it reads over a lit row as well as the sheet. On
 * the light tone (the shell's column, T23) the same dark pill floats over a
 * white card instead, so it takes `--shadow-floating` in place of the
 * hairline — foundations.md's "Dark floating UI" — and nothing else. It is
 * a button with visible text, so the chevron is `aria-hidden` and there is
 * no tooltip. `data-film-chrome`, so the chrome collapse and the room's exit
 * fade take it with everything else.
 *
 * Pinned 12px (`top-3` / `bottom-3`) inside the edge the lit row is beyond,
 * with `nextPillPlace`'s hysteresis; the chevron points at that edge. A
 * playing point with no row in the cut pins bottom with no chevron. While
 * the lit row is fully inside the scroller's box there is nothing to return
 * to, so the pill is unmounted.
 *
 * In-cut, the pill floats over rows on their way past, and scrolling to the
 * lit row sends it away. Out of the cut nothing does: on a one-row list, or at
 * the end of a long one, it would sit on the last row's text for as long as
 * the film runs. So that pill carries `data-follow-pill-room`, and the scroller
 * reserves 48px under its rows while it is mounted: the pill's 28px, its 12px
 * inset and 8px clear of the row. Off the same mounted pill rather than the
 * affordance, so the room outlasts its exit fade.
 *
 * Unmounted when hidden — never `opacity-0` in the tab order. It arrives on
 * `film-follow-pill-in` (150ms, a 4px rise away from its edge — the
 * `--film-pill-rise` sign; the rise drops under reduced motion, the fade
 * stays) and leaves on a 100ms opacity transition, unmounting on its own
 * `transitionend` or a 150ms timer, whichever is first.
 */
function FollowPill({
  affordance,
  listRef,
  nowPlaying,
  onFollow,
  tone,
}: {
  affordance: FollowAffordance | null;
  listRef: RefObject<HTMLDivElement | null>;
  nowPlaying: { id: string; index: number | null } | null;
  onFollow: () => void;
  tone: FilmListTone;
}) {
  // The lit row against the scroller's box. Read in a layout effect, so a
  // pill that should not show (the row is in view) is never painted, and
  // re-read on the scroller's `scroll` (placement, not intent: the follow
  // effect's own travel is harmless here) and whenever the playing point
  // changes. This component stays mounted while the pill is not, so the
  // edge memory outlives the button.
  const active = affordance !== null;
  const inCut = affordance?.inCut ?? false;
  const [place, setPlace] = useState<PillPlace>(PLACE_UNREAD);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !active || !inCut) {
      // A new episode, or no row to place against: forget the edge but keep
      // it for the exit fade, and read afresh next time.
      setPlace((p) =>
        p.remembered || p.inView !== null
          ? { edge: p.edge, remembered: false, inView: null }
          : p,
      );
      return;
    }
    const read = () => {
      const lit = list.querySelector<HTMLElement>(
        '[data-point-id][data-playing="true"]',
      );
      // No lit row to measure (it should not happen in the cut): show the
      // pill where it last was rather than never.
      if (!lit) {
        setPlace((p) => (p.inView === false ? p : { ...p, inView: false }));
        return;
      }
      const box = list.getBoundingClientRect();
      const row = lit.getBoundingClientRect();
      setPlace((p) => nextPillPlace(p, row, box));
    };
    read();
    list.addEventListener("scroll", read, { passive: true });
    return () => list.removeEventListener("scroll", read);
  }, [listRef, active, inCut, nowPlaying]);

  // What is on screen, which outlives `affordance` by the exit's 100ms.
  const [shown, setShown] = useState<FollowAffordance | null>(null);
  const [leaving, setLeaving] = useState(false);
  // In-cut, the pill mounts only once the row is read as out of view, and a
  // mounted one leaves only once it is read as in view — an unread place
  // neither mounts it nor starts an exit.
  const rowInView = inCut ? place.inView : false;
  const wanted =
    affordance && (shown ? rowInView !== true : rowInView === false)
      ? affordance
      : null;
  // Adjusted during render, not in an effect: the pill must never paint one
  // frame with the old words, or linger a frame before its exit begins.
  if (wanted) {
    if (
      !shown ||
      shown.label !== wanted.label ||
      shown.ariaLabel !== wanted.ariaLabel ||
      shown.inCut !== wanted.inCut
    ) {
      setShown(wanted);
    }
    if (leaving) setLeaving(false);
  } else if (shown && !leaving) {
    setLeaving(true);
  }

  const finishLeave = useCallback(() => {
    setShown(null);
    setLeaving(false);
  }, []);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(finishLeave, PILL_EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, finishLeave]);

  if (!shown) return null;
  // Out of the cut there is no row to point at: bottom, no chevron.
  const edge: PillEdge = shown.inCut ? place.edge : "bottom";
  const Chevron = !shown.inCut
    ? null
    : edge === "top"
      ? ChevronUp
      : ChevronDown;

  return (
    <button
      type="button"
      data-film-chrome
      data-edge={edge}
      data-follow-pill-room={shown.inCut ? undefined : ""}
      aria-label={shown.ariaLabel}
      onClick={onFollow}
      // Leaving, it is already on its way out: not a target, not a stop.
      tabIndex={leaving ? -1 : undefined}
      onTransitionEnd={(e) => {
        if (
          e.target === e.currentTarget &&
          e.propertyName === "opacity" &&
          leaving
        ) {
          finishLeave();
        }
      }}
      className={cn(
        "focus-on-dark inline-flex h-7 items-center gap-[7px] rounded-[var(--radius-button)] bg-[rgba(13,13,13,0.72)] px-2.5 text-[11px] font-medium text-white transition-[opacity,transform,background-color] duration-[var(--duration-hover)] ease-[var(--ease-primary)] hover:bg-[rgba(13,13,13,0.9)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        "absolute left-1/2 -translate-x-1/2 cursor-pointer whitespace-nowrap active:scale-[0.97]",
        tone === "light"
          ? "shadow-[var(--shadow-floating)]"
          : "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]",
        // The same 12px inset on either edge; the rise comes from the edge
        // side, so pinned top it drops in (the keyframe reads the sign).
        edge === "top" ? "top-3 [--film-pill-rise:-4px]" : "bottom-3",
        // The enter keyframe holds its end state (`both`), so it comes off
        // for the exit or it would pin the opacity at 1.
        leaving
          ? "pointer-events-none opacity-0 duration-100"
          : "film-follow-pill-in",
      )}
    >
      {shown.label}
      {Chevron && (
        <Chevron
          className="size-3 text-[var(--on-dark-strong)]"
          strokeWidth={1.6}
          aria-hidden="true"
        />
      )}
    </button>
  );
}

/* ── Row ────────────────────────────────────────────────────────────────── */

/**
 * Memoized on purpose: `timeupdate` moves the playhead about four times a
 * second, and without this every row on a 174-point match re-renders each
 * tick. With it, only the row entering and the row leaving the playing state
 * do — which is why the callbacks arrive already-stable rather than as inline
 * arrows closing over the row's own point.
 */
export const PointRow = memo(function PointRow({
  point,
  title,
  detail,
  isYou,
  initials,
  crestUrl,
  workspace,
  showPointScore,
  isActive,
  activeStart,
  activeEnd,
  onSelect,
  onToggleSaved,
  onRemove,
  onOpenInRoom,
  tone = "light",
  spaceIsPlayPause = false,
  selectable = false,
  showProgress = true,
  inset = false,
  flagged = false,
  pastScore,
  out = false,
  unseen = false,
  replayed = false,
  end: End,
  lead: Lead,
  open = false,
}: {
  point: MatchPoint;
  /** The row's name — `pointResultLabel`, never the raw result type. */
  title: string;
  /** The row's second line — `pointDetail`. */
  detail: string;
  isYou: boolean;
  initials: string;
  /** The point winner's team crest, drawn in place of their initials. */
  crestUrl: string | null;
  /** The active workspace, whose mark leads the viewer's own rows. */
  workspace: Pick<Workspace, "kind" | "mark" | "iconUrl"> | null;
  showPointScore: boolean;
  isActive: boolean;
  activeStart: number;
  activeEnd: number;
  onSelect: (point: MatchPoint) => void;
  /** Absent on a read-only report: no bookmark button on the row. */
  onToggleSaved?: (pointId: string) => void;
  /** Take the point out of the open playlist; absent for who may not. */
  onRemove?: (pointId: string) => void;
  /** ⇧-click's door into the room; absent in the room's own drawer. */
  onOpenInRoom?: (point: MatchPoint) => void;
  /** Paint only. "dark" is the fullscreen room's drawer (frame R3). */
  tone?: FilmListTone;
  /** The host owns Space (see `PointList`); the row answers only Enter. */
  spaceIsPlayPause?: boolean;
  /**
   * The Visualizations lightbox's list: a row selects its mark on the court,
   * so it is a button whether or not the point has a clip.
   */
  selectable?: boolean;
  /** `false` there too: the lit row is a selection, not a playing point, so
   *  it takes the wash without the 2px progress rule. */
  showProgress?: boolean;
  /**
   * The lightbox's list too: the row's content stays on the 14px line and
   * its rounded hover wash reaches 8px past it, as the Statistics rows'
   * beside it do (`-mx-2 px-2`), so the two columns' washes and their right
   * edges read as one grid. The Video tab keeps the room's full-bleed row.
   */
  inset?: boolean;
  /** Clean match: `detail` is a question about the point, in amber. */
  flagged?: boolean;
  /** Clean match: past its game's end ("40-Game"), in amber for its score. */
  pastScore?: string;
  /** Clean match: called "not a point", so greyed until it goes with Done. */
  out?: boolean;
  /** Its film can't be seen, so no player's mark leads it. */
  unseen?: boolean;
  /** Clean match: a replayed let. Greyed, less far: it stays in the list. */
  replayed?: boolean;
  /**
   * Clean match (`PointListTools.RowEnd`): the row's end, after its score.
   * Always drawn and hidden while watching; the list's `data-cleaning` opens
   * its place, so the score eases aside as the sheet widens, and the bookmark
   * steps out of it. Its clicks and keys stay its own.
   */
  end?: React.ComponentType<{ pointId: string; open: boolean }>;
  /** The same, just before the score (`PointListTools.RowLead`). */
  lead?: React.ComponentType<{ pointId: string; open: boolean }>;
  /** The point whose shots are open, for `lead` and `end`. */
  open?: boolean;
}) {
  const t = ROW_TONE[tone];
  const readOnly = useFilmReadOnly();
  // A note on this point the reader has not read yet.
  const hasNews = useMatchNews().pointIds.has(point.id);
  const pointScore = pastScore ?? readPointScore(point);
  // Where a list can be cleaned, what an edit changed on the row fades in.
  const scoreWord =
    pointScore !== null ? pointScoreLabel(pointScore) : UNREAD_SCORE;
  // A point with no `videoTime` has nowhere to seek to. It still reads, it
  // just cannot be clicked — imports predating video timing are full of them.
  const seekable = selectable || point.videoTime != null;
  // The bookmark is drawn only where saving is possible: not on a read-only
  // report, and not in the Visualizations lightbox's list, which passes no
  // `onToggleSaved`. Without it the score has nothing to make room for.
  const canSave = !readOnly && onToggleSaved !== undefined;
  // Forced or unforced (`point-error-tags.tsx`): the workspace's own call on
  // an error of a verified or fully checked match, and the ⋯ that sets it.
  // Both are null and false wherever no provider stands. While checking, the
  // row's question keeps its line and the ⋯ is put away (`data-cleaning`).
  const tagLine = usePointErrorTagLine(point);
  const errorMenu = usePointErrorMenuShown(point);
  const line = flagged ? detail : (tagLine ?? detail);

  return (
    <div
      role={seekable ? "button" : undefined}
      tabIndex={seekable ? 0 : undefined}
      // Which row the playhead is in, in the DOM rather than only in a class
      // name. A credential refresh that corrects the alignment has to move the
      // SELECTION and not just the playhead, and a background wash is not
      // something a test can assert on without pinning a token's value.
      data-point-id={point.id}
      data-playing={isActive ? "true" : undefined}
      aria-label={
        seekable
          ? selectable
            ? `${title} — show on the court`
            : `${title} — jump to this point${hasNews ? ", new note" : ""}`
          : undefined
      }
      // A Shift-held press would otherwise extend the document's selection
      // from wherever the last caret was, so the ⇧-click that opens the room
      // leaves a band of highlighted rows behind it. Suppressed only while
      // Shift is down and only where that door exists — a plain press keeps
      // its default, including the focus it gives the row.
      onMouseDown={(e) => {
        if (seekable && onOpenInRoom && e.shiftKey) e.preventDefault();
      }}
      onClick={(e) => {
        if (!seekable) return;
        // ⇧-click is the second door into the fullscreen room (spec § Doors).
        // Without the door it is an ordinary click, as it always was.
        if (e.shiftKey && onOpenInRoom) onOpenInRoom(point);
        else onSelect(point);
      }}
      onKeyDown={(e) => {
        // The bookmark's keys bubble here. They are the bookmark's own: taking
        // Enter would seek and cancel its click.
        if (e.target !== e.currentTarget) return;
        if (
          seekable &&
          (e.key === "Enter" || (e.key === " " && !spaceIsPlayPause))
        ) {
          e.preventDefault();
          onSelect(point);
        }
      }}
      className={cn(
        t.root,
        // A list that can be cleaned widens as checking starts and ends: rows
        // off screen sit that out rather than being laid out again on each
        // frame. Only then (`useWidening`): left on, a fast scroll shows rows
        // before they are drawn. 40px is the content of a 52px row, its 6px of
        // padding each side aside.
        End &&
          "group-data-[widening]/list:[contain-intrinsic-size:auto_40px] group-data-[widening]/list:[content-visibility:auto]",
        inset && "mx-[6px] rounded-[var(--radius-element)] px-2",
        seekable
          ? t.seekable
          : unseen
            ? "cursor-default"
            : "cursor-default opacity-45",
        // The lightbox's rows wash as the Statistics rows beside them do:
        // `--surface-page` on hover, the deeper `--surface-subtle` kept for
        // the selected row (`t.playing`), so one hover reads in both panes.
        inset && seekable && !isActive && "hover:bg-[var(--surface-page)]",
        isActive && t.playing,
        out &&
          "[&>*]:transition-opacity [&>:not([data-cleaning-slot])]:opacity-35",
        replayed &&
          "[&>*]:transition-opacity [&>:not([data-cleaning-slot])]:opacity-50",
      )}
      data-not-a-point={out ? "" : undefined}
    >
      <span
        className="relative inline-flex shrink-0 basis-[34px] items-center justify-center"
        data-mark={isYou ? "you" : "opp"}
      >
        {/* The viewer's own mark, never the frame's white initials chip
            (phase-1 decision): a point the viewer WON reads as theirs at a
            glance on both tones. Anyone else draws their team's crest in the
            same square, or initials without one. */}
        {unseen ? (
          <span aria-hidden="true" data-unseen="" className={t.mark}>
            <VideoOff className="size-3.5 opacity-60" strokeWidth={1.5} />
          </span>
        ) : (isYou && workspace) || crestUrl ? (
          <WorkspaceMark
            workspace={
              isYou && workspace
                ? workspace
                : { kind: "team", mark: initials, iconUrl: crestUrl }
            }
            className="size-[30px] rounded-[var(--radius-button)] text-[11px] tracking-[0.3px]"
          />
        ) : (
          <span aria-hidden="true" className={t.mark}>
            {initials}
          </span>
        )}
        {/* On the tile's top right corner, ringed in the row's own ground so
            it reads on a crest as well as on a letter. */}
        {hasNews && (
          <>
            <span
              aria-hidden="true"
              data-news-dot=""
              className={cn(
                "absolute top-[-3px] right-[-1px] size-[7px] rounded-full bg-[var(--blue)] ring-2",
                t.newsRing,
              )}
            />
            <span className="sr-only">New note. </span>
          </>
        )}
      </span>

      <span className="flex min-w-0 flex-col gap-px">
        <span className={t.title}>
          {End ? <ChangedWord word={title} /> : title}
        </span>
        <span
          className={t.detail}
          style={flagged ? FLAG_STYLE : t.detailStyle}
          data-point-flag={flagged ? "" : undefined}
        >
          {End ? <ChangedWord word={line} /> : line}
        </span>
      </span>

      <div className="flex-1" />

      {Lead && (
        <CleaningSlot at="lead">
          <Lead pointId={point.id} open={open} />
        </CleaningSlot>
      )}

      {showPointScore && (
        <span
          // The room's row hover (handoff F3): the score slides
          // 26px left on hover to make room for the bookmark fading in over
          // the row's right edge — same distance, same 200ms, every row.
          className={cn(
            t.score,
            // A saved point's bookmark stays lit, so its score stays aside
            // for it rather than sliding back under it when the hover ends.
            // An error's ⋯ stands at the edge too: the score clears both, and
            // a saved point's rests clear of its bookmark, lit one place in.
            errorMenu
              ? canSave && point.saved
                ? FILM_ROW_SLIDE_HELD_TWO
                : FILM_ROW_SLIDE_ON_REACH_TWO
              : canSave &&
                  (point.saved ? FILM_ROW_SLIDE_HELD : FILM_ROW_SLIDE_ON_REACH),
            // The playlist's minus stands inside those: beside one, the score
            // clears both; beside two, it steps out.
            onRemove &&
              (errorMenu
                ? FILM_ROW_SCORE_OUT_ON_REACH
                : cn(
                    point.saved && FILM_ROW_SLIDE_HELD,
                    FILM_ROW_SLIDE_ON_REACH_TWO,
                  )),
            // One width for every score, so the flags before it stand in a
            // column; its right edge is where the tick's place begins.
            End &&
              "film-clean-aside group-data-[cleaning]/list:min-w-[36px] group-data-[cleaning]/list:text-right",
          )}
          style={pastScore ? { ...t.scoreStyle, ...FLAG_STYLE } : t.scoreStyle}
          data-past-score={pastScore ? "" : undefined}
        >
          {pointScore !== null ? (
            End ? (
              <ChangedWord word={scoreWord} />
            ) : (
              scoreWord
            )
          ) : (
            // A frozen reading (`score_frozen`): a dash, never a made-up 0-0.
            <>
              <span aria-hidden="true">{UNREAD_SCORE}</span>
              <span className="sr-only">Score not read</span>
            </>
          )}
        </span>
      )}

      {canSave && (
        <ChromeTooltip
          label={point.saved ? "Remove bookmark" : "Bookmark this point"}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSaved(point.id);
            }}
            aria-label={point.saved ? "Remove bookmark" : "Bookmark this point"}
            aria-pressed={point.saved}
            className={cn(
              t.save,
              // The room's row: the bookmark sits over the row's right edge and
              // fades in as the score slides aside; a saved point's stays lit.
              point.saved ? FILM_ROW_ACTION_HELD : FILM_ROW_ACTION_ON_REACH,
              End && "group-data-[cleaning]/list:hidden",
              // One place in, for the error's ⋯ at the edge.
              errorMenu && "right-[38px]",
            )}
          >
            <Bookmark
              className="size-3.5"
              strokeWidth={1.5}
              style={point.saved ? { color: t.savedInk } : undefined}
              fill={point.saved ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
        </ChromeTooltip>
      )}

      {onRemove && (
        <ChromeTooltip label="Remove from playlist">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(point.id);
            }}
            aria-label="Remove from playlist"
            data-remove-from-playlist=""
            className={cn(
              t.save,
              FILM_ROW_ACTION_ON_REACH,
              errorMenu ? "right-[64px]" : "right-[38px]",
            )}
          >
            <Minus className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </ChromeTooltip>
      )}

      {errorMenu && (
        <PointErrorMenu
          point={point}
          tone={tone}
          className={cn(
            "absolute right-[12px]",
            FILM_ROW_ACTION_TRANSITION,
            FILM_ROW_SECOND_ACTION,
            End && "group-data-[cleaning]/list:hidden",
          )}
        />
      )}

      {End && (
        <CleaningSlot at="end">
          <End pointId={point.id} open={open} />
        </CleaningSlot>
      )}

      {/* The playing row's rule, as the room draws it (`PanelRow`): a bare
          2px blue line growing from the row's left edge across its full
          width as the point plays — no grey track under it. */}
      {isActive && showProgress && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-0.5 bg-[var(--blue)]"
          style={{ width: filmProgressWidth(activeStart, activeEnd) }}
        />
      )}
    </div>
  );
});

/** A little longer than the 420ms the list takes to widen. */
const WIDENING_MS = 480;

/** `--ease-out-expo`, as the drawer around this column moves on. */
const SWAP_EASE = [0.23, 1, 0.32, 1] as const;
const SWAP_TRAVEL_PX = 24;

/**
 * The column's two views: the list, and Advanced one step to its right. Each
 * comes from and leaves to its own side, so opening reads as going in and
 * closing as coming back. The view leaving is out in under half the time the
 * other takes to land, so the two are barely read through each other. The
 * first view just stands there: the drawer's own arrival is its entrance.
 * Reduced motion keeps the fade and drops the travel.
 */
function ColumnSwap({
  view,
  children,
}: {
  view: "list" | "advanced";
  children: React.ReactNode;
}) {
  const still = useReducedMotion();
  const away = still
    ? 0
    : view === "advanced"
      ? SWAP_TRAVEL_PX
      : -SWAP_TRAVEL_PX;
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.div
        key={view}
        className="flex min-h-0 flex-1 flex-col"
        initial={{ opacity: 0, x: away }}
        animate={{ opacity: 1, x: 0, pointerEvents: "auto" }}
        exit={{
          opacity: 0,
          x: away,
          pointerEvents: "none",
          transition: { duration: 0.09, ease: SWAP_EASE },
        }}
        transition={{ duration: 0.22, ease: SWAP_EASE }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/**
 * Marks the list `data-widening` while it changes width, which is when
 * checking starts or ends, and at no other time. The rows read it to skip
 * drawing off screen for those frames only. An attribute and not state: the
 * rows must not render again for it.
 */
function useWidening(cleaning: boolean) {
  const rootRef = useRef<HTMLElement>(null);
  const before = useRef(cleaning);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || before.current === cleaning) return;
    before.current = cleaning;
    root.setAttribute("data-widening", "");
    const done = setTimeout(
      () => root.removeAttribute("data-widening"),
      WIDENING_MS,
    );
    return () => {
      clearTimeout(done);
      root.removeAttribute("data-widening");
    };
  }, [cleaning]);
  return rootRef;
}

/**
 * Checking that starts on a point whose row is off screen brings the row to
 * the top: Edit point opens that point, so its shots must be there to edit.
 * A row in view stays exactly where it is.
 */
function useFindOpenPoint(
  scroller: React.RefObject<HTMLElement | null>,
  cleaning: boolean,
  openId: string | null,
) {
  const before = useRef(cleaning);
  useLayoutEffect(() => {
    const started = cleaning && !before.current;
    before.current = cleaning;
    const box = scroller.current;
    if (!started || openId === null || !box) return;
    const row = box
      .querySelector(`[data-point-id="${openId}"]`)
      ?.getBoundingClientRect();
    if (!row) return;
    const { top, bottom } = box.getBoundingClientRect();
    const at = {
      top,
      bottom,
      scrollTop: box.scrollTop,
      maxScrollTop: box.scrollHeight - box.clientHeight,
    };
    if (followScrollTarget("keep", row, at) === null) return;
    const to = followScrollTarget("jump", row, at);
    if (to !== null) box.scrollTo({ top: to });
  }, [cleaning, openId, scroller]);
}

/**
 * A place in the row that only Clean match uses. Always mounted and shut while
 * watching; the list's `data-cleaning` opens it at the pace the sheet widens,
 * so turning the mode on re-renders no row. Its clicks and keys stay its own.
 *
 * The end's width travels, since the score rides on it. The lead opens into
 * the row's empty middle, where nothing shows its width, so it only fades:
 * every property here is animated once per row on screen.
 */
function CleaningSlot({
  at,
  children,
}: {
  at: "lead" | "end";
  children: React.ReactNode;
}) {
  return (
    <span
      data-cleaning-slot={at}
      className={cn(
        // `-ml-3` takes back the row's gap, so a shut slot holds no place.
        "invisible -ml-3 flex w-0 shrink-0 justify-end overflow-hidden opacity-0 duration-[420ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none",
        "group-data-[cleaning]/list:visible group-data-[cleaning]/list:w-[34px] group-data-[cleaning]/list:overflow-visible group-data-[cleaning]/list:opacity-100",
        at === "end" ? "transition-[width,opacity]" : "transition-opacity",
      )}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </span>
  );
}

/**
 * A replayed let among the points: played on the video, then replayed, so it
 * is no point. It names nobody — no winner's mark, no detail line, since its
 * `wonByPlayer1` is a placeholder — and carries the score it was played at,
 * which the point that replays it starts from too. Not a seek target: the
 * film's stops are built from the points alone.
 */
const LetRow = memo(function LetRow({
  point,
  showPointScore,
  tone,
}: {
  point: MatchPoint;
  showPointScore: boolean;
  tone: FilmListTone;
}) {
  const t = ROW_TONE[tone];
  const pointScore = readPointScore(point);
  return (
    <div
      data-point-id={point.id}
      data-let-replayed=""
      className={cn(t.root, "cursor-default")}
    >
      {/* The mark's column, empty, so the title lines up with the points'. */}
      <span aria-hidden="true" className="shrink-0 basis-[34px]" />
      <span className="flex min-w-0 flex-col gap-px">
        <span className={t.detail} style={t.detailStyle}>
          {LET_ROW_TITLE}
        </span>
      </span>
      <div className="flex-1" />
      {showPointScore && pointScore !== null && (
        <span
          className={t.score}
          // The detail's ink, not the score's: nothing on the row is a fact.
          style={{ ...t.scoreStyle, color: t.detailStyle.color }}
        >
          {pointScoreLabel(pointScore)}
        </span>
      )}
    </div>
  );
});

/**
 * The open point's shots, folding shut as the point is checked or another opens. The fold is
 * around both wells, so one folded while cleaning stays so when the list goes
 * back to watching. A list that can't be cleaned draws the well bare.
 */
function WellFold({
  on,
  pointId,
  folded,
  children,
}: {
  on: boolean;
  pointId: string;
  folded: boolean;
  children: React.ReactNode;
}) {
  if (!on) return children;
  return (
    <div
      data-well-fold={folded ? "shut" : "open"}
      data-well-of={pointId}
      inert={folded}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[250ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none",
        folded ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/* ── The playing point's shots ───────────────────────────────────────────── */

/**
 * The well under the playing row (H2 frame R3).
 *
 * Dark (the room): recessed rather than raised — `rgba(0,0,0,0.28)` behind
 * inset hairlines top and bottom, full-bleed on the row's own 14px side
 * padding, so the shots read as sitting UNDER the point rather than beside it.
 * Light (the report column): the same recess one step darker than the row's
 * wash, pressed in from the top; the playing shot is the white row.
 * The paints are `WELL_TONE`'s.
 *
 * Columns are the phase-1 shot feed narrowed to `# · player · stroke ·
 * placement · result`, and the strings are `shotRowCells`' — the same builder
 * the "Current point" widget prints, so a null speed, zone or result reads the
 * same em dash in both places instead of a locally-invented blank.
 *
 * DEVIATION: the frame draws the player column as a 20px initials chip. The
 * cells come from `shotRowCells`, whose `player` is a name, so this prints the
 * last name. A chip would mean rebuilding that cell locally, and the room
 * already carries two marks per row above.
 */
function ShotWell({
  still,
  cleanable,
  stops,
  activeShotId,
  youIsPlayer1,
  youLastName,
  oppLastName,
  onSelectShot,
  tone,
}: {
  /** Already open as the list came back from cleaning: nothing unfolds. */
  still: boolean;
  /** The list can turn to cleaning: its rows stand on `SHOT_TRACKS`. */
  cleanable: boolean;
  stops: ShotStop[];
  activeShotId: string | null;
  youIsPlayer1: boolean;
  youLastName: string;
  oppLastName: string;
  onSelectShot: (stop: ShotStop) => void;
  tone: FilmListTone;
}) {
  // The well is one point's timed shots; its numbers come from that point's
  // FULL shot list, so both serves read 1 and the return 2 even when a serve
  // was never timed.
  const point = stops[0]?.point;
  const numbering = useMemo(() => rallyNumbering(point?.shots), [point]);
  // The hands the Direction filter uses, so a row it keeps as Inside Out is
  // labelled Inside Out here too.
  const { context: filterContext } = useMatchFilters();
  const wellRef = useRef<HTMLDivElement>(null);
  useWellTurn(wellRef, still);
  return (
    // Two elements, not one: the outer grid is what `film-shot-well-open`
    // (globals.css) unfolds — its single row track grows from 0fr to 1fr on
    // mount — and the inner `min-h-0 overflow-hidden` column is what that
    // track clips, carrying the wash, the hairlines and the rows. Rows below
    // the well slide down with the track instead of jumping when it mounts;
    // the rows' own stagger plays inside the clip from the same instant.
    <div
      ref={wellRef}
      data-shot-well
      className={still ? "film-shot-well-still" : "film-shot-well-open"}
    >
      <div
        className={cn(WELL_TONE[tone].inner, cleanable && SHOT_WELL_CONTAINER)}
      >
        {stops.map((stop, i) => (
          <ShotWellRow
            key={stop.shot.id}
            stop={stop}
            order={i + 1}
            rallyNumber={numbering.numbers.get(stop.shot.id) ?? i + 1}
            hand={handOf(stop.shot.isPlayer1, filterContext)}
            playerName={
              stop.shot.isPlayer1 === youIsPlayer1 ? youLastName : oppLastName
            }
            isLit={stop.shot.id === activeShotId}
            onSelect={onSelectShot}
            tone={tone}
            cleanable={cleanable}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 34px, on the point row's own 14px side padding. Frame R3's tracks, with the
 * call's fixed: every row is its own grid, so an `auto` track there is wider
 * on "Out" than on "In" and pulls that row's columns out of line.
 */
const SHOT_COLUMNS =
  "grid-cols-[12px_minmax(0,0.75fr)_minmax(0,1fr)_minmax(0,1.25fr)_22px]";

/**
 * One shot, lit or not.
 *
 * Memoized for the same reason `PointRow` is: `timeupdate` re-renders the list
 * about four times a second, and only the shot entering and the shot leaving
 * the lit state should draw. That is also why `onSelect` arrives already
 * stable rather than as an inline arrow closing over this row's stop.
 *
 * Exactly one row is ever lit — the one whose id is `activeShotId` — and the
 * lit wash is a class rather than an inline style so that `hover`, drawn only
 * on the unlit rows, can never repaint it as the pointer crosses the well.
 */
const ShotWellRow = memo(function ShotWellRow({
  stop,
  order,
  rallyNumber,
  hand,
  playerName,
  isLit,
  onSelect,
  tone,
  cleanable,
}: {
  tone: FilmListTone;
  cleanable: boolean;
  stop: ShotStop;
  /** Place in the well, 1-based — the reveal stagger only. */
  order: number;
  /** The shot's number in the rally (`rallyNumbering`): what the # cell prints. */
  rallyNumber: number;
  /** The hitter's hand, for Placement's Inside-Out / Inside-In. */
  hand: Hand | null;
  playerName: string;
  isLit: boolean;
  onSelect: (stop: ShotStop) => void;
}) {
  const cells = shotRowCells(stop.shot, rallyNumber, playerName, null, hand);
  const w = WELL_TONE[tone];

  return (
    <button
      type="button"
      data-shot-id={stop.shot.id}
      aria-current={isLit ? "true" : undefined}
      aria-label={shotRowAriaLabel(cells)}
      onClick={() => onSelect(stop)}
      // T9: the rally reveals itself as a rally. Mount-driven — the rows are
      // keyed by `shot.id`, so stepping to another point mounts a fresh set
      // and replays this, while a `timeupdate` tick bails out of the memo
      // above and replays nothing.
      style={{ animationDelay: `${shotRowRevealDelay(order)}ms` }}
      className={cn(
        "film-shot-row-in grid h-[34px] w-full shrink-0 cursor-pointer items-center gap-x-2 text-left transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        w.rowPad,
        cleanable ? SHOT_TRACKS : SHOT_COLUMNS,
        isLit ? w.lit : w.rest,
      )}
    >
      <span className="mono tabular text-[10px]" style={{ color: w.order }}>
        {cells.order}
      </span>
      <span className="truncate text-[11px]" style={{ color: w.muted }}>
        {cells.player}
      </span>
      {/* The one cell that carries the lit state: the strongest ink while it
          plays, a step quieter the rest of the time. */}
      <span
        className={cn(
          "truncate text-[11px] font-medium",
          // Spin's track is shut at rest, and its gap is the stroke's.
          cleanable && "-mr-2",
        )}
        style={{ color: isLit ? w.strokeLit : w.stroke }}
      >
        {cells.stroke}
      </span>
      {cleanable && (
        // Cleaning's column, fading as its track shuts. Never read here.
        <span
          aria-hidden="true"
          className="film-shot-spin-out overflow-hidden text-[11px] whitespace-nowrap"
          style={{ color: w.muted }}
        >
          {cells.spin}
        </span>
      )}
      <span className="truncate text-[11px]" style={{ color: w.muted }}>
        {cells.placement}
      </span>
      <span
        className="truncate text-right text-[11px]"
        style={{ color: w.muted }}
      >
        {cells.result}
      </span>
    </button>
  );
});

/* ── Empty states ─────────────────────────────────────────── */

/**
 * The three zero states of handoff P5, and only three — each a different
 * condition with a different answer, never each other's:
 *
 * - a film with no point data is a permanent statement about the recording;
 * - "Saved only" with nothing saved is a gesture that has not been used yet,
 *   so it teaches the gesture rather than reporting a filter result;
 * - any other cut that matches nothing is a FILTER result, which states the
 *   cut in words so the body and the header's count agree.
 *
 * Centred in the report column (the "States" frame), left-aligned in the
 * room's drawer where the rows start: no icon circle, no
 * skeleton rows, no sample point. The header above stays drawn in all three.
 * "Analysis still running" is deliberately absent — `matches/[matchId]/page.tsx`
 * short-circuits the whole page to `AnalysisSteps` while a match is
 * analysing, so this list can never be in that state.
 *
 * All three are the same three in the drawer, word for word. A cut that empties
 * the list says the same thing wherever it is read; only the paint changes.
 */
function EmptyList({
  filmFilters,
  sides,
  bandLabels,
  hasAnyPoints,
  hasAnySaved,
  playlistHasPoints,
  onClear,
  tone,
}: {
  filmFilters: FilmListFilters;
  sides: MatchSides;
  bandLabels: FilterBandLabels;
  hasAnyPoints: boolean;
  hasAnySaved: boolean;
  /** An open playlist holds at least one of this match's points. */
  playlistHasPoints: boolean;
  onClear: () => void;
  tone: FilmListTone;
}) {
  // Nothing was detected in the film at all. No action: there is no
  // "Recording requirements" destination in the product to send anyone to,
  // and a button that goes nowhere is worse than a plain statement.
  if (!hasAnyPoints) {
    return (
      <EmptyBody
        title="No points were detected in this film"
        body="The recording plays, but nothing in it could be broken into points. Camera placement is the usual reason."
        tone={tone}
      />
    );
  }

  // An open playlist with no points yet (board 3c): not a cut that hid
  // anything, so it teaches how points get in and offers the way back to
  // All points, where that is done. The report column draws the board's
  // centred block; the room's drawer the same words in its own paint.
  if (filmFilters.playlist && !playlistHasPoints) {
    const leave = filmFilters.leavePlaylist;
    if (tone === "light") return <FilmPlaylistEmptyState onLeave={leave} />;
    return (
      <EmptyBody
        title={PLAYLIST_EMPTY.title}
        body={PLAYLIST_EMPTY.body}
        action={leave ? PLAYLIST_EMPTY.action : undefined}
        onAction={leave}
        tone={tone}
      />
    );
  }

  // Saved only, and the match has no saved point at all — not a cut that hid
  // them, which is the branch below. Teaches the gesture once, here.
  if (filmFilters.savedOnly && !hasAnySaved) {
    return (
      <EmptyBody
        title="You haven’t saved a point yet"
        body="Hover a point and press the bookmark, or press S while it plays."
        action="Show all points"
        onAction={onClear}
        tone={tone}
      />
    );
  }

  // Every other applied cut. The body states the cut — the filter strip's
  // own sentence — rather than a generic line, so it can never say "too
  // narrow" about a cut the viewer can read differently from what is
  // actually applied. The report column draws no action: the strip above
  // carries "Clear filter". The room's drawer has no strip, so it keeps one,
  // and so does a playlist's list: its strip names the playlist and clears
  // nothing, so a filter that emptied it is cleared here.
  return (
    <EmptyBody
      title="No points match these filters"
      body={`Nothing in this ${
        filmFilters.playlist ? "playlist" : "match"
      } matched: ${filmListSentence(
        filmFilters,
        { you: sides.you.shortName, opponent: sides.opp.shortName },
        bandLabels,
      )}.`}
      action={
        tone === "dark" || filmFilters.playlist ? "Clear the cut" : undefined
      }
      onAction={onClear}
      tone={tone}
    />
  );
}

/** The header's count inside a playlist: "2 / 9", or "9" with none playing. */
function PlaylistCount({
  index,
  listed,
  className,
  slashColor,
}: {
  index: number | null;
  listed: number;
  className: string;
  slashColor: string;
}) {
  return (
    <span className={className}>
      {index === null ? (
        listed
      ) : (
        <>
          {index} <span style={{ color: slashColor }}>/</span> {listed}
        </>
      )}
    </span>
  );
}

/** The zero state's paint, per tone. The copy above is the same in both. */
const EMPTY_TONE = {
  light: {
    // Centred in the card, both ways (the approved "States" frame, and
    // since 2026-11-09 vertically too): the card now keeps the column's
    // full height when empty, and a message pinned under the header left
    // the rest of it reading as unfinished. Stacked, the card is as tall
    // as this block, so `flex-1` adds nothing there.
    root: "flex flex-1 flex-col items-center justify-center gap-1.5 px-7 pt-[22px] pb-6 text-center",
    title: "text-[13px] text-[var(--ink-900)]",
    body: "max-w-[40ch] text-[11px] leading-[1.55]",
    bodyStyle: { color: "var(--ink-600)" } as const,
    action:
      "mt-[3px] w-fit cursor-pointer text-[11px] font-medium text-[var(--blue)]",
  },
  dark: {
    // The drawer's own 14px side padding, so the words start where the rows do.
    root: "flex flex-col gap-[7px] px-[14px] pt-[22px] pb-5",
    title: "text-[13px] font-medium text-white",
    body: "max-w-[40ch] text-[11px] leading-[1.55]",
    bodyStyle: { color: "var(--on-dark-muted)" } as const,
    // White, not blue: on the dark scope blue is the progress rule's, and a
    // blue word in a drawer of white text would read as a second accent.
    action:
      "mt-[3px] w-fit cursor-pointer text-[11px] font-medium text-[var(--on-dark)] transition-colors duration-[var(--duration-hover)] hover:text-white",
  },
} satisfies Record<FilmListTone, Record<string, unknown>>;

function EmptyBody({
  title,
  body,
  action,
  onAction,
  tone,
}: {
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
  tone: FilmListTone;
}) {
  const t = EMPTY_TONE[tone];
  return (
    <div className={t.root}>
      <span className={t.title}>{title}</span>
      <span className={t.body} style={t.bodyStyle}>
        {body}
      </span>
      {action && onAction && (
        <button type="button" onClick={onAction} className={t.action}>
          {action}
        </button>
      )}
    </div>
  );
}
