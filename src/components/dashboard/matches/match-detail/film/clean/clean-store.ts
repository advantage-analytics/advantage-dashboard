/**
 * Clean match (prototype): a match's cleaning, kept in this browser so a
 * reload or a crash loses nothing. IndexedDB rather than localStorage: a
 * match's rows run to a few megabytes, and a structured clone keeps the rows
 * a history shares as the same objects, which the session compares by.
 *
 * Nothing leaves the browser. Every call settles quietly where storage is
 * off or full: cleaning works the same, it just does not survive a reload.
 */

import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";

const DB = "advantage-clean-match";
const STORE = "cleanings";
/** Past this a kept cleaning is let go. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Which points a cleaning began from, as published (`sourceKeysOf`). */
export interface SourceKeys {
  /** The points alone, as every cleaning kept before `exact` recorded them. */
  points: string;
  /** What a stroke was and where it went: what a change of scoring never moves. */
  strokes: string;
  /** Every fact a save can write, and the scoring they are counted with. */
  exact: string;
}

export interface Kept<T> {
  at: number;
  /** `SourceKeys.points`. */
  source: string;
  /** `SourceKeys.exact`. Absent from a cleaning kept before it existed. */
  exact?: string;
  /** `SourceKeys.strokes`. Absent with `exact`. */
  strokes?: string;
  value: T;
}

/**
 * Whether a kept cleaning still stands on the match's points as they are now.
 * One kept before `exact` existed is held to the older, looser key, so work
 * already in a browser is not lost. `recounted` says the match's scoring was
 * changed since, and that counting the work again gives the match as it is
 * (`onlyRecounted`): then only the points and their strokes must be the same.
 */
export function stillStands(
  kept: Pick<Kept<unknown>, "source" | "strokes" | "exact">,
  now: SourceKeys,
  recounted: boolean,
): boolean {
  if (kept.source !== now.points) return false;
  if (kept.exact === undefined || kept.exact === now.exact) return true;
  return recounted && kept.strokes === now.strokes;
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
  now: SourceKeys,
  recounted: (value: T) => boolean,
  /**
   * It was kept while a save had no answer: the match may have moved by that
   * very save, which the next one finds out, so it stands until then.
   */
  unanswered: (value: T) => boolean = () => false,
): Promise<T | null> {
  const kept = await run<Kept<T> | undefined>("readonly", (s) =>
    s.get(matchId),
  );
  if (
    !kept ||
    Date.now() - kept.at > KEEP_MS ||
    !(unanswered(kept.value) || stillStands(kept, now, recounted(kept.value)))
  ) {
    return null;
  }
  return kept.value;
}

export function keepCleaning<T>(
  matchId: string,
  began: SourceKeys,
  value: T,
): Promise<unknown> {
  const kept: Kept<T> = {
    at: Date.now(),
    source: began.points,
    strokes: began.strokes,
    exact: began.exact,
    value,
  };
  return run("readwrite", (s) => s.put(kept, matchId));
}

export function dropCleaning(matchId: string): Promise<unknown> {
  return run("readwrite", (s) => s.delete(matchId));
}

/** What the keys read of a point: every field `toLabelPoints` reads. */
type KeyedPoint = Pick<
  MatchPoint,
  | "id"
  | "setNumber"
  | "gameNumber"
  | "pointScore"
  | "pointScoreRaw"
  | "serverIsPlayer1"
  | "resultType"
  | "letReplayed"
  | "cleaned"
  | "gameSettled"
  | "shots"
> & { wonByPlayer1: boolean | null };

function hashOf(lines: Iterable<string>, count: number): string {
  let hash = 5381;
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 1) {
      hash = ((hash * 33) ^ line.charCodeAt(i)) >>> 0;
    }
  }
  return `${count}:${hash.toString(36)}`;
}

const strokeOf = (s: MatchShot) => [
  s.id,
  s.shotNumber,
  s.shotType,
  s.spinType,
  s.result,
  s.contactX,
  s.contactY,
  s.landingX,
  s.landingY,
  s.videoTime,
];

/**
 * Which points these are, as published. A save is worked out as the
 * difference between the rows these points make (`toLabelPoints`) and the
 * rows as checked, so `exact` covers every field those rows are made from,
 * and the scoring they are counted with: a screen opened before any of it
 * changed would otherwise write its old value back.
 */
export function sourceKeysOf(
  points: readonly KeyedPoint[],
  adScoring: boolean,
): SourceKeys {
  const same = points.map(
    (p) => `${p.id}|${p.resultType}|${p.wonByPlayer1}|${p.shots?.length ?? 0};`,
  );
  const facts = points.map((p) =>
    JSON.stringify([
      p.id,
      p.setNumber,
      p.gameNumber,
      p.pointScoreRaw ?? p.pointScore ?? null,
      p.serverIsPlayer1,
      p.wonByPlayer1,
      p.resultType,
      p.letReplayed === true,
      p.cleaned === true,
      (p.shots ?? []).map((s) => [s.isPlayer1, ...strokeOf(s)]),
      // Only where it is so: work already kept in a browser has a key made
      // before this was read, and must still stand.
      ...(p.gameSettled ? [true] : []),
    ]),
  );
  const strokes = points.map((p) =>
    JSON.stringify((p.shots ?? []).map(strokeOf)),
  );
  return {
    points: hashOf(same, points.length),
    strokes: hashOf(strokes, points.length),
    exact: `${adScoring ? "ad" : "no-ad"}:${hashOf(facts, points.length)}`,
  };
}
