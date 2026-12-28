import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import type { AdminClient } from "@/lib/supabase/admin";
import {
  checkLabelSession,
  NOT_YOUR_CHECK,
  uncheckLabelSession,
  NOT_WAITING_FOR_CHECK,
  SEND_BACK_NOTE_MAX,
  SEND_BACK_NOTE_REQUIRED,
  SEND_BACK_NOTE_TOO_LONG,
  sendBackLabelSession,
  SEND_BACK_ADMIN_PUBLISHED,
  SEND_BACK_NOBODY,
  type LabelCheckDependencies,
} from "@/lib/services/labels/check-session";
import { ADMIN_REQUIRED } from "@/lib/services/labels/edit-session";
import { ANOTHER_SESSION_OPEN } from "@/lib/services/labels/session-status-session";

/**
 * The admin's Check and Send back over a fake client: who may, what one
 * update each writes and on what it is matched, and that neither touches the
 * match (no `verify_match` / `unverify_match`, no `matches` write).
 */

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const LABELLER = "44444444-4444-4444-8444-444444444444";
const NOW = Date.parse("2026-11-14T08:00:00.000Z");
const STAMP = new Date(NOW).toISOString();
const PUBLISHED_AT = "2026-11-13T20:00:00.000Z";

interface Call {
  table: string;
  op: "select" | "update" | "insert" | "delete" | "rpc";
  values?: Record<string, unknown>;
  filters: Record<string, unknown>;
}

function fakeClient(
  opts: {
    raced?: boolean;
    failCode?: string;
    /**
     * What a read of the session answers: Send back's pre-read and its
     * read-back after an update matched nothing. Defaults to a complete
     * session assigned to LABELLER.
     */
    row?: {
      status: string;
      assigned_to: string | null;
      completed_at?: string | null;
    };
    /** Whether the assigned labeller has a `label_submissions` row. */
    submitted?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ table: fn, op: "rpc", values: args, filters: {} });
      return { data: null, error: null };
    },
    from(table: string) {
      const call: Call = { table, op: "select", filters: {} };
      calls.push(call);
      const answer = () => {
        if (call.op === "update" && opts.failCode) {
          return {
            data: null,
            error: { message: "duplicate key", code: opts.failCode },
          };
        }
        if (call.table === "label_submissions") {
          return {
            data: opts.submitted === false ? [] : [{ id: "submission" }],
            error: null,
          };
        }
        return {
          data: opts.raced ? [] : [{ id: call.filters.id }],
          error: null,
        };
      };
      const write =
        (op: "update" | "insert" | "delete") =>
        (values?: Record<string, unknown>) => {
          call.op = op;
          call.values = values;
          return builder;
        };
      const builder = {
        select: () => builder,
        update: write("update"),
        insert: write("insert"),
        delete: write("delete"),
        eq: (column: string, value: unknown) => {
          call.filters[column] = value;
          return builder;
        },
        is: (column: string, value: unknown) => {
          call.filters[`${column} is`] = value;
          return builder;
        },
        not: (column: string, operator: string, value: unknown) => {
          call.filters[`${column} not ${operator}`] = value;
          return builder;
        },
        limit: (n: number) => {
          call.filters.limit = n;
          return builder;
        },
        maybeSingle: async () => ({
          data: opts.row ?? {
            status: "complete",
            assigned_to: LABELLER,
            completed_at: PUBLISHED_AT,
          },
          error: null,
        }),
        then: (
          resolve: (v: unknown) => unknown,
          reject?: (e: unknown) => unknown,
        ) => Promise.resolve(answer()).then(resolve, reject),
      };
      return builder;
    },
  };
  return { calls, supabase: client as unknown as AdminClient };
}

function deps(
  client: ReturnType<typeof fakeClient>,
  kind: "admin" | "labeller" | null = "admin",
): LabelCheckDependencies & { built: () => number } {
  let built = 0;
  return {
    requireLabelActor: async () =>
      kind ? { id: kind === "admin" ? ADMIN : "labeller", kind } : null,
    createAdminClient: () => {
      built += 1;
      return client.supabase;
    },
    now: () => NOW,
    built: () => built,
  };
}

/** Nothing reached the match: no verify RPC, no `matches`/`points`/`shots` write. */
function expectMatchUntouched(calls: Call[]) {
  expect(calls.filter((c) => c.op === "rpc")).toEqual([]);
  expect(
    calls.filter((c) => ["matches", "points", "shots"].includes(c.table)),
  ).toEqual([]);
}

