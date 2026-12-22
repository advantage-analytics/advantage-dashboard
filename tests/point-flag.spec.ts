import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

import {
  flagPoint,
  readFlagNote,
  unflagPoint,
} from "../src/lib/services/points/point-flag";

/**
 * Flag a point: the one correction on a verified match. Whoever can read
 * the match may flag one of its points; only the server writes the flag.
 */

const MATCH = "11111111-1111-4111-8111-111111111111";
const POINT = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;

/** A tiny table store: `eq`, `is`, then read, insert, update or delete. */
function store(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = { point_flags: [], ...seed };
  const writes: string[] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let action: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    const hit = () =>
      (tables[table] ?? []).filter((row) =>
        filters.every(([column, value]) => (row[column] ?? null) === value),
      );
    const run = () => {
      if (action === "update") {
        for (const row of hit()) Object.assign(row, patch);
        writes.push(`${table}.update`);
        return { data: null, error: null };
      }
      if (action === "delete") {
        const gone = new Set(hit());
        tables[table] = (tables[table] ?? []).filter((r) => !gone.has(r));
        writes.push(`${table}.delete`);
        return { data: null, error: null };
      }
      return { data: hit(), error: null };
    };
    const q = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      is: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      maybeSingle: async () => ({ data: hit()[0] ?? null, error: null }),
      insert: async (row: Row) => {
        const list = (tables[table] ??= []);
        list.push({ id: `f${list.length + 1}`, resolved_at: null, ...row });
        writes.push(`${table}.insert`);
        return { error: null };
      },
      update: (next: Row) => {
        action = "update";
        patch = next;
        return q;
      },
      delete: () => {
        action = "delete";
        return q;
      },
      then: (resolve: (value: unknown) => void) => resolve(run()),
    };
    return q;
  };
  return { client: { from } as never, tables, writes };
}

/** What the caller can read (their RLS view), and the server's own store. */
function world(over: { verified?: boolean; canRead?: boolean } = {}) {
  const viewer = store(
    over.canRead === false
      ? {}
      : {
          matches: [{ id: MATCH, verified: over.verified ?? true }],
          points: [
            {
              id: POINT,
              match_id: MATCH,
              set_number: 2,
              game_number: 9,
              point_number: 82,
              video_time: 3321.5,
            },
          ],
        },
  );
  const admin = store({});
  return {
    admin,
    clients: (userId: string | null = "u1") => ({
      viewer: viewer.client,
      admin: admin.client,
      userId,
    }),
  };
}

test.describe("who may flag, and what", () => {
  test("a reader of a verified match flags a point, with where it sits", async () => {
    const w = world();
    const out = await flagPoint(w.clients(), {
      matchId: MATCH,
      pointId: POINT,
      note: "  the ball was in  ",
    });
    expect(out).toEqual({ ok: true, flagged: true });
    expect(w.admin.tables.point_flags).toEqual([
      {
        id: "f1",
        resolved_at: null,
        match_id: MATCH,
        point_id: POINT,
        flagged_by: "u1",
        note: "the ball was in",
        // Its place, kept for when a publish replaces the point's id.
        set_number: 2,
        game_number: 9,
        point_number: 82,
        video_time: 3321.5,
      },
    ]);
  });

  test("flagging twice is the same flag, with the newer note", async () => {
    const w = world();
    await flagPoint(w.clients(), { matchId: MATCH, pointId: POINT });
    await flagPoint(w.clients(), {
      matchId: MATCH,
      pointId: POINT,
      note: "second look",
    });
    expect(w.admin.tables.point_flags).toHaveLength(1);
    expect(w.admin.tables.point_flags[0].note).toBe("second look");
    // Another reader's flag on the same point is their own.
    await flagPoint(w.clients("u2"), { matchId: MATCH, pointId: POINT });
    expect(w.admin.tables.point_flags).toHaveLength(2);
  });

  test("a match they cannot read is one that does not exist: nothing is written", async () => {
    const w = world({ canRead: false });
    const out = await flagPoint(w.clients(), {
      matchId: MATCH,
      pointId: POINT,
    });
    expect(out).toEqual({ ok: false, error: "That point wasn't found." });
    expect(w.admin.writes).toEqual([]);
  });

  test("only a verified match: an AI-only one is checked, not flagged", async () => {
    const w = world({ verified: false });
    const out = await flagPoint(w.clients(), {
      matchId: MATCH,
      pointId: POINT,
    });
    expect(out.ok).toBe(false);
    expect(w.admin.writes).toEqual([]);
  });

  test("signed out, a bad id or a note too long: refused before any read", async () => {
    const w = world();
    expect(
      (await flagPoint(w.clients(null), { matchId: MATCH, pointId: POINT })).ok,
    ).toBe(false);
    expect(
      (await flagPoint(w.clients(), { matchId: "nope", pointId: POINT })).ok,
    ).toBe(false);
    expect(
      (
        await flagPoint(w.clients(), {
          matchId: MATCH,
          pointId: POINT,
          note: "x".repeat(501),
        })
      ).ok,
    ).toBe(false);
    expect(w.admin.writes).toEqual([]);
  });

  test("unflagging takes back only their own open flag", async () => {
    const w = world();
    await flagPoint(w.clients("u1"), { matchId: MATCH, pointId: POINT });
    await flagPoint(w.clients("u2"), { matchId: MATCH, pointId: POINT });
    const out = await unflagPoint(w.clients("u1"), {
      matchId: MATCH,
      pointId: POINT,
    });
    expect(out).toEqual({ ok: true, flagged: false });
    expect(w.admin.tables.point_flags.map((f) => f.flagged_by)).toEqual(["u2"]);
  });

  test("a note is trimmed, empty is none", () => {
    expect(readFlagNote("  hi ")).toEqual({ note: "hi" });
    expect(readFlagNote("   ")).toEqual({ note: null });
    expect(readFlagNote(undefined)).toEqual({ note: null });
    expect(readFlagNote(7)).toBeNull();
  });
});

test.describe("the migration", () => {
  const dir = resolve(process.cwd(), "supabase/migrations");
  const file = readdirSync(dir).find((name) =>
    name.endsWith("_point_flags.sql"),
  );
  const sql = file ? readFileSync(resolve(dir, file), "utf8") : "";

  test("clients read their own flags and write nothing", () => {
    expect(file).toBeTruthy();
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(
      /revoke all on table public\.point_flags from anon, authenticated/,
    );
    expect(sql).toMatch(
      /grant select on table public\.point_flags to authenticated/,
    );
    expect(sql).toMatch(/using \(flagged_by = \(select auth\.uid\(\)\)\)/);
    expect(sql).not.toMatch(/for (insert|update|delete|all)\b/);
  });

  test("a flag outlives its point: the id is set null, its place is kept", () => {
    expect(sql).toMatch(
      /point_id uuid references public\.points \(id\) on delete set null/,
    );
    for (const column of [
      "set_number",
      "game_number",
      "point_number",
      "video_time",
    ]) {
      expect(sql).toContain(column);
    }
  });
});
