import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * An in-memory stand-in for the service-role Supabase client over plain row
 * arrays: `select` / `update`, the `eq` / `is` / `in` filters, `order`,
 * `range`, `maybeSingle` and `returns`. Updates mutate the rows in place and
 * answer the rows they matched, as PostgREST does with `.select()`.
 * `fail[table]` makes every query on that table answer an error.
 */
export type Row = Record<string, unknown>;

export function fakeTables(tables: Record<string, Row[]>) {
  const fail: Record<string, string | undefined> = {};
  const writes: Array<{ table: string; values: Row; matched: number }> = [];

  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let patch: Row | null = null;
    let single = false;
    let order: string | null = null;
    let window: [number, number] | null = null;

    const run = () => {
      if (fail[table]) {
        return { data: null, error: { message: fail[table] } };
      }
      let rows = (tables[table] ?? []).filter((row) =>
        filters.every((f) => f(row)),
      );
      if (patch) {
        for (const row of rows) Object.assign(row, patch);
        writes.push({ table, values: patch, matched: rows.length });
      }
      if (order) {
        const key = order;
        rows = [...rows].sort((a, b) =>
          String(a[key]).localeCompare(String(b[key])),
        );
      }
      if (window) rows = rows.slice(window[0], window[1] + 1);
      const copies = rows.map((row) => ({ ...row }));
      if (single) return { data: copies[0] ?? null, error: null };
      return { data: copies, error: null };
    };

    const chain = {
      select: () => chain,
      returns: () => chain,
      update: (values: Row) => {
        patch = values;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return chain;
      },
      is: (column: string, value: null) => {
        filters.push((row) => (row[column] ?? null) === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      order: (column: string) => {
        order = column;
        return chain;
      },
      range: (from: number, to: number) => {
        window = [from, to];
        return chain;
      },
      maybeSingle: () => {
        single = true;
        return chain;
      },
      then: <A>(resolve: (v: ReturnType<typeof run>) => A) =>
        Promise.resolve().then(run).then(resolve),
    };
    return chain;
  };

  return {
    client: { from } as unknown as SupabaseClient,
    tables,
    fail,
    writes,
  };
}
