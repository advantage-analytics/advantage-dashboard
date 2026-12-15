import { formatScoreText, scoreSetsFrom } from "@/lib/ui/score-format";

/**
 * Extract initials from a player name
 * Handles both single names and "Name & Partner" formats
 */
export function getInitials(name: string): string {
  // Handle "Player & Partner" format
  if (name.includes("&")) {
    const parts = name.split("&").map((p) => p.trim());
    return parts
      .map((p) => p.charAt(0).toUpperCase())
      .join("")
      .slice(0, 2);
  }

  // Handle regular names
  const words = name.trim().split(/\s+/);
  if (words.length === 1) {
    return words[0].charAt(0).toUpperCase();
  }

  // Return first and last initials
  return (
    words[0].charAt(0).toUpperCase() +
    words[words.length - 1].charAt(0).toUpperCase()
  );
}

/**
 * Abbreviate a player name to fit within maxLen characters.
 * Shortens middle names first, then the first name.
 */
export function shortName(name: string, maxLen = 14): string {
  if (name.length <= maxLen) return name;

  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name;

  const last = parts[parts.length - 1];

  // Abbreviate middle names first
  if (parts.length > 2) {
    const midInitials = parts.slice(1, -1).map((m) => `${m[0]}.`);
    const result = [parts[0], ...midInitials, last].join(" ");
    if (result.length <= maxLen) return result;
  }

  // Then abbreviate first name too
  const midInitials = parts.slice(1, -1).map((m) => `${m[0]}.`);
  return [`${parts[0][0]}.`, ...midInitials, last].join(" ");
}

/** Generational suffixes that are never the surname ("Marcus Reid Jr."). */
const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

/** A name's words, with trailing suffixes and the comma before them removed. */
function nameWords(name: string): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  while (
    words.length > 1 &&
    NAME_SUFFIXES.has(
      words[words.length - 1].toLowerCase().replace(/[.,]/g, ""),
    )
  ) {
    words.pop();
  }
  if (words.length > 0) {
    words[words.length - 1] = words[words.length - 1].replace(/,$/, "");
  }
  return words;
}

/** Words that open a surname rather than end a given name: "van", "de la". */
const SURNAME_PARTICLES = new Set([
  "van",
  "von",
  "de",
  "del",
  "della",
  "der",
  "den",
  "di",
  "da",
  "das",
  "dos",
  "du",
  "la",
  "le",
  "ten",
  "ter",
  "st.",
  "bin",
  "ibn",
  "al",
  "el",
]);

/** Doubles sides are stored as "Name & Partner" (see `getInitials`). */
const PARTNER_SEPARATOR = /\s+[&/]\s+/;

/**
 * "Reid" out of "Marcus Reid", "van Loben Sels" out of "Emon van Loben
 * Sels". The settled match report's cards (design 04
 * F1) label players by surname only, where `shortName()` still returns a full
 * "Marcus Reid" at 11 characters. A generational suffix is skipped ("Marcus
 * Reid Jr." → "Reid"), a doubles side keeps both partners ("Marcus Reid &
 * Tom Okafor" → "Reid & Okafor"), and a single-word name comes back as-is.
 */
export function surname(name: string): string {
  if (PARTNER_SEPARATOR.test(name)) {
    return name.split(PARTNER_SEPARATOR).map(surname).join(" & ");
  }
  const words = nameWords(name);
  if (words.length === 0) return name.trim();
  // A surname that opens with a particle keeps it, and everything after it:
  // "Emon van Loben Sels" is "van Loben Sels", "Ana de la Cruz" is
  // "de la Cruz", not "Sels" or "Cruz". Never the first word: that is the
  // given name, whatever it spells.
  const particle = words.findIndex(
    (word, index) =>
      index > 0 &&
      index < words.length - 1 &&
      SURNAME_PARTICLES.has(word.toLowerCase()),
  );
  return particle > 0
    ? words.slice(particle).join(" ")
    : words[words.length - 1];
}

/**
 * The two labels a card prints for one match, `[you, opp]` in the order given.
 * Surnames, unless both players share one — then each gains a first initial
 * ("M. Reid" / "D. Reid"), and if that still matches, the full names come
 * back. Two identical labels would make every readout unattributable.
 */
export function surnameLabels(you: string, opp: string): [string, string] {
  const youSurname = surname(you);
  const oppSurname = surname(opp);
  if (youSurname.toLowerCase() !== oppSurname.toLowerCase()) {
    return [youSurname, oppSurname];
  }

  const initialled = (name: string, last: string): string => {
    const words = nameWords(name);
    return words.length > 1 && !PARTNER_SEPARATOR.test(name)
      ? `${words[0][0]}. ${last}`
      : name.trim();
  };
  const youInitialled = initialled(you, youSurname);
  const oppInitialled = initialled(opp, oppSurname);
  if (youInitialled.toLowerCase() !== oppInitialled.toLowerCase()) {
    return [youInitialled, oppInitialled];
  }
  return [you.trim(), opp.trim()];
}

