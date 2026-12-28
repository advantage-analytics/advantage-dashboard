import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import {
  isNotAPoint,
  NOT_A_POINT,
} from "@/components/dashboard/matches/match-detail/film/clean/not-a-point";
import {
  countedShots,
  isFeedShotType,
  isServeShotType,
} from "@/lib/data/serve-return-shots";
import type { Match } from "@/lib/data/types";

import { playerHands } from "../../player-hands";
// A cycle (`net-game.ts` reads `cameToNet` / `isNetShot` from here), safe
// because neither module calls the other at load time.
import { netEntryOf, netRallyShotOf, type NetEntry } from "./net-game";
import { NET_Y_M } from "../film/film-court";
import {
  courtSidesOf,
  normalizePointScore,
  POINT_SCORE_OPTIONS,
  tiebreakPointsOf,
  type PointScoreOption,
} from "./score";
import {
  contactBandRows,
  DEFAULT_BANDS,
  depthBandRows,
  type BandSettings,
} from "@/lib/data/viz-bands";
import type { DistanceUnit } from "@/lib/format/distance";
import {
  contactBandOf,
  hitterHalf,
  inferHand,
  landedBandOf,
  outSidesOf,
  shotDirection,
  type ContactBand,
  type CourtHalf,
  type Hand,
  type LandedBand,
  type ShotDirection,
} from "./shot-geometry";
import {
  normalizeReturnSpin,
  normalizeServeSpin,
  type ReturnSpin,
  type ServeSpin,
} from "./spin";

export { POINT_SCORE_OPTIONS, type PointScoreOption } from "./score";

/**
 * The shared match filters — ONE model behind the Film (Video) tab's filters
 * and the statistic cuts that open it (Score / Serve / Return / Result /
 * Custom / Then). The Statistics tab itself is never filtered. Pure logic: no
 * React, no `next/navigation`, so Playwright specs import it directly.
 *
 * Combination rule, everywhere: OR within a group, AND across groups and
 * sections. An empty group is no constraint. Custom and Then are the one
 * exception, a SEQUENCE: each names one shot (every chosen group of it holding
 * on that shot), and with both set the Then shot must come later in the same
 * point than the Custom shot (`matchesShotSequence`). Either one alone is a
 * single-shot rule.
 *
 * ── Player attribution (docs/ui-revamp-guardrails.md) ───────────────────────
 *
 * Players are stored as "you" | "opponent" and resolved to a seat through
 * `ctx.youIsPlayer1` — the same `useMatchSides()` answer every card uses —
 * never through player1/player2 directly. Serve.Player and Return.Player are
 * ONE field (`server`): the returner is always the other player, so "you
 * returning" IS `server: "opponent"`. Serve.Side and Return.Side are likewise
 * one field (`court`), the point's service court.
 */

/* ── State ──────────────────────────────────────────────────────────────── */

export type PlayerSide = "you" | "opponent";
export type ScoreType =
  "pressure" | "breakpoint" | "setPoint" | "matchPoint" | "tiebreak";
export type ServeType = "first" | "second";
export type ServeZone = "Wide" | "Body" | "T";
export type ReturnStroke = "Forehand" | "Backhand";
export type ReturnZone = "Down the Line" | "Middle" | "Crosscourt";
/**
 * Return › Contact, Custom › Contact, Then › Contact: the contact band the
 * shot was struck from — the viewer's own bands (`contactBandOf`).
 */
export type ReturnContact = ContactBand;
export type ResultShot =
  "Serve" | "Return" | "Forehand" | "Backhand" | "Volley" | "Overhead";
/** Custom › Stroke and Then › Stroke — a rally stroke; serves and feeds are none. */
export type ShotStroke = "Forehand" | "Backhand" | "Volley" | "Overhead";
/** Result › Outcome — always from YOUR side (`youIsPlayer1`). */
export type ResultOutcome = "won" | "lost";
/**
 * Result › Ending — the point ended on a winner or an error. Unforced and
 * forced are the two kinds of error, on a match whose errors are judged
 * (`MatchFilterContext.errorSplitJudged`); on any other they match nothing.
 */
export type ResultEnding = "winner" | "error" | "unforced" | "forced";
/** How the serve ended up — at most one per point (`serveResultOf`). */
export type ServeResult =
  "ace" | "service-winner" | "return-error" | "in-play" | "double-fault";
/** How the return ended up (`returnResultOf`). */
export type ReturnResult = "winner" | "error" | "in-play";
/**
 * Where the point's last shot missed (`point.shots`' last row). "Out" is every
 * ball called out; Long and Wide are the ones whose landing says which
 * (`outSidesOf`) — a ball that was both answers to both.
 */
export type ResultMissed = "Long" | "Wide" | "Out" | "Net";
/** Then › When: the Then shot follows the Custom one directly. */
export type ThenWhen = "next";
/** Custom › Spin and Then › Spin — Return › Spin's own two. */
export type ShotSpin = ReturnSpin;
/** `rally-length-card.tsx`'s bands, by the same keys. */
export type RallyLengthBand = "short" | "medium" | "long";

export type {
  ContactBand,
  CourtHalf,
  LandedBand,
  ReturnSpin,
  ServeSpin,
  ShotDirection,
};

export interface MatchFilters {
  /* Score */
  readonly sets: readonly number[];
  readonly scoreType: readonly ScoreType[];
  /** Server-first, before the point. */
  readonly scorePoints: readonly PointScoreOption[];
  /* Serve + Return (shared) */
  /** Who served. Return.Player is the other player: returner = you ⇔ `"opponent"`. */
  readonly server: PlayerSide | null;
  /** The point's service court — Serve.Side and Return.Side both. */
  readonly court: CourtHalf | null;
  /* Serve */
  readonly serveType: readonly ServeType[];
  readonly serveSpin: readonly ServeSpin[];
  readonly serveZone: readonly ServeZone[];
  readonly serveResult: readonly ServeResult[];
  /* Return */
  readonly returnType: readonly ReturnStroke[];
  readonly returnSpin: readonly ReturnSpin[];
  readonly returnZone: readonly ReturnZone[];
  readonly returnContact: readonly ReturnContact[];
  /** The depth band the return landed in (`landedBandOf`) — in balls only. */
  readonly returnLanded: readonly LandedBand[];
  readonly returnResult: readonly ReturnResult[];
  /* Result */
  /** Won or lost from your side — never the Result player's. */
  readonly resultOutcome: readonly ResultOutcome[];
  /**
   * Hit by: who struck the point's last shot. Alone it is `finalShotOf`'s
   * hitter; with Shot, Ending or Missed chosen it is that group's point of
   * view instead (a service winner is the server's, whatever the last row).
   */
  readonly resultPlayer: PlayerSide | null;
  readonly resultShot: readonly ResultShot[];
  /** The winner or error the point ended on, by the Result player when set. */
  readonly resultEnding: readonly ResultEnding[];
  /** The last shot's miss, hit by the Result player when one is set. */
  readonly resultMissed: readonly ResultMissed[];
  readonly resultRallyLength: readonly RallyLengthBand[];
  /* Net — the Net game card's own predicates (`net-game.ts`) */
  /** Who came to the net. `null` with How chosen: either side, that way. */
  readonly netCameIn: PlayerSide | null;
  /** How they came in (`netEntryOf`): Approach, Serve and volley, Drawn in. */
  readonly netHow: readonly NetEntry[];
  /* Custom — every chosen group must hold on ONE shot */
  readonly customPlayer: PlayerSide | null;
  readonly customSide: readonly CourtHalf[];
  readonly customStroke: readonly ShotStroke[];
  readonly customSpin: readonly ShotSpin[];
  readonly customDirection: readonly ShotDirection[];
  readonly customContact: readonly ContactBand[];
  readonly customLanded: readonly LandedBand[];
  /** `shot.shotNumber`, 1 = the deciding serve. */
  readonly customRallyShot: readonly number[];
  /*
   * Then — a second shot, by Custom's own per-shot test. With Custom also
   * set it must come LATER in the same point than the Custom shot; alone it
   * is a single-shot rule like Custom.
   *
   * `thenWhen` `"next"`: the Then shot is the NEXT one after the Custom shot — the next
   * by the Then player when one is chosen (players alternate: shot 2, then
   * shot 4), else the rally's very next shot. `null`: any later shot. Means
   * nothing until both steps are set (`thenWhenApplies`).
   */
  readonly thenWhen: ThenWhen | null;
  readonly thenPlayer: PlayerSide | null;
  readonly thenSide: readonly CourtHalf[];
  readonly thenStroke: readonly ShotStroke[];
  readonly thenSpin: readonly ShotSpin[];
  readonly thenDirection: readonly ShotDirection[];
  readonly thenContact: readonly ContactBand[];
  readonly thenLanded: readonly LandedBand[];
  readonly thenRallyShot: readonly number[];
}

export type MatchFilterKey = keyof MatchFilters;

type ElementOf<T> = T extends readonly (infer E)[] ? E : NonNullable<T>;
/** One option's value in group `K` — an array element, or the single value. */
export type MatchFilterValue<K extends MatchFilterKey> = ElementOf<
  MatchFilters[K]
>;

/** Groups that hold one value (or none) rather than a multi-select list. */
const SINGLE_KEYS = [
  "server",
  "court",
  "resultPlayer",
  "netCameIn",
  "customPlayer",
  "thenWhen",
  "thenPlayer",
] as const satisfies readonly MatchFilterKey[];
type SingleKey = (typeof SINGLE_KEYS)[number];

function isSingleKey(key: MatchFilterKey): key is SingleKey {
  return (SINGLE_KEYS as readonly string[]).includes(key);
}

