"use server";

import { readLabelSessionRows } from "@/lib/data/labels-server";
import { analysisRows } from "@/lib/services/labels/compare";
import type { LabelPoint } from "@/lib/services/labels/session";
import { requireAdmin } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";

export type CleanCompareResult =
  | {
      ok: true;
      sessionId: string;
      /** The analysis as the analyst found it: where the cleaner starts. */
      analysis: LabelPoint[];
      /** The analyst's final rows: what the cleaner is scored against. */
      truth: LabelPoint[];
    }
  | { ok: false; error: string };

/**
 * Clean match, compare mode (prototype, admins only): the match's latest
 * complete analyst session, read whole. Reads only — nothing is written.
 */
export async function loadCleanCompare(
  matchId: string,
): Promise<CleanCompareResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Compare is for admins only." };
  const db = createAdminClient();
  const { data, error } = await db
    .from("label_sessions")
    .select("id")
    .eq("match_id", matchId)
    .eq("kind", "analyst")
    .eq("status", "complete")
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (error) return { ok: false, error: "Could not read the labels." };
  if (!data) {
    return {
      ok: false,
      error: "No analyst has finished labelling this match.",
    };
  }
  const read = await readLabelSessionRows(db, data.id);
  if (!read) return { ok: false, error: "Could not read the labels." };
  const truth = read.session.points;
  return {
    ok: true,
    sessionId: data.id,
    analysis: analysisRows(truth),
    truth,
  };
}
