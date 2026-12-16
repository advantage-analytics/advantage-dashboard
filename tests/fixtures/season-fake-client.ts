import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A fake Supabase client that filters like PostgREST and logs what is asked —
 * shared by the personal and team season loader specs, which pin which reads
 * a season makes.
 */

export type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { message: string } | null };

export class FakeQuery implements PromiseLike<Answer> {
  private readonly filters: ((row: Row) => boolean)[] = [];
  private slice: [number, number] | null = null;

  constructor(
    private readonly table: string,
    private readonly rows: Row[] | Error,
    private readonly log: string[],
  ) {}

  select() {
    this.log.push(`${this.table}.select`);
    return this;
  }
  eq(column: string, value: unknown) {
    this.log.push(`${this.table}.eq(${column}=${String(value)})`);
    this.filters.push((row) => row[column] === value);
    return this;
  }
  is(column: string, value: unknown) {
    this.log.push(`${this.table}.is(${column}=${String(value)})`);
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.log.push(
      `${this.table}.in(${column}=${values.map(String).sort().join(",")})`,
    );
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  range(from: number, to: number) {
    this.slice = [from, to];
    return this;
  }

  then<R1 = Answer, R2 = never>(
    onfulfilled?: ((value: Answer) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return Promise.resolve(this.answer()).then(onfulfilled, onrejected);
  }

  private answer(): Answer {
    if (this.rows instanceof Error) {
      return { data: null, error: { message: this.rows.message } };
    }
    let data = this.rows.filter((row) =>
      this.filters.every((keep) => keep(row)),
    );
    if (this.slice) data = data.slice(this.slice[0], this.slice[1] + 1);
    return { data, error: null };
  }
}

export function fakeClient(tables: Record<string, Row[] | Error>) {
  const log: string[] = [];
  const client = {
    from(table: string) {
      return new FakeQuery(table, tables[table] ?? [], log);
    },
    // `season_points` answers nothing an array, which the points reader takes
    // as "no such function" and reads each match on its own — so every match
    // whose points are asked for shows up in the log either way.
    rpc(name: string, args?: { p_match_ids?: string[] }) {
      log.push(
        `rpc:${name}(${[...(args?.p_match_ids ?? [])].sort().join(",")})`,
      );
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as SupabaseClient;
  return { client, log };
}
