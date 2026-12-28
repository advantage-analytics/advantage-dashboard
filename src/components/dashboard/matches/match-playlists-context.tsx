"use client";

import {
  createContext,
  startTransition,
  use,
  useCallback,
  useMemo,
  useOptimistic,
  useRef,
  useState,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";
import {
  normalizePlaylistName,
  normalizePlaylistNote,
  type MatchMainIdea,
  type MatchPlaylist,
  type MatchPlaylistDetails,
  isPendingPlaylist,
  PENDING_PLAYLIST_PREFIX,
} from "@/lib/data/match-playlists-logic";
import {
  addPlaylistPoints as writeAddPoints,
  createPlaylist as writeCreate,
  deletePlaylist as writeDelete,
  removePlaylistPoint as writeRemovePoint,
  renamePlaylist as writeRename,
  setMatchMainIdea as writeMainIdea,
  setPlaylistNote as writeNote,
  setPlaylistVisibility as writeVisibility,
  type Result,
} from "@/lib/data/match-playlists";

/**
 * A match's playlists on the client, and the only way to change them.
 *
 * The match layout reads them on the server beside the match
 * (`getMatchPlaylists()`, in the same `Promise.all`) and seeds this provider;
 * nothing here fetches on mount. From there every write goes through the
 * callbacks below, which call `match-playlists.ts` with the browser client:
 * the list moves at once (`useOptimistic`) and settles on the database's
 * answer. A refused write changes nothing underneath, so when its transition
 * ends the optimistic layer falls away and the list is back where it was —
 * the caller gets the `{ ok: false }` to say so.
 *
 * What each reader sees is what row security let the server read: staff every
 * playlist, a player only those shown to players. No gating here.
 */

/** A change the list shows before the database has answered. */
type OptimisticChange =
  | { kind: "create"; playlist: MatchPlaylist }
  | {
      kind: "patch";
      id: string;
      patch: Partial<
        Pick<
          MatchPlaylist,
          "name" | "note" | "noteBy" | "noteAt" | "visibleToPlayers"
        >
      >;
    }
  | { kind: "delete"; id: string }
  | { kind: "add-points"; id: string; pointIds: readonly string[] }
  | { kind: "remove-point"; id: string; pointId: string };

/** Exported for the spec: the one reducer both layers apply. */
export function applyPlaylistChange(
  playlists: MatchPlaylist[],
  change: OptimisticChange,
): MatchPlaylist[] {
  switch (change.kind) {
    case "create":
      return [...playlists, change.playlist];
    case "patch":
      return playlists.map((p) =>
        p.id === change.id ? { ...p, ...change.patch } : p,
      );
    case "delete":
      return playlists.filter((p) => p.id !== change.id);
    case "add-points":
      return playlists.map((p) => {
        if (p.id !== change.id) return p;
        const held = new Set(p.pointIds);
        const fresh = change.pointIds.filter((id) => !held.has(id));
        return fresh.length === 0
          ? p
          : { ...p, pointIds: [...p.pointIds, ...new Set(fresh)] };
      });
    case "remove-point":
      return playlists.map((p) =>
        p.id === change.id
          ? { ...p, pointIds: p.pointIds.filter((id) => id !== change.pointId) }
          : p,
      );
  }
}

export interface MatchPlaylistsContextValue {
  /** Oldest first, with every write still in flight already applied. */
  playlists: MatchPlaylist[];
  /**
   * The All points cover's text; null when nothing is written. `undefined`
   * where there is no such cover: a share link, or a read that failed.
   */
  mainIdea: MatchMainIdea | null | undefined;
  /** `by`: the viewer, whose name goes over it before it saves. */
  setMainIdea: (
    words: string,
    by?: string | null,
  ) => Promise<Result<MatchMainIdea | null>>;
  createPlaylist: (name: string) => Promise<Result<MatchPlaylist>>;
  renamePlaylist: (
    playlistId: string,
    name: string,
  ) => Promise<Result<MatchPlaylistDetails>>;
  setPlaylistVisibility: (
    playlistId: string,
    visibleToPlayers: boolean,
  ) => Promise<Result<MatchPlaylistDetails>>;
  /** `by`: the viewer, whose name goes over the words before they save. */
  setPlaylistNote: (
    playlistId: string,
    note: string,
    by?: string | null,
  ) => Promise<Result<MatchPlaylistDetails>>;
  deletePlaylist: (playlistId: string) => Promise<Result<null>>;
  addPlaylistPoints: (
    playlistId: string,
    pointIds: readonly string[],
  ) => Promise<Result<number>>;
  removePlaylistPoint: (
    playlistId: string,
    pointId: string,
  ) => Promise<Result<null>>;
}

const MatchPlaylistsContext = createContext<MatchPlaylistsContextValue | null>(
  null,
);

export function useMatchPlaylists(): MatchPlaylistsContextValue {
  const ctx = use(MatchPlaylistsContext);
  if (!ctx) {
    throw new Error(
      "useMatchPlaylists must be used within a MatchPlaylistsProvider",
    );
  }
  return ctx;
}

/**
 * The same context, or `null` outside a provider — for `MatchReportProvider`,
 * which is also mounted where no playlists are loaded (the admin report, the
 * sample match, the public share page). There a `?pl=` opens nothing.
 */
export function useOptionalMatchPlaylists(): MatchPlaylistsContextValue | null {
  return use(MatchPlaylistsContext);
}

function refused<T>(error: string): Promise<Result<T>> {
  return Promise.resolve({ ok: false, error });
}

/** Folds a playlist's updated fields in, keeping the points it holds. */
function patchSettled(playlistId: string) {
  return (details: MatchPlaylistDetails, prev: MatchPlaylist[]) =>
    prev.map((p) =>
      p.id === playlistId ? { ...p, ...details, pointIds: p.pointIds } : p,
    );
}

/** One stable empty list, so a match with none never re-seeds for one. */
const NO_PLAYLISTS: MatchPlaylist[] = [];

interface MatchPlaylistsProviderProps {
  matchId: string;
  /** The server's read; `[]` when there are none or the read failed. */
  playlists?: MatchPlaylist[];
  /** The server's read (`getMatchMainIdea`); `undefined` when it failed. */
  mainIdea?: MatchMainIdea | null;
  children: React.ReactNode;
}

export function MatchPlaylistsProvider({
  matchId,
  playlists: initial = NO_PLAYLISTS,
  mainIdea: initialIdea,
  children,
}: MatchPlaylistsProviderProps) {
  // Settled state: the server's read, plus every write the database accepted.
  // A fresh server render (`router.refresh()`) hands down a new array, which
  // re-seeds it — the same identity check `MatchDataProvider` makes for points.
  const [seeded, setSeeded] = useState(initial);
  const [settled, setSettled] = useState(initial);
  if (seeded !== initial) {
    setSeeded(initial);
    setSettled(initial);
  }
  const [playlists, applyOptimistic] = useOptimistic(
    settled,
    applyPlaylistChange,
  );

  // The match's main idea, by the same two layers.
  const [seededIdea, setSeededIdea] = useState(initialIdea);
  const [settledIdea, setSettledIdea] = useState(initialIdea);
  if (seededIdea !== initialIdea) {
    setSeededIdea(initialIdea);
    setSettledIdea(initialIdea);
  }
  const [mainIdea, showIdea] = useOptimistic(settledIdea);

  // Made on the first write, not during render: the server render of this
  // client component must not build a browser client.
  const clientRef = useRef<SupabaseClient | null>(null);
  const client = useCallback((): SupabaseClient => {
    clientRef.current ??= createClient();
    return clientRef.current;
  }, []);

  const pendingCount = useRef(0);

  /**
   * Shows `change` at once, runs `write`, and on success folds the database's
   * answer into the settled list. On a refusal the settled list is untouched,
   * so the optimistic change is dropped when the transition ends.
   */
  const run = useCallback(
    <T,>(
      change: OptimisticChange | null,
      write: () => Promise<Result<T>>,
      settle: (data: T, prev: MatchPlaylist[]) => MatchPlaylist[],
    ): Promise<Result<T>> =>
      new Promise((resolve) => {
        startTransition(async () => {
          if (change) applyOptimistic(change);
          let result: Result<T>;
          try {
            result = await write();
          } catch (error) {
            result = {
              ok: false,
              error: error instanceof Error ? error.message : "failed",
            };
          }
          if (result.ok) {
            const data = result.data;
            // After an `await`, a state update must be wrapped again to stay
            // inside the transition (React 19).
            startTransition(() => {
              setSettled((prev) => settle(data, prev));
            });
          }
          resolve(result);
        });
      }),
    [applyOptimistic],
  );

  const value = useMemo<MatchPlaylistsContextValue>(() => {
    const createPlaylist = (rawName: string) => {
      const name = normalizePlaylistName(rawName);
      if (!name) return refused<MatchPlaylist>("invalid");
      const now = new Date().toISOString();
      pendingCount.current += 1;
      const placeholder: MatchPlaylist = {
        id: `${PENDING_PLAYLIST_PREFIX}${pendingCount.current}`,
        clientKey: `new-${pendingCount.current}`,
        matchId,
        name,
        note: null,
        visibleToPlayers: false,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        pointIds: [],
      };
      return run(
        { kind: "create", playlist: placeholder },
        () => writeCreate(client(), matchId, name),
        (created, prev) => [
          ...prev,
          { ...created, clientKey: placeholder.clientKey },
        ],
      );
    };

    const renamePlaylist = (playlistId: string, rawName: string) => {
      const name = normalizePlaylistName(rawName);
      if (!name) return refused<MatchPlaylistDetails>("invalid");
      if (isPendingPlaylist(playlistId))
        return refused<MatchPlaylistDetails>("pending");
      return run(
        { kind: "patch", id: playlistId, patch: { name } },
        () => writeRename(client(), playlistId, name),
        patchSettled(playlistId),
      );
    };

    const setPlaylistVisibility = (
      playlistId: string,
      visibleToPlayers: boolean,
    ) => {
      if (isPendingPlaylist(playlistId))
        return refused<MatchPlaylistDetails>("pending");
      return run(
        { kind: "patch", id: playlistId, patch: { visibleToPlayers } },
        () => writeVisibility(client(), playlistId, visibleToPlayers),
        patchSettled(playlistId),
      );
    };

    const setPlaylistNote = (
      playlistId: string,
      raw: string,
      by: string | null = null,
    ) => {
      const normalized = normalizePlaylistNote(raw);
      if (!normalized.ok) return refused<MatchPlaylistDetails>("invalid");
      if (isPendingPlaylist(playlistId))
        return refused<MatchPlaylistDetails>("pending");
      return run(
        {
          kind: "patch",
          id: playlistId,
          patch: {
            note: normalized.note,
            noteBy: normalized.note === null ? null : by,
          },
        },
        () => writeNote(client(), playlistId, raw),
        patchSettled(playlistId),
      );
    };

    const deletePlaylist = (playlistId: string) => {
      if (isPendingPlaylist(playlistId)) return refused<null>("pending");
      return run(
        { kind: "delete", id: playlistId },
        () => writeDelete(client(), playlistId),
        (_data, prev) => prev.filter((p) => p.id !== playlistId),
      );
    };

    const addPlaylistPoints = (
      playlistId: string,
      pointIds: readonly string[],
    ) => {
      if (isPendingPlaylist(playlistId)) return refused<number>("pending");
      const change: OptimisticChange = {
        kind: "add-points",
        id: playlistId,
        pointIds,
      };
      return run(
        change,
        () => writeAddPoints(client(), playlistId, pointIds),
        (_added, prev) => applyPlaylistChange(prev, change),
      );
    };

    const removePlaylistPoint = (playlistId: string, pointId: string) => {
      if (isPendingPlaylist(playlistId)) return refused<null>("pending");
      const change: OptimisticChange = {
        kind: "remove-point",
        id: playlistId,
        pointId,
      };
      return run(
        change,
        () => writeRemovePoint(client(), playlistId, pointId),
        (_data, prev) => applyPlaylistChange(prev, change),
      );
    };

    const setMainIdea = (raw: string, by: string | null = null) => {
      const normalized = normalizePlaylistNote(raw);
      if (!normalized.ok) return refused<MatchMainIdea | null>("invalid");
      return new Promise<Result<MatchMainIdea | null>>((resolve) => {
        startTransition(async () => {
          showIdea(
            normalized.note === null
              ? null
              : { body: normalized.note, writtenBy: by },
          );
          const result = await writeMainIdea(client(), matchId, raw).catch(
            () => ({ ok: false, error: "failed" }) as const,
          );
          if (result.ok) startTransition(() => setSettledIdea(result.data));
          resolve(result);
        });
      });
    };

    return {
      playlists,
      mainIdea,
      setMainIdea,
      createPlaylist,
      renamePlaylist,
      setPlaylistVisibility,
      setPlaylistNote,
      deletePlaylist,
      addPlaylistPoints,
      removePlaylistPoint,
    };
  }, [playlists, mainIdea, showIdea, matchId, run, client]);

  return (
    <MatchPlaylistsContext value={value}>{children}</MatchPlaylistsContext>
  );
}

/** Every write on a read-only list: refused before anything is sent. */
function readOnlyRefusal<T>(): Promise<Result<T>> {
  return refused<T>("read-only");
}

/**
 * The playlists a public link carries (`/m/[token]`), for a reader with no
 * account: the same context, so the report opens `?pl=` and the rail nests
 * the rows exactly as on the dashboard, but nothing here writes — every
 * write refuses at once and no client is ever made. The parts that would
 * offer a write (the rail's eye, menu and New playlist, the card's Add to
 * playlist and the note's Edit) already stand down on a read-only report
 * (`meta.readOnly`); the refusals are the floor under them.
 */
export function ReadOnlyMatchPlaylistsProvider({
  playlists = NO_PLAYLISTS,
  children,
}: {
  playlists?: MatchPlaylist[];
  children: React.ReactNode;
}) {
  const value = useMemo<MatchPlaylistsContextValue>(
    () => ({
      playlists,
      mainIdea: undefined,
      setMainIdea: readOnlyRefusal,
      createPlaylist: readOnlyRefusal,
      renamePlaylist: readOnlyRefusal,
      setPlaylistVisibility: readOnlyRefusal,
      setPlaylistNote: readOnlyRefusal,
      deletePlaylist: readOnlyRefusal,
      addPlaylistPoints: readOnlyRefusal,
      removePlaylistPoint: readOnlyRefusal,
    }),
    [playlists],
  );
  return (
    <MatchPlaylistsContext value={value}>{children}</MatchPlaylistsContext>
  );
}