test.describe("Check", () => {
  test("refuses a non-admin before any write", async () => {
    for (const kind of [null, "labeller"] as const) {
      const client = fakeClient();
      const d = deps(client, kind);
      expect(await checkLabelSession(SESSION_ID, d)).toEqual({
        error: ADMIN_REQUIRED,
      });
      expect(d.built()).toBe(0);
      expect(client.calls).toEqual([]);
    }
  });

  test("is one update, matched on a complete, unchecked analyst session", async () => {
    const client = fakeClient();
    expect(await checkLabelSession(SESSION_ID, deps(client))).toEqual({
      ok: true,
      status: "complete",
    });
    expect(client.calls).toEqual([
      {
        table: "label_sessions",
        op: "update",
        values: { checked_at: STAMP, checked_by: ADMIN },
        filters: {
          id: SESSION_ID,
          status: "complete",
          kind: "analyst",
          "checked_at is": null,
        },
      },
    ]);
    expectMatchUntouched(client.calls);
  });

  test("answers the named sentence when nothing matched", async () => {
    const client = fakeClient({ raced: true });
    expect(await checkLabelSession(SESSION_ID, deps(client))).toEqual({
      error: NOT_WAITING_FOR_CHECK,
    });
    expectMatchUntouched(client.calls);
  });
});

test.describe("Send back", () => {
  test("refuses a non-admin before any write", async () => {
    for (const kind of [null, "labeller"] as const) {
      const client = fakeClient();
      const d = deps(client, kind);
      expect(await sendBackLabelSession(SESSION_ID, "Fix set 2", d)).toEqual({
        error: ADMIN_REQUIRED,
      });
      expect(d.built()).toBe(0);
      expect(client.calls).toEqual([]);
    }
  });

  test("refuses a blank or overlong note before any write", async () => {
    for (const [note, sentence] of [
      ["", SEND_BACK_NOTE_REQUIRED],
      ["   \n\t ", SEND_BACK_NOTE_REQUIRED],
      [null, SEND_BACK_NOTE_REQUIRED],
      ["x".repeat(SEND_BACK_NOTE_MAX + 1), SEND_BACK_NOTE_TOO_LONG],
    ] as const) {
      const client = fakeClient();
      const d = deps(client);
      expect(await sendBackLabelSession(SESSION_ID, note, d)).toEqual({
        error: sentence,
      });
      expect(d.built()).toBe(0);
      expect(client.calls).toEqual([]);
    }
  });

  test("takes a note of exactly the limit once trimmed", async () => {
    const client = fakeClient();
    const note = "y".repeat(SEND_BACK_NOTE_MAX);
    expect(
      await sendBackLabelSession(SESSION_ID, `  ${note}  `, deps(client)),
    ).toEqual({ ok: true, status: "labelling" });
    expect(
      client.calls.find((c) => c.op === "update")?.values?.sent_back_note,
    ).toBe(note);
  });

  test("is one update reopening the session with the trimmed note", async () => {
    const client = fakeClient();
    expect(
      await sendBackLabelSession(
        SESSION_ID,
        "  Set 2 game 4: the serve is the wrong player.  ",
        deps(client),
      ),
    ).toEqual({ ok: true, status: "labelling" });
    expect(client.calls).toEqual([
      {
        table: "label_sessions",
        op: "select",
        filters: { id: SESSION_ID },
      },
      {
        table: "label_submissions",
        op: "select",
        filters: { session_id: SESSION_ID, submitted_by: LABELLER, limit: 1 },
      },
      {
        table: "label_sessions",
        op: "update",
        values: {
          status: "labelling",
          completed_at: null,
          checked_at: null,
          checked_by: null,
          sent_back_at: STAMP,
          sent_back_by: ADMIN,
          sent_back_note: "Set 2 game 4: the serve is the wrong player.",
        },
        filters: {
          id: SESSION_ID,
          status: "complete",
          kind: "analyst",
          assigned_to: LABELLER,
          completed_at: PUBLISHED_AT,
        },
      },
    ]);
    const update = client.calls[2];
    // A checked session goes back too: the update is not matched on the check.
    expect(update.filters).not.toHaveProperty("checked_at is");
    // Nor is the labeller changed.
    expect(update.values).not.toHaveProperty("assigned_to");
    expectMatchUntouched(client.calls);
  });

  test("answers ANOTHER_SESSION_OPEN on a unique violation", async () => {
    const client = fakeClient({ failCode: "23505" });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({ error: ANOTHER_SESSION_OPEN });
    expectMatchUntouched(client.calls);
  });

  test("refuses a session nobody is assigned to, pointing at Reopen", async () => {
    const client = fakeClient({
      raced: true,
      row: { status: "complete", assigned_to: null },
    });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({ error: SEND_BACK_NOBODY });
    expect(client.calls.filter((c) => c.op === "update")).toEqual([]);
    expectMatchUntouched(client.calls);
  });

  test("refuses a match an admin published, before any update", async () => {
    const client = fakeClient({ submitted: false });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({ error: SEND_BACK_ADMIN_PUBLISHED });
    expect(client.calls.filter((c) => c.op === "update")).toEqual([]);
    expect(
      client.calls.find((c) => c.table === "label_submissions")?.filters,
    ).toEqual({ session_id: SESSION_ID, submitted_by: LABELLER, limit: 1 });
    expectMatchUntouched(client.calls);
  });

  test("an unassigned session skips the submission check", async () => {
    const client = fakeClient({
      raced: true,
      row: { status: "complete", assigned_to: null },
    });
    await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client));
    expect(client.calls.some((c) => c.table === "label_submissions")).toBe(
      false,
    );
  });

  test("a reassign or republish after the check matches nothing and answers RACED", async () => {
    // The update is pinned to the labeller and publish time the check read,
    // so a change landing between the two writes nothing.
    const client = fakeClient({ raced: true });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({
      error: "This session changed in another tab. Reload to see it.",
    });
    const update = client.calls.find((c) => c.op === "update");
    expect(update?.filters).toMatchObject({
      assigned_to: LABELLER,
      completed_at: PUBLISHED_AT,
    });
  });

  test("a session already reopened answers RACED before any submission read", async () => {
    const client = fakeClient({
      row: { status: "labelling", assigned_to: LABELLER, completed_at: null },
      submitted: false,
    });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({
      error: "This session changed in another tab. Reload to see it.",
    });
    expect(client.calls.some((c) => c.table === "label_submissions")).toBe(
      false,
    );
    expect(client.calls.filter((c) => c.op === "update")).toEqual([]);
  });

  test("a session never published pins the update to a null publish time", async () => {
    const client = fakeClient({
      row: { status: "complete", assigned_to: LABELLER, completed_at: null },
    });
    await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client));
    const update = client.calls.find((c) => c.op === "update");
    expect(update?.filters).toMatchObject({ "completed_at is": null });
    expect(update?.filters).not.toHaveProperty("completed_at");
  });

  test("answers the raced sentence when nothing matched", async () => {
    const client = fakeClient({ raced: true });
    expect(
      await sendBackLabelSession(SESSION_ID, "Fix set 2", deps(client)),
    ).toEqual({
      error: "This session changed in another tab. Reload to see it.",
    });
    expectMatchUntouched(client.calls);
  });
});

