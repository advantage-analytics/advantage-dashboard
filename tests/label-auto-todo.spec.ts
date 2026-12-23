import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import type {
  LabelQueueSource,
  QueueJobRow,
  QueueMatchRow,
} from "@/lib/data/label-queue-server";
import {
  autoAddToLabelTodo,
  labelTodoDueText,
  notifyLabellersOfTodo,
  parseWorkspaceKey,
  workspaceKeyOf,
  type AutoTodoSettingsState,
  type WorkspaceKey,
} from "@/lib/services/labels/auto-todo";
import {
  AUTO_TODO_BAD_WORKSPACE,
  excludeAutoTodoWorkspace,
  setAutoTodoEnabled,
} from "@/lib/services/labels/auto-todo-session";
import { ADMIN_REQUIRED } from "@/lib/services/labels/edit-session";
import { addToLabelTodo } from "@/lib/services/labels/todo-session";
import { labelTodoEmail } from "@/lib/services/email";
import type { LabelActor } from "@/lib/services/programs/admin-guard";
import type { AdminClient } from "@/lib/supabase/admin";

/**
 * Automatic To do: the workspace keys, the add a publish runs, the admin's
 * writes, the labellers' email and the migration's lock-down. Offline —
 * every read is injected and the client is a recording fake.
 */

const JOB = "11111111-1111-4111-8111-111111111111";
const PROGRAM = "22222222-2222-4222-8222-222222222222";
const OWNER = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function queueJob(over: Partial<QueueJobRow> = {}): QueueJobRow {
  return {
    id: JOB,
    match_id: "match-1",
    completed_at: "2026-12-02T10:00:00Z",
    priority: null,
    start_time_seconds: 0,
    end_time_seconds: 3600,
    billable_seconds: 3600,
    ...over,
  };
}

function queueMatch(over: Partial<QueueMatchRow> = {}): QueueMatchRow {
  return {
    id: "match-1",
    player1_name: "Alex Rivera",
    player2_name: "Jordan Chen",
    created_by: OWNER,
    program_id: PROGRAM,
    verified: false,
    programs: null,
    ...over,
  };
}

function source(
  over: Partial<Omit<LabelQueueSource, "photoUrl">> = {},
): Omit<LabelQueueSource, "photoUrl"> {
  return {
    jobs: [queueJob()],
    matches: [queueMatch()],
    sessions: [],
    ownerEmails: new Map([[OWNER, "player@northfield.edu"]]),
    todo: new Map(),
    ...over,
  };
}

/** A client answering the one job read and recording the `label_todo` upsert. */
function fakeDb(
  match: { program_id: string | null; created_by: string },
  verify = false,
) {
  const upserts: unknown[] = [];
  const db = {
    from(table: string) {
      if (table === "processing_jobs") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { match_id: "match-1", verify, matches: match },
                error: null,
              }),
            }),
          }),
        };
      }
      expect(table).toBe("label_todo");
      return {
        upsert(row: { job_id: string }) {
          upserts.push(row);
          return {
            select: async () => ({
              data: [{ job_id: row.job_id }],
              error: null,
            }),
          };
        },
      };
    },
  } as unknown as AdminClient;
  return { db, upserts };
}

function settings(
  enabled: boolean,
  excluded: WorkspaceKey[] = [],
): () => Promise<AutoTodoSettingsState> {
  return async () => ({ enabled, excluded: new Set(excluded) });
}

test.describe("workspace keys", () => {
  test("a team's match is its program, a personal one its owner", () => {
    expect(workspaceKeyOf({ program_id: PROGRAM, created_by: OWNER })).toBe(
      `program:${PROGRAM}`,
    );
    expect(workspaceKeyOf({ program_id: null, created_by: OWNER })).toBe(
      `user:${OWNER}`,
    );
    expect(workspaceKeyOf({ program_id: null, created_by: null })).toBeNull();
  });

  test("only a known kind and a uuid parse", () => {
    expect(parseWorkspaceKey(`program:${PROGRAM}`)).toEqual({
      column: "program_id",
      id: PROGRAM,
    });
    expect(parseWorkspaceKey(`user:${OWNER.toUpperCase()}`)).toEqual({
      column: "user_id",
      id: OWNER,
    });
    for (const bad of [
      `team:${PROGRAM}`,
      "program:nope",
      `program:${PROGRAM}:x`,
      "",
      42,
      null,
    ]) {
      expect(parseWorkspaceKey(bad)).toBeNull();
    }
  });
});

