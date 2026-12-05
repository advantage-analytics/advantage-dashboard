import { capitalize } from "@/lib/utils";

import type { NetEntry } from "./net-game";

import {
  bandOptionLabel,
  MATCH_FILTER_OPTIONS,
  thenWhenApplies,
  type FilterBandLabels,
  type MatchFilterKey,
  type MatchFilters,
  type PlayerSide,
  type RallyLengthBand,
  type ResultEnding,
  type ResultMissed,
  type ReturnResult,
  type ServeResult,
} from "./model";

/**
 * The applied filters in words — the pure half of the Video tab's filter
 * strip (`film/film-filter-strip.tsx`), kept free of React so a spec can hold
 * it.
 *
 * The design system bans accumulating filter chips (tables.md, Data Table
 * rule 6): a cut reads as ONE sentence in a strip. So each applied value is a
 * lower-case phrase ("second serve", "wide serve", "G. Revelli serving") and
 * the caller joins them with " · ". Only the players' names and the score
 * strings keep their capitals here; the caller capitalises the first letter
 * of each segment (sentence case per segment).
 *
 * Phrases come from the APPLIED filters alone, never from
 * `optionAvailability`: a value the match cannot produce (an `?f=` link
 * carrying Ad-40 onto a video match) is still in force — it is why the cut
 * reads zero points — so it is still named.
 *
 * Serve › Player and Return › Player are one `server` field (the returner is
 * the other player), so they read as ONE phrase, in the Serve reading:
 * "Rudy serving".
 */

export interface PhraseNames {
  you: string;
  opponent: string;
}

function playerName(value: unknown, names: PhraseNames): string {
  return (value as PlayerSide) === "you" ? names.you : names.opponent;
}

/**
 * The label of `value` in `key`: Contact and Landed in from the viewer's
 * bands when `labels` is given, else the catalog's; the value itself if it
 * has none.
 */
export function optionLabel(
  key: MatchFilterKey,
  value: unknown,
  labels?: FilterBandLabels,
): string {
  const banded = labels ? bandOptionLabel(key, value, labels) : null;
  if (banded !== null) return banded;
  const option = (
    MATCH_FILTER_OPTIONS[key] as readonly { value: unknown; label: string }[]
  ).find((o) => o.value === value);
  return option?.label ?? String(value);
}

/** "Forehand" → "forehand"; a single capital ("T") stays as it is. */
function lower(label: string): string {
  return label.length > 1 ? label.toLowerCase() : label;
}

/** "an overhead", "a forehand". */
function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

const SERVE_RESULT_PHRASE: Record<ServeResult, string> = {
  ace: "ace",
  "service-winner": "service winner",
  "return-error": "return error",
  "in-play": "serve returned",
  "double-fault": "double fault",
};
const RETURN_RESULT_PHRASE: Record<ReturnResult, string> = {
  winner: "return winner",
  error: "missed return",
  "in-play": "return in play",
};
const RESULT_ENDING_PHRASE: Record<ResultEnding, string> = {
  winner: "winners",
  error: "errors",
  unforced: "unforced errors",
  forced: "forced errors",
};
const RESULT_MISSED_PHRASE: Record<ResultMissed, string> = {
  Long: "missed long",
  Wide: "missed wide",
  Out: "missed out",
  Net: "missed in the net",
};
const NET_HOW_PHRASE: Record<NetEntry, string> = {
  approach: "approach to the net",
  "serve-volley": "serve and volley",
  "drawn-in": "drawn in to the net",
};
const RALLY_LENGTH_PHRASE: Record<RallyLengthBand, string> = {
  short: "short rally (1–4)",
  medium: "medium rally (5–8)",
  long: "long rally (9+)",
};

/** "Inside the baseline" → "inside the baseline"; "0–5 ft behind" as is. */
function contactWords(option: string): string {
  return option.charAt(0).toLowerCase() + option.slice(1);
}

/** "Deep · 0–13 ft" → "deep (0–13 ft)"; a bare "Deep" → "deep". */
function landedWords(option: string): string {
  const [name, range] = option.split(" · ");
  return range ? `${name.toLowerCase()} (${range})` : name.toLowerCase();
}

/**
 * How each group reads in the sentence. A bare option label is ambiguous
 * across groups ("slice" is a serve spin and a return spin; "deep" is
 * where a return landed, never where it was struck), so each group says which it is.
 */
