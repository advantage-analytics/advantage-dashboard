/**
 * Clean match (prototype): a match's cleaning, kept in this browser so a
 * reload or a crash loses nothing. IndexedDB rather than localStorage: a
 * match's rows run to a few megabytes, and a structured clone keeps the rows
 * a history shares as the same objects, which the session compares by.
 *
 * Nothing leaves the browser. Every call settles quietly where storage is
 * off or full: cleaning works the same, it just does not survive a reload.
 */

const DB = "advantage-clean-match";
const STORE = "cleanings";
/** Past this a kept cleaning is let go. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

interface Kept<T> {
  at: number;
  /** The points it was cleaned from (`sourceKeyOf`): other points, no resume. */
  source: string;
  value: T;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = act(db.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function readCleaning<T>(
  matchId: string,
  source: string,
): Promise<T | null> {
  const kept = await run<Kept<T> | undefined>("readonly", (s) =>
    s.get(matchId),
  );
  if (!kept || kept.source !== source || Date.now() - kept.at > KEEP_MS) {
    return null;
  }
  return kept.value;
}

export function keepCleaning<T>(
  matchId: string,
  source: string,
  value: T,
): Promise<unknown> {
  const kept: Kept<T> = { at: Date.now(), source, value };
  return run("readwrite", (s) => s.put(kept, matchId));
}

export function dropCleaning(matchId: string): Promise<unknown> {
  return run("readwrite", (s) => s.delete(matchId));
}

/** Which points these are, as published: a republish changes it. */
export function sourceKeyOf(
  points: readonly {
    id: string;
    resultType: string | null;
    wonByPlayer1: boolean | null;
    shots?: readonly unknown[] | null;
  }[],
): string {
  let hash = 5381;
  for (const p of points) {
    const line = `${p.id}|${p.resultType}|${p.wonByPlayer1}|${p.shots?.length ?? 0};`;
    for (let i = 0; i < line.length; i += 1) {
      hash = ((hash * 33) ^ line.charCodeAt(i)) >>> 0;
    }
  }
  return `${points.length}:${hash.toString(36)}`;
}
