import type { SupabaseClient } from "@supabase/supabase-js";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import { reconcileWithinBudget } from "@/lib/data/reconcile-budget-server";
import {
  matchJobsNeedReconcile,
  reconcileBeforePageRead,
} from "@/lib/services/splitstep/reconcile";

/**
 * Analysis state for the matches a page shows, caught up with the vendor
 * first, without paying for the catch-up when there is nothing to catch up.
 *
 * The catch-up is three steps in a row in front of the read: ask the vendor
 * about stuck jobs, refresh queued ones, retire stalled uploads. Each starts
 * with a database request that almost always finds nothing, since nearly
 * every match a page lists finished its analysis long ago. A list paid four
 * round trips, one behind the other, to learn that.
 *
 * So the stored state is read at once, beside two questions that each cost
 * one request: is any job of these matches still waiting on the vendor, and
 * has the viewer an upload still open. Both no (the usual answer) and the
 * stored state is the answer. Either yes and the page does exactly what it
 * did before: catch up, then read again.
 *
 * A question that cannot be asked counts as yes, so a failed check costs the
 * old path and never a stale status.
 *
 * Server-only by dependency (the reconciler), like its callers.
 */
export async function loadCurrentMatchAnalysis(
  supabase: SupabaseClient,
  matchIds: string[],
  pageTag: string,
  options: {
    /**
     * Retire the viewer's stalled uploads too (`loadMatchAnalysis`'s `reap`).
     * For the surfaces that draw a progress bar; off by default because it is
     * a write.
     */
    reap?: boolean;
    /** Wait at most this long for the vendor (`reconcileWithinBudget`). */
    budgetMs?: number;
    /**
     * Whether the viewer may see these matches at all, when the ids did not
     * come from their own row-security read (a match page's URL). The
     * catch-up runs on the service role, so it must never start for a match
     * the viewer cannot read. Asked only when there is a catch-up to run.
     * Omit for ids that did come from the viewer's own read.
     */
    readable?: () => PromiseLike<boolean>;
  } = {},
): ReturnType<typeof loadMatchAnalysis> {
  if (matchIds.length === 0) return new Map();

  const [waiting, uploadOpen, stored] = await Promise.all([
    jobsWaitingOnVendor(matchIds),
    options.reap ? viewerHasOpenUpload(supabase) : false,
    loadMatchAnalysis(supabase, matchIds),
  ]);
  const catchUp =
    waiting && (options.readable ? await options.readable() : true);
  if (!catchUp && !uploadOpen) return stored;

  if (catchUp) {
    if (options.budgetMs === undefined) {
      await reconcileBeforePageRead(matchIds, pageTag);
    } else {
      await reconcileWithinBudget(matchIds, pageTag, options.budgetMs);
    }
  }
  return loadMatchAnalysis(supabase, matchIds, { reap: uploadOpen });
}

/** True when unsure: see `loadCurrentMatchAnalysis`. */
async function jobsWaitingOnVendor(matchIds: string[]): Promise<boolean> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    return await matchJobsNeedReconcile(createAdminClient(), matchIds);
  } catch {
    return true;
  }
}

/**
 * Whether `reap_stalled_uploads()` could have anything to retire: it ends the
 * caller's own `pending` and `uploading` jobs, under their row security, so
 * the same client asks whether one exists. True when unsure.
 */
async function viewerHasOpenUpload(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase
    .from("processing_jobs")
    .select("id")
    .in("status", ["pending", "uploading"])
    .limit(1);
  return error ? true : (data ?? []).length > 0;
}