test.describe("autoAddToLabelTodo", () => {
  test("off: a verified job is still added, an excluded one still not", async () => {
    const { db, upserts } = fakeDb(
      { program_id: PROGRAM, created_by: OWNER },
      true,
    );
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: settings(false),
        readSource: async () => source(),
      }),
    ).toBe(true);
    expect(upserts).toEqual([
      { job_id: JOB, match_id: "match-1", added_by: null },
    ]);

    const excluded = fakeDb({ program_id: PROGRAM, created_by: OWNER }, true);
    expect(
      await autoAddToLabelTodo(excluded.db, JOB, {
        readSettings: settings(false, [`program:${PROGRAM}`]),
        readSource: async () => source(),
      }),
    ).toBe(false);
    expect(excluded.upserts).toEqual([]);
  });

  test("off: nothing is written", async () => {
    const { db, upserts } = fakeDb({ program_id: PROGRAM, created_by: OWNER });
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: settings(false),
        readSource: async () => source(),
      }),
    ).toBe(false);
    expect(upserts).toEqual([]);
  });

  test("on: adds the job nobody chose, and sends nothing itself", async () => {
    // The fake answers only processing_jobs and label_todo: a send (users,
    // notification_sends) would fail the table check in `fakeDb`.
    const { db, upserts } = fakeDb({ program_id: PROGRAM, created_by: OWNER });
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: settings(true),
        readSource: async () => source(),
      }),
    ).toBe(true);
    expect(upserts).toEqual([
      { job_id: JOB, match_id: "match-1", added_by: null },
    ]);
  });

  test("an excluded team or player is never added", async () => {
    for (const [match, key] of [
      [{ program_id: PROGRAM, created_by: OWNER }, `program:${PROGRAM}`],
      [{ program_id: null, created_by: OWNER }, `user:${OWNER}`],
    ] as const) {
      const { db, upserts } = fakeDb(match);
      expect(
        await autoAddToLabelTodo(db, JOB, {
          readSettings: settings(true, [key]),
          readSource: async () => source(),
        }),
      ).toBe(false);
      expect(upserts).toEqual([]);
    }
  });

  test("follows the Add rules: a test account's match is not added", async () => {
    const { db, upserts } = fakeDb({ program_id: PROGRAM, created_by: OWNER });
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: settings(true),
        readSource: async () =>
          source({ ownerEmails: new Map([[OWNER, "player@example.com"]]) }),
      }),
    ).toBe(false);
    expect(upserts).toEqual([]);
  });

  test("a match already verified is not added", async () => {
    const { db, upserts } = fakeDb({ program_id: PROGRAM, created_by: OWNER });
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: settings(true),
        readSource: async () =>
          source({ matches: [queueMatch({ verified: true })] }),
      }),
    ).toBe(false);
    expect(upserts).toEqual([]);
  });

  test("never throws", async () => {
    const { db } = fakeDb({ program_id: PROGRAM, created_by: OWNER });
    expect(
      await autoAddToLabelTodo(db, JOB, {
        readSettings: async () => {
          throw new Error("down");
        },
      }),
    ).toBe(false);
  });
});

test.describe("an admin's Add emails the labellers too", () => {
  test("with exactly the jobs it added", async () => {
    const notified: string[][] = [];
    const db = {
      from: () => ({
        upsert: (rows: { job_id: string }[]) => ({
          select: async () => ({
            data: rows.map((row) => ({ job_id: row.job_id })),
            error: null,
          }),
        }),
      }),
    } as unknown as AdminClient;
    const result = await addToLabelTodo([JOB], {
      requireLabelActor: async () =>
        ({ kind: "admin", id: ADMIN_ID }) as LabelActor,
      createAdminClient: () => db,
      readSource: async () => source(),
      notify: async (_db, ids) => {
        notified.push(ids);
      },
    });
    expect(result).toEqual({ ok: true, added: 1 });
    expect(notified).toEqual([[JOB]]);
  });
});