/**
 * `surnameLabels()` for any number of players, in the order given: a team's
 * comparison table names five teammates where a card names two. Each is its
 * surname, unless another in the list shares it, case ignored — then every
 * one of that surname gains a first initial ("A. Kim" / "J. Kim"), and any
 * still alike come back as full names. No two labels read the same unless
 * the names themselves do.
 */
export function surnameList(names: readonly string[]): string[] {
  const clash = (labels: readonly string[], index: number) =>
    labels.some(
      (other, at) =>
        at !== index && other.toLowerCase() === labels[index].toLowerCase(),
    );
  const surnames = names.map(surname);
  const initialled = surnames.map((last, index) => {
    if (!clash(surnames, index)) return last;
    const words = nameWords(names[index]);
    return words.length > 1 && !PARTNER_SEPARATOR.test(names[index])
      ? `${words[0][0]}. ${last}`
      : names[index].trim();
  });
  return initialled.map((label, index) =>
    clash(initialled, index) ? names[index].trim() : label,
  );
}

/**
 * Format raw hand/backhand values into the display strings used in the
 * scoreboard and upload preview. Unknown values are dropped, not echoed —
 * protects the UI from schema drift.
 */
export function formatPlayerStyle(
  hand: string | undefined,
  backhand: string | undefined,
): string[] {
  const parts: string[] = [];

  const h = hand?.trim().toLowerCase();
  if (h === "right" || h === "right-handed" || h === "right handed") {
    parts.push("RIGHT HANDED");
  } else if (h === "left" || h === "left-handed" || h === "left handed") {
    parts.push("LEFT HANDED");
  }

  const b = backhand?.trim().toLowerCase();
  if (
    b === "one-handed" ||
    b === "one handed" ||
    b === "1-handed" ||
    b === "1 handed"
  ) {
    parts.push("1-HANDED BACKHAND");
  } else if (
    b === "two-handed" ||
    b === "two handed" ||
    b === "2-handed" ||
    b === "2 handed"
  ) {
    parts.push("2-HANDED BACKHAND");
  }

  return parts;
}

/**
 * Map a match's raw `result` / `matchContext` string into the uppercase eyebrow
 * label shown in the scoreboard rail ("FINAL", "UNFINISHED", etc.).
 */
export function formatScoreboardStatus(
  matchContext: string | undefined,
): string {
  if (!matchContext) return "FINAL";
  const c = matchContext.toLowerCase();
  if (c.includes("unfinished")) return "UNFINISHED";
  if (c.includes("retired")) return "RETIRED";
  if (c.includes("withdrew") || c.includes("withdrawn")) return "WITHDREW";
  if (c.includes("default")) return "DEFAULTED";
  return "FINAL";
}

/**
 * Shape of a match's `score` JSONB column. Per-set games for each player, with
 * optional tiebreak detail.
 */
export interface MatchScore {
  player1: number[];
  player2: number[];
  player1_tiebreaks?: (number | null)[];
  player2_tiebreaks?: (number | null)[];
  /**
   * Who took a match the games do not decide — a retirement or a default,
   * where the side that stopped can be ahead on sets. SwingVision imports
   * write it too. When present it IS the answer; sets are the fallback.
   */
  winner?: "player1" | "player2";
}

/**
 * The caption over the score — `matches.result` — with its fallback.
 *
 * `||`, not `??`: video uploads and the wizard's default have stored an empty
 * caption, and `??` let it through as a blank line over the score.
 */
export function matchContextCaption(result: string | null): string {
  return result?.trim() || "Final Score";
}

/**
 * A per-set score from the user's perspective, as plain text — "6-4, 3-6, 7-5".
 * Returns "" when the score is missing or malformed.
 *
 * The spelling is not this function's to decide: it is `formatScoreText`'s, in
 * `@/lib/ui/score-format`, which is the one place the product's score notation
 * lives. All this adds is the shape the loaders actually hold — a raw
 * `matches.score` row plus "is the user player 1" — so that the
 * perspective-flip is spelled `swap: !isUserPlayer1` once here rather than at
 * every call site.
 *
 * Tiebreaks are deliberately absent. A superscript cannot survive a plain
 * string, and `formatScoreText` drops it rather than inventing a second
 * notation; render `<ScoreLine>` wherever markup is allowed.
 *
 * Until round 44 this returned a LEGACY space-joined form ("6-4 3-6 7-5") that
 * two of its three callers patched back with `.replaceAll(" ", ", ")`, while
 * the third rendered the old spacing on screen. Both the downgrade and the
 * patches are gone — do not add either back.
 */
export function buildScoreString(
  score: MatchScore | null,
  isUserPlayer1: boolean,
): string {
  if (!score?.player1?.length || !score?.player2?.length) return "";
  return formatScoreText(scoreSetsFrom(score, { swap: !isUserPlayer1 }));
}

