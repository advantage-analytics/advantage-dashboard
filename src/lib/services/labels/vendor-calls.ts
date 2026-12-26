import { fetchAllPages } from "@/lib/data/paged-query";
import { RESULTS_BUCKET } from "@/lib/services/splitstep/config";
import { ballFit } from "@/lib/services/splitstep/derivation/parse";
import type { AdminClient } from "@/lib/supabase/admin";
import type {
  VendorBalls,
  VendorCall,
  VendorCalls,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";

/** The vendor's call on a stroke: net before out, as it reads its own file. */
export function vendorCall(landedIn: unknown, net: unknown): VendorCall | null {
  if (net === true) return "net";
  return landedIn === true ? "in" : landedIn === false ? "out" : null;
}

/**
 * No ball was found off a stroke, as the labelling console reads it
 * (`ballUntracked`). A serve keeps its call: it is never the extra one.
 */
function untracked(stroke: Record<string, unknown>): boolean {
  return stroke.stroke_type !== "serve" && !!ballFit(stroke).ballUntracked;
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
  return (await readVendorBalls(db, matchId)).calls;
}

/** `readVendorCalls`, with each ball's height over the net beside its call. */
export async function readVendorBalls(
  db: AdminClient,
  matchId: string,
): Promise<VendorBalls> {
  const none: VendorBalls = { calls: {}, netHeights: {} };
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
  if (!job) return none;
  const file = await db.storage
    .from(RESULTS_BUCKET)
    .download(job.results_object_key);
  if (file.error || !file.data) return none;
  let raw: unknown;
  try {
    raw = JSON.parse(await file.data.text());
  } catch {
    return none;
  }
  if (!Array.isArray(raw)) return none;
  const start = Number(job.start_time_seconds ?? 0) || 0;
  const strokes = raw
    .flatMap((s: Record<string, unknown>) => {
      const said = vendorCall(s.in, s.net_hit);
      const call = said && untracked(s) ? (`untracked_${said}` as const) : said;
      // The vendor's new name first, as `parse.ts` reads it.
      const height = s.ball_height_at_net_m ?? s.height_at_net_m;
      return typeof s.time === "number" && call
        ? [
            {
              at: s.time + start,
              call,
              height: typeof height === "number" ? height : null,
            },
          ]
        : [];
    })
    .sort((a, b) => a.at - b.at);
  const shots = await fetchAllPages((from, to) =>
    db
      .from("shots")
      .select("id, video_time")
      .eq("match_id", matchId)
      .not("video_time", "is", null)
      .order("id")
      .range(from, to)
      .returns<{ id: string; video_time: number }[]>(),
  );
  if (!shots) return none;
  const calls: Record<string, VendorCalls[string]> = {};
  const netHeights: Record<string, number> = {};
  for (const shot of shots) {
    const near = strokes[nearest(strokes, shot.video_time)];
    if (near && Math.abs(near.at - shot.video_time) <= SAME_STROKE_S) {
      calls[shot.id] = near.call;
      if (near.height !== null) netHeights[shot.id] = near.height;
    }
  }
  return { calls, netHeights };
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
