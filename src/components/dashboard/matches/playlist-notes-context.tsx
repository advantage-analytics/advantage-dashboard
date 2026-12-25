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
  noteLoaded,
  SENT_FOR_MS,
  type NoteDelivery,
} from "@/lib/data/note-outbox";
import {
  addPlaylistReply,
  deletePlaylistReply,
  loadNoteReaders,
  loadPlaylistReplies,
  type NoteReader,
  type NoteReaders,
  type PlaylistReply,
} from "@/lib/data/playlist-notes";
import {
  warmPhotos,
  type NoteAuthor,
  type NoteAuthorRole,
} from "@/lib/data/point-notes";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";

import { useMatchPlaylists } from "./match-playlists-context";
import { isLocalNote, localNoteId, useNoteOutbox } from "./use-note-outbox";

/**
 * The chat on each playlist's cover: its one message
 * (`match_playlists.note`) and the replies under it, and who has seen what
 * the viewer wrote, there and on points.
 *
 * Mounted by the match layout inside `MatchPlaylistsProvider`, because two
 * places far apart need it: the This point card draws the chat, and the rail
 * shows the replies before a playlist is turned on for players. Nothing loads
 * until one of them asks. Absent on a share link and the sample match.
 */
export interface CoverNote {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
  delivery?: NoteDelivery;
  clientKey?: string;
}

type LoadStatus = "loading" | "ready" | "error";

interface PlaylistNotesValue {
  /** Of the replies; "loading" until the first `load`. */
  status: LoadStatus;
  /** Loads the replies once; null when they did not load. Asking again retries. */
  load: () => Promise<PlaylistReply[] | null>;
  /** Loads who has seen the viewer's notes, once. */
  loadReaders: () => void;
  viewerId: string | null;
  people: ReadonlyMap<string, NoteAuthor>;
  roles: ReadonlyMap<string, NoteAuthorRole | null>;
  readers: NoteReaders;
  /** The playlist's message, then its replies, oldest first. */
  notesOn: (playlist: MatchPlaylist) => CoverNote[];
  /** `asMessage` writes the playlist's one message; otherwise a reply. */
  send: (playlist: MatchPlaylist, body: string, asMessage: boolean) => void;
  resend: (playlist: MatchPlaylist, note: CoverNote) => void;
  remove: (playlist: MatchPlaylist, note: CoverNote) => void;
  /** A newer note was written on the point: nobody has seen that one yet. */
  clearPointReaders: (pointId: string) => void;
}

const PlaylistNotesContext = createContext<PlaylistNotesValue | null>(null);

export function usePlaylistNotes(): PlaylistNotesValue | null {
  return use(PlaylistNotesContext);
}

/** The message's id in the chat: it is a column of its playlist, not a row. */
export function messageIdOf(playlistId: string): string {
  return `message:${playlistId}`;
}

const NO_READERS: NoteReaders = { points: new Map(), playlists: new Map() };

function without(
  map: Map<string, NoteReader[]>,
  key: string,
): Map<string, NoteReader[]> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

