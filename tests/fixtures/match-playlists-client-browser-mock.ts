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
 * The people on the playlists and a note's readers are answered at once from
 * `seedPlaylistPeople`; `window.__peopleFail` refuses the people.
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
  op: "insert" | "upsert" | "update" | "delete" | "rpc";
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

export interface PeopleSeed {
  people: {
    user_id: string;
    display_name: string;
    avatar_path: null;
    role: string;
  }[];
  readers: {
    point_id: string | null;
    user_id: string;
    display_name: string;
    avatar_path: null;
  }[];
}
let seeded: PeopleSeed = { people: [], readers: [] };
export function seedPlaylistPeople(seed: PeopleSeed): void {
  seeded = seed;
}

function answer(call: Call, outcome: "ok" | "refuse"): unknown {
  const id = call.filters.id as string | undefined;
  if (call.table === "match_main_ideas" && outcome === "ok")
    return {
      data:
        call.op === "upsert"
          ? { body: call.payload?.body, written_by: "viewer-1" }
          : null,
      error: null,
    };
  if (outcome === "refuse") {
    if (call.op === "update") return { data: null, error: null };
    if (call.op === "delete" && call.table === "match_playlists")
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
    __peopleFail?: boolean;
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
    (sent ??= op
      ? enqueue(table, op, payload, filters)
      : Promise.reject(new Error(`unexpected read of ${table}`)));

  const chain = {
    insert(value: Record<string, unknown>) {
      op = "insert";
      payload = value;
      return chain;
    },
    upsert(value: Record<string, unknown>) {
      op = "upsert";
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
        return Promise.resolve(
          window.__peopleFail
            ? { data: null, error: { message: "offline" } }
            : { data: seeded.people, error: null },
        );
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
