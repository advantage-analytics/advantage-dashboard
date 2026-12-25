/**
 * Notes that show the moment they are sent. Pure steps over a list of notes,
 * shared by a point's notes and a playlist's replies: one on its way, one the
 * database took, one it did not, and "Try again".
 */

/** `sent` is for a moment only, while the chat says so under the note. */
export type NoteDelivery = "sending" | "sent" | "failed";

/** How long "Sent" stays under a note. */
export const SENT_FOR_MS = 2400;

interface OutboxNote {
  id: string;
  delivery?: NoteDelivery;
  clientKey?: string;
}

/** The note on its way: added at the end, or back in its place on a retry. */
export function noteSending<T extends OutboxNote>(notes: T[], note: T): T[] {
  const sending = { ...note, delivery: "sending" as const };
  return notes.some((n) => n.id === note.id)
    ? notes.map((n) => (n.id === note.id ? sending : n))
    : [...notes, sending];
}

/**
 * The database's answer in the note's place; null is a refusal. A read that
 * finished in between may already have brought the saved row, which is the
 * same note: it is dropped for the one on screen.
 */
export function noteAnswered<T extends OutboxNote>(
  notes: T[],
  sentId: string,
  saved: T | null,
): T[] {
  return notes
    .filter((n) => n.id === sentId || n.id !== saved?.id)
    .map((n) =>
      n.id !== sentId
        ? n
        : saved
          ? { ...saved, delivery: "sent" as const, clientKey: sentId }
          : { ...n, delivery: "failed" as const },
    );
}

/** What was read, with the notes written here that the read does not hold. */
export function noteLoaded<T extends OutboxNote>(
  notes: T[],
  loaded: readonly T[],
): T[] {
  const held = new Set(loaded.map((n) => n.id));
  return [...loaded, ...notes.filter((n) => n.delivery && !held.has(n.id))];
}

/** "Sent" has been said. */
export function noteSettled<T extends OutboxNote>(
  notes: T[],
  sentId: string,
): T[] {
  return notes.map((n) =>
    n.clientKey === sentId && n.delivery === "sent"
      ? { ...n, delivery: undefined }
      : n,
  );
}
