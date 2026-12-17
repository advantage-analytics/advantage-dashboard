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
  // Which rally the vendor cut each stroke from: how a point the analyst
  // combined away gets its own back. Read in pages, past PostgREST's 1,000.
  const rallyOf = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data: cut, error: cutError } = await db
      .from("label_shots")
      .select("id, rally:vendor->pred_rally_id")
      .eq("session_id", data.id)
      .order("id")
      .range(from, from + 999)
      .returns<{ id: string; rally: unknown }[]>();
    if (cutError) return { ok: false, error: "Could not read the labels." };
    for (const s of cut) {
      const rally = Number(s.rally ?? NaN);
      if (Number.isInteger(rally)) rallyOf.set(s.id, rally);
    }
    if (cut.length < 1000) break;
  }
  return {
    ok: true,
    sessionId: data.id,
    analysis: analysisRows(truth, rallyOf),
    truth,
  };
}
