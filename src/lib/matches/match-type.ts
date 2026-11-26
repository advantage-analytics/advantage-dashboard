/**
 * The Match type choices, the one test for "is this a practice session", and
 * the one test for "does this match count as ours".
 *
 * Dependency-free on purpose: client components and offline specs load it, so
 * it must never import `next/headers` or Supabase.
 *
 * `matches.match_type` is overloaded. Besides the type picked in Edit match,
 * live writers still store the discipline in it (`Singles` / `Doubles` from
 * the schedule writes, the upload wizard's preset seed and `/api/upload`), so
 * `isPracticeMatch` recognises Practice alone and nothing else.
 */

export const MATCH_TYPE_OPTIONS = [
  { value: "Tournament", label: "Tournament" },
  { value: "Dual Match", label: "Dual Match" },
  { value: "Practice", label: "Practice" },
] as const;

/** True only for a stored `match_type` of Practice (any case, any padding). */
export function isPracticeMatch(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "practice";
}

/**
 * The smallest row the row-level tests read. `scouting` is optional so a row
 * read before the column existed, or by a select that left it out, reads as
 * not scouting rather than failing to type-check.
 */
export interface MatchKindRow {
  match_type: string | null | undefined;
  scouting?: boolean | null;
}

/**
 * True only when `matches.scouting` is true: film of two players who are both
 * somebody else's. Anything else (false, null, absent) is not scouting.
 *
 * Reads the flag alone, so `match_type` is optional here: the seat resolvers
 * (`viewer-side.ts`, `program-side.ts`, `match-crests.ts`) put the same
 * question to rows that carry none.
 */
export function isScoutingMatch(row: Partial<MatchKindRow>): boolean {
  return row.scouting === true;
}

/**
 * Whether a match counts toward a player's or a program's own record: every
 * win–loss count, head-to-head, season statistic and "matches played". A
 * practice session does not, and neither does a scouting match, which has no
 * "our" seat at all. A row that is both is left out once, not twice.
 */
export function countsTowardRecord(row: MatchKindRow): boolean {
  return !isPracticeMatch(row.match_type) && !isScoutingMatch(row);
}
