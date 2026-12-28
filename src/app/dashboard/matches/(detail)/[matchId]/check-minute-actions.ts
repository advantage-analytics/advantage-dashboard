"use server";

import { recordMatchCheckBeat } from "@/lib/services/labels/check-beats-session";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { createAdminClient } from "@/lib/supabase/admin";

/** Check match: one minute of checking, counted (`match_check_beats`). */
export async function recordCheckMinute(matchId: string) {
  return recordMatchCheckBeat(matchId, {
    requireMatchChecker,
    createAdminClient,
    now: Date.now,
  });
}