test.describe("the admin's writes", () => {
  const noDb = () => {
    throw new Error("no client for a refusal");
  };

  test("are admin-only", async () => {
    const deps = {
      requireLabelActor: async () =>
        ({ kind: "labeller", id: OWNER }) as LabelActor,
      createAdminClient: noDb,
    };
    expect(await setAutoTodoEnabled(true, deps)).toEqual({
      error: ADMIN_REQUIRED,
    });
    expect(await excludeAutoTodoWorkspace(`program:${PROGRAM}`, deps)).toEqual({
      error: ADMIN_REQUIRED,
    });
  });

  test("refuse a workspace key that does not parse", async () => {
    const deps = {
      requireLabelActor: async () =>
        ({ kind: "admin", id: ADMIN_ID }) as LabelActor,
      createAdminClient: () => ({}) as AdminClient,
    };
    expect(await excludeAutoTodoWorkspace("program:nope", deps)).toEqual({
      error: AUTO_TODO_BAD_WORKSPACE,
    });
  });

  test("an exclusion names exactly one column", async () => {
    const inserted: unknown[] = [];
    const deps = {
      requireLabelActor: async () =>
        ({ kind: "admin", id: ADMIN_ID }) as LabelActor,
      createAdminClient: () =>
        ({
          from: (table: string) => {
            expect(table).toBe("label_auto_todo_exclusions");
            return {
              insert: async (row: unknown) => {
                inserted.push(row);
                return { error: null };
              },
            };
          },
        }) as unknown as AdminClient,
    };
    expect(await excludeAutoTodoWorkspace(`user:${OWNER}`, deps)).toEqual({
      ok: true,
    });
    expect(inserted).toEqual([{ user_id: OWNER, added_by: ADMIN_ID }]);
  });
});

test.describe("the labellers' email", () => {
  test("is signed by Cj, replies to the team, links to To do", () => {
    const message = labelTodoEmail({
      to: "sam@example.com",
      labellerFirstName: "Sam",
      matchTitle: "Alex Rivera vs Jordan Chen",
      workspace: "Personal",
      videoLength: "1h 24m",
      dueText: "Thu, Dec 3 at 9:40 PM ET",
    });
    expect(message.from).toContain("Cj");
    expect(message.replyTo).toBe("team@advantage-analytics.com");
    expect(message.subject).toBe("Ready to label: Alex Rivera vs Jordan Chen");
    expect(message.html).toContain("Hi Sam,");
    expect(message.html).toContain("/label");
    expect(message.text).toContain("Thu, Dec 3 at 9:40 PM ET");
  });

  test("prints the due moment in Eastern time", () => {
    // 02:40 UTC on Dec 4 is 9:40 PM Eastern on Dec 3.
    expect(labelTodoDueText(new Date("2026-12-04T02:40:00Z"))).toBe(
      "Thu, Dec 3 at 9:40 PM ET",
    );
  });
});