/** Every group key, in panel order — also the serialization order. */
export const MATCH_FILTER_KEYS: readonly MatchFilterKey[] = [
  "sets",
  "scoreType",
  "scorePoints",
  "server",
  "court",
  "serveType",
  "serveSpin",
  "serveZone",
  "serveResult",
  "returnType",
  "returnSpin",
  "returnZone",
  "returnContact",
  "returnLanded",
  "returnResult",
  "resultOutcome",
  "resultPlayer",
  "resultShot",
  "resultEnding",
  "resultMissed",
  "resultRallyLength",
  "netCameIn",
  "netHow",
  "customPlayer",
  "customSide",
  "customStroke",
  "customSpin",
  "customDirection",
  "customContact",
  "customLanded",
  "customRallyShot",
  "thenWhen",
  "thenPlayer",
  "thenSide",
  "thenStroke",
  "thenSpin",
  "thenDirection",
  "thenContact",
  "thenLanded",
  "thenRallyShot",
];

export const EMPTY_MATCH_FILTERS: MatchFilters = Object.freeze({
  sets: [],
  scoreType: [],
  scorePoints: [],
  server: null,
  court: null,
  serveType: [],
  serveSpin: [],
  serveZone: [],
  serveResult: [],
  returnType: [],
  returnSpin: [],
  returnZone: [],
  returnContact: [],
  returnLanded: [],
  returnResult: [],
  resultOutcome: [],
  resultPlayer: null,
  resultShot: [],
  resultEnding: [],
  resultMissed: [],
  resultRallyLength: [],
  netCameIn: null,
  netHow: [],
  customPlayer: null,
  customSide: [],
  customStroke: [],
  customSpin: [],
  customDirection: [],
  customContact: [],
  customLanded: [],
  customRallyShot: [],
  thenWhen: null,
  thenPlayer: null,
  thenSide: [],
  thenStroke: [],
  thenSpin: [],
  thenDirection: [],
  thenContact: [],
  thenLanded: [],
  thenRallyShot: [],
});

/* ── Option catalog ─────────────────────────────────────────────────────── */

export interface FilterOption<V> {
  value: V;
  label: string;
}

const PLAYER_OPTIONS: readonly FilterOption<PlayerSide>[] = [
  { value: "you", label: "You" },
  { value: "opponent", label: "Opponent" },
];
const SIDE_OPTIONS: readonly FilterOption<CourtHalf>[] = [
  { value: "deuce", label: "Deuce" },
  { value: "ad", label: "Ad" },
];
export const RALLY_SHOT_NUMBERS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
];
const STROKE_OPTIONS: readonly FilterOption<ShotStroke>[] = [
  { value: "Forehand", label: "Forehand" },
  { value: "Backhand", label: "Backhand" },
  { value: "Volley", label: "Volley" },
  { value: "Overhead", label: "Overhead" },
];
const SPIN_OPTIONS: readonly FilterOption<ShotSpin>[] = [
  { value: "Topspin", label: "Topspin" },
  { value: "Slice", label: "Slice" },
];
const DIRECTION_OPTIONS: readonly FilterOption<ShotDirection>[] = [
  { value: "Crosscourt", label: "Crosscourt" },
  { value: "Down the Line", label: "Down the line" },
  { value: "Middle", label: "Middle" },
  { value: "Inside Out", label: "Inside out" },
  { value: "Inside In", label: "Inside in" },
];
/**
 * Contact and Landed in, as the DEFAULT bands read in feet — the labels a
 * host with no bands to hand prints. The panel and the applied words print
 * the viewer's own bands instead (`bandOptionLabel`).
 */
const CONTACT_OPTIONS: readonly FilterOption<ContactBand>[] = contactBandRows(
  DEFAULT_BANDS,
  "ft",
).map((row) => ({ value: row.key as ContactBand, label: row.label }));
const LANDED_OPTIONS: readonly FilterOption<LandedBand>[] = [
  { value: "deep", label: "Deep" },
  { value: "mid", label: "Mid" },
  { value: "short", label: "Short" },
];
const RALLY_SHOT_OPTIONS: readonly FilterOption<number>[] =
  RALLY_SHOT_NUMBERS.map((n) => ({ value: n, label: String(n) }));

/**
 * The fixed options of each group, in panel order. `sets` is empty here: its
 * options are the match's own set numbers (see `optionAvailability`). Player
 * labels are placeholders — the panel prints the players' names.
 */
export const MATCH_FILTER_OPTIONS: {
  readonly [K in MatchFilterKey]: readonly FilterOption<MatchFilterValue<K>>[];
} = {
  sets: [],
  scoreType: [
    { value: "pressure", label: "Pressure" },
    { value: "breakpoint", label: "Break point" },
    { value: "setPoint", label: "Set point" },
    { value: "matchPoint", label: "Match point" },
    { value: "tiebreak", label: "Tiebreak" },
  ],
  scorePoints: POINT_SCORE_OPTIONS.map((value) => ({ value, label: value })),
  server: PLAYER_OPTIONS,
  court: SIDE_OPTIONS,
  serveType: [
    { value: "first", label: "First serve" },
    { value: "second", label: "Second serve" },
  ],
  serveSpin: [
    { value: "Flat", label: "Flat" },
    { value: "Slice", label: "Slice" },
    { value: "Kick", label: "Kick" },
  ],
  serveZone: [
    { value: "Wide", label: "Wide" },
    { value: "Body", label: "Body" },
    { value: "T", label: "T" },
  ],
  serveResult: [
    { value: "ace", label: "Ace" },
    { value: "service-winner", label: "Service winner" },
    { value: "return-error", label: "Return error" },
    { value: "in-play", label: "In play" },
    { value: "double-fault", label: "Double fault" },
  ],
  returnType: [
    { value: "Forehand", label: "Forehand" },
    { value: "Backhand", label: "Backhand" },
  ],
  returnSpin: SPIN_OPTIONS,
  returnZone: [
    { value: "Down the Line", label: "Down the line" },
    { value: "Middle", label: "Middle" },
    { value: "Crosscourt", label: "Crosscourt" },
  ],
  returnContact: CONTACT_OPTIONS,
  returnLanded: LANDED_OPTIONS,
  returnResult: [
    { value: "winner", label: "Winner" },
    { value: "error", label: "Error" },
    { value: "in-play", label: "In play" },
  ],
  resultOutcome: [
    { value: "won", label: "Won" },
    { value: "lost", label: "Lost" },
  ],
  resultPlayer: PLAYER_OPTIONS,
  resultShot: [
    { value: "Serve", label: "Serve" },
    { value: "Return", label: "Return" },
    { value: "Forehand", label: "Forehand" },
    { value: "Backhand", label: "Backhand" },
    { value: "Volley", label: "Volley" },
    { value: "Overhead", label: "Overhead" },
  ],
  resultEnding: [
    { value: "winner", label: "Winner" },
    { value: "error", label: "Error" },
    { value: "unforced", label: "Unforced error" },
    { value: "forced", label: "Forced error" },
  ],
  resultMissed: [
    { value: "Long", label: "Long" },
    { value: "Wide", label: "Wide" },
    { value: "Out", label: "Out" },
    { value: "Net", label: "Net" },
  ],
  resultRallyLength: [
    { value: "short", label: "Short 1–4" },
    { value: "medium", label: "Medium 5–8" },
    { value: "long", label: "Long 9+" },
  ],
  netCameIn: PLAYER_OPTIONS,
  // The Net game card's words and order (`net-game-body.tsx`).
  netHow: [
    { value: "approach", label: "Approach" },
    { value: "serve-volley", label: "Serve and volley" },
    { value: "drawn-in", label: "Drawn in" },
  ],
  customPlayer: PLAYER_OPTIONS,
  customSide: SIDE_OPTIONS,
  customStroke: STROKE_OPTIONS,
  customSpin: SPIN_OPTIONS,
  customDirection: DIRECTION_OPTIONS,
  customContact: CONTACT_OPTIONS,
  customLanded: LANDED_OPTIONS,
  customRallyShot: RALLY_SHOT_OPTIONS,
  // The panel draws "Any later shot" beside it, for no choice at all.
  thenWhen: [{ value: "next", label: "Next shot" }],
  thenPlayer: PLAYER_OPTIONS,
  thenSide: SIDE_OPTIONS,
  thenStroke: STROKE_OPTIONS,
  thenSpin: SPIN_OPTIONS,
  thenDirection: DIRECTION_OPTIONS,
  thenContact: CONTACT_OPTIONS,
  thenLanded: LANDED_OPTIONS,
  thenRallyShot: RALLY_SHOT_OPTIONS,
};

/** Where Contact and Landed in read their labels: the viewer's bands, in
 *  their unit. */
export interface FilterBandLabels {
  bands: BandSettings;
  unit: DistanceUnit;
}

const CONTACT_KEYS: ReadonlySet<MatchFilterKey> = new Set([
  "returnContact",
  "customContact",
  "thenContact",
]);
const LANDED_KEYS: ReadonlySet<MatchFilterKey> = new Set([
  "returnLanded",
  "customLanded",
  "thenLanded",
]);

/**
 * A Contact or Landed in option's label from the viewer's own bands — the
 * court's own band labels, so the filter and the court say the same thing:
 * "0–5 ft behind", "Deep · 0–13 ft". Null for every other group, and for a
 * band the settings do not have (no depth bands set).
 */
