import type { SupabaseClient } from "@supabase/supabase-js";

import { getInitials } from "@/lib/data/match-utils";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";

import type { NoteDelivery } from "./note-outbox";
import { normalizeNoteBody } from "./point-notes-logic";

/**
 * The Video tab's point notes, read and written with the BROWSER
 * client — the same path point bookmarks take (`film-tab.tsx`
 * `handleToggleSaved`). RLS is the boundary
 * (`20261104021629_point_notes_and_tags.sql`): these functions never send an
 * author or creator id, so the `auth.uid()` defaults apply, and a refusal
 * comes back as `{ ok: false }` for the caller to roll its optimistic state
 * back.
 *
 * Tags left the point card (playlists design, Decision 13) and their client
 * reads and writes went with it; `point_tags` and `point_tag_links` and
 * their policies stay in the database.
 *
 * Read-only reports (the share page, the sample match) never call any of
 * this: the film tab checks `readOnly` first.
 */

export interface PointNote {
  id: string;
  pointId: string;
  authorId: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
  /** Set while a note written here is on its way (`note-outbox.ts`). */
  delivery?: NoteDelivery;
  /** A note written here keeps this key once the database names it. */
  clientKey?: string;
}

export interface NoteAuthor {
  name: string | null;
  initials: string;
  avatarUrl: string | null;
}

/**
 * A note author's role on the match (`point_note_author_roles`): their
 * `program_members` role in the match's program, `owner` for the creator of
 * a personal match, null when neither.
 */
export type NoteAuthorRole = "owner" | "coach" | "staff" | "player";

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const NOTE_COLUMNS = "id, point_id, author_id, body, created_at, edited_at";

function toNote(row: {
  id: string;
  point_id: string;
  author_id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
}): PointNote {
  return {
    id: row.id,
    pointId: row.point_id,
    authorId: row.author_id,
    body: row.body,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

/** A person as the name functions answer them. */
export interface PersonRow {
  user_id: string;
  display_name: string | null;
  avatar_path: string | null;
}

export function toAuthor(supabase: SupabaseClient, row: PersonRow): NoteAuthor {
  return {
    name: row.display_name,
    initials: row.display_name ? getInitials(row.display_name) : "?",
    avatarUrl: row.avatar_path
      ? supabase.storage.from(USER_AVATARS_BUCKET).getPublicUrl(row.avatar_path)
          .data.publicUrl
      : null,
  };
}

/**
 * Fetches people's photos ahead of their notes, so a chat opens with its
 * pictures in place instead of filling in one by one.
 */
export function warmPhotos(people: Iterable<NoteAuthor>): void {
  for (const { avatarUrl } of people)
    if (avatarUrl) new Image().src = avatarUrl;
}

const AUTHOR_ROLES = new Set<string>(["owner", "coach", "staff", "player"]);

/**
 * Every note on the match's points, oldest first, plus a name and avatar for
 * each author and each author's role on the match. Names come from
 * `point_note_authors` (SECURITY DEFINER): `public.users` only lets a user
 * read their own row. Roles come from `point_note_author_roles`, asked in the
 * same breath; a failed roles read is `roles: null` — never a guess — and
 * leaves the notes themselves standing.
 */
export async function loadMatchNotes(
  supabase: SupabaseClient,
  matchId: string,
  pointIds: string[],
): Promise<
  Result<{
    notes: PointNote[];
    authors: Map<string, NoteAuthor>;
    roles: Map<string, NoteAuthorRole | null> | null;
  }>
> {
  if (pointIds.length === 0)
    return {
      ok: true,
      data: { notes: [], authors: new Map(), roles: new Map() },
    };

  const [notesRes, authorsRes, rolesRes] = await Promise.all([
    supabase
      .from("point_notes")
      .select(NOTE_COLUMNS)
      .in("point_id", pointIds)
      .order("created_at", { ascending: true }),
    supabase.rpc("point_note_authors", { p_match_id: matchId }),
    supabase.rpc("point_note_author_roles", { p_match_id: matchId }).then(
      (res) => res,
      () => ({ data: null, error: { message: "roles read failed" } }),
    ),
  ]);
  if (notesRes.error) return { ok: false, error: notesRes.error.message };

  let roles: Map<string, NoteAuthorRole | null> | null = null;
  if (!rolesRes.error && Array.isArray(rolesRes.data)) {
    roles = new Map();
    for (const row of rolesRes.data as {
      user_id: string;
      role: string | null;
    }[]) {
      roles.set(
        row.user_id,
        row.role && AUTHOR_ROLES.has(row.role)
          ? (row.role as NoteAuthorRole)
          : null,
      );
    }
  }

  const authors = new Map(
    ((authorsRes.data ?? []) as PersonRow[]).map((row) => [
      row.user_id,
      toAuthor(supabase, row),
    ]),
  );
  return {
    ok: true,
    data: { notes: (notesRes.data ?? []).map(toNote), authors, roles },
  };
}

export async function addNote(
  supabase: SupabaseClient,
  pointId: string,
  raw: string,
): Promise<Result<PointNote>> {
  const body = normalizeNoteBody(raw);
  if (!body) return { ok: false, error: "invalid" };
  const { data, error } = await supabase
    .from("point_notes")
    .insert({ point_id: pointId, body })
    .select(NOTE_COLUMNS)
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "failed" };
  return { ok: true, data: toNote(data) };
}

export async function editNote(
  supabase: SupabaseClient,
  noteId: string,
  raw: string,
): Promise<Result<PointNote>> {
  const body = normalizeNoteBody(raw);
  if (!body) return { ok: false, error: "invalid" };
  const { data, error } = await supabase
    .from("point_notes")
    .update({ body })
    .eq("id", noteId)
    .select(NOTE_COLUMNS)
    .maybeSingle();
  // Zero rows back means RLS refused it (not the author).
  if (error || !data)
    return { ok: false, error: error?.message ?? "forbidden" };
  return { ok: true, data: toNote(data) };
}

export async function deleteNote(
  supabase: SupabaseClient,
  noteId: string,
): Promise<Result<null>> {
  const { data, error } = await supabase
    .from("point_notes")
    .delete()
    .eq("id", noteId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "forbidden" };
  return { ok: true, data: null };
}
