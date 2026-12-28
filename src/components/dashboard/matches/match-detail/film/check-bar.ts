import { advButton } from "@/lib/ui/adv-button";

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

/** Where checking a match stands, which decides what its button says. */
export interface CheckStanding {
  /** Nothing is left to check. */
  allChecked: boolean;
  /** Some of the match has been checked, saved or not. */
  started: boolean;
}

/** What the button that opens checking says, in the room and on the page. */
export function checkLabel({
  allChecked,
  started,
  pointOpen,
}: CheckStanding & {
  /** A point is open, so all checked the button edits that point. */
  pointOpen: boolean;
}): string {
  if (allChecked) return pointOpen ? "Edit point" : "Edit points";
  return started ? "Keep checking" : "Check match";
}

/** The page's button: the accent until nothing asks to be done. */
export function checkButtonClass({
  allChecked,
}: Pick<CheckStanding, "allChecked">): string {
  return advButton(allChecked ? "outline" : "primary", "sm");
}

/** Some of the match was checked in a save, the owner's scoring included. */
export function hasSavedChecks(
  scoringCorrected: boolean | undefined,
  points: readonly {
    cleaned?: boolean;
    cleanEdited?: boolean;
    gameSettled?: boolean;
  }[],
): boolean {
  return (
    scoringCorrected === true ||
    points.some(
      (point) => point.cleaned || point.cleanEdited || point.gameSettled,
    )
  );
}
