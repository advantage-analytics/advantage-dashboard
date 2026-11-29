import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { SeasonVizMatch } from "@/lib/data/player-season-viz";

/**
 * A season's points on their way to the browser, so the opened card's filters
 * are folded there (`buildSeasonLightbox`, the same function the page calls)
 * instead of by a server round trip per click.
 *
 * Compact, because a season is thousands of shots: rows become columns, and a
 * column holds numbers, bits, or an index into its distinct values. Nothing
 * is rounded: a placement a band edge decides must decide the same way here
 * as on the server.
 *
 * Left out, as nothing in the fold reads them and they are most of the bytes:
 * the uuids (a point's and a shot's ids are renamed `<match>.<n>`, still
 * unique across the season), the prose description, and who saved a point
 * (never read for a season). `tests/season-viz-wire.spec.ts` pins that a
 * decoded season folds to the same cards and courts.
 *
 * Pure: the page encodes, the browser decodes.
 */

type Cell = string | number | boolean | null | undefined;

/** One column: raw numbers, a bit string, or distinct values and indexes. */
type Column = { n: number[] } | { b: string } | { d: Cell[]; i: number[] };

interface Table {
  /** Rows. */
  l: number;
  /** Columns by field name; a field no row has is absent. */
  c: Record<string, Column>;
}

type WireMatch = Omit<SeasonVizMatch, "points"> & {
  points: Table;
  shots: Table;
  /** Shots per point, in point order; -1 where the point carries none. */
  shotCounts: number[];
};

/** Fields the fold never reads, or that are rebuilt by `decodeSeason`. */
const LEFT_OUT = new Set(["id", "description", "saved", "savedBy", "shots"]);

/** `undefined` inside a distinct-values list, which JSON cannot hold. */
const ABSENT = { u: 1 };

function encodeColumn(values: readonly Cell[]): Column {
  if (values.every((v) => typeof v === "number" && Number.isFinite(v)))
    return { n: values as number[] };
  if (values.every((v) => typeof v === "boolean"))
    return { b: values.map((v) => (v ? "1" : "0")).join("") };
  const index = new Map<Cell, number>();
  const i = values.map((value) => {
    let at = index.get(value);
    if (at === undefined) {
      at = index.size;
      index.set(value, at);
    }
    return at;
  });
  return {
    d: [...index.keys()].map((v) =>
      v === undefined ? (ABSENT as unknown as Cell) : v,
    ),
    i,
  };
}

function decodeColumn(column: Column): Cell[] {
  if ("n" in column) return column.n;
  if ("b" in column) return [...column.b].map((bit) => bit === "1");
  const values = column.d.map((v) =>
    typeof v === "object" && v !== null ? undefined : v,
  );
  return column.i.map((at) => values[at]);
}

function encodeTable(rows: readonly object[]): Table {
  const fields = new Set<string>();
  for (const row of rows)
    for (const key of Object.keys(row)) if (!LEFT_OUT.has(key)) fields.add(key);
  const c: Record<string, Column> = {};
  for (const field of fields)
    c[field] = encodeColumn(
      rows.map((row) => (row as Record<string, Cell>)[field]),
    );
  return { l: rows.length, c };
}

function decodeTable(table: Table): Record<string, Cell>[] {
  const rows: Record<string, Cell>[] = Array.from(
    { length: table.l },
    () => ({}),
  );
  for (const [field, column] of Object.entries(table.c))
    decodeColumn(column).forEach((value, r) => {
      if (value !== undefined) rows[r][field] = value;
    });
  return rows;
}

/** The season as one JSON text. */
export function encodeSeason(perMatch: readonly SeasonVizMatch[]): string {
  return JSON.stringify(
    perMatch.map(({ points, ...match }): WireMatch => ({
      ...match,
      points: encodeTable(points),
      shots: encodeTable(points.flatMap((p) => p.shots ?? [])),
      shotCounts: points.map((p) => p.shots?.length ?? -1),
    })),
  );
}

/** `encodeSeason`'s text back as the matches the fold reads. */
export function decodeSeason(text: string): SeasonVizMatch[] {
  return (JSON.parse(text) as WireMatch[]).map(
    ({ points, shots, shotCounts, ...match }, m): SeasonVizMatch => {
      const allShots = decodeTable(shots).map((shot, s) => ({
        ...shot,
        id: `${m}.s${s}`,
      })) as unknown as MatchShot[];
      let at = 0;
      return {
        ...match,
        points: decodeTable(points).map((point, p) => {
          const count = shotCounts[p];
          const own = count < 0 ? undefined : allShots.slice(at, at + count);
          at += Math.max(0, count);
          return {
            ...point,
            id: `${m}.${p}`,
            description: "",
            saved: false,
            savedBy: [],
            ...(own ? { shots: own } : {}),
          } as unknown as MatchPoint;
        }),
      };
    },
  );
}
