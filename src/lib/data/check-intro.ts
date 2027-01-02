/**
 * The report's first-check notice: one grey line for the owner of an AI-only
 * match who has never opened the Check room, saying how many points
 * Advantage was unsure of and that the stats stand either way. Its rule and
 * copy live here so the report and its spec read the same thing.
 */

export interface CheckIntroInput {
  /** The viewer may check this match (`meta.canClean`). */
  canCheck: boolean;
  /** The viewer filed this personal match (`ownsPersonalMatch`). */
  owner: boolean;
  /** The server's count (`matches.to_check`); null until it has counted. */
  toCheck: number | null | undefined;
  /** The Check room has been opened on this browser before. */
  seen: boolean;
}

/**
 * Only the owner, never an admin reading someone else's match ("your stats"
 * would be wrong), only with a real count above zero, and only until the
 * room has been opened once.
 */
export function showsCheckIntro({
  canCheck,
  owner,
  toCheck,
  seen,
}: CheckIntroInput): boolean {
  return (
    canCheck && owner && !seen && typeof toCheck === "number" && toCheck > 0
  );
}

/** The bold lead: "Advantage wasn't sure about 3 points." */
export function checkIntroLead(toCheck: number): string {
  return `Advantage wasn’t sure about ${toCheck} ${toCheck === 1 ? "point" : "points"}.`;
}

/** The lead where the report's column is too narrow for it: "3 points to check". */
export function checkIntroShort(toCheck: number): string {
  return `${toCheck} ${toCheck === 1 ? "point" : "points"} to check`;
}

export const CHECK_INTRO_REST = "Your stats are ready either way.";
export const CHECK_INTRO_ACTION = "Check match";