export function PlaylistNotesProvider({
  matchId,
  children,
}: {
  matchId: string;
  children: React.ReactNode;
}) {
  const { playlists, setPlaylistNote } = useMatchPlaylists();
  const viewerId = useOptionalWorkspace()?.viewer.id ?? null;

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [replies, setReplies] = useState<PlaylistReply[]>([]);
  const [people, setPeople] = useState<ReadonlyMap<string, NoteAuthor>>(
    new Map(),
  );
  const [roles, setRoles] = useState<
    ReadonlyMap<string, NoteAuthorRole | null>
  >(new Map());
  const [readers, setReaders] = useState(NO_READERS);
  /** Messages written here, by playlist, while they are on their way. */
  const [messages, setMessages] = useState<ReadonlyMap<string, CoverNote>>(
    new Map(),
  );

  const clientRef = useRef<SupabaseClient | null>(null);
  const client = useCallback((): SupabaseClient => {
    clientRef.current ??= createClient();
    return clientRef.current;
  }, []);

  const loading = useRef<Promise<PlaylistReply[] | null> | null>(null);
  const load = useCallback(() => {
    loading.current ??= (async () => {
      setStatus("loading");
      const result = await loadPlaylistReplies(
        client(),
        matchId,
        playlists.map((p) => p.id),
      ).catch(() => null);
      if (!result?.ok) {
        loading.current = null;
        setStatus("error");
        return null;
      }
      warmPhotos(result.data.people.values());
      setPeople(result.data.people);
      setRoles(result.data.roles);
      setReplies((prev) => noteLoaded(prev, result.data.replies));
      setStatus("ready");
      return result.data.replies;
    })();
    return loading.current;
  }, [client, matchId, playlists]);

  const readersAsked = useRef(false);
  const loadReaders = useCallback(() => {
    if (readersAsked.current) return;
    readersAsked.current = true;
    loadNoteReaders(client(), matchId).then(
      (found) => {
        warmPhotos(
          [...found.points.values(), ...found.playlists.values()].flat(),
        );
        setReaders(found);
      },
      // Not worth a word on screen: the pictures are simply not there.
      () => {},
    );
  }, [client, matchId]);

  const post = useNoteOutbox(setReplies);

  const value = useMemo<PlaylistNotesValue>(() => {
    const clearReaders = (playlistId: string) =>
      setReaders((prev) => ({
        ...prev,
        playlists: without(prev.playlists, playlistId),
      }));

    const setMessage = (playlistId: string, note: CoverNote | null) =>
      setMessages((prev) => {
        const next = new Map(prev);
        if (note) next.set(playlistId, note);
        else next.delete(playlistId);
        return next;
      });

    const writeMessage = async (playlist: MatchPlaylist, note: CoverNote) => {
      setMessage(playlist.id, { ...note, delivery: "sending" });
      const result = await setPlaylistNote(playlist.id, note.body, viewerId);
      setMessage(playlist.id, {
        ...note,
        delivery: result.ok ? "sent" : "failed",
      });
      if (result.ok)
        window.setTimeout(() => setMessage(playlist.id, null), SENT_FOR_MS);
    };

    const reply = (note: PlaylistReply) =>
      void post(note, () =>
        addPlaylistReply(client(), note.playlistId, note.body),
      );

    return {
      status,
      load,
      loadReaders,
      viewerId,
      people,
      roles,
      readers,
      notesOn: (playlist) => {
        const local = messages.get(playlist.id);
        const author = playlist.noteBy ?? playlist.createdBy ?? "";
        const message: CoverNote | null =
          playlist.note !== null
            ? {
                id: messageIdOf(playlist.id),
                authorId: author,
                body: playlist.note,
                createdAt: playlist.noteAt ?? playlist.createdAt,
                delivery: local?.delivery,
              }
            : local && local.delivery !== "sent"
              ? local
              : null;
        const under = replies.filter((r) => r.playlistId === playlist.id);
        return message ? [message, ...under] : under;
      },
      send: (playlist, body, asMessage) => {
        clearReaders(playlist.id);
        const note = {
          id: localNoteId(),
          authorId: viewerId ?? "",
          body: body.trim(),
          createdAt: new Date().toISOString(),
        };
        if (asMessage)
          void writeMessage(playlist, {
            ...note,
            id: messageIdOf(playlist.id),
          });
        else reply({ ...note, playlistId: playlist.id });
      },
      resend: (playlist, note) => {
        if (note.id === messageIdOf(playlist.id))
          void writeMessage(playlist, note);
        else reply({ ...note, playlistId: playlist.id });
      },
      remove: (playlist, note) => {
        if (note.id === messageIdOf(playlist.id)) {
          setMessage(playlist.id, null);
          if (playlist.note !== null) void setPlaylistNote(playlist.id, "");
          return;
        }
        setReplies((prev) => prev.filter((r) => r.id !== note.id));
        if (isLocalNote(note)) return;
        void deletePlaylistReply(client(), note.id)
          .catch(() => ({ ok: false }))
          .then((result) => {
            if (result.ok) return;
            const back = { ...note, playlistId: playlist.id };
            setReplies((prev) =>
              [...prev, back].sort((a, b) =>
                a.createdAt.localeCompare(b.createdAt),
              ),
            );
          });
      },
      clearPointReaders: (pointId) =>
        setReaders((prev) => ({
          ...prev,
          points: without(prev.points, pointId),
        })),
    };
  }, [
    status,
    load,
    loadReaders,
    viewerId,
    people,
    roles,
    readers,
    replies,
    messages,
    post,
    client,
    setPlaylistNote,
  ]);

  return <PlaylistNotesContext value={value}>{children}</PlaylistNotesContext>;
}
