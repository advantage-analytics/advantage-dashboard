import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The points of a verified match this reader has flagged for Advantage and
 * that Advantage has not answered yet, so the point's flag stays filled when
 * they come back (`PointReportProvider`).
 *
 * `program_requests` carries no policies, so the read is the service role's.
 * Call it only once the reader's own client has read the match, with the
 * signed-in address: it returns that person's own open reports on that one
 * match, and only the point ids. A failed read fills no flag.
 */
export async function getFlaggedPoints(
  matchId: string,
  email: string,
): Promise<string[]> {
  const { data, error } = await createAdminClient()
    .from("program_requests")
    .select("point_id")
    .eq("kind", "match_issue")
    .eq("match_id", matchId)
    .eq("email", email.trim().toLowerCase())
    .eq("status", "open")
    .not("point_id", "is", null)
    .returns<{ point_id: string }[]>();
  if (error) {
    console.error("[flagged-points] could not read open reports", {
      error: error.message,
    });
    return [];
  }
  return data.map((row) => row.point_id);
}
