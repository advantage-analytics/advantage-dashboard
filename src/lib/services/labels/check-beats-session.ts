/**
 * One minute of checking a match, recorded (`match_check_beats`, service role
 * only): what `label_work_beats` is to the labelling console, so the time a
 * player's own check takes can be set beside an analyst's. The film room posts
 * it at most once a minute while someone is at it (`useWorkBeat`).
 *
 * Gated as every check is (`requireMatchChecker`). The minute is the server's,
 * never the caller's, and one row is kept per match, person and minute, so a
 * second tab adds nothing. Never throws: a beat that fails is a minute not
 * counted, and checking goes on.
 */

import { isUuid } from "@/lib/admin/validation";
import type { MatchChecker } from "@/lib/services/labels/clean-guard";
import type { AdminClient } from "@/lib/supabase/admin";
import { beatMinute } from "./work-beats";

const LOG = "[clean:beat]";
const NOT_COUNTED = "Could not record the minute.";

export type MatchCheckBeatResult = { ok: true } | { error: string };

export interface CheckBeatDependencies {
  requireMatchChecker: (matchId: string) => Promise<MatchChecker | null>;
  createAdminClient: () => AdminClient;
  now: () => number;
}

export const CHECK_BEAT_CONFLICT = "match_id,user_id,minute";

export async function recordMatchCheckBeat(
  matchId: unknown,
  deps: CheckBeatDependencies,
): Promise<MatchCheckBeatResult> {
  try {
    if (typeof matchId !== "string" || !isUuid(matchId)) {
      return { error: "No such match." };
    }
    const checker = await deps.requireMatchChecker(matchId);
    if (!checker) return { error: "Not allowed." };
    const { error } = await deps
      .createAdminClient()
      .from("match_check_beats")
      .upsert(
        {
          match_id: matchId,
          user_id: checker.id,
          minute: beatMinute(deps.now()),
        },
        { onConflict: CHECK_BEAT_CONFLICT, ignoreDuplicates: true },
      );
    if (error) {
      console.error(`${LOG} not saved`, { matchId, message: error.message });
      return { error: NOT_COUNTED };
    }
    return { ok: true };
  } catch (err) {
    console.error(`${LOG} threw`, {
      message: err instanceof Error ? err.message : String(err),
    });
    return { error: NOT_COUNTED };
  }
}