export function bandOptionLabel(
  key: MatchFilterKey,
  value: unknown,
  labels: FilterBandLabels,
): string | null {
  if (CONTACT_KEYS.has(key)) {
    const row = contactBandRows(labels.bands, labels.unit).find(
      (r) => r.key === value,
    );
    return row?.label ?? null;
  }
  if (LANDED_KEYS.has(key)) {
    const row = depthBandRows(labels.bands, labels.unit).find(
      (r) => r.key === value,
    );
    return row ? `${row.label} · ${row.rangeLabel}` : null;
  }
  return null;
}

export type MatchFilterSectionId =
  "score" | "serve" | "return" | "result" | "net" | "custom" | "then";

export interface MatchFilterGroup {
  key: MatchFilterKey;
  label: string;
  /**
   * The group shows the OTHER player of its field: Return › Player is backed
   * by `server`, so the panel draws "you" selected when `server` is
   * "opponent".
   */
  invertPlayer?: boolean;
  /** A quiet aside printed after the label ("server first"). */
  note?: string;
}

/** Sections and their groups, in panel order. */
export const MATCH_FILTER_SECTIONS: readonly {
  id: MatchFilterSectionId;
  label: string;
  groups: readonly MatchFilterGroup[];
}[] = [
  {
    id: "score",
    label: "Score",
    groups: [
      { key: "sets", label: "Sets" },
      { key: "scoreType", label: "Type" },
      { key: "scorePoints", label: "Points", note: "server first" },
    ],
  },
  {
    id: "serve",
    label: "Serve",
    groups: [
      { key: "server", label: "Player" },
      { key: "court", label: "Side" },
      { key: "serveType", label: "Type" },
      { key: "serveSpin", label: "Spin" },
      { key: "serveZone", label: "Zone" },
      { key: "serveResult", label: "Result" },
    ],
  },
  {
    id: "return",
    label: "Return",
    groups: [
      {
        key: "server",
        label: "Player",
        note: "follows the server",
        invertPlayer: true,
      },
      { key: "court", label: "Side" },
      { key: "returnType", label: "Type" },
      { key: "returnSpin", label: "Spin" },
      { key: "returnZone", label: "Zone" },
      { key: "returnContact", label: "Contact", note: "from the baseline" },
      { key: "returnLanded", label: "Landed in", note: "from the baseline" },
      { key: "returnResult", label: "Result" },
    ],
  },
  {
    id: "result",
    label: "Result",
    groups: [
      // Named for the winner ("Point won by: Shi | JR"), never Won | Lost:
      // one screen held two points of view (Won/Lost on the court is the
      // charted player's; this was always yours).
      { key: "resultOutcome", label: "Point won by" },
      { key: "resultPlayer", label: "Last shot hit by" },
      { key: "resultShot", label: "Shot" },
      { key: "resultEnding", label: "Ending" },
      { key: "resultMissed", label: "Missed" },
      { key: "resultRallyLength", label: "Rally length" },
    ],
  },
  {
    // The Net game card's breakdown as a filter (UGA coaches call,
    // 2026-11-16). On the rally cuts the drawn shot is the one that took the
    // side in (`netRallyShotOf`).
    id: "net",
    label: "Net",
    groups: [
      { key: "netCameIn", label: "Came in", note: "estimated from movement" },
      { key: "netHow", label: "How" },
    ],
  },
  {
    id: "custom",
    label: "Custom",
    groups: [
      { key: "customPlayer", label: "Hit by" },
      { key: "customSide", label: "Side" },
      { key: "customStroke", label: "Stroke" },
      { key: "customSpin", label: "Spin" },
      { key: "customDirection", label: "Direction" },
      { key: "customContact", label: "Contact", note: "from the baseline" },
      { key: "customLanded", label: "Landed in", note: "from the baseline" },
      { key: "customRallyShot", label: "Hit", note: "1 = the serve" },
    ],
  },
  {
    id: "then",
    label: "Then",
    groups: [
      { key: "thenWhen", label: "When" },
      { key: "thenPlayer", label: "Hit by" },
      { key: "thenSide", label: "Side" },
      { key: "thenStroke", label: "Stroke" },
      { key: "thenSpin", label: "Spin" },
      { key: "thenDirection", label: "Direction" },
      { key: "thenContact", label: "Contact", note: "from the baseline" },
      { key: "thenLanded", label: "Landed in", note: "from the baseline" },
      { key: "thenRallyShot", label: "Hit", note: "1 = the serve" },
    ],
  },
];

/* ── Context ────────────────────────────────────────────────────────────── */

export interface MatchFilterContext {
  /** `useMatchSides().you.isPlayer1` — who "you" is. */
  youIsPlayer1: boolean;
  /** Each seat's stroke hand, for Custom › Direction's Inside-Out/Inside-In. */
  hands: { player1: Hand | null; player2: Hand | null };
  /**
   * An Advantage Intelligence (video-derived) match (`isDerivedMatch`).
   * Absent reads as NOT derived: a SwingVision match. Serve › Result reads it
   * (`serveResultOf`).
   */
  isDerived?: boolean;
  /**
   * The match's errors are split into unforced and forced
   * (`Match.errorSplitJudged`, from `errorSplitJudged()` in the loader).
   * Absent reads as not judged. Cards read it here rather than re-deriving it
   * from the row each.
   */
  errorSplitJudged?: boolean;
  /**
   * The match's lob shots, keyed by contact time (`lobShotKeys` in
   * `net-game.ts`, off the ball-paths file). Absent or `null` when the match
   * has no ball-paths file, or it has not loaded yet: a Film cut's
   * `netEnding: "lobbed"` and `lobBy` then admit nothing, and "passed" keeps
   * its lob-blind meaning. Only the Video tab and the Statistics cards that
   * fetch the file set it; `buildFilterContext` never does.
   */
  lobKeys?: ReadonlySet<number> | null;
  /**
   * The viewer's bands, which Contact and Landed in bucket by (and label
   * with, alongside `unit`). Absent reads as `DEFAULT_BANDS`.
   */
  bands?: BandSettings;
  /** The viewer's Units preference, for those labels. Absent reads as ft. */
  unit?: DistanceUnit;
}

/** The bands a context buckets Contact and Landed in by. */
function bandsOf(ctx: MatchFilterContext): BandSettings {
  return ctx.bands ?? DEFAULT_BANDS;
}

/** The context's Contact and Landed in labels. */
export function bandLabelsOf(ctx: MatchFilterContext): FilterBandLabels {
  return { bands: bandsOf(ctx), unit: ctx.unit ?? "ft" };
}

/** A video-derived (Advantage Intelligence) match, off the match row. */
export function isDerivedMatch(match: Pick<Match, "sourceProvider">): boolean {
  return match.sourceProvider === "splitstep";
}

/**
 * The filters' context for one match: the match row's hands
 * (`playerHands`, already seat-correct — no swap here) and, where a row has
 * none, the hand inferred from that seat's strokes (`inferHand`); and
 * whether the match is derived from video (`isDerived`), off the same row;
 * and whether its errors are split (`errorSplitJudged`), as the loader set it.
 */
export function buildFilterContext(
  match: Pick<
    Match,
    "player1" | "player2" | "sourceProvider" | "errorSplitJudged"
  >,
  points: readonly Pick<MatchPoint, "shots">[],
  youIsPlayer1: boolean,
): MatchFilterContext {
  const stored = playerHands(match);
  return {
    youIsPlayer1,
    hands: {
      player1: stored.player1 ?? inferHand(points, true),
      player2: stored.player2 ?? inferHand(points, false),
    },
    isDerived: isDerivedMatch(match),
    errorSplitJudged: match.errorSplitJudged === true,
  };
}

function seatOf(side: PlayerSide, ctx: MatchFilterContext): boolean {
  return side === "you" ? ctx.youIsPlayer1 : !ctx.youIsPlayer1;
}

/**
 * A seat's hand from the context — the one lookup the Direction filter and
 * the Video tab's shot rows (`shotRowCells`) share, so a shot the filter
 * calls Inside Out is labelled Inside Out. `ctx.hands` is already
 * seat-correct; never swap on `youIsPlayer1` here.
 */
export function handOf(
  isPlayer1: boolean,
  ctx: MatchFilterContext,
): Hand | null {
  return isPlayer1 ? ctx.hands.player1 : ctx.hands.player2;
}

/* ── Per-point readings ─────────────────────────────────────────────────── */

function lower(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase();
}

/** The Points-grid value of a point, from the RAW score only. */
export function pointScoreOption(
  point: Pick<MatchPoint, "pointScoreRaw" | "gameScore">,
): PointScoreOption | null {
  return normalizePointScore(point.pointScoreRaw, point.gameScore);
}

/** The game scores a pressure point is played at (`isPressurePoint`). */
const PRESSURE_SCORES: ReadonlySet<PointScoreOption> = new Set([
  "30-30",
  "40-30",
  "30-40",
  "40-40",
  "Ad-40",
  "40-Ad",
]);

/**
 * A pressure point: one played at 30–30, 30–40, 40–30, deuce or an
 * advantage, in either player's service game. THE definition — Score ›
 * Pressure here, the Visualizations tab's "Pressure points" (`viz-model.ts`)
 * and the MCP tools all read this one predicate.
 *
 * It is the score alone, off the raw point score (`pointScoreOption`):
 * - a break, set or match point at any other score (15–40, 40–0) is NOT one.
 *   Those keep their own options, which read the point's flags;
 * - a no-ad game's deciding point is recorded as 40–40, so it is one;
 * - no tiebreak point is one: a tiebreak has no game score (3–3 is not
 *   30–30, and every point of a 6–6 game is the tiebreak);
 * - a point whose score was never recorded is not one.
 */
export function isPressurePoint(
  point: Pick<MatchPoint, "pointScoreRaw" | "gameScore">,
): boolean {
  const score = pointScoreOption(point);
  return score !== null && PRESSURE_SCORES.has(score);
}

