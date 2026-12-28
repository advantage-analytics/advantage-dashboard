"use client";

import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";
import {
  loadNoteReaders,
  loadPlaylistPeople,
  type NoteReader,
} from "@/lib/data/playlist-notes";
import {
  warmPhotos,
  type NoteAuthor,
  type NoteAuthorRole,
} from "@/lib/data/point-notes";

/**
 * The people around a match's playlists: who wrote each one's main idea, and
 * who has seen the viewer's notes on points.
 *
 * Mounted by the match layout. Nothing loads until it is asked for: the names
 * by a playlist's cover, the readers by the Video tab. Absent on a share link
 * and the sample match, which name nobody.
 */
interface PlaylistNotesValue {
  /** Of the names; "loading" until the first `loadPeople` answers. */
  status: "loading" | "ready" | "error";
  loadPeople: () => void;
  people: ReadonlyMap<string, NoteAuthor>;
  roles: ReadonlyMap<string, NoteAuthorRole | null>;
  /** Loads who has seen the viewer's notes, once. */
  loadReaders: () => void;
  pointReaders: ReadonlyMap<string, NoteReader[]>;
  /** A newer note was written on the point: nobody has seen that one yet. */
  clearPointReaders: (pointId: string) => void;
}

const PlaylistNotesContext = createContext<PlaylistNotesValue | null>(null);

export function usePlaylistNotes(): PlaylistNotesValue | null {
  return use(PlaylistNotesContext);
}

export function PlaylistNotesProvider({
  matchId,
  children,
}: {
  matchId: string;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<PlaylistNotesValue["status"]>("loading");
  const [people, setPeople] = useState<PlaylistNotesValue["people"]>(new Map());
  const [roles, setRoles] = useState<PlaylistNotesValue["roles"]>(new Map());
  const [pointReaders, setPointReaders] = useState<
    PlaylistNotesValue["pointReaders"]
  >(new Map());

  const clientRef = useRef<SupabaseClient | null>(null);
  const client = useCallback((): SupabaseClient => {
    clientRef.current ??= createClient();
    return clientRef.current;
  }, []);

  const peopleAsked = useRef(false);
  const loadPeople = useCallback(() => {
    if (peopleAsked.current) return;
    peopleAsked.current = true;
    void loadPlaylistPeople(client(), matchId)
      .catch(() => null)
      .then((found) => {
        if (!found) {
          // The next cover to open asks again; this one goes without a name.
          peopleAsked.current = false;
          setStatus("error");
          return;
        }
        warmPhotos(found.people.values());
        setPeople(found.people);
        setRoles(found.roles);
        setStatus("ready");
      });
  }, [client, matchId]);

  const readersAsked = useRef(false);
  const loadReaders = useCallback(() => {
    if (readersAsked.current) return;
    readersAsked.current = true;
    loadNoteReaders(client(), matchId).then(
      (found) => {
        warmPhotos([...found.values()].flat());
        setPointReaders(found);
      },
      // Not worth a word on screen: the pictures are simply not there.
      () => {},
    );
  }, [client, matchId]);

  const clearPointReaders = useCallback(
    (pointId: string) =>
      setPointReaders((prev) => {
        const next = new Map(prev);
        next.delete(pointId);
        return next;
      }),
    [],
  );

  const value = useMemo<PlaylistNotesValue>(
    () => ({
      status,
      loadPeople,
      people,
      roles,
      loadReaders,
      pointReaders,
      clearPointReaders,
    }),
    [
      status,
      loadPeople,
      people,
      roles,
      loadReaders,
      pointReaders,
      clearPointReaders,
    ],
  );

  return <PlaylistNotesContext value={value}>{children}</PlaylistNotesContext>;
}
