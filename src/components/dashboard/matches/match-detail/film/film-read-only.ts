"use client";

import { createContext, use } from "react";

import type { SharedNotesByPoint } from "@/lib/data/match-share-format";
import type { NotesThread } from "./film-point-card";

/**
 * Is this film room a read-only one — the public share page (`/m/[token]`)?
 *
 * `FilmTab` sets it from its `readOnly` prop and the pieces that would write
 * or ask for a session read it here: the bookmark controls (the player's, the
 * transport's, each list row's), the "Saved only" filter, the first-play view
 * report and the ball-path fetch. A context rather than a prop because those
 * pieces sit four files deep on two surfaces, and a control that missed the
 * prop would be a live button that fails for a reader with no account.
 *
 * `false` everywhere under `/dashboard`, and in every harness that mounts the
 * room without it.
 */
export const FilmReadOnlyContext = createContext(false);

export function useFilmReadOnly(): boolean {
  return use(FilmReadOnlyContext);
}

/**
 * The This point card's thread on a share link: the staff notes the link
 * carries for `pointId` (`sharedNotesByPoint`), read only — no `onSend`, so
 * no reply field, and no viewer, so no note is "You" and none offers Delete.
 * A point no one wrote on gets no thread at all (`undefined`): a reader is
 * never told "No notes on this point yet" by a page they cannot write on.
 */
export function sharedNotesThread(
  linkNotes: SharedNotesByPoint,
  pointId: string | null,
): NotesThread | undefined {
  const notes = pointId ? linkNotes.byPoint.get(pointId) : undefined;
  if (!notes || notes.length === 0) return undefined;
  return {
    status: "ready",
    notes,
    authors: linkNotes.authors,
    viewerId: null,
    onDelete: () => {},
    onRetry: () => {},
  };
}