function matchesScoreType(
  point: MatchPoint,
  type: ScoreType,
  inTiebreak: boolean,
): boolean {
  switch (type) {
    case "tiebreak":
      return inTiebreak;
    case "pressure":
      return isPressurePoint(point);
    case "breakpoint":
      return point.isBreakPoint;
    case "setPoint":
      return point.isSetPoint;
    case "matchPoint":
      return point.isMatchPoint;
  }
}

function serveTypeOf(point: MatchPoint): ServeType | null {
  if (point.firstShotType === "First Serve") return "first";
  if (point.firstShotType === "Second Serve") return "second";
  return null;
}

function serveZoneOf(point: MatchPoint): ServeZone | null {
  const z = lower(point.firstShotZone);
  if (z === "wide") return "Wide";
  if (z === "body") return "Body";
  if (z === "t") return "T";
  return null;
}

function returnStrokeOf(point: MatchPoint): ReturnStroke | null {
  const t = lower(point.secondShotType);
  if (t.includes("forehand")) return "Forehand";
  if (t.includes("backhand")) return "Backhand";
  return null;
}

function returnZoneOf(point: MatchPoint): ReturnZone | null {
  const z = lower(point.secondShotZone);
  if (z === "down the line") return "Down the Line";
  if (z === "middle") return "Middle";
  if (z === "crosscourt") return "Crosscourt";
  return null;
}

/**
 * The serve was never returned and the server won the point: a one-shot
 * rally won by whoever served. Structural on purpose — rally length and the
 * point's winner, never the "Service Winner" label — so a service winner
 * with an intermediate stroke (rally length above one) is not one. The
 * head-to-head card's derived Aces tally and Serve › Result "Ace" on a
 * derived match are this one predicate, laid by the server — keep them so.
 * A double fault is never one: the server lost it.
 */
export function isUnreturnedServe(point: MatchPoint): boolean {
  return (
    point.rallyLength === 1 && point.wonByPlayer1 === point.serverIsPlayer1
  );
}

/**
 * Serve › Result — a priority chain, so a point lands in at most one option:
 * the point's own result type first (Ace, Service Winner, Double Fault),
 * else how the return came back (`secondShotResult` Out/Net = a return
 * error, In = in play), else none. A service winner whose return row reads
 * Out is a service winner only.
 *
 * On a derived match (`ctx.isDerived`) "Ace" is structural instead:
 * `isUnreturnedServe`, and never the result type — the derivation labels
 * every unreturned serve "Service Winner" and never "Ace", and the
 * head-to-head card counts these as its Aces. So an unreturned serve is an
 * ace there, and "Service winner" is the rest of the derivation's Service
 * Winners: a return struck and missed (rally length 2, since derivation
 * 0.8.3). Return › Result "Error" finds those as well, by the return.
 */
export function serveResultOf(
  point: MatchPoint,
  ctx: MatchFilterContext,
): ServeResult | null {
  const rt = lower(point.resultType);
  if (ctx.isDerived ? isUnreturnedServe(point) : rt === "ace") return "ace";
  if (rt === "service winner") return "service-winner";
  if (rt.includes("double fault")) return "double-fault";
  const ret = point.secondShotResult;
  if (ret === "Out" || ret === "Net") return "return-error";
  if (ret === "In") return "in-play";
  return null;
}

/**
 * The name a point is shown under — the points list row, "This point" and the
 * room's scoreboard. The stored result type, except on a derived match, where
 * an unreturned serve reads "Ace": the derivation stores it as "Service
 * Winner", but the head-to-head Aces row counts it and Serve › Result "Ace"
 * opens it (`serveResultOf`), so the rows that click shows must say so. A
 * service winner with a stroke after the serve is not one and keeps its label.
 *
 * Until the match's errors are judged (`ctx.errorSplitJudged`, absent = not
 * judged) an error's kind is dropped from the name — "Backhand Unforced
 * Error" and "Backhand Forced Error" both read "Backhand Error" — since nobody
 * has called it either way. The label only: the stored `resultType` keeps the
 * kind, and a judged match shows it as stored.
 */
export function pointResultLabel(
  point: MatchPoint,
  ctx: Pick<MatchFilterContext, "isDerived" | "errorSplitJudged">,
): string {
  // Called no point while checking: that outranks what its serve would be.
  if (isNotAPoint(point)) return NOT_A_POINT;
  if (ctx.isDerived && isUnreturnedServe(point)) return "Ace";
  const stored = point.resultType || "Point";
  if (ctx.errorSplitJudged) return stored;
  return stored.replace(UNJUDGED_ERROR_KIND, "");
}

/** "Unforced " / "Forced " before a closing "Error" — the kind an unjudged label drops. */
const UNJUDGED_ERROR_KIND = /\b(?:un)?forced\s+(?=error\s*$)/i;

/**
 * The point ended on a winning return: the head-to-head card's Return winners
 * row counts exactly these (adding that the returner won the point), and its
 * cut, Return › Result "Winner", admits exactly these. One definition, so the
 * figure and the points a click opens cannot drift apart.
 */
export function isReturnWinner(point: MatchPoint): boolean {
  const result = point.secondShotResult;
  const type = (point.resultType ?? "").trim();
  return (
    result === "In" &&
    point.rallyLength > 0 &&
    point.rallyLength <= 2 &&
    /winner$/i.test(type) &&
    type !== "Service Winner"
  );
}

/**
 * Return › Result: a winning return (`isReturnWinner`), a missed one
 * (`secondShotResult` Out/Net), or one that landed and the rally went on.
 * None when the return's result was not recorded.
 */
export function returnResultOf(point: MatchPoint): ReturnResult | null {
  // No serve landed, so there was no return — whatever the returner's swing
  // at the dead ball recorded (see `lastShotOf`).
  if (lower(point.resultType).includes("double fault")) return null;
  if (isReturnWinner(point)) return "winner";
  const ret = point.secondShotResult;
  if (ret === "Out" || ret === "Net") return "error";
  if (ret === "In") return "in-play";
  return null;
}

/**
 * `rally-length-card.tsx`'s band of a rally length — 1–4 short, 5–8 medium,
 * 9+ long. Null below 1: 0 is "no shot count recorded", which that card
 * leaves out of every band.
 */
export function rallyLengthBandOf(rallyLength: number): RallyLengthBand | null {
  if (!(rallyLength >= 1)) return null;
  if (rallyLength >= 9) return "long";
  if (rallyLength >= 5) return "medium";
  return "short";
}

function strokeOf(shotType: string | null | undefined): ShotStroke | null {
  const t = lower(shotType);
  if (t.includes("overhead") || t.includes("smash")) return "Overhead";
  if (t.includes("volley")) return "Volley";
  if (t.includes("forehand")) return "Forehand";
  if (t.includes("backhand")) return "Backhand";
  return null;
}

/** The service line, in metres from the net. */
export const NET_ZONE_DEPTH_M = 6.4;

/**
 * How far from the net an overhead still counts. Past this it is a lob smashed
 * from the back of the court, which says nothing about coming in.
 */
export const NET_OVERHEAD_DEPTH_M = 8;

/**
 * Whether this seat came to the net in this point: it hit a volley, an overhead
 * from up the court, or any other rally shot from inside the service line.
 *
 * `contact_y` is the hitter's position, so this sees a player only when they
 * strike the ball: one who approaches and is passed before hitting again is not
 * counted. A volley or overhead with no measured position still counts, since
 * half of SwingVision's shots carry no coordinates. The return is left out of
 * the position test (the rally starts at shot 3), because a return struck that
 * close is a tracking error rather than an approach.
 *
 * `public.net_attempt_shot` is the SQL twin behind the published
 * `net_points_*` figures. Change one and you must change the other.
 */
export function cameToNet(point: MatchPoint, isPlayer1: boolean): boolean {
  return (point.shots ?? []).some(
    (shot) => shot.isPlayer1 === isPlayer1 && isNetShot(shot),
  );
}

/**
 * `cameToNet`'s per-shot test, whoever struck it: a volley, an overhead from
 * up the court, or any other rally shot (shot 3 on) from inside the service
 * line. Never a serve or a feed. Shared with `netEntryOf`
 * (`net-game.ts`), whose "first shot at the net" must be the shot that made
 * `cameToNet` true.
 */
export function isNetShot(
  shot: Pick<MatchShot, "shotType" | "contactY" | "shotNumber">,
): boolean {
  if (isServeShotType(shot.shotType) || isFeedShotType(shot.shotType)) {
    return false;
  }
  const type = lower(shot.shotType);
  const depth =
    shot.contactY === null ? null : Math.abs(shot.contactY - NET_Y_M);
  if (type.includes("volley")) return true;
  if (type === "overhead") {
    return depth === null || depth <= NET_OVERHEAD_DEPTH_M;
  }
  return shot.shotNumber >= 3 && depth !== null && depth <= NET_ZONE_DEPTH_M;
}

/**
 * The shot that ended the point — its kind and who struck it. Serve and
 * Return are picked by ROLE (a serve row; the first non-serve, non-feed row),
 * the same classification the loader uses for `firstShot*`/`secondShot*`, so
 * a Feed row or two serve rows sharing shot 1 do not shift them, and the
 * return is looked for only from the counted serve on (`countedShots`): a
 * stroke of a played-out let or fault is not it. A row with no type falls
 * back to its shot number (1 = serve, 2 = return). Without shot
 * rows it reads `lastShotType` and the loader's `point.player`.
 */
