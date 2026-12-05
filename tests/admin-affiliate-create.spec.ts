import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createAffiliate,
  newAffiliateDefaults,
  validateNewAffiliate,
  type NewAffiliateInput,
} from "@/lib/services/affiliates/create";

/**
 * T17 of docs/plans/affiliate-program.md: New affiliate on Admin ›
 * Affiliates (board 5a's dialog). The write runs over fixture tables.
 */

type Row = Record<string, unknown>;

/** `ilike` as Postgres reads it: case-insensitive, `\_` and `\%` literal. */
function ilike(value: unknown, pattern: string): boolean {
  const re = pattern.replace(
    /\\([\\%_])|([%_])|([.*+?^${}()|[\]])/g,
    (_, escaped, wild, meta) =>
      escaped
        ? `\\${escaped}`
        : wild === "%"
          ? ".*"
          : wild === "_"
            ? "."
            : `\\${meta}`,
  );
  return new RegExp(`^${re}$`, "i").test(String(value ?? ""));
}

function fakeDb(tables: Record<string, Row[]>) {
  let writes = 0;
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let pending: Row | null = null;
    let updating = false;
    const rows = () =>
      (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const chain = {
      select: () => chain,
      insert: (row: Row) => {
        pending = row;
        return chain;
      },
      update: (row: Row) => {
        pending = row;
        updating = true;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return chain;
      },
      ilike: (column: string, pattern: string) => {
        filters.push((row) => ilike(row[column], pattern));
        return chain;
      },
      limit: (n: number) => ({
        then: <A>(done: (v: { data: Row[]; error: null }) => A) =>
          Promise.resolve({ data: rows().slice(0, n), error: null }).then(done),
      }),
      single: async () => {
        writes++;
        const list = (tables[table] ??= []);
        if (updating) {
          const target = rows()[0];
          if (!target) return { data: null, error: { code: "PGRST116" } };
          const clash = list.some(
            (row) =>
              row !== target &&
              String(row.code).toLowerCase() ===
                String(pending!.code).toLowerCase(),
          );
          if (clash) return { data: null, error: { code: "23505" } };
          Object.assign(target, pending);
          return { data: { id: target.id }, error: null };
        }
        const clash = list.some(
          (row) =>
            String(row.code).toLowerCase() ===
              String(pending!.code).toLowerCase() ||
            (pending!.user_id != null && row.user_id === pending!.user_id),
        );
        if (clash) {
          const onUser =
            pending!.user_id != null &&
            list.some((row) => row.user_id === pending!.user_id);
          return {
            data: null,
            error: {
              code: "23505",
              message: onUser
                ? 'duplicate key value violates unique constraint "affiliates_user_id_key"'
                : 'duplicate key value violates unique constraint "affiliates_code_lower_key"',
            },
          };
        }
        const row = { id: `aff-${list.length + 1}`, ...pending! };
        list.push(row);
        return { data: { id: row.id }, error: null };
      },
    };
    return chain;
  };
  return {
    client: { from } as unknown as SupabaseClient,
    tables,
    writes: () => writes,
  };
}

const world = () =>
  fakeDb({
    affiliates: [
      { id: "aff-0", type: "coach", code: "COACH_RIVERA", user_id: "u-rivera" },
      { id: "aff-inv", type: "player", code: "LENA-7QX4", user_id: "u-lena" },
    ],
    users: [
      { id: "u-lena", email: "Lena@BrooksJuniors.com" },
      { id: "u-twin-1", email: "twin@club.test" },
      { id: "u-twin-2", email: "TWIN@club.test" },
      { id: "u-rivera", email: "rivera@club.test" },
    ],
  });

const coach = (over: Partial<NewAffiliateInput> = {}): NewAffiliateInput => ({
  type: "coach",
  name: "Lena Brooks",
  email: "lena@brooksjuniors.com",
  organization: "Brooks Juniors",
  code: "LENAB",
  ...newAffiliateDefaults("coach"),
  ...over,
});

const allowed = async () => true;

test("a non-admin caller is refused before the service role is touched", async () => {
  const result = await createAffiliate({
    get admin(): SupabaseClient {
      throw new Error("built the admin client for a non-admin");
    },
    isAdmin: async () => false,
    input: coach(),
  });
  expect(result).toEqual({
    ok: false,
    reason: "not_admin",
    message: "Admins only.",
  });
});

test("the action re-checks admin itself", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/app/admin/affiliates/actions.ts"),
    "utf8",
  );
  const action = src.slice(src.indexOf("export async function addAffiliate"));
  expect(action).toContain(
    "isAdmin: async () => (await requireAdmin()) !== null",
  );
  expect(action).toContain("get admin()");
});

test("a coach's defaults are stored: 10%, 15% from 5 paying", async () => {
  const db = world();
  const result = await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: coach(),
  });
  expect(result).toMatchObject({ ok: true, userId: null });
  expect(db.tables.affiliates.at(-1)).toMatchObject({
    type: "coach",
    name: "Lena Brooks",
    email: "lena@brooksjuniors.com",
    organization: "Brooks Juniors",
    code: "LENAB",
    rate_bps: 1000,
    higher_rate_bps: 1500,
    higher_rate_threshold: 5,
    bounty_player_cents: null,
    bounty_player_pro_cents: null,
  });
});

