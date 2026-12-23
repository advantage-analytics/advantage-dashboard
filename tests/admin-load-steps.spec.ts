import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readLabelSource } from "@/lib/data/label-queue-server";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import type { AdminClient } from "@/lib/supabase/admin";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Admin pages wait for each database step in turn, so what these pin is how
 * MANY steps a load takes, and that taking fewer never loosened the gate.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PLAYER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

// ── The gate ────────────────────────────────────────────────────────────────

type Guard = {
  readAdminSession: () => Promise<{ id: string; isAdmin: boolean } | null>;
  checkAdmin: () => Promise<{ ok: boolean; id?: string; status?: number }>;
};

/** The real guard over a session whose token and auth answer can disagree. */
function guardFor(session: { claims: string | null; user: string | null }) {
  const log: string[] = [];
  const rows: Record<string, { is_admin: boolean }> = {
    [ADMIN]: { is_admin: true },
    [PLAYER]: { is_admin: false },
  };
  const client = {
    auth: {
      getClaims: async () => {
        if (session.claims === "throws") throw new Error("bad token");
        return {
          data: session.claims ? { claims: { sub: session.claims } } : null,
        };
      },
      getUser: async () => {
        log.push("getUser:start");
        await new Promise((done) => setTimeout(done, 5));
        log.push("getUser:end");
        return {
          data: {
            user: session.user ? { id: session.user, email: "a@b.co" } : null,
          },
        };
      },
    },
    from: () => ({
      select: () => ({
        eq: (_column: string, id: string) => ({
          maybeSingle: async () => {
            log.push(`row:${id}`);
            return { data: rows[id] ?? null };
          },
        }),
      }),
    }),
  };
  const guard = createLoader({
    stubs: {
      react: { cache: <T>(fn: T) => fn },
      "next/navigation": { redirect: () => {}, notFound: () => {} },
      "@/lib/auth/request-path": { loginRedirectPath: async () => "/login" },
      "@/lib/supabase/admin": { createAdminClient: () => ({}) },
      "@/lib/supabase/server": { createClient: async () => client },
    },
  }).load("src/lib/services/programs/admin-guard.ts") as unknown as Guard;
  return { guard, log };
}

test.describe("the admin gate", () => {
  test("reads the user's row beside the auth check, not after it", async () => {
    const { guard, log } = guardFor({ claims: ADMIN, user: ADMIN });
    expect(await guard.checkAdmin()).toMatchObject({ ok: true, id: ADMIN });
    expect(log).toEqual(["getUser:start", `row:${ADMIN}`, "getUser:end"]);
  });

  test("an admin's token never admits a session the auth server refuses", async () => {
    const { guard } = guardFor({ claims: ADMIN, user: null });
    expect(await guard.checkAdmin()).toMatchObject({ ok: false, status: 401 });
  });

  test("the auth server's user decides, not the token's", async () => {
    const { guard, log } = guardFor({ claims: ADMIN, user: PLAYER });
    expect(await guard.checkAdmin()).toMatchObject({ ok: false, status: 403 });
    expect(log).toContain(`row:${PLAYER}`);
  });

  test("an unreadable token falls back to asking in order", async () => {
    const { guard } = guardFor({ claims: "throws", user: ADMIN });
    expect(await guard.checkAdmin()).toMatchObject({ ok: true, id: ADMIN });
  });
});

// ── The label queue ─────────────────────────────────────────────────────────

/** A client that answers each table from memory and counts waves of reads. */
function countingClient(tables: Record<string, unknown[]>) {
  const waves: string[][] = [];
  let open: string[] | null = null;
  const query = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "neq", "not", "order", "returns"])
      chain[name] = () => chain;
    chain.range = async (from: number, to: number) => {
      if (!open) {
        open = [];
        waves.push(open);
      }
      open.push(table);
      await new Promise((done) => setTimeout(done, 5));
      open = null;
      return { data: (tables[table] ?? []).slice(from, to + 1), error: null };
    };
    return chain;
  };
  return { db: { from: query } as unknown as AdminClient, waves };
}