export function finalShotOf(
  point: MatchPoint,
): { kind: ResultShot | null; isPlayer1: boolean } | null {
  const shots = point.shots ?? [];
  const last = lastShotOf(point);
  if (!last) {
    if (!point.lastShotType) return null;
    return {
      kind: isServeShotType(point.lastShotType)
        ? "Serve"
        : strokeOf(point.lastShotType),
      isPlayer1: point.player === "player1",
    };
  }
  let kind: ResultShot | null;
  if (last.shotType === null) {
    kind =
      last.shotNumber === 1 ? "Serve" : last.shotNumber === 2 ? "Return" : null;
  } else if (isServeShotType(last.shotType)) {
    kind = "Serve";
  } else if (
    last ===
    countedShots(shots, (s) => s.shotNumber).find(
      (s) => !isServeShotType(s.shotType) && !isFeedShotType(s.shotType),
    )
  ) {
    kind = "Return";
  } else {
    kind = strokeOf(last.shotType);
  }
  return { kind, isPlayer1: last.isPlayer1 };
}

/**
 * The point's deciding shot row: its last one, except on a double fault,
 * where it is the server's last serve. SwingVision records the returner's
 * swing at the dead second serve after it (about half its double faults end
 * on a "Backhand … In" row), and reading that row made a double fault a
 * Return, hit by the returner — out of the Error + Serve cut that the
 * head-to-head and Point endings Double faults figures open.
 */
export function lastShotOf(point: MatchPoint): MatchShot | undefined {
  const shots = point.shots ?? [];
  if (lower(point.resultType).includes("double fault")) {
    for (let i = shots.length - 1; i >= 0; i -= 1) {
      if (isServeShotType(shots[i].shotType)) return shots[i];
    }
  }
  return shots[shots.length - 1];
}

/**
 * Result › Missed: the point's LAST shot row went Out or into the Net
 * (either case) — Long or Wide where its landing says so — and, when a Result
 * player is set, that player hit it.
 * Without shot rows there is no last shot, so nothing matches.
 */
function matchesMissed(
  point: MatchPoint,
  missed: ResultMissed,
  pov: boolean | null,
): boolean {
  const last = lastShotOf(point);
  if (!last) return false;
  if (missed === "Long" || missed === "Wide") {
    const sides = outSidesOf(last);
    if (!sides || !(missed === "Long" ? sides.long : sides.wide)) return false;
  } else if (lower(last.result) !== missed.toLowerCase()) {
    return false;
  }
  return pov === null || last.isPlayer1 === pov;
}

/**
 * Who hit the point's winner (true = player1), or null when it did not end
 * on one. Aces and service winners are the SERVER's — structurally, as in
 * `head-to-head-card.tsx`/`point-endings-card.tsx` for aces; for a service
 * winner the last shot row is usually the returner's missed return, so the
 * last-shot rule would credit the wrong player. Every other winner is the
 * decisive shot's hitter (`point.player`'s rule), else the point's winner.
 */
export function winnerHitBy(point: MatchPoint): boolean | null {
  const rt = lower(point.resultType);
  if (rt === "service winner" || /\bace\b/.test(rt)) {
    return point.serverIsPlayer1;
  }
  if (!rt.includes("winner")) return null;
  const last = lastShotOf(point);
  return last ? last.isPlayer1 : point.wonByPlayer1;
}

/**
 * The point counts toward a Winners figure — the published `winners`, the
 * head-to-head row and the Point endings segment. A service winner does not:
 * it has its own `service_winners` figure, and an ace is left out by not being
 * a "…winner" at all. `winnerHitBy` still credits both, since Result › Ending
 * "winner" is a filter on how the point ended, not this count.
 */
export function countsAsWinner(point: MatchPoint): boolean {
  const rt = lower(point.resultType);
  return rt.includes("winner") && rt !== "service winner";
}

/**
 * Who made the point's error (true = player1), or null when it did not end
 * on one. A double fault is the server's. Any other "…Error" result is the
 * decisive shot's hitter, else the point's loser. With NO result type, a
 * last shot recorded Out or Net is its hitter's error.
 *
 * A service winner the server won, whose last shot is the returner's Out or
 * Net, is the returner's error as well as the server's winner (`winnerHitBy`),
 * so one point can answer both Result › Ending options, each for its own
 * player. A serve no one touched has no such shot and stays nobody's error.
 * The unforced-error figures are safe from this: they test the result type
 * before they ask who made the error.
 */
export function errorMadeBy(point: MatchPoint): boolean | null {
  const rt = lower(point.resultType);
  if (rt.includes("double fault")) return point.serverIsPlayer1;
  const last = lastShotOf(point);
  if (rt.includes("error")) return last ? last.isPlayer1 : !point.wonByPlayer1;
  if (!last) return null;
  const result = lower(last.result);
  if (result !== "out" && result !== "net") return null;
  if (rt === "") return last.isPlayer1;
  const returnerMissed =
    rt === "service winner" &&
    last.isPlayer1 !== point.serverIsPlayer1 &&
    point.wonByPlayer1 === point.serverIsPlayer1;
  return returnerMissed ? last.isPlayer1 : null;
}

/**
 * Result › Outcome is read from YOUR side and nowhere else (guardrails §4:
 * attribution follows `youIsPlayer1` exactly) — the Result player never
 * flips it, so "Hit by the opponent · Won" is the points you won that ended
 * on the opponent's racket.
 */
function matchesOutcome(
  point: MatchPoint,
  outcome: ResultOutcome,
  youIsPlayer1: boolean,
): boolean {
  return outcome === "won"
    ? point.wonByPlayer1 === youIsPlayer1
    : point.wonByPlayer1 !== youIsPlayer1;
}

/** The kind an error's result type names, or null when it names none. */
function errorKindNamed(point: MatchPoint): "unforced" | "forced" | null {
  const result = lower(point.resultType);
  if (result.includes("unforced error")) return "unforced";
  return result.includes("forced error") ? "forced" : null;
}

/**
 * Result › Ending, by the Result player (`pov`) when one is set. Unforced and
 * forced read the result type, as the report's own figures do, and only on a
 * match whose errors are judged: the stored kind means nothing before that.
 */
function matchesEnding(
  point: MatchPoint,
  ending: ResultEnding,
  pov: boolean | null,
  ctx: MatchFilterContext,
): boolean {
  if (ending === "unforced" || ending === "forced") {
    if (!ctx.errorSplitJudged || errorKindNamed(point) !== ending) return false;
  }
  const by = ending === "winner" ? winnerHitBy(point) : errorMadeBy(point);
  return by !== null && (pov === null || by === pov);
}

/**
 * One shot of the Custom → Then sequence: the groups Custom and Then share,
 * read off either step's keys (`customStepOf`, `thenStepOf`), so both steps run
 * through the one per-shot test (`shotMatchesStep`).
 */
export interface ShotStep {
  readonly player: PlayerSide | null;
  readonly side: readonly CourtHalf[];
  readonly stroke: readonly ShotStroke[];
  readonly spin: readonly ShotSpin[];
  readonly direction: readonly ShotDirection[];
  readonly contact: readonly ContactBand[];
  readonly landed: readonly LandedBand[];
  readonly rallyShot: readonly number[];
}

export function customStepOf(f: MatchFilters): ShotStep {
  return {
    player: f.customPlayer,
    side: f.customSide,
    stroke: f.customStroke,
    spin: f.customSpin,
    direction: f.customDirection,
    contact: f.customContact,
    landed: f.customLanded,
    rallyShot: f.customRallyShot,
  };
}

export function thenStepOf(f: MatchFilters): ShotStep {
  return {
    player: f.thenPlayer,
    side: f.thenSide,
    stroke: f.thenStroke,
    spin: f.thenSpin,
    direction: f.thenDirection,
    contact: f.thenContact,
    landed: f.thenLanded,
    rallyShot: f.thenRallyShot,
  };
}

function stepIsSet(step: ShotStep): boolean {
  return (
    step.player !== null ||
    step.side.length > 0 ||
    step.stroke.length > 0 ||
    step.spin.length > 0 ||
    step.direction.length > 0 ||
    step.contact.length > 0 ||
    step.landed.length > 0 ||
    step.rallyShot.length > 0
  );
}

/** Whether the Net section narrows anything. */
export function hasNet(f: MatchFilters): boolean {
  return f.netCameIn !== null || f.netHow.length > 0;
}

/**
 * The seats the Net section asks about: the chosen player's, or both when
 * only How is chosen ("either side came in that way").
 */
function netSeats(f: MatchFilters, ctx: MatchFilterContext): boolean[] {
  return f.netCameIn === null ? [true, false] : [seatOf(f.netCameIn, ctx)];
}

/**
 * The asked-about seats that came in on `point` the chosen way: each one's
 * `netEntryOf` (the Net game card's own classifier, so a count here is the
 * card's count) is non-null and — with How chosen — one of `netHow`.
 */
function netSeatsThatCameIn(
  point: MatchPoint,
  f: MatchFilters,
  ctx: MatchFilterContext,
): boolean[] {
  return netSeats(f, ctx).filter((isPlayer1) => {
    const entry = netEntryOf(point, isPlayer1);
    return (
      entry !== null && (f.netHow.length === 0 || f.netHow.includes(entry))
    );
  });
}

/** Net › Came in / How on a point: some asked-about side came in that way. */
function matchesNet(
  point: MatchPoint,
  f: MatchFilters,
  ctx: MatchFilterContext,
): boolean {
  return !hasNet(f) || netSeatsThatCameIn(point, f, ctx).length > 0;
}

/**
 * On a rally cut, whether `shot` is the one a Net filter names: the shot
 * that took an asked-about side in, as a rally cut can draw it
 * (`netRallyShotOf`), on a point it came in on the chosen way.
 */
