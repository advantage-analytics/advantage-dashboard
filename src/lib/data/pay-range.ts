/** The Pay report's range (`?from=&to=`), read alike by the page and its skeleton. */

/** `YYYY-MM-DD` or null. */
export function parseDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : value;
}

/** UTC days, both ends included; this month so far where the URL names none. */
export function payRange(
  fromParam: unknown,
  toParam: unknown,
): { from: string; to: string } {
  const today = new Date().toISOString().slice(0, 10);
  const from = parseDay(fromParam) ?? `${today.slice(0, 7)}-01`;
  const to = parseDay(toParam) ?? today;
  return from > to ? { from: to, to: from } : { from, to };
}
