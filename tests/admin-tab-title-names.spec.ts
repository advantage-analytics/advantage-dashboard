import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readAdminAffiliateName } from "@/lib/data/admin-affiliates-server";
import { readLabelSessionNames } from "@/lib/data/labels-server";
import type { AdminClient } from "@/lib/supabase/admin";

/**
 * The names behind the admin tab titles. They read with the service role, so
 * each asks the admin gate before it touches a table.
 */

const SESSION = "11111111-1111-4111-8111-111111111111";
const MATCH = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

/** Answers the reads from fixture rows and records which tables were asked. */
function fakeDb(tables: Record<string, Row[]>) {
  const asked: string[] = [];
  const db = {
    from(table: string) {
      asked.push(table);
      let rows = tables[table] ?? [];
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          rows = rows.filter((row) => row[column] === value);
          return chain;
        },
        in(column: string, values: unknown[]) {
          rows = rows.filter((row) => values.includes(row[column]));
          return chain;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      };
      return chain;
    },
  };
  return { db, asked };
}

test.describe("a label session's players", () => {
  const read = (
    kind: string,
    options: { admin?: boolean; id?: string } = {},
  ) => {
    const { db, asked } = fakeDb({
      label_sessions: [{ id: SESSION, match_id: MATCH, kind }],
      matches: [{ id: MATCH, player1_name: "Jordan Lee", player2_name: null }],
    });
    const names = readLabelSessionNames(options.id ?? SESSION, {
      requireAdmin: async () =>
        options.admin === false ? null : { id: "admin" },
      createAdminClient: () => db as unknown as AdminClient,
    } as Parameters<typeof readLabelSessionNames>[1]);
    return { names, asked };
  };

  test("are the match's, with the page's own fallback", async () => {
    expect(await read("analyst").names).toEqual({
      kind: "analyst",
      player1Name: "Jordan Lee",
      player2Name: "Player 2",
    });
  });

  test("are not read for anyone but an admin, or for a malformed id", async () => {
    for (const options of [{ admin: false }, { id: "nope" }]) {
      const { names, asked } = read("analyst", options);
      expect(await names).toBeNull();
      expect(asked).toEqual([]);
    }
  });

  test("are withheld for a player's own review", async () => {
    expect(await read("self").names).toBeNull();
  });
});

test.describe("an affiliate's name", () => {
  const affiliates = [
    { id: "aff-coach", name: "Dana Rivera", type: "coach" },
    { id: "aff-player", name: "Sam Player", type: "player" },
  ];
  const guard = async () => ({ id: "admin" });

  test("is read for a coach or creator only", async () => {
    const admin = fakeDb({ affiliates }).db as unknown as SupabaseClient;
    const name = (id: string) => readAdminAffiliateName(id, { admin, guard });
    expect(await name("aff-coach")).toBe("Dana Rivera");
    expect(await name("aff-player")).toBeNull();
    expect(await name("nobody")).toBeNull();
  });

  test("is not read when the admin gate refuses", async () => {
    const { db, asked } = fakeDb({ affiliates });
    await expect(
      readAdminAffiliateName("aff-coach", {
        admin: db as unknown as SupabaseClient,
        guard: async () => {
          throw new Error("NEXT_NOT_FOUND");
        },
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(asked).toEqual([]);
  });
});