export function shotMatchesNet(
  shot: MatchShot,
  point: MatchPoint,
  f: MatchFilters,
  ctx: MatchFilterContext,
): boolean {
  return netSeatsThatCameIn(point, f, ctx).some(
    (isPlayer1) => netRallyShotOf(point, isPlayer1)?.id === shot.id,
  );
}

export function hasCustom(f: MatchFilters): boolean {
  return stepIsSet(customStepOf(f));
}

export function hasThen(f: MatchFilters): boolean {
  return stepIsSet(thenStepOf(f));
}

/** Whether Then › When narrows anything: "Next shot" needs a Custom shot to
 *  follow and a Then shot to be. */
export function thenWhenApplies(f: MatchFilters): boolean {
  return f.thenWhen !== null && hasCustom(f) && hasThen(f);
}

/**
 * A rally shot's stroke for Custom/Then › Stroke — `finalShotOf`'s
 * classifier, with serves and feeds never one (a serve row's type names no
 * stroke, but a feed or serve is never a rally stroke whatever it says).
 */
export function shotStrokeOf(
  shot: Pick<MatchShot, "shotType">,
): ShotStroke | null {
  if (isServeShotType(shot.shotType) || isFeedShotType(shot.shotType)) {
    return null;
  }
  return strokeOf(shot.shotType);
}

/** A rally shot's spin for Custom/Then › Spin. A serve has none: its topspin
 *  is a kick, which Serve › Spin names. */
export function shotSpinOf(
  shot: Pick<MatchShot, "shotType" | "spinType">,
): ShotSpin | null {
  if (isServeShotType(shot.shotType) || isFeedShotType(shot.shotType)) {
    return null;
  }
  return normalizeReturnSpin(shot.spinType);
}

/**
 * Whether ONE shot satisfies every chosen group of `step` at once — the one
 * per-shot test behind Custom and Then. Shot numbers below 1 (feeds, faulted
 * serves) never match. Player resolves to a seat through `ctx.youIsPlayer1`.
 */
export function shotMatchesStep(
  shot: MatchShot,
  step: ShotStep,
  ctx: MatchFilterContext,
): boolean {
  if (!(shot.shotNumber >= 1)) return false;
  const player = step.player === null ? null : seatOf(step.player, ctx);
  if (player !== null && shot.isPlayer1 !== player) return false;
  if (step.rallyShot.length > 0) {
    if (!step.rallyShot.includes(shot.shotNumber)) return false;
  }
  if (step.side.length > 0) {
    const half = hitterHalf(shot);
    if (half === null || !step.side.includes(half)) return false;
  }
  if (step.stroke.length > 0) {
    const stroke = shotStrokeOf(shot);
    if (stroke === null || !step.stroke.includes(stroke)) return false;
  }
  if (step.spin.length > 0) {
    const spin = shotSpinOf(shot);
    if (spin === null || !step.spin.includes(spin)) return false;
  }
  if (step.direction.length > 0) {
    const dir = shotDirection(shot, handOf(shot.isPlayer1, ctx));
    if (dir === null || !step.direction.includes(dir)) return false;
  }
  if (step.contact.length > 0) {
    const band = contactBandOf(shot.contactY, bandsOf(ctx));
    if (band === null || !step.contact.includes(band)) return false;
  }
  if (step.landed.length > 0) {
    const band = landedBandOf(shot, bandsOf(ctx));
    if (band === null || !step.landed.includes(band)) return false;
  }
  return true;
}

/**
 * Whether ONE shot satisfies every chosen Custom group — the per-shot test,
 * for a host that draws shots rather than points (the Visualizations rally
 * and errors cuts plot the shot itself, so it is the shot, not merely its
 * point, that must match). With Then › "Next shot" it is also the one the
 * Then shot directly follows, of `point`'s.
 */
export function shotMatchesCustom(
  shot: MatchShot,
  f: MatchFilters,
  ctx: MatchFilterContext,
  point: Pick<MatchPoint, "shots">,
): boolean {
  if (!shotMatchesStep(shot, customStepOf(f), ctx)) return false;
  return (
    !thenWhenApplies(f) ||
    nextShotMatches(point.shots ?? [], shot, thenStepOf(f), ctx)
  );
}

/**
 * `shotMatchesCustom` for a host that draws the point's LAST shot (the
 * Visualizations errors cut). With Then › "Next shot" nothing follows that
 * shot, so it is the Then step that has to be it: the shot directly after a
 * Custom one.
 */
export function lastShotMatchesSequence(
  shot: MatchShot,
  f: MatchFilters,
  ctx: MatchFilterContext,
  point: Pick<MatchPoint, "shots">,
): boolean {
  if (!thenWhenApplies(f)) return shotMatchesCustom(shot, f, ctx, point);
  const shots = point.shots ?? [];
  const custom = customStepOf(f);
  const then = thenStepOf(f);
  return shots.some(
    (s) =>
      shotMatchesStep(s, custom, ctx) &&
      nextShotAfter(shots, s, then, ctx)?.id === shot.id &&
      shotMatchesStep(shot, then, ctx),
  );
}

/**
 * Whether the shot right after `shot` satisfies `step`: the next one by
 * `step`'s player when it names one, else the rally's next. Read off the rows
 * rather than as shot + 1 or + 2, so a rally with a stroke missing still finds
 * the player's next shot.
 */
function nextShotMatches(
  shots: readonly MatchShot[],
  shot: MatchShot,
  step: ShotStep,
  ctx: MatchFilterContext,
): boolean {
  const next = nextShotAfter(shots, shot, step, ctx);
  return next !== null && shotMatchesStep(next, step, ctx);
}

/** The shot `nextShotMatches` tests. */
function nextShotAfter(
  shots: readonly MatchShot[],
  shot: MatchShot,
  step: ShotStep,
  ctx: MatchFilterContext,
): MatchShot | null {
  const player = step.player === null ? null : seatOf(step.player, ctx);
  let next: MatchShot | null = null;
  for (const s of shots) {
    if (s.shotNumber <= shot.shotNumber) continue;
    if (player !== null && s.isPlayer1 !== player) continue;
    if (next === null || s.shotNumber < next.shotNumber) next = s;
  }
  return next;
}

/** `shotMatchesCustom` for the Then step. */
export function shotMatchesThen(
  shot: MatchShot,
  f: MatchFilters,
  ctx: MatchFilterContext,
): boolean {
  return shotMatchesStep(shot, thenStepOf(f), ctx);
}

/**
 * The Custom → Then rule for one point. Custom alone: some shot satisfies
 * Custom. Then alone: some shot satisfies Then. Both: some shot A satisfies
 * Custom and some shot B of the same point satisfies Then with
 * `B.shotNumber > A.shotNumber` — strictly later, so one shot is never both
 * steps. With Then › "Next shot", B is the shot right after A
 * (`nextShotMatches`). Neither set: true.
 */
export function matchesShotSequence(
  point: Pick<MatchPoint, "shots">,
  f: MatchFilters,
  ctx: MatchFilterContext,
): boolean {
  const shots = point.shots ?? [];
  const custom = customStepOf(f);
  const then = thenStepOf(f);
  const customSet = stepIsSet(custom);
  const thenSet = stepIsSet(then);
  if (!customSet && !thenSet) return true;
  if (!thenSet) return shots.some((s) => shotMatchesStep(s, custom, ctx));
  if (!customSet) return shots.some((s) => shotMatchesStep(s, then, ctx));
  if (f.thenWhen === "next") {
    return shots.some((s) => shotMatchesCustom(s, f, ctx, point));
  }
  // The earliest Custom shot leaves the most room for a later Then shot.
  let first = Infinity;
  for (const s of shots) {
    if (s.shotNumber < first && shotMatchesStep(s, custom, ctx)) {
      first = s.shotNumber;
    }
  }
  if (first === Infinity) return false;
  return shots.some(
    (s) => s.shotNumber > first && shotMatchesStep(s, then, ctx),
  );
}

function anyOf<T>(
  selected: readonly T[],
  value: T | null | undefined,
): boolean {
  return value !== null && value !== undefined && selected.includes(value);
}

/**
 * Whether one point passes the filters. `court` is the point's service court
 * (`courtSidesOf`, which needs the whole match in order — hence passed in);
 * so is whether it was played in a tiebreak (`tiebreakPointsOf`).
 */
