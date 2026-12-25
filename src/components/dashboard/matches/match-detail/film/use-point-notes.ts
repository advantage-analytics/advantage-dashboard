"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  addNote,
  deleteNote,
  loadMatchNotes,
  type NoteAuthor,
  type NoteAuthorRole,
  type PointNote,
  warmPhotos,
} from "@/lib/data/point-notes";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { noteLoaded } from "@/lib/data/note-outbox";
import {
  isLocalNote,
  localNoteId,
  useNoteOutbox,
} from "@/components/dashboard/matches/use-note-outbox";

/**
 * The film tab's point notes for one match: loaded once when the Video
 * view mounts (never on Statistics, never on a read-only report), held here,
 * and written optimistically — each write puts its state back if the
 * database refused it, the way `handleToggleSaved` does for bookmarks.
 *
 * `enabled` is false on the share page and the sample match; the hook then
 * loads nothing and every writer is a no-op.
 *
 * Who may annotate is the SERVER's answer, not this component's: the function
 * the RLS policies call — `point_in_my_workspace` (is the viewer the match's
 * creator, or a member of its program?) — asked once, on the match's first
 * point. Nothing here reads `createdBy` or the active workspace.
 *
 * Tags left the card (playlists design, Decision 13), so nothing here reads
 * or writes `point_tags` / `point_tag_links`; the tables and policies stay.
 */
export function usePointNotes({
  supabase,
  matchId,
  pointIds,
  enabled,
}: {
  supabase: SupabaseClient;
  matchId: string;
  pointIds: string[];
  enabled: boolean;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [notes, setNotes] = useState<PointNote[]>([]);
  const [authors, setAuthors] = useState<Map<string, NoteAuthor>>(new Map());
  /** Each author's role on the match; null until read, or if the read failed. */
  const [roles, setRoles] = useState<Map<string, NoteAuthorRole | null> | null>(
    null,
  );
  // The page knows who is signed in before the read has said so, so a note
  // sent while it is still loading is already the viewer's own.
  const signedIn = useOptionalWorkspace()?.viewer.id ?? null;
  const [readId, setReadId] = useState<string | null>(null);
  const viewerId = signedIn ?? readId;
  const [attempt, setAttempt] = useState(0);
  /** Null until the server has answered. */
  const [inWorkspace, setInWorkspace] = useState<boolean | null>(null);

  // The point ids as one stable key, so a re-render with the same points is
  // not a reload (the provider hands a fresh array on every bookmark toggle).
  const idsKey = pointIds.join(",");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // A retry, or a different match, starts over.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus("loading");
    (async () => {
      try {
        await load();
      } catch {
        // A thrown read (network, a client without auth) is the same as a
        // refused one: the card offers Try again.
        if (!cancelled) setStatus("error");
      }
    })();
    async function load() {
      const ids = idsKey ? idsKey.split(",") : [];
      const first = ids[0];
      if (!first) {
        if (!cancelled) {
          setInWorkspace(false);
          setStatus("ready");
        }
        return;
      }
      const member = await supabase.rpc("point_in_my_workspace", {
        p_point_id: first,
      });
      if (cancelled) return;
      if (member.error) throw member.error;
      const mine = member.data === true;
      setInWorkspace(mine);
      // Outside the workspace there is nothing to read: RLS would return no
      // rows, and the card draws no notes.
      if (!mine) {
        setStatus("ready");
        return;
      }
      const [user, notesRes] = await Promise.all([
        supabase.auth.getUser(),
        loadMatchNotes(supabase, matchId, ids),
      ]);
      if (cancelled) return;
      const uid = user.data.user?.id ?? null;
      setReadId(uid);
      if (!notesRes.ok) {
        setStatus("error");
        return;
      }
      warmPhotos(notesRes.data.authors.values());
      setNotes((prev) => noteLoaded(prev, notesRes.data.notes));
      setAuthors(notesRes.data.authors);
      setRoles(notesRes.data.roles);
      setStatus("ready");
    }
    return () => {
      cancelled = true;
    };
  }, [enabled, supabase, matchId, idsKey, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const post = useNoteOutbox(setNotes);

  /** Shows the note at once; it says for itself how its sending went. */
  const send = useCallback(
    (pointId: string, body: string) => {
      if (!enabled) return;
      const note: PointNote = {
        id: localNoteId(),
        pointId,
        authorId: viewerId ?? "",
        body: body.trim(),
        createdAt: new Date().toISOString(),
        editedAt: null,
      };
      void post(note, () => addNote(supabase, pointId, body));
    },
    [enabled, supabase, viewerId, post],
  );

  const resend = useCallback(
    (noteId: string) => {
      const note = notes.find((n) => n.id === noteId);
      if (!enabled || !note) return;
      void post(note, () => addNote(supabase, note.pointId, note.body));
    },
    [enabled, supabase, notes, post],
  );

  const remove = useCallback(
    async (noteId: string) => {
      const note = notes.find((n) => n.id === noteId);
      if (!enabled || !note) return;
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      if (isLocalNote(note)) return;
      const res = await deleteNote(supabase, noteId);
      if (!res.ok)
        setNotes((prev) =>
          [...prev, note].sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt),
          ),
        );
    },
    [enabled, supabase, notes],
  );

  /** One point's notes, oldest first. */
  const forPoint = useCallback(
    (pointId: string) => ({
      notes: notes.filter((n) => n.pointId === pointId),
    }),
    [notes],
  );

  return {
    status,
    /** Every note on the match's points, oldest first (the room's D4 note). */
    notes,
    authors,
    /**
     * Each author's role on the match (`point_note_author_roles`), read with
     * the names. Null while loading and when that read failed: then nobody
     * is known to be staff, and the room shows no note rather than guess.
     */
    roles,
    viewerId,
    /**
     * Whether the viewer is in the match's workspace (the server's
     * `point_in_my_workspace`). A viewer who sees a match only through a
     * claimed player seat is not: RLS shows them no notes and refuses their
     * writes, so the card draws neither. True until answered, so the
     * skeleton shows while loading.
     */
    inWorkspace: inWorkspace !== false,
    forPoint,
    retry,
    send,
    resend,
    remove,
  };
}
