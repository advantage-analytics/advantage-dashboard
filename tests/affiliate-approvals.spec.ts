import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { GET } from "@/app/api/cron/affiliate-approvals/route";
import { runAffiliateApprovals } from "@/lib/services/affiliates/approvals";

/**
 * T7 of docs/plans/affiliate-program.md: the daily affiliate run, with an
 * injected clock over two in-memory tables.
 */

type Row = Record<string, unknown>;

/** The value at `column`, reading `a->>b` as a JSON path. */
function read(row: Row, column: string): unknown {
  const [base, key] = column.split("->>");
  const value = row[base];
  return key === undefined
    ? value
    : ((value as Record<string, unknown> | null)?.[key] ?? null);
}

function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let patch: Row | null = null;
    const run = () => {
      const rows = tables[table].filter((row) => filters.every((f) => f(row)));
      if (patch) for (const row of rows) Object.assign(row, patch);
      return { data: rows.map((row) => ({ ...row })), error: null };
    };
    const chain = {
      select: () => chain,
      update: (values: Row) => {
        patch = values;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => read(row, column) === value);
        return chain;
      },
      lte: (column: string, value: string) => {
        filters.push((row) => String(read(row, column)) <= value);
        return chain;
      },
      not: (column: string, op: "is", value: null) => {
        filters.push((row) => read(row, column) !== value);
        return chain;
      },
      then: <A>(resolve: (v: ReturnType<typeof run>) => A) =>
        Promise.resolve().then(run).then(resolve),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date("2027-06-01T09:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

function commission(id: string, created: string, status = "pending"): Row {
  return { id, status, created_at: created, approved_at: null };
}

test("pending commissions 60 days old are approved; day 59, void and approved ones are not", async () => {
  const commissions = [
    commission("day-60", daysAgo(60)),
    commission("day-90", daysAgo(90)),
    commission("day-59", daysAgo(59)),
    commission("void", daysAgo(90), "void"),
    {
      ...commission("done", daysAgo(120), "approved"),
      approved_at: "2027-03-01T00:00:00.000Z",
    },
  ];
  const db = fakeDb({ affiliate_commissions: commissions, affiliates: [] });
  const run = await runAffiliateApprovals(db, NOW);
  expect(run).toEqual({ approved: 2, rateChanges: 0 });
  expect(
    commissions.map((row) => [row.id, row.status, row.approved_at]),
  ).toEqual([
    ["day-60", "approved", NOW.toISOString()],
    ["day-90", "approved", NOW.toISOString()],
    ["day-59", "pending", null],
    ["void", "void", null],
    ["done", "approved", "2027-03-01T00:00:00.000Z"],
  ]);
});

test("a rate change whose day has come is applied and cleared; a future one waits", async () => {
  const affiliates: Row[] = [
    {
      id: "due",
      rate_bps: 1000,
      higher_rate_bps: 1500,
      higher_rate_threshold: 5,
      pending_rate_change: {
        rate_bps: 800,
        higher_rate_bps: 1200,
        starts_at: "2027-06-01T00:00:00.000Z",
      },
    },
    {
      id: "future",
      rate_bps: 1000,
      higher_rate_bps: 1500,
      higher_rate_threshold: 5,
      pending_rate_change: {
        rate_bps: 700,
        starts_at: "2027-06-02T00:00:00.000Z",
      },
    },
    {
      id: "none",
      rate_bps: 1000,
      higher_rate_bps: null,
      higher_rate_threshold: null,
      pending_rate_change: null,
    },
  ];
  const db = fakeDb({ affiliate_commissions: [], affiliates });
  expect(await runAffiliateApprovals(db, NOW)).toEqual({
    approved: 0,
    rateChanges: 1,
  });
  expect(affiliates[0]).toEqual({
    id: "due",
    rate_bps: 800,
    higher_rate_bps: 1200,
    higher_rate_threshold: 5,
    pending_rate_change: null,
  });
  expect(affiliates[1]).toMatchObject({
    rate_bps: 1000,
    pending_rate_change: { rate_bps: 700 },
  });
  expect(affiliates[2]).toMatchObject({ rate_bps: 1000 });
});

test("a second run with the same clock changes nothing", async () => {
  const commissions = [commission("day-60", daysAgo(60))];
  const affiliates: Row[] = [
    {
      id: "due",
      rate_bps: 1000,
      higher_rate_bps: null,
      higher_rate_threshold: null,
      pending_rate_change: {
        rate_bps: 800,
        starts_at: "2027-05-31T00:00:00.000Z",
      },
    },
  ];
  const db = fakeDb({ affiliate_commissions: commissions, affiliates });
  await runAffiliateApprovals(db, NOW);
  const after = structuredClone({ commissions, affiliates });
  expect(await runAffiliateApprovals(db, NOW)).toEqual({
    approved: 0,
    rateChanges: 0,
  });
  expect({ commissions, affiliates }).toEqual(after);
});

test("the route is a daily cron, and checks the bearer before the service role", async () => {
  const vercel = JSON.parse(
    readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"),
  ) as { crons: Array<{ path: string; schedule: string }> };
  expect(vercel.crons).toContainEqual({
    path: "/api/cron/affiliate-approvals",
    schedule: "0 7 * * *",
  });

  const src = readFileSync(
    resolve(process.cwd(), "src/app/api/cron/affiliate-approvals/route.ts"),
    "utf8",
  );
  const auth = src.indexOf(
    "authorizeCronRequest(request, process.env.CRON_SECRET)",
  );
  const refuse = src.indexOf("{ status: 401 }");
  const admin = src.indexOf("createAdminClient()");
  expect(auth).toBeGreaterThan(-1);
  expect(refuse).toBeGreaterThan(auth);
  expect(admin).toBeGreaterThan(refuse);

  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "a-secret-long-enough-for-the-check-0123456789";
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const headers of [{}, { authorization: "Bearer wrong" }] as Record<
      string,
      string
    >[]) {
      const answer = await GET(
        new Request("http://localhost/api/cron/affiliate-approvals", {
          headers,
        }),
      );
      expect(answer.status).toBe(401);
    }
  } finally {
    console.warn = warn;
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  }
});
