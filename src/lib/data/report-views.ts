import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Which of these matches' reports the signed-in person has opened, from
 * `match_report_views` (row security returns their own rows alone).
 *
 * Null when it could not be read, which is not "none opened": the caller then
 * falls back to what this browser remembers (`useUnseenReportIds`) instead of
 * marking every match unread.
 */
export async function loadOpenedReportIds(
  supabase: SupabaseClient,
  matchIds: readonly string[],
): Promise<string[] | null> {
  if (matchIds.length === 0) return [];
  const { data, error } = await supabase
    .from("match_report_views")
    .select("match_id")
    .in("match_id", matchIds);
  if (error) {
    console.warn("[report-views] could not read opened reports", {
      code: error.code,
      error: error.message,
    });
    return null;
  }
  return (data ?? []).map((row) => row.match_id as string);
}

/**
 * Save that the signed-in person opened this report. Never throws: the
 * browser's own memory has already cleared the dot here, and the next open
 * saves it again.
 */
export async function saveReportOpened(
  supabase: SupabaseClient,
  matchId: string,
): Promise<void> {
  const { error } = await supabase
    .from("match_report_views")
    .upsert(
      { match_id: matchId },
      { onConflict: "user_id,match_id", ignoreDuplicates: true },
    );
  if (error) {
    console.warn("[report-views] could not save an opened report", {
      code: error.code,
      error: error.message,
    });
  }
}
