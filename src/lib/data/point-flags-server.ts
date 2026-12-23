import { readAllPages } from "@/lib/data/admin-range-read";
import type { AdminClient } from "@/lib/supabase/admin";

/**
 * Matches per request. A match holds at most a couple of hundred flagged
 * points, so five nearly always fit in one page of `readAllPages`.
 */
const MATCHES_PER_READ = 5;

/** Reads in flight at once; a longer list gets bigger groups, not more reads. */
const MAX_READS = 12;

/**
 * The flag codes of every flagged point, one entry a point, by match. Points
 * with no flags are left out by the query, and a match with none has no entry.
 *
 * The matches are read in small groups side by side, because the pages of one
 * long read have to wait for each other. Throws if any read fails: a partial
 * answer would be a wrong count.
 */
export async function readPointFlags(
  db: AdminClient,
  matchIds: readonly string[],
): Promise<Map<string, string[][]>> {
  const ids = [...new Set(matchIds)];
  const size = Math.max(MATCHES_PER_READ, Math.ceil(ids.length / MAX_READS));
  const groups: string[][] = [];
  for (let at = 0; at < ids.length; at += size)
    groups.push(ids.slice(at, at + size));

  const pages = await Promise.all(
    groups.map((group) =>
      readAllPages<{ match_id: string; flags: unknown }>(
        db
          .from("points")
          .select("match_id, flags")
          .in("match_id", group)
          .neq("flags", "[]")
          .order("id"),
        "Could not read the matches' flags",
      ),
    ),
  );

  const byMatch = new Map<string, string[][]>();
  for (const row of pages.flat()) {
    if (!Array.isArray(row.flags) || row.flags.length === 0) continue;
    const list = byMatch.get(row.match_id) ?? [];
    list.push(row.flags.filter((f): f is string => typeof f === "string"));
    byMatch.set(row.match_id, list);
  }
  return byMatch;
}
