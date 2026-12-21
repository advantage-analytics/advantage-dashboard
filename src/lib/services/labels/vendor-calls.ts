import { RESULTS_BUCKET } from "@/lib/services/splitstep/config";
import type { AdminClient } from "@/lib/supabase/admin";
import type {
  VendorCall,
  VendorCalls,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";

/** The vendor's call on a stroke: net before out, as it reads its own file. */
export function vendorCall(landedIn: unknown, net: unknown): VendorCall | null {
  if (net === true) return "net";
  return landedIn === true ? "in" : landedIn === false ? "out" : null;
}

/** Two clocks agree on a stroke within half a frame at 30 fps. */
const SAME_STROKE_S = 0.017;

/**
 * What the vendor called each ball of a match before the derivation read the
 * points, by the match's own shot ids. Off the job's stored results file,
 * matched by contact time. Reads only, and empty where there is no file: the
 * checks that need it stay quiet.
 *
 * Unguarded: the caller has already decided who is asking
 * (`loadVendorCalls`, the save, the count kept on the match).
 */
export async function readVendorCalls(
  db: AdminClient,
  matchId: string,
): Promise<VendorCalls> {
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