test.describe("emailing the labellers under Resend's rate limit", () => {
  const LABELLERS = ["ana", "ben", "cy"].map((name) => ({
    id: name,
    email: `${name}@northfield.edu`,
    first_name: name,
  }));

  /** Answers the three reads, and records the dedupe keys given back. */
  function labellerDb() {
    const released: string[] = [];
    const rows: Record<string, unknown[]> = {
      label_todo: [{ job_id: JOB, added_at: "2026-12-02T10:00:00Z" }],
      processing_jobs: [{ ...queueJob(), matches: queueMatch() }],
      users: LABELLERS,
    };
    const db = {
      from(table: string) {
        if (table === "notification_sends") {
          return {
            delete: () => ({
              eq: async (_column: string, key: string) => {
                released.push(key);
                return { error: null };
              },
            }),
          };
        }
        const answer = {
          returns: async () => ({ data: rows[table], error: null }),
        };
        return { select: () => ({ in: () => answer, eq: () => answer }) };
      },
    } as unknown as AdminClient;
    return { db, released };
  }

  /**
   * Runs it twice over the real `sendEmail()` with `fetch` replaced, so no
   * request leaves the machine. `refuse` picks the body of a 429, or null to
   * accept; the claims persist between the runs as the table's would.
   */
  async function run(refuse: (to: string, attempt: number) => string | null) {
    const { db, released } = labellerDb();
    const claimed = new Set<string>();
    const attempts: string[] = [];
    const delivered: string[] = [];
    const waits: number[] = [];
    const realFetch = globalThis.fetch;
    const realKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "test-key";
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") {
        expect(String(url)).toContain("/suppressions/");
        return new Response("{}", { status: 404 });
      }
      const to = JSON.parse(String(init.body)).to[0] as string;
      attempts.push(to);
      const name = refuse(to, attempts.filter((one) => one === to).length);
      if (name) {
        return new Response(JSON.stringify({ statusCode: 429, name }), {
          status: 429,
        });
      }
      delivered.push(to);
      return new Response(JSON.stringify({ id: "sent" }), { status: 200 });
    }) as typeof fetch;
    const deps = {
      claim: async (key: string) => {
        if (claimed.has(key)) return false;
        claimed.add(key);
        return true;
      },
      wait: async (ms: number) => {
        waits.push(ms);
      },
    };
    try {
      await notifyLabellersOfTodo(db, [JOB], deps);
      const firstRun = { delivered: [...delivered], waits: [...waits] };
      await notifyLabellersOfTodo(db, [JOB], deps);
      return { firstRun, attempts, delivered, released };
    } finally {
      globalThis.fetch = realFetch;
      if (realKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = realKey;
    }
  }

  const everyone = LABELLERS.map((user) => user.email);

  test("one 429 is retried and delivered exactly once", async () => {
    const result = await run((to, attempt) =>
      to === everyone[1] && attempt === 1 ? "rate_limit_exceeded" : null,
    );
    expect(result.firstRun.delivered).toEqual(everyone);
    // Paced between labellers, and a longer wait before the retry.
    expect(result.firstRun.waits).toEqual([250, 1000, 250]);
    // The second run finds every key held and sends nothing.
    expect(result.delivered).toEqual(everyone);
    expect(result.attempts).toHaveLength(4);
    expect(result.released).toEqual([]);
  });

  test("a 429 that never clears gives the key back, and the rest still go", async () => {
    const result = await run((to) =>
      to === everyone[1] ? "rate_limit_exceeded" : null,
    );
    expect(result.firstRun.delivered).toEqual([everyone[0], everyone[2]]);
    expect(result.attempts.filter((to) => to === everyone[1])).toHaveLength(3);
    expect(result.released).toEqual([`label_todo:${JOB}:ben`]);
  });

  test("a spent quota is not retried", async () => {
    const result = await run((to) =>
      to === everyone[1] ? "daily_quota_exceeded" : null,
    );
    expect(result.attempts.filter((to) => to === everyone[1])).toHaveLength(1);
    expect(result.released).toEqual([`label_todo:${JOB}:ben`]);
  });
});

test("the migration keeps both tables server-only and starts off", () => {
  const dir = resolve(__dirname, "../supabase/migrations");
  const file = readdirSync(dir).find((name) =>
    name.endsWith("_label_auto_todo.sql"),
  );
  expect(file).toBeTruthy();
  const sql = readFileSync(resolve(dir, file as string), "utf8");
  for (const table of ["label_auto_todo", "label_auto_todo_exclusions"]) {
    expect(sql).toContain(
      `alter table public.${table} enable row level security;`,
    );
    expect(sql).toContain(
      `revoke all on table public.${table} from anon, authenticated;`,
    );
  }
  expect(sql).toMatch(/enabled boolean not null default false/);
  expect(sql).toContain("values (true, false)");
  expect(sql).not.toMatch(/create policy/i);
});

test("publish adds to To do, then mails the player, then the labellers", () => {
  // Order matters twice: the player's email reads the add to say a check is
  // coming, and the labellers' sends must never spend the time it needs.
  const src = readFileSync(
    resolve(__dirname, "../src/lib/services/splitstep/derive-and-publish.ts"),
    "utf8",
  );
  const add = src.indexOf("await autoAddToLabelTodo(");
  const player = src.indexOf('outcome: "ready", ask');
  const labellers = src.indexOf("await notifyLabellersOfTodo(");
  expect(add).toBeGreaterThan(-1);
  expect(player).toBeGreaterThan(add);
  expect(labellers).toBeGreaterThan(player);
});
