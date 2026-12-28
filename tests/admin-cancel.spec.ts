import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ALREADY_STARTED_MESSAGE,
  NOT_READY_MESSAGE,
  VENDOR_UNAVAILABLE_MESSAGE,
  type VendorDeleteOutcome,
} from "@/app/api/splitstep/jobs/[jobId]/cancel/handler";
import {
  adminCancelQueuedAnalysis,
  NOT_CANCELLABLE_MESSAGE,
  type AdminCancelDeps,
} from "@/lib/services/splitstep/admin-cancel";

/**
 * The admin's cancel of somebody else's queued analysis —
 * `adminCancelQueuedAnalysis()`, behind Admin › Matches' "Cancel".
 *
 * Offline: the job table is one in-memory row, the vendor is a stub that
 * records what it was asked, and the RPC is a stub that flips the row as
 * `cancel_processing_job` does. Nothing reads a session or reaches a network.
 *
 * Under test: a signed-out or non-admin caller is refused before the
 * service-role client exists; the vendor is asked FIRST and our row is only
 * cancelled once the vendor no longer holds the job; a job that has started,
 * has no vendor id yet or has nobody to cancel for is refused without the
 * vendor being called; the reservation is released for the job's CREATOR,
 * never the admin; and every outcome is `{ ok, error, code }`.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UPLOADER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MATCH = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const JOB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EXTERNAL = "vendor-job-1";

type Row = Record<string, unknown>;

function harness(
  options: {
    job?: Row | null;
    admin?: Awaited<ReturnType<AdminCancelDeps["checkAdmin"]>>;
    vendor?: VendorDeleteOutcome;
    /** Errors the RPC answers with, in order, before it works. */
    rpcErrors?: string[];
    readError?: string;
  } = {},
) {
  const job: Row | null =
    options.job === undefined
      ? {
          id: JOB,
          match_id: MATCH,
          created_by: UPLOADER,
          status: "queued",
          external_job_id: EXTERNAL,
        }
      : options.job;
  const calls = {
    adminClients: 0,
    vendor: [] as string[],
    rpc: [] as Row[],
    released: [] as string[],
    order: [] as string[],
  };
  const rpcErrors = [...(options.rpcErrors ?? [])];

  const client = {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return options.readError
            ? { data: null, error: { message: options.readError } }
            : { data: job, error: null };
        },
      };
    },
    async rpc(name: string, args: Row) {
      calls.order.push("rpc");
      calls.rpc.push({ name, ...args });
      const failure = rpcErrors.shift();
      if (failure) return { data: null, error: { message: failure } };
      if (
        !job ||
        job.created_by !== args.p_user_id ||
        !["submitting", "queued"].includes(String(job.status))
      ) {
        return { data: null, error: null };
      }
      job.status = "cancelled";
      return { data: "cancelled", error: null };
    },
  } as unknown as SupabaseClient;

  const lines: string[] = [];
  const log = (...args: unknown[]) => void lines.push(JSON.stringify(args));
  const deps: AdminCancelDeps = {
    checkAdmin: async () => options.admin ?? { ok: true, id: ADMIN },
    createAdminClient: () => {
      calls.adminClients += 1;
      return client;
    },
    deleteAtVendor: async (id) => {
      calls.order.push("vendor");
      calls.vendor.push(id);
      return options.vendor ?? { kind: "removed" };
    },
    releaseQuota: async (_db, jobId) => {
      calls.released.push(jobId);
    },
    log: { log, warn: log, error: log },
  };
  return { deps, calls, job, lines };
}

const run = (h: ReturnType<typeof harness>, jobId: unknown = JOB) =>
  adminCancelQueuedAnalysis({ jobId } as { jobId: string }, h.deps);

test("a queued job: the vendor is asked first, then the row is cancelled for its creator", async () => {
  const h = harness();
  expect(await run(h)).toEqual({ ok: true, jobId: JOB });
  expect(h.calls.order).toEqual(["vendor", "rpc"]);
  expect(h.calls.vendor).toEqual([EXTERNAL]);
  expect(h.calls.rpc).toEqual([
    { name: "cancel_processing_job", p_job_id: JOB, p_user_id: UPLOADER },
  ]);
  expect(h.job?.status).toBe("cancelled");
  // Bought hours are handed back too, which the cancel RPC alone does not do.
  expect(h.calls.released).toEqual([JOB]);
  // The admin is on the log line, not on the row.
  expect(h.lines.join("\n")).toContain(ADMIN);
});

