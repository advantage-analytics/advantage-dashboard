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

/**
 * The two views a team can keep from its players: the report's Statistics
 * and Visualizations. Video is never kept from them (design Decision 3).
 */
export type PlayerInsightView = "statistics" | "visualizations";

export const PLAYER_INSIGHT_VIEWS: readonly PlayerInsightView[] = [
  "statistics",
  "visualizations",
];

/**
 * One match's own say over the two views (`match_player_settings`'
 * `players_see_statistics` / `players_see_visualizations`): null follows the
 * team (`programs.players_see_insights`), true or false overrides it for this
 * match. A match with no row is null for both.
 */
export type MatchPlayerOverrides = Record<PlayerInsightView, boolean | null>;

export const FOLLOW_THE_TEAM: MatchPlayerOverrides = {
  statistics: null,
  visualizations: null,
};

/**
 * What one view is for one reader of one match:
 *
 * - `open`: the rail draws its row and the reader may open it.
 * - `locked`: the rail draws the row with a lock and it does not open. Only
 *   a player sees this, for a view hidden on this match alone (board 7).
 * - `absent`: no row at all. A player whose TEAM keeps the view from them
 *   (board 7b), with no match override showing it.
 *
 * Anything but `open` means the view's data stays on the server.
 */
export type PlayerViewAccess = "open" | "locked" | "absent";

export type InsightAccess = Record<PlayerInsightView, PlayerViewAccess>;

export const ALL_OPEN: InsightAccess = {
  statistics: "open",
  visualizations: "open",
};

/** `programs.players_see_insights` → whether the team shows the views. Anything but `false` is the default, on. */
export function teamShows(playersSeeInsights: boolean | null | undefined) {
  return playersSeeInsights !== false;
}

/**
 * Do players see this view on this match? The match's override when it has
 * one, else the team's setting.
 */
export function playersSee(
  team: boolean,
  override: boolean | null | undefined,
): boolean {
  return override ?? team;
}

/**
 * The one decision for a PLAYER, for one view. The four combinations of team
 * and match:
 *
 * | team  | match | player gets |
 * |-------|-------|-------------|
 * | shows | null  | open        |
 * | shows | shows | open        |
 * | shows | hides | locked      |
 * | hides | null  | absent      |
 * | hides | hides | absent      |
 * | hides | shows | open        |
 *
 * A view the team hides is simply not there: the player has nothing to miss
 * on this match that they do not miss on every other. One hidden on this
 * match alone is drawn locked, so its absence is explained (board 7).
 */
export function playerViewAccess(
  team: boolean,
  override: boolean | null | undefined,
): PlayerViewAccess {
  if (playersSee(team, override)) return "open";
  return team ? "locked" : "absent";
}

/** The facts that decide what a reader is shown of a match's insights. */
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
  /** This match's overrides. Absent or null for either view: follow the team. */
  overrides?: Partial<MatchPlayerOverrides> | null;
}

/**
 * What this reader gets of a match's Statistics and Visualizations.
 *
 * The one decision behind the match report's rail and the loader's
 * withholding (design Decisions 5 and 6, plan steps 21 and 25): for a player
 * of the match's own team each view follows `playerViewAccess`. Staff always
 * get both, a personal match has no team to say otherwise, and a reader who
 * is not a member of the team is not one of its players.
 *
 * Pure and dependency-free, like the refusal above, so the specs call it
 * directly.
 */
export function insightAccessForViewer({
  matchProgramId,
  role,
  playersSeeInsights,
  overrides,
}: InsightsViewerFacts): InsightAccess {
  if (!matchProgramId || role !== "player") return ALL_OPEN;
  const team = teamShows(playersSeeInsights);
  return {
    statistics: playerViewAccess(team, overrides?.statistics),
    visualizations: playerViewAccess(team, overrides?.visualizations),
  };
}

/**
 * The override to store when staff set a view to `shown` on one match: null
 * ("follow the team") when that is what the team does anyway, so a match
 * only carries an override while it actually differs, and a later change of
 * the team setting reaches it.
 */
export function overrideFor(team: boolean, shown: boolean): boolean | null {
  return shown === team ? null : shown;
}
