"use server";

import { readLabelSessionRows } from "@/lib/data/labels-server";
import { analysisRows } from "@/lib/services/labels/compare";
import type { LabelPoint } from "@/lib/services/labels/session";
import { requireAdmin } from "@/lib/services/programs/admin-guard";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { RESULTS_BUCKET } from "@/lib/services/splitstep/config";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  VendorCall,
  VendorCalls,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";

export type CleanCompareResult =
  | {
      ok: true;
      sessionId: string;
      /** The analysis as the analyst found it: where the cleaner starts. */
      analysis: LabelPoint[];
      /** The analyst's final rows: what the cleaner is scored against. */
      truth: LabelPoint[];
      /** The vendor's own call on each ball, by shot id. */
      calls: VendorCalls;
    }
  | { ok: false; error: string };

/** The vendor's call on a stroke: net before out, as it reads its own file. */
function vendorCall(landedIn: unknown, net: unknown): VendorCall | null {
  if (net === true) return "net";
  return landedIn === true ? "in" : landedIn === false ? "out" : null;
}

/** Two clocks agree on a stroke within half a frame at 30 fps. */
const SAME_STROKE_S = 0.017;

/**
 * Check match (`requireMatchChecker`): what the vendor called each ball of a
 * match before the derivation read the points, by the match's own shot ids.
 * Off the job's stored results file, matched by contact time. Reads only, and
 * empty where there is no file: the checks that need it stay quiet.
 */
export async function loadVendorCalls(matchId: string): Promise<VendorCalls> {
  if (typeof matchId !== "string") return {};
  if (!(await requireMatchChecker(matchId))) return {};
  const db = createAdminClient();
  const { data: job } = await db
    .from("processing_jobs")
    .select("results_object_key, start_time_seconds")
    .eq("match_id", matchId)
    .eq("status", "completed")
    .not("results_object_key", "is", null)
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      results_object_key: string;
      start_time_seconds: number | string | null;
    }>();
  if (!job) return {};
  const file = await db.storage
    .from(RESULTS_BUCKET)
    .download(job.results_object_key);
  if (file.error || !file.data) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(await file.data.text());
  } catch {
    return {};
  }
  if (!Array.isArray(raw)) return {};
  const start = Number(job.start_time_seconds ?? 0) || 0;
  const strokes = raw
    .flatMap((s: { time?: unknown; in?: unknown; net_hit?: unknown }) => {
      const call = vendorCall(s.in, s.net_hit);
      return typeof s.time === "number" && call
        ? [{ at: s.time + start, call }]
        : [];
    })
    .sort((a, b) => a.at - b.at);
  const calls: Record<string, VendorCall> = {};
  for (let from = 0; ; from += 1000) {
    const { data: shots, error } = await db
      .from("shots")
      .select("id, video_time")
      .eq("match_id", matchId)
      .not("video_time", "is", null)
      .order("id")
      .range(from, from + 999)
      .returns<{ id: string; video_time: number }[]>();
    if (error) return {};
    for (const shot of shots) {
      const near = strokes[nearest(strokes, shot.video_time)];
      if (near && Math.abs(near.at - shot.video_time) <= SAME_STROKE_S) {
        calls[shot.id] = near.call;
      }
    }
    if (shots.length < 1000) break;
  }
  return calls;
}

/** The index in `strokes`, sorted by time, closest to `at`. */
function nearest(strokes: readonly { at: number }[], at: number): number {
  let low = 0;
  let high = strokes.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (strokes[mid].at < at) low = mid + 1;
    else high = mid;
  }
  return low > 0 && at - strokes[low - 1].at < strokes[low].at - at
    ? low - 1
    : low;
}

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
  const calls: Record<string, VendorCall> = {};
  for (let from = 0; ; from += 1000) {
    const { data: cut, error: cutError } = await db
      .from("label_shots")
      .select(
        "id, rally:vendor->pred_rally_id, landedIn:vendor->in, net:vendor->net_hit",
      )
      .eq("session_id", data.id)
      .order("id")
      .range(from, from + 999)
      .returns<
        { id: string; rally: unknown; landedIn: unknown; net: unknown }[]
      >();
    if (cutError) return { ok: false, error: "Could not read the labels." };
    for (const s of cut) {
      const rally = Number(s.rally ?? NaN);
      if (Number.isInteger(rally)) rallyOf.set(s.id, rally);
      const call = vendorCall(s.landedIn, s.net);
      if (call) calls[s.id] = call;
    }
    if (cut.length < 1000) break;
  }
  return {
    ok: true,
    sessionId: data.id,
    analysis: analysisRows(truth, rallyOf),
    truth,
    calls,
  };
}
