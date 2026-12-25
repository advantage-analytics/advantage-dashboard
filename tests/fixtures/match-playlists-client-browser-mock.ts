/**
 * `@/lib/supabase/client` for the match playlists harness.
 *
 * Every write the playlists context makes (`match-playlists.ts`) lands here
 * and WAITS: it joins a queue the spec drains one call at a time with
 * `window.__playlistsSettle("ok" | "refuse")`. That is what lets the spec see
 * the optimistic list while a write is in flight, then the settled or
 * rolled-back one after.
 *
 * "ok" answers the way PostgREST would for a permitted write, from a small
 * row store seeded by the harness. "refuse" answers the way row security
 * refuses each call: an error for an insert, the RPC and the item delete; no
 * row back for an update or a playlist delete.
 *
 * The covers' replies (`playlist-notes.ts`) are read at once from what the
 * harness seeded with `seedPlaylistReplies`, or refused while
 * `window.__repliesFail` is set; writing or deleting one waits like any write.
 */

type Row = {
  id: string;
  match_id: string;
  name: string;
  note: string | null;
  visible_to_players: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type Call = {
  table: string;
  op: "insert" | "update" | "delete" | "rpc";
  payload: Record<string, unknown> | null;
  filters: Record<string, unknown>;
  resolve: (value: unknown) => void;
};

const rows = new Map<string, Row>();
const queue: Call[] = [];
/** Every write ever sent, in order — for specs that count them. */
const sentLog: { table: string; op: Call["op"]; payload: Call["payload"] }[] =
  [];
let created = 0;

export function seedPlaylistRows(seed: Row[]): void {
  for (const row of seed) rows.set(row.id, { ...row });
}

export interface ReplySeed {
  replies: {
    id: string;
    playlist_id: string;
    author_id: string;
    body: string;
    created_at: string;
  }[];
  people: {
    user_id: string;
    display_name: string;
    avatar_path: null;
    role: string;
  }[];
  readers: {
    point_id: string | null;
    playlist_id: string | null;
    user_id: string;
    display_name: string;
    avatar_path: null;
  }[];
  /** Who the database says wrote a reply sent from the harness. */
  viewerId: string;
}
let seeded: ReplySeed = { replies: [], people: [], readers: [], viewerId: "" };
export function seedPlaylistReplies(seed: ReplySeed): void {
  seeded = seed;
}

async function read(table: string): Promise<unknown> {
  if (table !== "match_playlist_notes")
    throw new Error(`unexpected read of ${table}`);
  while (window.__repliesHold) await new Promise((go) => setTimeout(go, 10));
  return window.__repliesFail
    ? { data: null, error: { message: "offline" } }
    : { data: seeded.replies, error: null };
}

function answer(call: Call, outcome: "ok" | "refuse"): unknown {
  const id = call.filters.id as string | undefined;
  if (outcome === "refuse") {
    if (call.op === "update") return { data: null, error: null };
    if (call.op === "delete" && call.table !== "match_playlist_items")
      return { data: [], error: null };
    return {
      data: null,
      error: { code: "42501", message: "row-level security" },
    };
  }
  if (call.op === "rpc") {
    const ids = (call.payload?.p_point_ids as string[] | undefined) ?? [];
    return { data: ids.length, error: null };
  }
  if (call.table === "match_playlist_items") return { data: null, error: null };
  if (call.table === "match_playlist_notes") {
    if (call.op === "delete") return { data: [{ id }], error: null };
    created += 1;
    return {
      data: {
        id: `reply-new-${created}`,
        playlist_id: call.payload?.playlist_id,
        author_id: seeded.viewerId,
        body: call.payload?.body,
        created_at: new Date().toISOString(),
      },
      error: null,
    };
  }
  if (call.op === "insert") {
    created += 1;
    const row: Row = {
      id: `pl-new-${created}`,
      match_id: String(call.payload?.match_id),
      name: String(call.payload?.name),
      note: null,
      visible_to_players: false,
      created_by: "viewer-1",
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:00:00.000Z",
    };
    rows.set(row.id, row);
    return { data: row, error: null };
  }
  if (call.op === "update" && id) {
    const row = { ...rows.get(id)!, ...call.payload } as Row;
    rows.set(id, row);
    return { data: row, error: null };
  }
  if (call.op === "delete" && id) {
    rows.delete(id);
    return { data: [{ id }], error: null };
  }
  throw new Error(`unexpected call ${call.op} on ${call.table}`);
}

declare global {
  interface Window {
    __playlistsSettle: (outcome: "ok" | "refuse") => void;
    __repliesFail?: boolean;
    /** Keeps the replies' read waiting while set. */
    __repliesHold?: boolean;
    __playlistsQueued: () => number;
    __playlistsSent: () => {
      table: string;
      op: string;
      payload: Record<string, unknown> | null;
    }[];
  }
}

if (typeof window !== "undefined") {
  window.__playlistsSettle = (outcome) => {
    const call = queue.shift();
    if (!call) throw new Error("no playlist write is waiting");
    call.resolve(answer(call, outcome));
  };
  window.__playlistsQueued = () => queue.length;
  window.__playlistsSent = () => sentLog.map((entry) => ({ ...entry }));
}

function enqueue(
  table: string,
  op: Call["op"],
  payload: Call["payload"],
  filters: Call["filters"],
): Promise<unknown> {
  sentLog.push({ table, op, payload });
  return new Promise((resolve) => {
    queue.push({ table, op, payload, filters, resolve });
  });
}

function builder(table: string) {
  let op: Call["op"] | null = null;
  let payload: Call["payload"] = null;
  const filters: Record<string, unknown> = {};
  let sent: Promise<unknown> | null = null;
  const send = () =>
    (sent ??= op ? enqueue(table, op, payload, filters) : read(table));

  const chain = {
    insert(value: Record<string, unknown>) {
      op = "insert";
      payload = value;
      return chain;
    },
    update(value: Record<string, unknown>) {
      op = "update";
      payload = value;
      return chain;
    },
    delete() {
      op = "delete";
      return chain;
    },
    eq(column: string, value: unknown) {
      filters[column] = value;
      return chain;
    },
    in() {
      return chain;
    },
    order() {
      return chain;
    },
    select() {
      return chain;
    },
    single: send,
    maybeSingle: send,
    then(
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) {
      return send().then(onFulfilled, onRejected);
    },
  };
  return chain;
}

export function createClient() {
  return {
    from: (table: string) => builder(table),
    storage: {
      from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }),
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      if (name === "match_playlist_people")
        return Promise.resolve({ data: seeded.people, error: null });
      if (name === "match_note_readers")
        return Promise.resolve({ data: seeded.readers, error: null });
      // What someone opened: saved in the background, nothing waits on it.
      if (name.startsWith("mark_")) {
        sentLog.push({ table: name, op: "rpc", payload: args });
        return Promise.resolve({ data: null, error: null });
      }
      return enqueue("rpc", "rpc", args, {});
    },
  };
}
