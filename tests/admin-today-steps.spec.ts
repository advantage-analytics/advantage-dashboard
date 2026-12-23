import { expect, test } from "@playwright/test";

import type { TodayPage } from "@/lib/data/admin-today-server";
import type { FlagCounts } from "@/lib/services/labels/job-groups";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Admin › Today waits for the database one step at a time, so what these pin
 * is how MANY steps the load takes however many flagged points there are, and
 * that the rows and counts are the ones a point-by-point read gives.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PILOT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DAY = "2026-12-10T10:00:00.000Z";

type Row = Record<string, unknown>;

/**
 * Tables in memory, answered in rounds: every request in flight is answered
 * together once no more arrive, so `steps` is the longest chain of requests
 * that had to wait for one another.
 */
function steppedClient(tables: Record<string, Row[]>, failing?: string) {
  const steps: string[][] = [];
  let waiting: { table: string; answer: () => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const turn = (table: string) =>
    new Promise<void>((answer) => {
      waiting.push({ table, answer });
      clearTimeout(timer);
      timer = setTimeout(() => {
        const round = waiting;
        waiting = [];
        steps.push(round.map((request) => request.table));
        for (const request of round) request.answer();
      }, 10);
    });

  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let span: [number, number] = [0, 999]; // PostgREST's own row cap
    let single = false;
    const chain: Record<string, unknown> = {};
    const where = (test: (row: Row) => boolean) => {
      filters.push(test);
      return chain;
    };
    for (const name of ["select", "order", "limit", "returns", "upsert"])
      chain[name] = () => chain;
    chain.eq = (key: string, value: unknown) =>
      where((row) => row[key] === value);
    chain.neq = (key: string, value: unknown) =>
      where((row) =>
        Array.isArray(row[key])
          ? JSON.stringify(row[key]) !== value
          : row[key] !== value,
      );
    chain.in = (key: string, values: unknown[]) =>
      where((row) => values.includes(row[key]));
    chain.not = (key: string) => where((row) => row[key] != null);
    chain.gt = (key: string, value: string) =>
      where((row) => String(row[key]) > value);
    chain.gte = chain.gt;
    chain.lt = (key: string, value: string) =>
      where((row) => String(row[key]) < value);
    chain.range = (start: number, end: number) => {
      span = [start, end];
      return chain;
    };
    chain.maybeSingle = () => {
      single = true;
      return chain;
    };
    chain.then = (done: (answer: unknown) => unknown, fail: () => unknown) =>
      turn(table)
        .then(() => {
          if (table === failing)
            return { data: null, error: { message: "read failed" } };
          const rows = (tables[table] ?? [])
            .filter((row) => filters.every((keep) => keep(row)))
            .slice(span[0], span[1] + 1);
          return { data: single ? (rows[0] ?? null) : rows, error: null };
        })
        .then(done, fail);
    return chain;
  };
  return { db: { from }, steps };
}

function modules(db: unknown) {
  return createLoader({
    stubs: {
      react: { cache: <T>(fn: T) => fn },
      "@/lib/supabase/admin": { createAdminClient: () => db },
      "@/lib/services/programs/admin-guard": {
        requireAdmin: async () => ({ id: ADMIN }),
        requireAdminOrNotFound: async () => ({ id: ADMIN }),
      },
      "@/lib/data/admin-requests-server": {
        listAdminRequests: async () => ({ rows: [] }),
      },
    },
    globals: { Buffer, URL },
  });
}

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * 42 unlabelled matches of 110 points: more than nine pages of 500. A match's
 * first `n` points carry an amber flag, the next ten a grey one, the rest none.
 */