test("the admin actions delegate and revalidate /admin/labels on success", () => {
  const source = readFileSync("src/app/admin/labels/actions.ts", "utf8");
  for (const [action, service] of [
    ["checkLabelSessionAction", "checkLabelSession(sessionId)"],
    ["sendBackLabelSessionAction", "sendBackLabelSession(sessionId, note)"],
  ]) {
    const start = source.indexOf(`export async function ${action}(`);
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("\n}\n", start));
    expect(body).toContain(`await ${service}`);
    expect(body).toContain(
      'if ("ok" in result) revalidatePath("/admin/labels");',
    );
  }
});

test("neither write names verify_match, unverify_match or the match tables", () => {
  const source = readFileSync(
    "src/lib/services/labels/check-session.ts",
    "utf8",
  )
    // Doc comments may name what is deliberately not called.
    .replace(/\/\*\*[\s\S]*?\*\//g, "");
  expect(source).not.toMatch(/verify_match|\.rpc\(/);
  expect(source).not.toMatch(/from\("(matches|points|shots)"\)/);
});

test.describe("uncheckLabelSession (the board's Undo)", () => {
  test("clears the admin's own check, and nothing else", async () => {
    const client = fakeClient();
    expect(await uncheckLabelSession(SESSION_ID, deps(client))).toEqual({
      ok: true,
      status: "complete",
    });
    const update = client.calls.find((call) => call.op === "update");
    expect(update?.table).toBe("label_sessions");
    expect(update?.values).toEqual({ checked_at: null, checked_by: null });
    // Never another admin's check, a reopened session, or a practice copy.
    expect(update?.filters).toEqual({
      id: SESSION_ID,
      status: "complete",
      kind: "analyst",
      checked_by: ADMIN,
    });
    expectMatchUntouched(client.calls);
  });

  test("answers a sentence when the check is no longer theirs", async () => {
    const client = fakeClient({ raced: true });
    expect(await uncheckLabelSession(SESSION_ID, deps(client))).toEqual({
      error: NOT_YOUR_CHECK,
    });
  });

  test("is an admin's only", async () => {
    for (const kind of ["labeller", null] as const) {
      const client = fakeClient();
      expect(await uncheckLabelSession(SESSION_ID, deps(client, kind))).toEqual(
        { error: ADMIN_REQUIRED },
      );
      expect(client.calls).toEqual([]);
    }
  });
});
