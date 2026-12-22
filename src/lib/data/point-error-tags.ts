import type { SupabaseClient } from "@supabase/supabase-js";

import type { ErrorKind, PointErrorTag } from "./point-error-tags-logic";

/**
 * A match's forced/unforced tags, read and written with the BROWSER client,
 * as point notes are (`point-notes.ts`). The database is the boundary
 * (`20261222140000_point_error_tags.sql`): the table has a SELECT policy and
 * no write grant, and `set_point_error_tag()` decides who may tag. A refusal
 * comes back as `{ ok: false }` for the caller to roll its state back.
 *
 * Read-only reports never call this: the film tab checks `readOnly` first.
 */

export type TagResult<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Every tag on the match's points, with a name for each person who set one
 * (`point_error_tag_authors`: `public.users` shows a user only their own
 * row). A failed names read leaves the tags standing, unnamed.
 */
export async function loadMatchErrorTags(
  supabase: SupabaseClient,
  matchId: string,
  pointIds: string[],
): Promise<
  TagResult<{ tags: PointErrorTag[]; names: Map<string, string | null> }>
> {
  if (pointIds.length === 0) {
    return { ok: true, data: { tags: [], names: new Map() } };
  }
  const [tagsRes, namesRes] = await Promise.all([
    supabase
      .from("point_error_tags")
      .select("point_id, kind, tagged_by, tagged_at")
      .in("point_id", pointIds),
    supabase.rpc("point_error_tag_authors", { p_match_id: matchId }).then(
      (res) => res,
      () => ({ data: null, error: { message: "names read failed" } }),
    ),
  ]);
  if (tagsRes.error) return { ok: false, error: tagsRes.error.message };

  const tags = (
    (tagsRes.data ?? []) as {
      point_id: string;
      kind: string;
      tagged_by: string | null;
      tagged_at: string;
    }[]
  )
    .filter((row) => row.kind === "forced" || row.kind === "unforced")
    .map((row) => ({
      pointId: row.point_id,
      kind: row.kind as ErrorKind,
      taggedBy: row.tagged_by,
      taggedAt: row.tagged_at,
    }));
  const names = new Map<string, string | null>();
  if (!namesRes.error && Array.isArray(namesRes.data)) {
    for (const row of namesRes.data as {
      user_id: string;
      display_name: string | null;
    }[]) {
      names.set(row.user_id, row.display_name);
    }
  }
  return { ok: true, data: { tags, names } };
}

/** Sets or replaces the point's tag; `null` removes it (Advantage's call). */
export async function setPointErrorTag(
  supabase: SupabaseClient,
  pointId: string,
  kind: ErrorKind | null,
): Promise<TagResult<null>> {
  const { error } = await supabase.rpc("set_point_error_tag", {
    p_point_id: pointId,
    p_kind: kind,
  });
  return error ? { ok: false, error: error.message } : { ok: true, data: null };
}
