import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  loadMatchAnalysis,
  type SharedJobRow,
} from "@/lib/data/match-analysis-server";
import { isInFlight, isSubmitStalled } from "@/lib/data/match-analysis";

// A teammate's job reaches the matches surfaces through
// `match_analysis_states()`, beside the viewer's own from the table. Who may
// read which match is the database's answer, tested in
// `tests/database/match-analysis-states.test.mjs`; this is what the loader
// makes of the rows.

const T0 = "2026-12-20T10:00:00Z";
const T1 = "2026-12-21T10:00:00Z";

function shared(row: Partial<SharedJobRow>): SharedJobRow {
  return {
    job_id: "job-shared",
    match_id: "m1",
    resubmitted_from_job_id: null,
    status: "queued",
    derivation_version: null,
    upload_progress_percent: null,
    error_code: null,
    error_category: null,
    error_step: null,
    has_video: true,
    has_results: false,
    sent_to_vendor: true,
    created_at: T0,
    updated_at: T0,
    submitted_at: null,
    queued_ack_at: null,
    vendor_started_at: null,
    ...row,
  };
}

function own(row: Record<string, unknown>) {
  return {
    id: "job-own",
    match_id: "m1",
    created_by: "me",
    status: "queued",
    upload_progress_percent: null,
    error_message: null,
    error_category: null,
    error_code: null,
    error_step: null,
    video_object_key: "secret-key",
    results_object_key: null,
    resubmitted_from_job_id: null,
    billable_seconds: 3600,
    external_job_id: "ext",
    created_at: T0,
    updated_at: T0,
    derivation_version: null,
    submitted_at: null,
    queued_ack_at: null,
    vendor_started_at: null,
    ...row,
  };
}

type Failure = { code?: string; message: string };

function client(
  table: ReturnType<typeof own>[],
  rows: SharedJobRow[] | Failure,
) {
  const calls: string[] = [];
  const query = {
    select: () => query,
    in: () => query,
    order: async () => ({ data: table, error: null }),
  };
  const supabase = {
    from: () => query,
    rpc: async (name: string) => {
      calls.push(name);
      return Array.isArray(rows)
        ? { data: rows, error: null }
        : { data: null, error: rows };
    },
  } as unknown as SupabaseClient;
  return { supabase, calls };
}

test("a teammate's queued and analyzing matches read as in progress, and as somebody else's", async () => {
  const { supabase } = client(
    [],
    [
      shared({}),
      shared({ job_id: "j2", match_id: "m2", status: "processing" }),
    ],
  );
  const jobs = await loadMatchAnalysis(supabase, ["m1", "m2", "m3"]);

  expect(jobs.get("m1")).toMatchObject({
    status: "queued",
    uploadedByOther: true,
    createdBy: undefined,
  });
  expect(jobs.get("m2")?.status).toBe("processing");
  expect([...jobs.values()].every((a) => isInFlight(a.status))).toBe(true);
  // No job anyone may see is still no job.
  expect(jobs.has("m3")).toBe(false);
});

test("the viewer's own job is unchanged and never marked", async () => {
  const { supabase } = client([own({})], []);
  const analysis = (await loadMatchAnalysis(supabase, ["m1"])).get("m1");
  expect(analysis).toMatchObject({
    createdBy: "me",
    jobReference: "ext",
    reservedSeconds: 3600,
  });
  expect(analysis).not.toHaveProperty("uploadedByOther");
  expect(JSON.stringify(analysis)).not.toContain("secret-key");
});

test("the newest attempt wins whoever sent it", async () => {
  const older = client(
    [own({ status: "failed" })],
    [shared({ created_at: T1 })],
  );
  expect(
    (await loadMatchAnalysis(older.supabase, ["m1"])).get("m1"),
  ).toMatchObject({ jobId: "job-shared", status: "queued" });

  const newer = client(
    [own({ created_at: T1, status: "processing" })],
    [shared({ status: "failed" })],
  );
  expect(
    (await loadMatchAnalysis(newer.supabase, ["m1"])).get("m1"),
  ).toMatchObject({ jobId: "job-own", status: "processing" });
});

test("a teammate's failure is sorted the same way, with no note", async () => {
  const { supabase } = client(
    [],
    [
      shared({
        status: "failed",
        error_code: "BAD_VIDEO",
        error_category: "invalid_input",
        upload_progress_percent: 100,
      }),
    ],
  );
  const analysis = (await loadMatchAnalysis(supabase, ["m1"])).get("m1");
  expect(analysis).toMatchObject({
    status: "failed",
    recovery: "fix_recording",
  });
  expect(analysis?.note).toBeUndefined();
  expect(analysis?.failNote).toBeUndefined();
});

test("a job handed to the vendor is not read as stalled", async () => {
  const sent = client([], [shared({ status: "uploaded" })]);
  const unsent = client(
    [],
    [shared({ status: "uploaded", sent_to_vendor: false })],
  );
  const late = Date.parse(T1);
  const stalled = async (supabase: SupabaseClient) =>
    isSubmitStalled(
      (await loadMatchAnalysis(supabase, ["m1"])).get("m1")!,
      late,
    );
  expect(await stalled(sent.supabase)).toBe(false);
  expect(await stalled(unsent.supabase)).toBe(true);
});

test("a failed shared read keeps the viewer's own jobs; strict refuses it, unless the function is not there yet", async () => {
  const down = { code: "57014", message: "timeout" };
  const lenient = await loadMatchAnalysis(client([own({})], down).supabase, [
    "m1",
  ]);
  expect(lenient.get("m1")?.status).toBe("queued");
  await expect(
    loadMatchAnalysis(client([own({})], down).supabase, ["m1"], {
      strict: true,
    }),
  ).rejects.toThrow(/shared processing jobs/);

  const missing = { code: "PGRST202", message: "no function" };
  const before = await loadMatchAnalysis(
    client([own({})], missing).supabase,
    ["m1"],
    { strict: true },
  );
  expect(before.get("m1")?.status).toBe("queued");
});

test("a service-role read asks the table alone", async () => {
  const { supabase, calls } = client([own({})], []);
  await loadMatchAnalysis(supabase, ["m1"], { allJobsReadable: true });
  expect(calls).toEqual([]);
});