/**
 * Sets taken by each side, from the game counts — or null where the score
 * cannot say.
 *
 * Extracted from `matchOutcome` below, which now reads it, so that a surface
 * needing the tally itself (Team Home's "sets won" tile) does not add a third
 * spelling of "who took this set". Counting games rather than reading a column
 * is not a shortcut: `matches.result` holds a CONTEXT string ("Final Score"),
 * never an outcome.
 *
 * A set neither side took — level games, which the schema permits on an
 * unfinished set — is counted for nobody, so the two halves need not add up to
 * the number of sets played.
 */
export function setTally(
  score: MatchScore | null,
): { player1: number; player2: number } | null {
  if (!score?.player1?.length || !score?.player2?.length) return null;
  let p1Sets = 0;
  let p2Sets = 0;
  score.player1.forEach((s, i) => {
    if (s > (score.player2[i] ?? 0)) p1Sets++;
    else if ((score.player2[i] ?? 0) > s) p2Sets++;
  });
  return { player1: p1Sets, player2: p2Sets };
}

/**
 * The side that took the match — THE rule, which every "who won" reader
 * shares: the stored `winner` when a retirement or a default decided it (the
 * side that stopped can lead on sets), otherwise the set count. Null where
 * the score cannot say: no score, or level sets.
 */
export function scoreWinner(
  score: MatchScore | null | undefined,
): "player1" | "player2" | null {
  if (score?.winner === "player1" || score?.winner === "player2") {
    return score.winner;
  }
  const sets = setTally(score ?? null);
  if (!sets || sets.player1 === sets.player2) return null;
  return sets.player1 > sets.player2 ? "player1" : "player2";
}

/**
 * Who took the match, from the viewer's seat — `scoreWinner` turned into a
 * yes/no, or null where the score cannot say.
 *
 * Null and false are different answers and some callers need them apart. A
 * scoreboard has already decided to show a result, so "no score" and "lost"
 * both render as a loss and `didUserWin` below is the right shape for it. A
 * strip of form ticks has not decided anything, and collapsing the two would
 * draw a red tick for a match nobody scored.
 */
export function matchOutcome(
  score: MatchScore | null,
  isUserPlayer1: boolean,
): boolean | null {
  const winner = scoreWinner(score);
  return winner === null ? null : (winner === "player1") === isUserPlayer1;
}

/**
 * Determine whether the user won, by counting sets taken on each side.
 * Returns false for missing/malformed scores or ties.
 */
export function didUserWin(
  score: MatchScore | null,
  isUserPlayer1: boolean,
): boolean {
  return matchOutcome(score, isUserPlayer1) === true;
}

/**
 * A signed change, as the product draws it: an arrow, a magnitude and a colour.
 *
 * Colour is not decoration here. A bare "↓ 5" beside a percentage is a fact
 * whose direction a reader has to parse from a glyph; green and red say it
 * before they read anything. Green/red is reserved for outcome elsewhere in
 * this app, and a trend IS an outcome — the rate got better or it got worse.
 *
 * Zero is neither, and gets the neutral ink rather than a colour it has not
 * earned.
 */
export function formatDelta(delta: number): { label: string; color: string } {
  const rounded = Math.round(delta);
  if (rounded > 0) return { label: `↑ ${rounded}`, color: "var(--viz-good)" };
  if (rounded < 0) {
    return { label: `↓ ${Math.abs(rounded)}`, color: "var(--viz-bad)" };
  }
  return { label: "→ 0", color: "var(--ink-500)" };
}

/**
 * The calendar day an instant falls on in `timeZone`, as YYYY-MM-DD.
 *
 * Shared by every caller that has to answer "what day is it" — or "is this
 * today" — in a zone that is not necessarily the server's own. Reading a
 * `Date`'s local getters (`getFullYear()`/`getMonth()`/`getDate()`) answers
 * that in the SERVER's zone, which on Vercel is UTC regardless of whose
 * "today" is actually being asked about. `team-home-server.ts` (`localDay`)
 * and `team-roster-server.ts` (`isToday`) both compute through here rather
 * than each keeping its own copy — two definitions of "today" is how a
 * claimed-profile pill ends up showing on one page and not the other for the
 * same person on the same afternoon.
 */
export function zonedDayString(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((piece) => piece.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * "2026-08-08T…" → "Aug 8", for a real MOMENT — a join, an invite, an upload —
 * read in UTC.
 *
 * Pinned to UTC because client components call this during render: the
 * server renders in UTC and the browser in its own zone, so an evening-Pacific
 * instant was "Oct 9" on the server and "Oct 8" in the browser — React error
 * #418 on /admin/requests. Server loaders already ran in UTC on Vercel, so
 * their output does not change. Same rule as `formatCompletedAt` in
 * labels-table.tsx.
 *
 * Not for a match's date: `matches.date` stores a calendar day, and reading it
 * as a moment prints the day before, west of Greenwich. That is
 * `formatMatchDayShort()` in `match-day.ts`.
 */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
