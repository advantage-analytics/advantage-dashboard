import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  personalVideoAllowance,
  readPersonalUsageRows,
} from "@/lib/data/admin-pilots-server";
import { videoUsedSecondsFor } from "@/lib/data/admin-teams-server";
import { allowanceFor } from "@/lib/services/splitstep/allowance";

/**
 * What the admin console counts an allowance over: the same window the cap is
 * for, and every row of it. Offline, against a query that records its filters
 * and pages the way PostgREST does.
 */

const realError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

type Row = Record<string, unknown>;

function fakeDb(rows: Row[], error: { message: string } | null = null) {
  const filters: [string, string, unknown][] = [];
  const orders: string[] = [];
  const ranges: [number, number][] = [];
  const query: Record<string, unknown> = {};
  for (const op of ["eq", "gte", "lt", "in"]) {
    query[op] = (column: string, value: unknown) => {
      filters.push([op, column, value]);
      return query;
    };
  }
  query.select = () => query;
  query.order = (column: string) => {
    orders.push(column);
    return query;
  };
  query.range = async (from: number, to: number) => {
    ranges.push([from, to]);
    return error
      ? { data: null, error }
      : { data: rows.slice(from, to + 1), error: null };
  };
  const db = { from: () => query } as unknown as SupabaseClient;
  return { db, filters, orders, ranges };
}

const FEB_10 = new Date("2027-02-10T00:00:00Z");
const ON_PLAYER = {
  individual_pilot: true,
  is_admin: false,
  video_hours_override: null,
  plan: "player",
};
const PERIOD = {
  planPeriod: "monthly",
  planPeriodStart: "2027-01-20T00:00:00Z",
  planPeriodEnd: "2027-02-20T00:00:00Z",
  planStatus: "active",
} as const;

test("a pilot on a plan: the cap is the plan's and so are the rows it counts", async () => {
  const allowance = personalVideoAllowance(ON_PLAYER, PERIOD, FEB_10);
  expect([allowance.kind, allowance.capSeconds]).toEqual(["plan", 10 * 3600]);

  const { db, filters } = fakeDb([
    { reserved_seconds: 600, actual_seconds: null, created_at: "a" },
    { reserved_seconds: 900, actual_seconds: 300, created_at: "b" },
  ]);
  expect(await readPersonalUsageRows(db, "u1", allowance)).toEqual([
    { seconds: 600, at: "a" },
    { seconds: 300, at: "b" },
  ]);
  // The window, never the calendar month.
  expect(filters).toEqual([
    ["eq", "account_id", "u1"],
    ["eq", "account_type", "individual"],
    ["eq", "released", false],
    ["gte", "created_at", "2027-01-20T00:00:00.000Z"],
    ["lt", "created_at", "2027-02-20T00:00:00.000Z"],
  ]);
});

test("a failed payment leaves no cap; before the switch it is the month", async () => {
  expect(
    personalVideoAllowance(
      ON_PLAYER,
      { ...PERIOD, planStatus: "past_due" },
      FEB_10,
    ).capSeconds,
  ).toBe(0);

  const beta = personalVideoAllowance(
    { ...ON_PLAYER, plan: "free" },
    undefined,
    new Date("2026-12-10T00:00:00Z"),
  );
  const { db, filters } = fakeDb([]);
  await readPersonalUsageRows(db, "u1", beta);
  expect(filters.at(-1)).toEqual(["eq", "billing_month", "2026-12-01"]);
});

test("a season's rows past PostgREST's cap are all counted, in a fixed order", async () => {
  const season = allowanceFor(
    {
      kind: "team",
      orgType: "college",
      programPlan: {
        id: "starter",
        term: "spring",
        startsOn: "2027-01-01",
        endsOn: "2027-05-31",
      },
    },
    FEB_10,
  );
  const rows = Array.from({ length: 2300 }, () => ({
    account_id: "p1",
    reserved_seconds: 10,
    actual_seconds: null,
    created_at: "2027-02-01T00:00:00Z",
  }));
  const { db, orders, ranges } = fakeDb(rows);
  const used = await videoUsedSecondsFor(db, new Map([["p1", season]]));
  expect(used?.get("p1")).toBe(23_000);
  expect(orders).toEqual(["id"]);
  expect(ranges).toHaveLength(5);

  // A page that fails is no total at all.
  const broken = fakeDb([], { message: "timeout" });
  expect(
    await videoUsedSecondsFor(broken.db, new Map([["p1", season]])),
  ).toBeNull();
});