test("a creator's defaults are stored: $50 / $100", async () => {
  const db = world();
  await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: {
      type: "creator",
      name: "Sam Court",
      code: "SAMCOURT",
      ...newAffiliateDefaults("creator"),
      // A coach field left over is ignored for a creator.
      ratePercent: "12",
    },
  });
  expect(db.tables.affiliates.at(-1)).toMatchObject({
    type: "creator",
    email: null,
    organization: null,
    rate_bps: null,
    higher_rate_bps: null,
    higher_rate_threshold: null,
    bounty_player_cents: 5000,
    bounty_player_pro_cents: 10000,
  });
});

test("the pay can be changed before saving", async () => {
  const db = world();
  await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: coach({
      ratePercent: "12.5",
      higherRatePercent: "",
      higherRateThreshold: "",
    }),
  });
  expect(db.tables.affiliates.at(-1)).toMatchObject({
    rate_bps: 1250,
    higher_rate_bps: null,
    higher_rate_threshold: null,
  });
});

test("a code in use, in any case, is a field error and writes nothing", async () => {
  for (const code of ["coach_rivera", "COACH_RIVERA", "Coach_Rivera"]) {
    const db = world();
    const result = await createAffiliate({
      admin: db.client,
      isAdmin: allowed,
      input: coach({ code }),
    });
    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: { code: "That code is in use." },
    });
    expect(db.writes()).toBe(0);
    expect(db.tables.affiliates).toHaveLength(2);
  }
  // `_` is literal, not a wildcard: COACHXRIVERA is free.
  const db = world();
  expect(
    await createAffiliate({
      admin: db.client,
      isAdmin: allowed,
      input: coach({ code: "COACHXRIVERA" }),
    }),
  ).toMatchObject({ ok: true });
});

test("bad input is a field error and writes nothing", async () => {
  expect(
    validateNewAffiliate(
      coach({ name: " ", code: "a", email: "nope", ratePercent: "120" }),
    ),
  ).toEqual({
    ok: false,
    errors: {
      name: "Their name.",
      email: "An email address.",
      code: "2 to 40 letters, numbers, - or _.",
      ratePercent: "A rate from 0% to 100%.",
    },
  });
  const db = world();
  await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: coach({ name: "" }),
  });
  expect(db.writes()).toBe(0);
});

test("their Advantage account: one exact match sets user_id", async () => {
  const db = world();
  db.tables.affiliates = db.tables.affiliates.filter((a) => a.id !== "aff-inv");
  const result = await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: coach({ accountEmail: "lena@brooksjuniors.com" }),
  });
  expect(result).toMatchObject({ ok: true, userId: "u-lena" });
  expect(db.tables.affiliates.at(-1)).toMatchObject({ user_id: "u-lena" });
});

test("an account with only its player invite row has that row made theirs", async () => {
  const db = world();
  const result = await createAffiliate({
    admin: db.client,
    isAdmin: allowed,
    input: coach({ accountEmail: "lena@brooksjuniors.com" }),
  });
  expect(result).toEqual({ ok: true, id: "aff-inv", userId: "u-lena" });
  expect(db.tables.affiliates).toHaveLength(2);
  expect(db.tables.affiliates.find((a) => a.id === "aff-inv")).toMatchObject({
    type: "coach",
    code: "LENAB",
    user_id: "u-lena",
    rate_bps: 1000,
  });
});

test("a race with their own invite row is an account error, not a code one", async () => {
  const db = world();
  db.tables.users.push({ id: "u-sam", email: "sam@club.test" });
  // The invite row lands between the account check and the insert.
  const from = db.client.from.bind(db.client);
  let reads = 0;
  (db.client as unknown as { from: typeof from }).from = (table: string) => {
    if (table === "affiliates" && ++reads === 3) {
      db.tables.affiliates.push({
        id: "aff-sam",
        type: "player",
        code: "SAM-AAAA",
        user_id: "u-sam",
      });
    }
    return from(table);
  };
  expect(
    await createAffiliate({
      admin: db.client,
      isAdmin: allowed,
      input: coach({ code: "SAMC", accountEmail: "sam@club.test" }),
    }),
  ).toEqual({
    ok: false,
    reason: "invalid",
    errors: { accountEmail: "That account already has a code." },
  });
});

test("no match, or more than one, leaves user_id null", async () => {
  for (const accountEmail of ["nobody@club.test", "twin@club.test"]) {
    const db = world();
    const result = await createAffiliate({
      admin: db.client,
      isAdmin: allowed,
      input: coach({ accountEmail }),
    });
    expect(result).toMatchObject({ ok: true, userId: null });
    expect(db.tables.affiliates.at(-1)).toMatchObject({ user_id: null });
  }
});

test("an account that already has a code is refused", async () => {
  const db = world();
  expect(
    await createAffiliate({
      admin: db.client,
      isAdmin: allowed,
      input: coach({ accountEmail: "rivera@club.test" }),
    }),
  ).toEqual({
    ok: false,
    reason: "invalid",
    errors: { accountEmail: "That account already has a code." },
  });
  expect(db.writes()).toBe(0);
});

test("the list's header carries New affiliate", () => {
  const src = readFileSync(
    resolve(
      process.cwd(),
      "src/components/admin/affiliates/affiliates-page-content.tsx",
    ),
    "utf8",
  );
  expect(src).toContain("<NewAffiliateButton />");
});