export function matchesPoint(
  point: MatchPoint,
  f: MatchFilters,
  ctx: MatchFilterContext,
  court: CourtHalf,
  inTiebreak: boolean,
): boolean {
  /* Score */
  if (f.sets.length > 0 && !f.sets.includes(point.setNumber)) return false;
  if (
    f.scoreType.length > 0 &&
    !f.scoreType.some((t) => matchesScoreType(point, t, inTiebreak))
  ) {
    return false;
  }
  if (
    f.scorePoints.length > 0 &&
    !anyOf(f.scorePoints, pointScoreOption(point))
  ) {
    return false;
  }

  /* Serve + Return, shared */
  if (f.server !== null && point.serverIsPlayer1 !== seatOf(f.server, ctx)) {
    return false;
  }
  if (f.court !== null && court !== f.court) return false;

  /* Serve */
  if (f.serveType.length > 0 && !anyOf(f.serveType, serveTypeOf(point))) {
    return false;
  }
  if (
    f.serveSpin.length > 0 &&
    !anyOf(f.serveSpin, normalizeServeSpin(point.firstShotSpin))
  ) {
    return false;
  }
  if (f.serveZone.length > 0 && !anyOf(f.serveZone, serveZoneOf(point))) {
    return false;
  }
  if (
    f.serveResult.length > 0 &&
    !anyOf(f.serveResult, serveResultOf(point, ctx))
  ) {
    return false;
  }

  /* Return */
  if (f.returnType.length > 0 && !anyOf(f.returnType, returnStrokeOf(point))) {
    return false;
  }
  if (
    f.returnSpin.length > 0 &&
    !anyOf(f.returnSpin, normalizeReturnSpin(point.secondShotSpin))
  ) {
    return false;
  }
  if (f.returnZone.length > 0 && !anyOf(f.returnZone, returnZoneOf(point))) {
    return false;
  }
  if (
    f.returnContact.length > 0 &&
    !anyOf(
      f.returnContact,
      contactBandOf(point.secondShotContactY, bandsOf(ctx)),
    )
  ) {
    return false;
  }
  if (
    f.returnLanded.length > 0 &&
    !anyOf(
      f.returnLanded,
      landedBandOf(
        {
          contactY: point.secondShotContactY,
          landingX: point.secondShotLandingX,
          landingY: point.secondShotLandingY,
          result: point.secondShotResult,
        },
        bandsOf(ctx),
      ),
    )
  ) {
    return false;
  }
  if (
    f.returnResult.length > 0 &&
    !anyOf(f.returnResult, returnResultOf(point))
  ) {
    return false;
  }

  /* Result — Outcome from your side; the rest from the Result player's */
  if (
    f.resultOutcome.length > 0 &&
    !f.resultOutcome.some((o) => matchesOutcome(point, o, ctx.youIsPlayer1))
  ) {
    return false;
  }
  const pov = f.resultPlayer === null ? null : seatOf(f.resultPlayer, ctx);
  // Hit by on its own: the last shot's hitter. With Shot, Ending or Missed
  // chosen it applies through that group's own attribution instead, so a
  // service winner stays the server's although its last row is the missed
  // return.
  if (
    pov !== null &&
    f.resultShot.length === 0 &&
    f.resultEnding.length === 0 &&
    f.resultMissed.length === 0
  ) {
    const final = finalShotOf(point);
    if (!final || final.isPlayer1 !== pov) return false;
  }
  if (f.resultShot.length > 0) {
    const final = finalShotOf(point);
    if (!final || !anyOf(f.resultShot, final.kind)) return false;
    if (pov !== null && final.isPlayer1 !== pov) return false;
  }
  if (
    f.resultEnding.length > 0 &&
    !f.resultEnding.some((e) => matchesEnding(point, e, pov, ctx))
  ) {
    return false;
  }
  if (
    f.resultMissed.length > 0 &&
    !f.resultMissed.some((m) => matchesMissed(point, m, pov))
  ) {
    return false;
  }
  if (
    f.resultRallyLength.length > 0 &&
    !anyOf(f.resultRallyLength, rallyLengthBandOf(point.rallyLength))
  ) {
    return false;
  }

  /* Net */
  if (!matchesNet(point, f, ctx)) return false;

  /* Custom → Then */
  if (!matchesShotSequence(point, f, ctx)) return false;

  return true;
}

/**
 * The points that pass `filters`, in their original order. No active filter
 * returns `points` itself. `points` must be in match order (the service court
 * is a running count within each game).
 */
export function applyMatchFilters(
  points: MatchPoint[],
  filters: MatchFilters,
  ctx: MatchFilterContext,
): MatchPoint[] {
  if (activeFilterCount(filters) === 0) return points;
  const courts = courtSidesOf(points);
  const tiebreak = tiebreakPointsOf(points);
  return points.filter((point, i) =>
    matchesPoint(point, filters, ctx, courts[i], tiebreak[i]),
  );
}

/* ── Counting, equality, editing ────────────────────────────────────────── */

/** Selected options across every group — the Filter button's badge. A
 *  "Next shot" with nothing to follow is not counted: it narrows nothing. */
export function activeFilterCount(f: MatchFilters): number {
  let n = 0;
  for (const key of MATCH_FILTER_KEYS) {
    if (key === "thenWhen" && !thenWhenApplies(f)) continue;
    const v = f[key];
    if (Array.isArray(v)) n += v.length;
    else if (v !== null && v !== undefined) n += 1;
  }
  return n;
}

export function hasActiveMatchFilters(f: MatchFilters): boolean {
  return activeFilterCount(f) > 0;
}

function sameMembers(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  const seen = [...b];
  for (const value of a) {
    const at = seen.indexOf(value);
    if (at === -1) return false;
    seen.splice(at, 1);
  }
  return true;
}

/**
 * Whether two filters make the same cut. Groups are sets, not sequences, so
 * picking "Wide" then "T" equals picking them the other way round; and a
 * "Next shot" with nothing to follow makes no cut (`thenWhenApplies`).
 */
export function filtersEqual(a: MatchFilters, b: MatchFilters): boolean {
  return MATCH_FILTER_KEYS.every((key) => {
    if (key === "thenWhen") return thenWhenApplies(a) === thenWhenApplies(b);
    const x = a[key];
    const y = b[key];
    if (Array.isArray(x) && Array.isArray(y)) return sameMembers(x, y);
    return x === y;
  });
}

/**
 * `filters` with one option toggled: added to or removed from a list group;
 * set or cleared on a single-choice group.
 */
export function toggleMatchFilter<K extends MatchFilterKey>(
  filters: MatchFilters,
  key: K,
  value: MatchFilterValue<K>,
): MatchFilters {
  const current = filters[key] as unknown;
  if (isSingleKey(key)) {
    return { ...filters, [key]: current === value ? null : value };
  }
  const list = current as readonly MatchFilterValue<K>[];
  const next = list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
  return { ...filters, [key]: next };
}

/** EMPTY with exactly one option chosen. */
function onlyOption<K extends MatchFilterKey>(
  key: K,
  value: MatchFilterValue<K>,
): MatchFilters {
  return toggleMatchFilter(EMPTY_MATCH_FILTERS, key, value);
}

/* ── Option availability ────────────────────────────────────────────────── */

export type MatchFilterAvailability = {
  readonly [K in MatchFilterKey]: ReadonlySet<MatchFilterValue<K>>;
};

/**
 * For every group, the options that would match at least one point of the
 * WHOLE match on their own — never the current selection, so options do not
 * jump around while you pick. An option missing from its group's set is
 * hidden (a video match offers no Ad-40, a one-set match has one set); a
 * group whose set is empty can be hidden whole. `sets` holds the match's set
 * numbers, ascending.
 */
export function optionAvailability(
  points: MatchPoint[],
  ctx: MatchFilterContext,
): MatchFilterAvailability {
  const courts = courtSidesOf(points);
  const tiebreak = tiebreakPointsOf(points);
  const out = {} as Record<MatchFilterKey, Set<unknown>>;
  for (const key of MATCH_FILTER_KEYS) {
    const candidates: readonly unknown[] =
      key === "sets"
        ? [...new Set(points.map((p) => p.setNumber))].sort((a, b) => a - b)
        : MATCH_FILTER_OPTIONS[key].map((o) => o.value);
    const available = new Set<unknown>();
    // "Next shot" narrows nothing on its own: it is offered where a point
    // has a shot for another to follow.
    if (key === "thenWhen") {
      if (points.some((p) => p.shots?.some((s) => s.shotNumber > 1))) {
        available.add("next" satisfies ThenWhen);
      }
      out[key] = available;
      continue;
    }
    for (const value of candidates) {
      const only = onlyOption(key, value as MatchFilterValue<typeof key>);
      if (
        points.some((p, i) =>
          matchesPoint(p, only, ctx, courts[i], tiebreak[i]),
        )
      ) {
        available.add(value);
      }
    }
    out[key] = available;
  }
  return out as unknown as MatchFilterAvailability;
}

/* ── URL form ───────────────────────────────────────────────────────────── */

/*
 * Compact and URL-safe even through `URLSearchParams` (which escapes anything
 * but letters, digits and `*-._`): groups are joined by "_", and each group is
 * its short key followed by its option codes, all joined by ".":
 *
 *   s.1.2_st.p_sc.30-30.Ad-40_sv.o_cd.io_cr.4
 *
 * Deterministic — keys in `MATCH_FILTER_KEYS` order, options in catalog order
 * (numbers ascending) — so equal filters serialize to the same string. The
 * empty filter is "".
 */

type CodeTable<K extends MatchFilterKey> = readonly (readonly [
  MatchFilterValue<K>,
  string,
])[];

const PLAYER_CODES: CodeTable<"server"> = [
  ["you", "y"],
  ["opponent", "o"],
];
const SIDE_CODES: CodeTable<"court"> = [
  ["deuce", "d"],
  ["ad", "a"],
];
/** Custom › Stroke and Then › Stroke — the same tokens as Result › Shot's. */
const STROKE_CODES: CodeTable<"customStroke"> = [
  ["Forehand", "fh"],
  ["Backhand", "bh"],
  ["Volley", "vo"],
  ["Overhead", "oh"],
];
const DIRECTION_CODES: CodeTable<"customDirection"> = [
  ["Crosscourt", "cc"],
  ["Down the Line", "dl"],
  ["Middle", "m"],
  ["Inside Out", "io"],
  ["Inside In", "ii"],
];
const SPIN_CODES: CodeTable<"customSpin"> = [
  ["Topspin", "ts"],
  ["Slice", "sl"],
];
/** Contact bands. "i" is the fixed-bucket filter's own Inside token; its
 *  other two moved (`LEGACY_TOKENS`). */
const CONTACT_CODES: CodeTable<"returnContact"> = [
  ["inside", "i"],
  ["near", "nr"],
  ["far", "fr"],
];
const LANDED_CODES: CodeTable<"returnLanded"> = [
  ["deep", "d"],
  ["mid", "m"],
  ["short", "s"],
];
const RALLY_SHOT_CODES: CodeTable<"customRallyShot"> = RALLY_SHOT_NUMBERS.map(
  (n) => [n, String(n)],
);