test("readLabelSource reads everything in one step", async () => {
  const job = (id: string, matchId: string, completedAt: string) => ({
    id,
    match_id: matchId,
    completed_at: completedAt,
    priority: null,
    start_time_seconds: 0,
    end_time_seconds: 60,
    billable_seconds: 60,
    matches: {
      id: matchId,
      player1_name: "One",
      player2_name: "Two",
      created_by: OWNER,
      program_id: null,
      verified: false,
      programs: null,
      owner: { email: "owner@northfield.edu" },
    },
  });
  const { db, waves } = countingClient({
    processing_jobs: [
      job("new", "m1", "2026-12-10T10:00:00Z"),
      job("old", "m1", "2026-12-01T10:00:00Z"),
    ],
    label_sessions: [
      { id: "s1", job_id: "new" },
      { id: "s2", job_id: "old" },
      { id: "s3", job_id: "elsewhere" },
    ],
    label_todo: [{ job_id: "new", added_at: "2026-12-11T10:00:00Z" }],
  });

  const source = await readLabelSource(db);

  expect(waves.map((wave) => wave.sort())).toEqual([
    ["label_sessions", "label_todo", "processing_jobs"],
  ]);
  expect(source.jobs.map((row) => row.id)).toEqual(["new"]);
  // Only the kept job's sessions, as when they were read by job id.
  expect(source.sessions.map((row) => row.id)).toEqual(["s1"]);
  expect(source.ownerEmails.get(OWNER)).toBe("owner@northfield.edu");
  // The owner's email stays in its own map, never on the rows the boards get.
  expect(JSON.stringify([source.jobs, source.matches])).not.toContain(
    "owner@northfield.edu",
  );
});

// ── The matches list ────────────────────────────────────────────────────────

test("loadMatchAnalysis uses rows it is handed and queries nothing", async () => {
  const row = (id: string, status: string, createdAt: string) => ({
    id,
    match_id: "m1",
    created_by: OWNER,
    status,
    upload_progress_percent: null,
    error_message: null,
    error_category: null,
    error_code: null,
    error_step: null,
    video_object_key: "v",
    results_object_key: null,
    resubmitted_from_job_id: null,
    billable_seconds: 60,
    external_job_id: null,
    created_at: createdAt,
    updated_at: createdAt,
    derivation_version: null,
    submitted_at: null,
    queued_ack_at: null,
    vendor_started_at: null,
    completed_at: null,
  });
  const db = {
    from: () => {
      throw new Error("queried");
    },
  } as unknown as Parameters<typeof loadMatchAnalysis>[0];

  const analysis = await loadMatchAnalysis(db, ["m1"], {
    allJobsReadable: true,
    // Oldest first: the loader orders them itself.
    jobRows: [
      row("first", "failed", "2026-12-01T10:00:00Z"),
      row("second", "processing", "2026-12-02T10:00:00Z"),
    ],
  });

  expect(analysis.get("m1")?.jobId).toBe("second");
});

// ── The layout and the refreshes ────────────────────────────────────────────

test("the layout never awaits the tab counts", () => {
  const source = readFileSync("src/app/admin/layout.tsx", "utf8");
  expect(source).toContain("const nav = loadAdminNav(admin.id);");
  expect(source).not.toContain("await loadAdminNav");
});

test("a label action that revalidates is not followed by a second refresh", () => {
  for (const file of [
    "src/components/admin/labels/not-in-todo.tsx",
    "src/components/admin/labels/auto-todo-settings.tsx",
  ])
    expect(readFileSync(file, "utf8"), file).not.toContain("useRouter");

  // Assigning does not revalidate, so the board still refreshes for it.
  expect(
    readFileSync("src/components/admin/labels-board/label-job-row.tsx", "utf8"),
  ).toContain("onAssigned={() => router.refresh()}");
});