const PHRASE: {
  readonly [K in MatchFilterKey]: (
    option: string,
    value: unknown,
    names: PhraseNames,
  ) => string;
} = {
  sets: (_, value) => `set ${String(value)}`,
  scoreType: (option) => lower(option),
  scorePoints: (option) => option,
  server: (_, value, names) => `${playerName(value, names)} serving`,
  court: (option) => `${lower(option)} court`,
  serveType: (option) => lower(option),
  serveSpin: (option) => `${lower(option)} serve`,
  serveZone: (option) => `${lower(option)} serve`,
  serveResult: (option, value) =>
    SERVE_RESULT_PHRASE[value as ServeResult] ?? lower(option),
  returnType: (option) => `${lower(option)} return`,
  returnSpin: (option) => `${lower(option)} return`,
  returnZone: (option) => `${lower(option)} return`,
  returnContact: (option) => `return struck ${contactWords(option)}`,
  returnLanded: (option) => `return landed ${landedWords(option)}`,
  returnResult: (option, value) =>
    RETURN_RESULT_PHRASE[value as ReturnResult] ?? lower(option),
  // Says who won rather than "points lost": Outcome reads from the viewer's
  // side, so the opponent's own figure lands on Lost, and "Points lost" under
  // "Total points won · Ellis" reads as the opposite of what was clicked.
  resultOutcome: (_, value, names) =>
    `points ${value === "won" ? names.you : names.opponent} won`,
  resultPlayer: (_, value, names) => `${playerName(value, names)}’s last shot`,
  resultShot: (option) => `ends on ${article(lower(option))}`,
  resultEnding: (_, value) => RESULT_ENDING_PHRASE[value as ResultEnding],
  resultMissed: (option, value) =>
    RESULT_MISSED_PHRASE[value as ResultMissed] ?? lower(option),
  resultRallyLength: (option, value) =>
    RALLY_LENGTH_PHRASE[value as RallyLengthBand] ?? lower(option),
  netCameIn: (_, value, names) => `${playerName(value, names)} at the net`,
  netHow: (option, value) => NET_HOW_PHRASE[value as NetEntry] ?? lower(option),
  customPlayer: (_, value, names) => `a shot by ${playerName(value, names)}`,
  customSide: (option) => `from the ${lower(option)} side`,
  customStroke: (option) => article(lower(option)),
  customSpin: (option) => `${lower(option)} shot`,
  customDirection: (option) => `${lower(option)} shot`,
  customContact: (option) => `a shot struck ${contactWords(option)}`,
  customLanded: (option) => `a shot landed ${landedWords(option)}`,
  customRallyShot: (_, value) => `rally shot ${String(value)}`,
  // Then reads as Custom's phrase after "then", each value on its own — the
  // Visualizations strip draws one token per value, so each must say so.
  thenPlayer: (_, value, names) => `then a shot by ${playerName(value, names)}`,
  thenSide: (option) => `then from the ${lower(option)} side`,
  thenStroke: (option) => `then ${article(lower(option))}`,
  thenSpin: (option) => `then ${lower(option)} shot`,
  thenDirection: (option) => `then ${lower(option)} shot`,
  thenContact: (option) => `then a shot struck ${contactWords(option)}`,
  thenLanded: (option) => `then a shot landed ${landedWords(option)}`,
  thenRallyShot: (_, value) => `then rally shot ${String(value)}`,
  thenWhen: () => "next shot only",
};

/** One applied value's phrase — `appliedPhrases`' wording for a single
 * option, for a host that draws one token per value (the Visualizations
 * applied strip). */
export function phraseFor(
  key: MatchFilterKey,
  option: string,
  value: unknown,
  names: PhraseNames,
): string {
  return PHRASE[key](option, value, names);
}

/** Catalog position of `value` in `key` (sets: the number itself); unknowns last. */
function orderOf(key: MatchFilterKey, value: unknown): number {
  if (key === "sets") return value as number;
  const at = (
    MATCH_FILTER_OPTIONS[key] as readonly { value: unknown }[]
  ).findIndex((o) => o.value === value);
  return at === -1 ? Number.MAX_SAFE_INTEGER : at;
}

/** The values applied in `key`, in catalog order (sets ascending). A "Next
 *  shot" with nothing to follow is not applied (`thenWhenApplies`). */
export function appliedValues(filters: MatchFilters, key: MatchFilterKey) {
  if (key === "thenWhen" && !thenWhenApplies(filters)) return [];
  const raw = filters[key] as unknown;
  if (Array.isArray(raw)) {
    return [...(raw as unknown[])].sort(
      (a, b) => orderOf(key, a) - orderOf(key, b),
    );
  }
  return raw === null || raw === undefined ? [] : [raw];
}

/**
 * The order the sentence reads in: the rally's own order — who served and
 * how, the return, then the score it was played at, how it ended, the
 * custom shot and the Then shot after it — so it reads "G. Revelli serving · second serve · break
 * point" (the approved mock), not the panel's Score-first order. Every key of
 * `MATCH_FILTER_KEYS`, exactly once.
 */
export const SENTENCE_KEYS: readonly MatchFilterKey[] = [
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
  "sets",
  "scoreType",
  "scorePoints",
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
  "thenPlayer",
  "thenSide",
  "thenStroke",
  "thenSpin",
  "thenDirection",
  "thenContact",
  "thenLanded",
  "thenRallyShot",
  "thenWhen",
];

/**
 * One phrase per applied value, in `SENTENCE_KEYS` order, values in catalog
 * order — so the sentence does not reshuffle when the same cut is picked in
 * a different order.
 */
export function appliedPhrases(
  filters: MatchFilters,
  names: PhraseNames,
  labels?: FilterBandLabels,
): string[] {
  const out: string[] = [];
  for (const key of SENTENCE_KEYS) {
    for (const value of appliedValues(filters, key)) {
      out.push(phraseFor(key, optionLabel(key, value, labels), value, names));
    }
  }
  return out;
}

/** "second serve" → "Second serve" — applied to each segment of the strip. */
export const capitalizeFirst = capitalize;
