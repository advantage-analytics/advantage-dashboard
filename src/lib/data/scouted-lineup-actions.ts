"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import {
  saveScoutedLineup,
  type SetScoutedLineupResult,
} from "@/lib/data/scouted-lineup";

/**
 * The opponent profile's "Edit lineup" save.
 *
 * Runs as the signed-in user on the cookie client: `set_scouted_lineup()` is
 * the authority on who may write, so a player who reaches this action by
 * hand is refused by the database, not by a check here that could drift from
 * it. Never the service role.
 */
export async function setScoutedLineup(input: {
  playerId: string;
  spot: number | null;
}): Promise<SetScoutedLineupResult> {
  const supabase = await createClient();
  const result = await saveScoutedLineup(supabase, input);
  // The page's address is not always this id (`opponentProfileId`), so the
  // route is named, not one path under it.
  if (result.ok) revalidatePath("/dashboard/opponents/[playerId]", "page");
  return result;
}
