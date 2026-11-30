/**
 * How `/dashboard/matches/new` reads its own URL. Pure, and its own file for
 * the same reason `report-view.ts` is: a page module cannot be imported by a
 * test without dragging the whole client wizard in behind it.
 */

/** Everything `/dashboard/matches/new` reads out of the URL. */
export interface NewMatchSearchParams {
  draft?: string;
  source?: string;
  player?: string;
  match?: string;
  /**
   * `scouting` answers the For field with Scouting (`SCOUTING_UPLOAD_HREF`).
   * Read by the creation wizard alone, and only for a viewer who is offered
   * Scouting; any other value reads as absent.
   */
  subject?: string;
  /**
   * Where the wizard goes back to when it is done: `ask` for a visit Ask
   * handed off (`wizardReturnTarget()`). Anything else reads as absent.
   */
  return?: string;
}

/** The pages that hand a visit to the wizard and want it back. */
export type WizardReturnTarget = "ask";

/**
 * The hand-off Ask makes (docs/ask-improvement-roadmap.md, 6.2): the wizard
 * runs as it does today, and its exits — Cancel, the draft's "Save and
 * leave", the success screen's quiet link — lead back to Ask instead of the
 * matches list. The success link names the match it sent (`askReturnHref`),
 * so Ask can say the match is on its way.
 */
export const WIZARD_FROM_ASK_HREF = "/dashboard/matches/new?return=ask";

/** `?return=` as the page reads it: `ask`, or nothing. Never trusted further than that. */
export function wizardReturnTarget(
  params: Pick<NewMatchSearchParams, "return">,
): WizardReturnTarget | null {
  return params.return === "ask" ? "ask" : null;
}

/** Where a visit Ask handed off goes back to, naming the match it sent when there is one. */
export function askReturnHref(matchId: string | null): string {
  return matchId
    ? `/dashboard/ask?sent=${encodeURIComponent(matchId)}`
    : "/dashboard/ask";
}

/**
 * The wizard, opened to record scouting film: what "Upload scouting film" on
 * a scouted player's profile and the Opponents empty state link to.
 * `subject=scouting` is the For field's answer, and the page seeds it
 * (`linkScoutingSubject()`) for a team's owner, coaches and staff — the
 * viewers the For menu offers Scouting to. Anyone else gets the wizard at
 * its own default, as if the parameter were not there. A `?match=` video add
 * is decided first and does not read it.
 */
export const SCOUTING_UPLOAD_HREF = "/dashboard/matches/new?subject=scouting";