test("signed out or not an admin: refused before the service-role client exists", async () => {
  for (const [status, code] of [
    [401, "unauthorized"],
    [403, "forbidden"],
  ] as const) {
    const h = harness({ admin: { ok: false, status } });
    const result = await run(h);
    expect(result).toMatchObject({ ok: false, code });
    expect(h.calls.adminClients).toBe(0);
    expect(h.calls.vendor).toEqual([]);
  }
});

test("a malformed id or a missing job is refused without the vendor", async () => {
  const bad = harness();
  expect(await run(bad, "not-a-uuid")).toMatchObject({
    ok: false,
    code: "invalid_request",
  });
  expect(bad.calls.adminClients).toBe(0);

  const missing = harness({ job: null });
  expect(await run(missing)).toMatchObject({
    ok: false,
    code: "job_not_found",
  });
  expect(missing.calls.vendor).toEqual([]);
});

test("a job that already started is not cancellable, and the vendor is not asked", async () => {
  for (const status of ["processing", "completed", "failed", "cancelled"]) {
    const h = harness({
      job: {
        id: JOB,
        match_id: MATCH,
        created_by: UPLOADER,
        status,
        external_job_id: EXTERNAL,
      },
    });
    expect(await run(h)).toEqual({
      ok: false,
      error: ALREADY_STARTED_MESSAGE,
      code: "already_started",
    });
    expect(h.calls.vendor).toEqual([]);
    expect(h.calls.rpc).toEqual([]);
  }
});

test("no vendor id yet, or nobody to cancel for: refused before the vendor", async () => {
  const handingOff = harness({
    job: {
      id: JOB,
      match_id: MATCH,
      created_by: UPLOADER,
      status: "submitting",
      external_job_id: null,
    },
  });
  expect(await run(handingOff)).toEqual({
    ok: false,
    error: NOT_READY_MESSAGE,
    code: "not_ready",
  });
  expect(handingOff.calls.vendor).toEqual([]);

  const orphan = harness({
    job: {
      id: JOB,
      match_id: MATCH,
      created_by: null,
      status: "queued",
      external_job_id: EXTERNAL,
    },
  });
  expect(await run(orphan)).toEqual({
    ok: false,
    error: NOT_CANCELLABLE_MESSAGE,
    code: "not_cancellable",
  });
  expect(orphan.calls.vendor).toEqual([]);
});

test("the vendor refusing or not answering never cancels our row", async () => {
  const cases: [VendorDeleteOutcome, string, string][] = [
    [
      { kind: "refused", status: 409, code: "JOB_NOT_REMOVABLE" },
      "already_started",
      ALREADY_STARTED_MESSAGE,
    ],
    [
      { kind: "unreachable", reason: "timeout" },
      "vendor_unavailable",
      VENDOR_UNAVAILABLE_MESSAGE,
    ],
    [
      { kind: "refused", status: 503, code: "STATUS_UNAVAILABLE" },
      "vendor_unavailable",
      VENDOR_UNAVAILABLE_MESSAGE,
    ],
    [
      { kind: "refused", status: 401, code: null },
      "vendor_unavailable",
      VENDOR_UNAVAILABLE_MESSAGE,
    ],
    // A 404 without the vendor's own code is not "no such job".
    [
      { kind: "refused", status: 404, code: null },
      "not_cancellable",
      NOT_CANCELLABLE_MESSAGE,
    ],
  ];
  for (const [vendor, code, error] of cases) {
    const h = harness({ vendor });
    expect(await run(h)).toEqual({ ok: false, error, code });
    expect(h.calls.rpc).toEqual([]);
    expect(h.calls.released).toEqual([]);
    expect(h.job?.status).toBe("queued");
  }
});

test("the vendor's own JOB_NOT_FOUND settles a row it has already dropped", async () => {
  const h = harness({
    vendor: { kind: "refused", status: 404, code: "JOB_NOT_FOUND" },
  });
  expect(await run(h)).toEqual({ ok: true, jobId: JOB });
  expect(h.job?.status).toBe("cancelled");
});

test("a failed row flip is retried, and says so when it never lands", async () => {
  const recovers = harness({ rpcErrors: ["timeout"] });
  expect(await run(recovers)).toEqual({ ok: true, jobId: JOB });
  expect(recovers.calls.rpc).toHaveLength(2);

  const never = harness({ rpcErrors: ["a", "b", "c"] });
  const result = await run(never);
  expect(result).toMatchObject({ ok: false, code: "mark_failed" });
  expect(never.calls.rpc).toHaveLength(3);
  expect(never.job?.status).toBe("queued");
});

test("a failed job read is refused without the vendor", async () => {
  const h = harness({ readError: "connection reset" });
  expect(await run(h)).toMatchObject({ ok: false, code: "read_failed" });
  expect(h.calls.vendor).toEqual([]);
});
