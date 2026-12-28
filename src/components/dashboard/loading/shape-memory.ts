"use client";

import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";
import {
  SHAPE_COOKIE,
  shapeHash,
  withShape,
  type ShapeSeed,
} from "./shape-cookie";

/**
 * What a list looked like the last time this workspace rendered it, for that
 * route's loading skeleton.
 *
 * A skeleton shows before the server has counted anything, so it can only
 * draw the right number of rows from memory. The loaded page records its
 * shape with `useRememberShape`; the skeleton reads it back with
 * `useRecalledShape`. Stored per device and per workspace, so the common path
 * — open the app on Home, then click into a list — draws the real size the
 * first time. The server has no storage, so the newest shapes are mirrored
 * into a cookie (`shape-cookie.ts`) that each area's layout reads and hands
 * down (`ShapeSeedProvider`): a hard load's HTML then has the right size too.
 * A shape the cookie has let go renders the caller's default and swaps at
 * hydration.
 *
 * `surface` names the list (`"matches"`, `"roster"`, `"opponents:team"`);
 * `isShape` rejects anything stored by an older build or edited by hand.
 */
const PREFIX = "list-shape:";

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

const SeedContext = createContext<ShapeSeed>({});

/** Wraps an area whose skeletons are drawn on the server. */
export const ShapeSeedProvider = SeedContext.Provider;

const cache = new Map<string, { raw: string | null; shape: unknown }>();

function storageKey(surface: string, workspaceId: string): string {
  return `${PREFIX}${surface}:${workspaceId}`;
}

function read<T>(key: string, isShape: (value: unknown) => value is T) {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return undefined;
  }
  // Same string, same object: `useSyncExternalStore` compares snapshots by
  // identity and would loop on a fresh parse every render.
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.shape as T | undefined;
  let shape: T | undefined;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
    shape = isShape(parsed) ? parsed : undefined;
  } catch {
    shape = undefined;
  }
  cache.set(key, { raw, shape });
  return shape;
}

/**
 * What is stored now, for an event or an effect. `useRecalledShape` answers
 * only what the cookie holds on a hard load's first render, so a list that
 * adds to its own record reads it here at the moment it writes.
 */
export function recallShape<T>(
  surface: string,
  workspaceId: string,
  isShape: (value: unknown) => value is T,
): T | undefined {
  return read(storageKey(surface, workspaceId), isShape);
}

const noSubscription = () => () => {};

export function useRecalledShape<T>(
  surface: string,
  workspaceId: string,
  isShape: (value: unknown) => value is T,
): T | undefined {
  const key = storageKey(surface, workspaceId);
  const seed = useContext(SeedContext);
  return useSyncExternalStore(
    noSubscription,
    () => read(key, isShape),
    () => {
      const hash = shapeHash(key);
      const shape = Object.hasOwn(seed, hash) ? seed[hash] : undefined;
      return isShape(shape) ? shape : undefined;
    },
  );
}

function write(
  surface: string,
  workspaceId: string,
  serialised: string,
  reload = serialised,
) {
  const key = storageKey(surface, workspaceId);
  try {
    localStorage.setItem(key, serialised);
  } catch {
    // Private mode or a full quota — the skeleton falls back to its default.
  }
  try {
    const held = document.cookie
      .split("; ")
      .find((pair) => pair.startsWith(`${SHAPE_COOKIE}=`))
      ?.slice(SHAPE_COOKIE.length + 1);
    const next = withShape(held, key, JSON.parse(reload));
    if (next !== held)
      document.cookie = `${SHAPE_COOKIE}=${next}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
  } catch {
    // No cookie: a hard load starts from the default.
  }
}

/**
 * `reload` is what the cookie keeps instead, for a record too long to travel:
 * the part of it the page on screen would need.
 */
export function rememberShape(
  surface: string,
  workspaceId: string,
  shape: unknown,
  reload: unknown = shape,
): void {
  write(surface, workspaceId, JSON.stringify(shape), JSON.stringify(reload));
}

/**
 * Records `shape` whenever it changes. Pass a JSON-stable value: it is
 * compared by its serialised form, so an object built fresh each render does
 * not write on every render.
 */
export function useRememberShape(
  surface: string,
  workspaceId: string,
  shape: unknown,
): void {
  const serialised = JSON.stringify(shape);
  useEffect(() => {
    write(surface, workspaceId, serialised);
  }, [surface, workspaceId, serialised]);
}

/**
 * More than any list here draws. The server sizes its skeletons by what the
 * cookie says, and the cookie is the browser's to write: a count is never
 * taken on trust.
 */
const MOST_COUNT = 500;

/**
 * A whole count from 0 to `MOST_COUNT` — the field type every remembered
 * shape is built from.
 */
export function isCount(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= MOST_COUNT
  );
}

/**
 * A whole number the skeleton only prints, or cuts to its own limit before
 * drawing by it: a pill's count, a list's full length. `isCount`'s ceiling
 * would throw the whole record away over a number nothing is sized by.
 */
export function isTally(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= 1_000_000_000
  );
}
