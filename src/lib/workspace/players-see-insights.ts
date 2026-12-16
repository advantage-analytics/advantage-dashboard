import type { ProgramRole } from "@/lib/workspace/types";

/** What a player (or a non-member) hears when they try to move the switch. */
export const PLAYERS_SEE_INSIGHTS_STAFF_ONLY =
  "Only team staff can change what players see.";

/**
 * May this role change `programs.players_see_insights`?
 *
 * The rule `set_program_players_see_insights` enforces in SQL
 * (`is_program_staff`: owner, coach or staff), asked again by the server action
 * before it calls the RPC, because the setting decides what players are shown:
 * a player must never reach the write, whatever the function would go on to
 * say. Null is "may", a sentence is the refusal.
 *
 * Pure and dependency-free so `tests/team-policies-insights.spec.ts` can call
 * it directly.
 */
export function playersSeeInsightsRefusal(
  role: ProgramRole | null | undefined,
): string | null {
  return role === "owner" || role === "coach" || role === "staff"
    ? null
    : PLAYERS_SEE_INSIGHTS_STAFF_ONLY;
}

/** The three facts that decide whether a reader is shown a match's insights. */
export interface InsightsViewerFacts {
  /** `matches.program_id`: the team the match belongs to. Null for a personal match. */
  matchProgramId: string | null | undefined;
  /**
   * The reader's role ON THAT PROGRAM (`program_members`), never the role of
   * whichever workspace happens to be active: a coach of one team may be a
   * player on another. Null for a reader who is not a member of it.
   */
  role: ProgramRole | null | undefined;
  /** That program's `players_see_insights`. Anything but `false` is the default, on. */
  playersSeeInsights: boolean | null | undefined;
}

/**
 * Are Statistics and Visualizations kept from this reader on this match?
 *
 * The one decision behind the match report's reduced view (design Decisions
 * 5 and 6): the rail offers Video alone, and the loader leaves the statistics
 * out of what it hands the browser (`loadMatchDetailForViewer`). True only
 * for a player of the match's own team while that team's switch is off.
 * Staff always see them, a personal match has no team to say otherwise, and
 * a reader who is not a member of the team is not one of its players.
 *
 * Pure and dependency-free, like the refusal above. The per-match override
 * (`match_player_settings`) joins here when it lands: add its facts to
 * `InsightsViewerFacts` rather than deciding anywhere else.
 */
export function insightsHiddenForViewer({
  matchProgramId,
  role,
  playersSeeInsights,
}: InsightsViewerFacts): boolean {
  if (!matchProgramId) return false;
  if (role !== "player") return false;
  return playersSeeInsights === false;
}
