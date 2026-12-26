import { matchDay } from "@/lib/data/match-day";
import { normalizedPersonName } from "@/lib/data/person-name";
import { formatShortDate } from "@/lib/ui/date-format";

/**
 * Which matches already on file an upload looks like — the rule behind the
 * upload wizard's "already uploaded this match" warning.
 *
 * Two matches are the same when they name the same two players, in either
 * seat, on the same match day. Names are compared as people are everywhere
 * else (`normalizedPersonName`: case and spacing ignored); the day is the
 * match's calendar day (`matchDay`), never a moment.
 *
 * The score and the file's name are deliberately not part of it. The score is
 * typed on the same step, so a typo would hide a real repeat; the file name
 * changes with every re-encode and is not kept once a match is saved. The
 * video's length is not a condition either: it only sharpens the sentence
 * (`sameLength`) when it agrees to the second.
 *
 * Pure, so `tests/duplicate-match.spec.ts` holds the rule without a database.
 */

/** The columns of `matches` the rule reads. */
export interface DuplicateCandidate {
  id: string;
  player1_name: string | null;
  player2_name: string | null;
  /** `matches.date` — a calendar day, read through `matchDay()`. */
  date: string | null;
  /** `matches.duration`, the kept video window in milliseconds; null or 0 without video. */
  duration: number | null;
}

export interface DuplicateQuery {
  playerName: string;
  opponentName: string;
  /** The day the form holds, in any shape `matchDay()` reads. */
  date: string;
  /** The picked video's kept window in milliseconds (`formData.duration`); 0 without one. */
  durationMs: number;
}

/** Both names as one order-free key, or null when either is blank. */
export function playerPairKey(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  const first = normalizedPersonName(a);
  const second = normalizedPersonName(b);
  if (!first || !second) return null;
  return [first, second].sort().join("|");
}

/** The candidates that are the same match as the query, in the order given. */
export function duplicateMatches<Row extends DuplicateCandidate>(
  rows: readonly Row[],
  query: DuplicateQuery,
): Row[] {
  const pair = playerPairKey(query.playerName, query.opponentName);
  const day = matchDay(query.date);
  if (!pair || !day) return [];
  return rows.filter(
    (row) =>
      playerPairKey(row.player1_name, row.player2_name) === pair &&
      matchDay(row.date) === day,
  );
}

/** Whether a candidate's video is the query's length, to the second. */
export function sameVideoLength(
  row: Pick<DuplicateCandidate, "duration">,
  query: Pick<DuplicateQuery, "durationMs">,
): boolean {
  return query.durationMs > 0 && row.duration === query.durationMs;
}

/**
 * Whether a match's upload still stands, from the statuses of its analysis
 * jobs. A match whose every attempt failed or was cancelled was never
 * analysed: sending it again is the recovery, not a repeat, so it is not
 * warned about. A match with no job at all is an import, and stands.
 */
export function uploadStands(jobStatuses: readonly string[]): boolean {
  return (
    jobStatuses.length === 0 ||
    jobStatuses.some((status) => status !== "failed" && status !== "cancelled")
  );
}

/**
 * When a match was uploaded, said beside "already uploaded this match":
 * "12 min ago", "5 h ago", "3 days ago", then the day ("on Dec 22").
 */
export function uploadedAgo(at: string, now: Date = new Date()): string {
  const then = new Date(at);
  const minutes = Math.max(
    0,
    Math.round((now.getTime() - then.getTime()) / 60_000),
  );
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "1 day ago" : `${days} days ago`;
  return `on ${formatShortDate(at)}`;
}
