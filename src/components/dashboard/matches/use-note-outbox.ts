"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";

import {
  noteAnswered,
  noteSending,
  noteSettled,
  SENT_FOR_MS,
  type NoteDelivery,
} from "@/lib/data/note-outbox";
import type { Result } from "@/lib/data/point-notes";

/**
 * Sends a note without waiting for it: the note is in the list at once, says
 * "Sent" for a moment once the database has it, and keeps its words with "Try
 * again" when it was refused (`note-outbox.ts`). Sending the same note again
 * retries it in its place.
 */
export function useNoteOutbox<
  T extends { id: string; delivery?: NoteDelivery; clientKey?: string },
>(setNotes: Dispatch<SetStateAction<T[]>>) {
  return useCallback(
    async (note: T, write: () => Promise<Result<T>>) => {
      setNotes((prev) => noteSending(prev, note));
      const result = await write().catch(() => null);
      const saved = result?.ok ? result.data : null;
      setNotes((prev) => noteAnswered(prev, note.id, saved));
      if (saved)
        window.setTimeout(
          () => setNotes((prev) => noteSettled(prev, note.id)),
          SENT_FOR_MS,
        );
    },
    [setNotes],
  );
}

let sent = 0;

/** What a note is called until the database names it. */
export function localNoteId(): string {
  sent += 1;
  return `sending-${sent}`;
}

/** Never saved: on its way, or refused. */
export function isLocalNote(note: { id: string }): boolean {
  return note.id.startsWith("sending-");
}