function season() {
  const jobs: Row[] = [];
  const matches: Row[] = [];
  const points: Row[] = [];
  const job = (id: string, matchId: string, status: string): Row => ({
    id,
    match_id: matchId,
    provider: "splitstep",
    status,
    results_object_key: status === "completed" ? "results.json" : null,
    completed_at: status === "completed" ? DAY : null,
    created_at: DAY,
    updated_at: DAY,
  });
  for (let n = 0; n < 42; n++) {
    jobs.push(job(`job-${n}`, uuid(n), "completed"));
    matches.push({ id: uuid(n), player1_name: `P${n}`, player2_name: "Q" });
    for (let p = 0; p < 110; p++)
      points.push({
        id: `${n}-${p}`,
        match_id: uuid(n),
        flags:
          p < n
            ? ["winner_disputed", "same_player_consecutive"]
            : p < n + 10
              ? ["same_player_consecutive"]
              : [],
      });
  }
  jobs.push(job("failed", uuid(900), "failed"));
  matches.push({ id: uuid(900), player1_name: "Failed", player2_name: "Q" });
  return {
    processing_jobs: jobs,
    matches,
    points,
    label_sessions: [
      { id: "s1", job_id: "job-41", kind: "analyst" },
      // A practice copy leaves its match waiting.
      { id: "s2", job_id: "job-40", kind: "practice" },
    ],
    admin_resolutions: [
      { item_key: "job:other", resolved_by: ADMIN, resolved_at: DAY },
    ],
    ask_feedback: [
      {
        id: "f1",
        user_id: PILOT,
        rating: "down",
        created_at: new Date().toISOString(),
      },
    ],
    support_threads: [
      { id: "t1", user_id: PILOT, last_player_message_at: DAY },
    ],
    users: [
      { id: ADMIN, first_name: "Ada" },
      { id: PILOT, first_name: "Pat", individual_pilot: true, plan: "free" },
    ],
  };
}

const loadToday = (db: unknown) =>
  (
    modules(db).load("src/lib/data/admin-today-server.ts") as unknown as {
      loadAdminToday: () => Promise<TodayPage>;
    }
  ).loadAdminToday();

test("Today loads in three steps, however many points are flagged", async () => {
  const { db, steps } = steppedClient(season());

  const page = await loadToday(db);

  expect(steps).toHaveLength(3);
  // The flags are one of those steps, never a chain of pages.
  expect(steps.filter((step) => step.includes("points"))).toHaveLength(1);

  // The rows and counts of a point-by-point read: match 0 has only grey
  // flags, match 41 is being labelled, 1 to 40 each count their amber points.
  const labels = page.items.filter((item) => item.kind === "label");
  expect(
    Object.fromEntries(labels.map((item) => [item.key, item.need])),
  ).toEqual(
    Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        `label:job-${i + 1}`,
        i === 0 ? "1 point flagged" : `${i + 1} points flagged`,
      ]),
    ),
  );
  expect(labels.every((item) => item.title.startsWith("P"))).toBe(true);
  const rest = page.items.filter((item) => item.kind !== "label");
  expect(rest.map((item) => item.key).sort()).toEqual([
    "ask:f1",
    "job:failed",
    "message:t1",
  ]);
  expect(rest.find((item) => item.kind === "job")?.title).toBe("Failed vs Q");
});

for (const table of ["label_sessions", "points"])
  test(`a failed ${table} read shows no label rows, and the rest`, async () => {
    const { db } = steppedClient(season(), table);
    const kinds = (await loadToday(db)).items.map((item) => item.kind);
    expect(kinds).not.toContain("label");
    expect(kinds).toContain("job");
  });

test("the Labels board's flag counts are one step and count every flag", async () => {
  const { db, steps } = steppedClient(season());
  const { getLabelJobFlagCounts } = modules(db).load(
    "src/lib/data/label-overview-server.ts",
  ) as unknown as {
    getLabelJobFlagCounts: (ids: string[]) => Promise<Map<string, FlagCounts>>;
  };

  const ids = Array.from({ length: 42 }, (_, n) => uuid(n));
  const counts = await getLabelJobFlagCounts(ids);

  expect(steps).toHaveLength(1);
  for (const [n, id] of ids.entries())
    expect({ ...counts.get(id) }).toEqual({ amber: n, grey: n + 10 });
});

test("a long list of matches never sends more than twelve flag reads at once", async () => {
  const ids = Array.from({ length: 300 }, (_, n) => uuid(n));
  const { db, steps } = steppedClient({
    points: ids.map((id) => ({ id, match_id: id, flags: ["winner_disputed"] })),
  });
  const { readPointFlags } = modules(db).load(
    "src/lib/data/point-flags-server.ts",
  ) as unknown as {
    readPointFlags: (
      db: unknown,
      ids: string[],
    ) => Promise<Map<string, string[][]>>;
  };

  expect((await readPointFlags(db, ids)).size).toBe(300);
  expect(steps.map((step) => step.length)).toEqual([12]);
});