const URL_CODEC: {
  readonly [K in MatchFilterKey]: {
    key: string;
    /** `"int"`: positive integers written as themselves. */
    codes: CodeTable<K> | "int";
  };
} = {
  sets: { key: "s", codes: "int" },
  scoreType: {
    key: "st",
    codes: [
      ["pressure", "p"],
      ["breakpoint", "bp"],
      ["setPoint", "sp"],
      ["matchPoint", "mp"],
      ["tiebreak", "tb"],
    ],
  },
  scorePoints: {
    key: "sc",
    codes: MATCH_FILTER_OPTIONS.scorePoints.map((o) => [o.value, o.value]),
  },
  server: { key: "sv", codes: PLAYER_CODES },
  court: { key: "ct", codes: SIDE_CODES },
  serveType: {
    key: "vt",
    codes: [
      ["first", "1"],
      ["second", "2"],
    ],
  },
  serveSpin: {
    key: "vs",
    codes: [
      ["Flat", "f"],
      ["Slice", "s"],
      ["Kick", "k"],
    ],
  },
  serveZone: {
    key: "vz",
    codes: [
      ["Wide", "w"],
      ["Body", "b"],
      ["T", "t"],
    ],
  },
  serveResult: {
    key: "vr",
    codes: [
      ["ace", "a"],
      ["service-winner", "sw"],
      ["return-error", "re"],
      ["in-play", "ip"],
      ["double-fault", "df"],
    ],
  },
  returnType: {
    key: "rt",
    codes: [
      ["Forehand", "fh"],
      ["Backhand", "bh"],
    ],
  },
  returnSpin: { key: "rs", codes: SPIN_CODES },
  returnZone: {
    key: "rz",
    codes: [
      ["Down the Line", "dl"],
      ["Middle", "m"],
      ["Crosscourt", "cc"],
    ],
  },
  returnContact: { key: "rc", codes: CONTACT_CODES },
  returnLanded: { key: "rl", codes: LANDED_CODES },
  returnResult: {
    key: "rr",
    codes: [
      ["winner", "w"],
      ["error", "e"],
      ["in-play", "ip"],
    ],
  },
  resultOutcome: {
    key: "xo",
    codes: [
      ["won", "w"],
      ["lost", "l"],
    ],
  },
  resultPlayer: { key: "xp", codes: PLAYER_CODES },
  resultShot: {
    key: "xs",
    codes: [
      ["Serve", "sv"],
      ["Return", "rt"],
      ["Forehand", "fh"],
      ["Backhand", "bh"],
      ["Volley", "vo"],
      ["Overhead", "oh"],
    ],
  },
  resultEnding: {
    key: "xe",
    codes: [
      ["winner", "wn"],
      ["error", "er"],
      ["unforced", "ue"],
      ["forced", "fe"],
    ],
  },
  resultMissed: {
    key: "xm",
    codes: [
      ["Long", "l"],
      ["Wide", "w"],
      ["Out", "o"],
      ["Net", "n"],
    ],
  },
  resultRallyLength: {
    key: "xr",
    codes: [
      ["short", "s"],
      ["medium", "m"],
      ["long", "l"],
    ],
  },
  netCameIn: { key: "np", codes: PLAYER_CODES },
  netHow: {
    key: "ne",
    codes: [
      ["approach", "a"],
      ["serve-volley", "sv"],
      ["drawn-in", "d"],
    ],
  },
  customPlayer: { key: "cp", codes: PLAYER_CODES },
  customSide: { key: "cs", codes: SIDE_CODES },
  customDirection: { key: "cd", codes: DIRECTION_CODES },
  customStroke: { key: "ck", codes: STROKE_CODES },
  customSpin: { key: "cq", codes: SPIN_CODES },
  customContact: { key: "cn", codes: CONTACT_CODES },
  customLanded: { key: "cl", codes: LANDED_CODES },
  customRallyShot: { key: "cr", codes: RALLY_SHOT_CODES },
  thenWhen: { key: "tw", codes: [["next", "n"]] },
  thenSpin: { key: "tq", codes: SPIN_CODES },
  thenPlayer: { key: "tp", codes: PLAYER_CODES },
  thenSide: { key: "ts", codes: SIDE_CODES },
  thenStroke: { key: "tk", codes: STROKE_CODES },
  thenDirection: { key: "td", codes: DIRECTION_CODES },
  thenContact: { key: "tn", codes: CONTACT_CODES },
  thenLanded: { key: "tl", codes: LANDED_CODES },
  thenRallyShot: { key: "tr", codes: RALLY_SHOT_CODES },
};

const MAX_INT_CODE = 99;

function valuesOf(f: MatchFilters, key: MatchFilterKey): readonly unknown[] {
  const v = f[key];
  if (Array.isArray(v)) return v;
  return v === null || v === undefined ? [] : [v];
}

export function serializeMatchFilters(f: MatchFilters): string {
  const groups: string[] = [];
  for (const key of MATCH_FILTER_KEYS) {
    const chosen = valuesOf(f, key);
    if (chosen.length === 0) continue;
    const { key: code, codes } = URL_CODEC[key];
    const tokens =
      codes === "int"
        ? [...new Set(chosen as number[])]
            .filter((n) => Number.isInteger(n) && n > 0 && n <= MAX_INT_CODE)
            .sort((a, b) => a - b)
            .map(String)
        : (codes as readonly (readonly [unknown, string])[])
            .filter(([value]) => chosen.includes(value))
            .map(([, token]) => token);
    if (tokens.length > 0) groups.push([code, ...tokens].join("."));
  }
  return groups.join("_");
}

/**
 * The match report's URL parameter for the applied filters (`?f=`), absent
 * when nothing is filtered. Here, not in `provider.tsx`, because the Server
 * Component pages read it and a constant exported from a `"use client"`
 * module reaches the server as a client reference rather than a string.
 */
export const MATCH_FILTERS_PARAM = "f";

/**
 * A query string with `?f=` set to `filters`, or removed when they are empty.
 * Every other parameter is carried through; `current` is never mutated.
 */
export function matchFiltersQuery(
  current: URLSearchParams | string,
  filters: MatchFilters,
): string {
  const next = new URLSearchParams(current.toString());
  const value = serializeMatchFilters(filters);
  if (value) next.set(MATCH_FILTERS_PARAM, value);
  else next.delete(MATCH_FILTERS_PARAM);
  return next.toString();
}

const KEY_BY_CODE = new Map<string, MatchFilterKey>(
  MATCH_FILTER_KEYS.map((key) => [URL_CODEC[key].key, key]),
);

/**
 * Tokens an older link may still carry, and the group they now belong to.
 * Winner/Error lived under Result › Outcome (`xo.wn`, `xo.er`) until Ending
 * became its own group; those tokens move there. Won/Lost (`xo.w`, `xo.l`)
 * are NOT remapped: they now read from your side, where an older link with
 * a Result player read from that player's — an accepted break, since the
 * filter model shipped days before this change. Read only —
 * `serializeMatchFilters` writes the current form.
 */
const LEGACY_TOKENS: Readonly<
  Record<string, Readonly<Record<string, [MatchFilterKey, unknown]>>>
> = {
  xo: { wn: ["resultEnding", "winner"], er: ["resultEnding", "error"] },
  // Return › Contact was three fixed buckets (on the baseline = 0–1 m
  // behind, deep = past 1 m) before it took the viewer's bands; each maps
  // to the band nearest its meaning. An accepted re-scope, like Won/Lost
  // above: with the default bands the edge moves from 1.0 m to 5 ft
  // (1.524 m), so an old link's 1.0–1.5 m returns move from "deep" to near.
  rc: { m: ["returnContact", "near"], n: ["returnContact", "far"] },
};

/**
 * The filters in a serialized string. Tolerant: unknown keys, unknown option
 * codes and malformed groups are dropped, a single-choice group keeps its
 * first valid option, and anything unparsable is EMPTY. Never throws.
 */
export function parseMatchFilters(input: unknown): MatchFilters {
  if (typeof input !== "string" || input.length === 0) {
    return EMPTY_MATCH_FILTERS;
  }
  const out: Record<string, unknown> = { ...EMPTY_MATCH_FILTERS };
  for (const group of input.split("_")) {
    const [code, ...tokens] = group.split(".");
    const key = KEY_BY_CODE.get(code ?? "");
    if (!key) continue;
    const { codes } = URL_CODEC[key];
    const values: unknown[] = [];
    for (const token of tokens) {
      let value: unknown = undefined;
      if (codes === "int") {
        if (/^[1-9][0-9]?$/.test(token)) value = Number(token);
      } else {
        value = (codes as readonly (readonly [unknown, string])[]).find(
          ([, t]) => t === token,
        )?.[0];
      }
      if (value === undefined) {
        const moved = LEGACY_TOKENS[code ?? ""]?.[token];
        if (moved) {
          const [toKey, toValue] = moved;
          const held = out[toKey] as readonly unknown[];
          if (!held.includes(toValue)) out[toKey] = [...held, toValue];
        }
        continue;
      }
      if (!values.includes(value)) values.push(value);
    }
    if (values.length === 0) continue;
    if (isSingleKey(key)) {
      out[key] = values[0];
      continue;
    }
    // Merge, never overwrite: a legacy token may already have moved a value
    // into this key from an earlier group (`xo.wn_xe.er` must keep both).
    const held = out[key] as readonly unknown[];
    out[key] = [...held, ...values.filter((v) => !held.includes(v))];
  }
  return out as unknown as MatchFilters;
}
