/**
 * The shapes this browser drew most recently, mirrored into one cookie so a
 * hard load's skeleton is the right size in the server's own HTML.
 * `localStorage` (`shape-memory.ts`) keeps every shape; this keeps the newest
 * few, because a cookie travels with every request.
 *
 * Its own module with no "use client": the layouts read it on the server.
 * Sizes and counts only, as everywhere in the shape memory, and each is filed
 * under a hash, so no address or id is written out (a record that names a
 * match hashes its id first, `report-facts-memory.tsx`).
 */
export const SHAPE_COOKIE = "list_shapes";

/** Room for a few walls or a couple of dozen lists, encoded. */
export const SHAPE_COOKIE_MAX = 2800;

/** Hash of a storage key → the shape under it. */
export type ShapeSeed = Readonly<Record<string, unknown>>;

type Entry = [hash: string, shape: unknown];

/** FNV-1a. A collision is harmless: every reader validates what it gets. */
export function shapeHash(key: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function encode(entries: readonly Entry[]): string {
  // btoa takes Latin-1 alone, and a cookie takes no `+`, `/` or `=` safely.
  const json = JSON.stringify(entries).replace(
    /[\u0080-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return btoa(json)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** Newest first. Anything unreadable is no entries. */
function decode(value: string | undefined): Entry[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(
      atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    );
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is Entry =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string",
    );
  } catch {
    return [];
  }
}

/** More values than any shape here holds. */
const MOST_VALUES = 300;

/** Whether a shape is small enough to be one of ours. */
function isSmall(shape: unknown): boolean {
  let left = MOST_VALUES;
  const walk = (value: unknown): boolean => {
    if (--left < 0) return false;
    if (typeof value !== "object" || value === null) return true;
    return Object.values(value).every(walk);
  };
  return walk(shape);
}

/**
 * For the server, which draws by these: the browser wrote the cookie, so
 * anything bigger than a shape is dropped here and each reader still checks
 * what it takes (`isShape`).
 */
export function readShapeCookie(value: string | undefined): ShapeSeed {
  return Object.fromEntries(
    decode(value).filter(([, shape]) => isSmall(shape)),
  );
}

/** The cookie with this shape newest, the oldest dropped until it fits. */
export function withShape(
  value: string | undefined,
  key: string,
  shape: unknown,
): string {
  const hash = shapeHash(key);
  const entries: Entry[] = [
    [hash, shape],
    ...decode(value).filter(([other]) => other !== hash),
  ];
  // One that would not fit on its own must not push out the rest.
  if (encode([[hash, shape]]).length > SHAPE_COOKIE_MAX) entries.shift();
  let next = encode(entries);
  while (next.length > SHAPE_COOKIE_MAX && entries.length > 0) {
    entries.pop();
    next = encode(entries);
  }
  return next;
}
