import type { SupabaseClient } from "@supabase/supabase-js";

import { UUID_RE } from "@/lib/admin/validation";

/**
 * A scouted player's lineup spot: the dialog's options and the one write.
 *
 * Pure rules plus a write that takes its client, so
 * `tests/scouted-lineup.spec.ts` drives both without a session. The Server
 * Action (`scouted-lineup-actions.ts`) hands in the signed-in user's cookie
 * client and nothing else: `set_scouted_lineup()` decides who may write
 * (owner, coach or staff of the team that scouted the player), so there is
 * no service role on this path and there must never be.
 */

/** The singles spots the dialog offers. */
export const SCOUTED_LINEUP_SPOTS = [1, 2, 3, 4, 5, 6] as const;

/** The select's value for "no spot": stored as NULL. */
export const NOT_IN_LINEUP = "none";

export interface ScoutedLineupOption {
  value: string;
  label: string;
}

/** How a spot reads, on the rail and in the menu. */
export function scoutedLineupLabel(spot: number): string {
  return `#${spot} singles`;
}

/** The select's value for a stored spot. */
export function scoutedLineupValue(spot: number | null): string {
  return spot === null ? NOT_IN_LINEUP : String(spot);
}

/**
 * #1–#6 singles, then "Not in lineup". A stored spot outside the six (set
 * some other way) is kept as its own first row, so opening the dialog and
 * pressing Save cannot silently change it — the rule `lineupSpotOptions`
 * follows on the roster.
 */
export function scoutedLineupOptions(
  current: number | null,
): ScoutedLineupOption[] {
  const listed = SCOUTED_LINEUP_SPOTS.map((spot) => ({
    value: String(spot),
    label: scoutedLineupLabel(spot),
  }));
  const stored =
    current !== null && !listed.some((o) => o.value === String(current))
      ? [{ value: String(current), label: scoutedLineupLabel(current) }]
      : [];
  return [
    ...stored,
    ...listed,
    { value: NOT_IN_LINEUP, label: "Not in lineup" },
  ];
}

/** The spot a select value saves as: a whole number from 1, or null. */
export function scoutedLineupSpot(value: string): number | null {
  if (value === NOT_IN_LINEUP) return null;
  const spot = Number(value);
  return Number.isInteger(spot) && spot >= 1 ? spot : null;
}

export type SetScoutedLineupResult =
  { ok: true } | { ok: false; error: string };

/** What the dialog shows when the database refused: one line, either way. */
export const SCOUTED_LINEUP_REFUSED = "You can't change this player's lineup.";
export const SCOUTED_LINEUP_FAILED =
  "Couldn't save the lineup. Check your connection and try again.";

/**
 * Sets the spot through `set_scouted_lineup()` as whoever `supabase` is
 * signed in as. A refusal (`42501`: not staff of the scouting team, or no
 * such player — the function does not say which) and any other failure each
 * come back as one sentence; nothing here throws for them.
 */
export async function saveScoutedLineup(
  supabase: SupabaseClient,
  input: { playerId: string; spot: number | null },
): Promise<SetScoutedLineupResult> {
  const { playerId, spot } = input;
  if (
    !UUID_RE.test(playerId) ||
    (spot !== null && (!Number.isInteger(spot) || spot < 1))
  ) {
    return { ok: false, error: SCOUTED_LINEUP_FAILED };
  }
  const { error } = await supabase.rpc("set_scouted_lineup", {
    p_player_id: playerId,
    p_spot: spot,
  });
  if (!error) return { ok: true };
  return {
    ok: false,
    error:
      error.code === "42501" ? SCOUTED_LINEUP_REFUSED : SCOUTED_LINEUP_FAILED,
  };
}
