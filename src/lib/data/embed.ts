/** A PostgREST embed arrives as one object or a one-row array; either way, the row or null. */
export function one<T>(embed: T | T[] | null | undefined): T | null {
  return (Array.isArray(embed) ? embed[0] : embed) ?? null;
}
