/**
 * Whether the report's points list ends in the check bar (`CleanPageBar`):
 * for whoever may check the match, on one with points that Advantage has not
 * verified. The list and its skeleton both ask here, so the skeleton never
 * promises a bar that does not come, or leaves out one that does.
 */
export function hasCheckBar({
  canClean,
  verified,
  points,
}: {
  canClean: boolean;
  verified: boolean;
  /** How many points the match has. */
  points: number;
}): boolean {
  return canClean && !verified && points > 0;
}
