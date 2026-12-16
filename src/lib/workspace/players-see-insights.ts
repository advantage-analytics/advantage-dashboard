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
