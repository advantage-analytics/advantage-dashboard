import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `deriveAndPublish()`'s job bookkeeping, run against a fake Supabase client.
 *
 * The function takes its client as a parameter, so the fake below records
 * every `processing_jobs` update and answers the one read it makes (the
 * `derivation_quality` merge). Its three imports with side effects —
 * `persistTranscript`, the insights request and the analysis mail — are
 * stubbed through the vm loader, so nothing reaches Storage, a model or
 * Resend. Under test:
 *
 *  - a deterministic persist refusal writes `DERIVATION_REFUSED`, while a
 *    database error surfaced through the same `ok: false` writes
 *    `DERIVATION_ERROR` (it must stay rebuildable);
 *  - an RPC error and a throw write `DERIVATION_ERROR`;
 *  - success clears `error_code` alongside `error_message`;
 *  - an unreconciled fold merges `fold` into `derivation_quality` and keeps
 *    every key grading wrote — and a failed merge never fails the derivation;
 *  - the segmenter's proposal merges as `segmentation` without touching `fold`.
 */

const JOB = "job-1";
const MATCH = "m-1";

type Update = Record<string, unknown>;

interface FakeOptions {
  rpcError?: { fn: string; message: string };
  derivationQuality?: Record<string, unknown> | null;
  qualityReadError?: string;
  /** Fail any update that writes `derivation_quality`. */
  qualityWriteError?: string;
  /** The row's status — `cancelled` makes the guarded `deriving` write miss. */
  status?: string;
  /** The signed deliveries' bodies; default is no completion to judge. */
  deliveries?: readonly unknown[];
  /** What the job's own, uploader-writable `raw_webhook_payload` holds. */
  rowPayload?: readonly unknown[];
  derivationVersion?: string;
  /** Points already on the match, from labels or an earlier job. */
  storedPoints?: number;
  /** The job's recorded failure, with `status: "failed"`. */
  errorCode?: string;
  /** Fail the write that settles a job as `failed`. */
  settleError?: string;
}

function fakeSupabase(opts: FakeOptions = {}) {
  const updates: Update[] = [];
  const rpcCalls: string[] = [];
  /** `.neq()` guards seen on each update, in order. */
  const guards: [string, unknown][][] = [];
  const status = opts.status ?? "graded";

  const client = {
    from(table: string) {
      if (table === "points")
        return {
          select: () => ({
            eq: async () => ({ count: opts.storedPoints ?? 0, error: null }),
          }),
        };
      if (table === "splitstep_webhook_deliveries")
        return {
          select: () => {
            const filters: [string, unknown][] = [];
            const b = {
              eq(col: string, v: unknown) {
                filters.push([col, v]);
                return b;
              },
              order: async () => {
                expect(filters).toEqual([
                  ["job_id", JOB],
                  ["signature_verified", true],
                ]);
                return {
                  data: (opts.deliveries ?? []).map((parsed) => ({ parsed })),
                  error: null,
                };
              },
            };
            return b;
          },
        };
      if (table !== "processing_jobs")
        throw new Error(`unexpected table ${table}`);
      return {
        update(payload: Update) {
          const neqs: [string, unknown][] = [];
          guards.push(neqs);
          // Recorded only if the guards let it through, like the real row.
          const hits = () =>
            neqs.every(([col, v]) => col !== "status" || status !== v);
          const settle = () => {
            if (opts.qualityWriteError && "derivation_quality" in payload)
              return { data: null, error: { message: opts.qualityWriteError } };
            if (opts.settleError && payload.status === "failed")
              return { data: null, error: { message: opts.settleError } };
            const hit = hits();
            if (hit) updates.push(payload);
            return { data: hit ? [{ id: JOB }] : [], error: null };
          };
          const b = {
            eq: () => b,
            neq(col: string, v: unknown) {
              neqs.push([col, v]);
              return b;
            },
            select: async () => settle(),
            then(
              resolve: (v: unknown) => unknown,
              reject?: (e: unknown) => unknown,
            ) {
              return Promise.resolve(settle()).then(resolve, reject);
            },
          };
          return b;
        },
        select(cols: string) {
          if (cols.startsWith("match_id"))
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    match_id: MATCH,
                    raw_webhook_payload: opts.rowPayload ?? [],
                    derivation_version: opts.derivationVersion ?? null,
                    status,
                    error_code: opts.errorCode ?? null,
                  },
                  error: null,
                }),
              }),
            };
          if (cols !== "derivation_quality")
            throw new Error(`unexpected select ${cols}`);
          return {
            eq: () => ({
              single: async () =>
                opts.qualityReadError
                  ? { data: null, error: { message: opts.qualityReadError } }
                  : {
                      data: {
                        derivation_quality: opts.derivationQuality ?? null,
                      },
                      error: null,
                    },
            }),
          };
        },
      };
    },
    async rpc(fn: string) {
      rpcCalls.push(fn);
      return opts.rpcError?.fn === fn
        ? { error: { message: opts.rpcError.message } }
        : { error: null };
    },
  };

  return { client, updates, rpcCalls, guards };
}

function transcript(reconciled: boolean, segmentation?: unknown) {
  return {
    ok: true,
    ...(segmentation === undefined ? {} : { segmentation }),
    reason: reconciled ? null : undefined,
    points: [],
    reconciliation: reconciled
      ? { ok: true, player1Source: "fold", reason: null }
      : {
          ok: false,
          player1Source: "geometry",
          reason: "folded score does not match the entered score",
        },
  };
}

function load(persist: () => Promise<unknown>) {
  const mail: string[] = [];
  /** The `ask` each mail was sent with, in order (undefined when the call carried none). */
  const asks: unknown[] = [];
  /** Jobs whose reservation was handed back. */
  const released: string[] = [];
  const loader = createLoader({
    // The module's `err instanceof Error` must see the realm the stubs throw in.
    globals: { Error },
    stubs: {
      "./persist-transcript": { persistTranscript: persist },
      "./quota": {
        releaseQuota: async (_: unknown, jobId: string) => {
          released.push(jobId);
        },
      },
      "./request-insights": {
        insightsWaitMs: () => 0,
        requestMatchInsights: async () => undefined,
        waitForInsights: async () => true,
      },
      "@/lib/services/notifications/analysis-mail": {
        notifyAnalysisOutcome: async ({
          outcome,
          ask,
        }: {
          outcome: string;
          ask?: unknown;
        }) => {
          mail.push(outcome);
          asks.push(ask);
        },
      },
    },
  });
  const mod = loader.load("src/lib/services/splitstep/derive-and-publish.ts");
  return {
    deriveAndPublish: mod.deriveAndPublish as (p: {
      supabase: unknown;
      jobId: string;
      deadline?: number;
      rebuild?: boolean;
      ignoreCameraCheck?: boolean;
      onArrival?: (ctx: {
        matchId: string;
        deadline?: number;
      }) => Promise<unknown>;
    }) => Promise<{ ok: boolean; reason?: string }>,
    mail,
    asks,
    released,
  };
}

/** The function logs every outcome; keep the run readable, then restore. */
function quietConsole() {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  test.beforeEach(() => {
    console.log = console.warn = console.error = () => undefined;
  });
  test.afterEach(() => Object.assign(console, saved));
}

const written =
  (reconciled = true, segmentation?: unknown) =>
  async () => ({
    ok: true,
    matchId: MATCH,
    pointsWritten: 10,
    shotsWritten: 40,
    transcript: transcript(reconciled, segmentation),
  });

test.describe("deriveAndPublish error codes", () => {
  quietConsole();

  test("a deterministic persist refusal writes DERIVATION_REFUSED", async () => {
    const reason = "3 point(s) resolved no winner";
    const { deriveAndPublish, mail } = load(async () => ({
      ok: false,
      reason,
      transcript: null,
      failure: "refused",
    }));
    const fake = fakeSupabase();

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out).toEqual({ ok: false, reason });
    expect(fake.updates).toEqual([
      { status: "deriving" },
      {
        status: "derivation_failed",
        error_message: reason,
        error_code: "DERIVATION_REFUSED",
      },
    ]);
    expect(fake.rpcCalls).toEqual([]);
    expect(mail).toEqual(["failed"]);
  });

  test("a database error surfaced as a persist refusal writes DERIVATION_ERROR", async () => {
    const reason = "points insert failed: connection reset";
    const { deriveAndPublish } = load(async () => ({
      ok: false,
      reason,
      transcript: null,
      failure: "error",
    }));
    const fake = fakeSupabase();

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(fake.updates.at(-1)).toEqual({
      status: "derivation_failed",
      error_message: reason,
      error_code: "DERIVATION_ERROR",
    });
  });

  test("an RPC error writes DERIVATION_ERROR", async () => {
    const { deriveAndPublish, mail } = load(written());
    const fake = fakeSupabase({
      rpcError: { fn: "calculate_match_stats", message: "deadlock detected" },
    });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(false);
    expect(fake.rpcCalls).toEqual(["calculate_match_stats"]);
    expect(fake.updates.at(-1)).toEqual({
      status: "derivation_failed",
      error_message: "calculate_match_stats failed: deadlock detected",
      error_code: "DERIVATION_ERROR",
    });
    expect(mail).toEqual(["failed"]);
  });

  test("a throw writes DERIVATION_ERROR", async () => {
    const { deriveAndPublish } = load(async () => {
      throw new Error("boom");
    });
    const fake = fakeSupabase();

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out).toEqual({ ok: false, reason: "boom" });
    expect(fake.updates.at(-1)).toEqual({
      status: "derivation_failed",
      error_message: "boom",
      error_code: "DERIVATION_ERROR",
    });
  });

  test("success clears error_code with error_message", async () => {
    const { deriveAndPublish, mail } = load(written());
    const fake = fakeSupabase();

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(true);
    expect(fake.rpcCalls).toEqual([
      "calculate_match_stats",
      "backfill_returns_in_and_net_points",
    ]);
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed", error_message: null, error_code: null },
    ]);
    expect(mail).toEqual(["ready"]);
  });
});

test.describe("deriveAndPublish unreconciled fold", () => {
  quietConsole();

  test("merges fold into derivation_quality and keeps grading's keys", async () => {
    const graded = {
      grade: "pass",
      checks: { rallies: true },
      failures: [],
      warnings: ["low stroke density"],
      gradedBy: "grade-results@3",
      rallyCount: 120,
      strokeCount: 900,
    };
    const { deriveAndPublish } = load(written(false));
    const fake = fakeSupabase({ derivationQuality: graded });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(true);
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed", error_message: null, error_code: null },
      {
        derivation_quality: {
          ...graded,
          fold: {
            reconciled: false,
            reason: "folded score does not match the entered score",
          },
        },
      },
    ]);
  });

  test("writes just fold when derivation_quality is null", async () => {
    const { deriveAndPublish } = load(written(false));
    const fake = fakeSupabase({ derivationQuality: null });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(fake.updates.at(-1)).toEqual({
      derivation_quality: {
        fold: {
          reconciled: false,
          reason: "folded score does not match the entered score",
        },
      },
    });
  });

  test("a reconciled fold writes nothing to derivation_quality", async () => {
    const { deriveAndPublish } = load(written(true));
    const fake = fakeSupabase({ derivationQuality: { grade: "pass" } });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(fake.updates.some((u) => "derivation_quality" in u)).toBe(false);
  });

  test("a score stream that never moved is recorded, and the match still publishes", async () => {
    const frozen = Array.from({ length: 20 }, () => ({
      set_score: "0-0",
      game_score: "0-0",
    }));
    const { deriveAndPublish } = load(async () => ({
      ok: true,
      matchId: MATCH,
      pointsWritten: 20,
      shotsWritten: 40,
      transcript: { ...transcript(true), points: frozen },
    }));
    const fake = fakeSupabase({ derivationQuality: { grade: "pass" } });

    const result = await deriveAndPublish({
      supabase: fake.client,
      jobId: JOB,
    });

    expect(result.ok).toBe(true);
    expect(fake.updates.find((u) => "derivation_quality" in u)).toEqual({
      derivation_quality: {
        grade: "pass",
        scoreStream: {
          stalled: true,
          points: 20,
          gameChanges: 0,
          stalledPoints: 20,
        },
      },
    });
  });

  test("a failed merge does not fail the derivation", async () => {
    const { deriveAndPublish } = load(written(false));
    const fake = fakeSupabase({ qualityReadError: "timeout" });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(true);
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed", error_message: null, error_code: null },
    ]);
  });
});

test.describe("deriveAndPublish segmentation proposal", () => {
  quietConsole();

  const graded = { grade: "pass", checks: { rallies: true }, failures: [] };
  const proposal = {
    status: "fit",
    version: 1,
    cost: 3,
    runnerUpCost: null,
    games: [],
    merges: [],
    closestScore: null,
    diff: { gamesMoved: 0 },
  };

  test("merges segmentation and keeps the other derivation_quality keys", async () => {
    const { deriveAndPublish } = load(written(true, proposal));
    const fake = fakeSupabase({ derivationQuality: graded });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(true);
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed", error_message: null, error_code: null },
      { derivation_quality: { ...graded, segmentation: proposal } },
    ]);
  });

  test("a reconciled fold with a proposal writes no fold key", async () => {
    const { deriveAndPublish } = load(written(true, proposal));
    const fake = fakeSupabase({ derivationQuality: graded });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    const quality = fake.updates
      .filter((u) => "derivation_quality" in u)
      .map((u) => u.derivation_quality as Record<string, unknown>);
    expect(quality).toHaveLength(1);
    expect("fold" in quality[0]).toBe(false);
  });

  test("a fitting proposal leaves an unreconciled fold untouched", async () => {
    const { deriveAndPublish } = load(written(false, proposal));
    const fake = fakeSupabase({ derivationQuality: graded });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    const quality = fake.updates.filter((u) => "derivation_quality" in u);
    expect(quality).toEqual([
      {
        derivation_quality: {
          ...graded,
          fold: {
            reconciled: false,
            reason: "folded score does not match the entered score",
          },
          segmentation: proposal,
        },
      },
    ]);
  });

  test("a null proposal clears a stale one from an earlier run", async () => {
    const { deriveAndPublish } = load(written(true, null));
    const fake = fakeSupabase({
      derivationQuality: { ...graded, segmentation: { status: "fit" } },
    });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    const write = fake.updates.find((u) => "derivation_quality" in u) as
      { derivation_quality: Record<string, unknown> } | undefined;
    expect(write?.derivation_quality.segmentation).toBeNull();
    expect(write?.derivation_quality).not.toHaveProperty("fold");
  });

  test("a write error on the segmentation merge is swallowed", async () => {
    const { deriveAndPublish, mail } = load(written(true, proposal));
    const fake = fakeSupabase({
      derivationQuality: graded,
      qualityWriteError: "permission denied",
    });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(true);
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed", error_message: null, error_code: null },
    ]);
    expect(mail).toEqual(["ready"]);
  });

  test("a refusal over hand labels records no proposal", async () => {
    const { deriveAndPublish } = load(async () => ({
      ok: false,
      reason: "hand labels applied",
      transcript: transcript(true, proposal),
      failure: "refused",
      labelsProtected: true,
    }));
    const fake = fakeSupabase({ derivationQuality: graded });

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(fake.updates.some((u) => "derivation_quality" in u)).toBe(false);
  });
});

test.describe("deriveAndPublish on a cancelled job", () => {
  quietConsole();

  test("the deriving write is guarded off cancelled", async () => {
    const { deriveAndPublish } = load(written());
    const fake = fakeSupabase();

    await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(fake.guards[0]).toEqual([["status", "cancelled"]]);
  });

  test("a cancelled row is never moved to deriving, and nothing runs after", async () => {
    let persisted = false;
    const { deriveAndPublish, mail } = load(async () => {
      persisted = true;
      return written()();
    });
    const fake = fakeSupabase({ status: "cancelled" });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out).toEqual({ ok: false, reason: "job is cancelled" });
    expect(fake.updates).toEqual([]);
    expect(persisted).toBe(false);
    expect(fake.rpcCalls).toEqual([]);
    expect(mail).toEqual([]);
  });
});

test.describe("deriveAndPublish over hand labels", () => {
  quietConsole();

  test("a refusal to overwrite hand labels keeps the job completed and mails nothing", async () => {
    const reason =
      "hand labels applied — pass allowOverwriteLabels to replace them";
    const { deriveAndPublish, mail } = load(async () => ({
      ok: false,
      reason,
      transcript: null,
      failure: "refused",
      labelsProtected: true,
    }));
    const fake = fakeSupabase();

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out).toEqual({ ok: false, reason, kept: true });
    expect(fake.updates).toEqual([
      { status: "deriving" },
      { status: "completed" },
    ]);
    expect(fake.rpcCalls).toEqual([]);
    expect(mail).toEqual([]);
  });

  test("allowOverwriteLabels reaches persistTranscript, off by default", async () => {
    const seen: unknown[] = [];
    const { deriveAndPublish } = load(async (...args: unknown[]) => {
      seen.push(
        (args[0] as { allowOverwriteLabels?: boolean }).allowOverwriteLabels,
      );
      return written()();
    });
    const run = deriveAndPublish as (p: {
      supabase: unknown;
      jobId: string;
      allowOverwriteLabels?: boolean;
    }) => Promise<unknown>;

    await run({ supabase: fakeSupabase().client, jobId: JOB });
    await run({
      supabase: fakeSupabase().client,
      jobId: JOB,
      allowOverwriteLabels: true,
    });

    expect(seen).toEqual([false, true]);
  });
});

test.describe("deriveAndPublish and Ask's first question", () => {
  quietConsole();

  test("the hook runs with the match and a deadline 12s early, and its answer rides on the ready mail", async () => {
    const { client } = fakeSupabase();
    const { deriveAndPublish, mail, asks } = load(written());
    const seen: unknown[] = [];
    const answer = {
      conversationId: "c-1",
      answerId: null,
      headline: "h",
      question: "q",
    };
    const out = await deriveAndPublish({
      supabase: client,
      jobId: JOB,
      deadline: 123_456,
      onArrival: async (ctx) => {
        seen.push(ctx);
        return answer;
      },
    });
    expect(out.ok).toBe(true);
    // Short of the job's deadline, so the mail and the ball paths after it
    // are never left the last seconds of the invocation.
    expect(seen).toEqual([{ matchId: MATCH, deadline: 123_456 - 12_000 }]);
    expect(mail).toEqual(["ready"]);
    expect(asks).toEqual([answer]);
  });

  test("a hook that throws or answers null leaves the mail as before, and the derivation succeeds", async () => {
    for (const onArrival of [
      async () => {
        throw new Error("provider down");
      },
      async () => null,
    ]) {
      const { client } = fakeSupabase();
      const { deriveAndPublish, mail, asks } = load(written());
      const out = await deriveAndPublish({
        supabase: client,
        jobId: JOB,
        onArrival,
      });
      expect(out.ok).toBe(true);
      expect(mail).toEqual(["ready"]);
      expect(asks).toEqual([null]);
    }
  });

  test("without a hook the mail carries no answer", async () => {
    const { client } = fakeSupabase();
    const { deriveAndPublish, mail, asks } = load(written());
    await deriveAndPublish({ supabase: client, jobId: JOB });
    expect(mail).toEqual(["ready"]);
    expect(asks).toEqual([null]);
  });
});

test.describe("a video filmed from an unusable angle", () => {
  quietConsole();

  const completion = (player: number | null) => ({
    status: "job_completed",
    player_detection_score: player,
    homography_score: null,
  });

  test("fails as a rejected recording, releases the time and writes no rows", async () => {
    let persisted = 0;
    const { deriveAndPublish, mail, released } = load(async () => {
      persisted += 1;
      return written()();
    });
    const fake = fakeSupabase({ deliveries: [completion(0.012)] });

    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });

    expect(out.ok).toBe(false);
    expect(persisted).toBe(0);
    expect(fake.rpcCalls).toEqual([]);
    expect(fake.updates).toEqual([
      {
        status: "failed",
        error_code: "CAMERA_ANGLE",
        error_category: "invalid_input",
        error_step: null,
        error_message:
          "players could not be tracked: player score 0.012, court score none",
      },
    ]);
    expect(released).toEqual([JOB]);
    expect(mail).toEqual(["failed"]);
  });

  test("a rejection that fails to save releases nothing and publishes nothing", async () => {
    const { deriveAndPublish, released } = load(written());
    const fake = fakeSupabase({
      deliveries: [completion(0.012)],
      settleError: "connection reset",
    });
    const out = await deriveAndPublish({ supabase: fake.client, jobId: JOB });
    expect(out.ok).toBe(false);
    expect(fake.rpcCalls).toEqual([]);
    expect(released).toEqual([]);
    expect(fake.updates.at(-1)).toMatchObject({
      status: "derivation_failed",
      error_code: "DERIVATION_ERROR",
    });
  });

  for (const [name, options, params] of [
    [
      "a rebuild of a job that never published",
      { deliveries: [completion(0.012)] },
      { rebuild: true },
    ],
    [
      "a repeat of a rejected job, after its new recording published",
      {
        deliveries: [completion(0.012)],
        status: "failed",
        errorCode: "CAMERA_ANGLE",
        storedPoints: 120,
      },
      {},
    ],
  ] as const) {
    test(`${name} is rejected, not published`, async () => {
      const { deriveAndPublish } = load(written());
      const fake = fakeSupabase(options);
      const out = await deriveAndPublish({
        supabase: fake.client,
        jobId: JOB,
        ...params,
      });
      expect(out.ok).toBe(false);
      expect(fake.rpcCalls).toEqual([]);
      expect(fake.updates.at(-1)).toMatchObject({
        status: "failed",
        error_code: "CAMERA_ANGLE",
      });
    });
  }

  test("a cancelled job stays cancelled: nothing released, nobody mailed", async () => {
    const { deriveAndPublish, mail, released } = load(written());
    const fake = fakeSupabase({
      deliveries: [completion(0.012)],
      status: "cancelled",
    });
    await deriveAndPublish({ supabase: fake.client, jobId: JOB });
    expect(fake.updates).toEqual([]);
    expect(released).toEqual([]);
    expect(mail).toEqual([]);
  });

  for (const [name, options, params] of [
    ["a tracked match", { deliveries: [completion(0.437)] }, {}],
    ["a completion with no score", { deliveries: [completion(null)] }, {}],
    [
      "a match already published",
      { deliveries: [completion(0.012)], derivationVersion: "0.8.12" },
      {},
    ],
    [
      "a match that already holds points, hand labels above all",
      { deliveries: [completion(0.012)], storedPoints: 60 },
      {},
    ],
    [
      "a score the uploader wrote on the job",
      { deliveries: [completion(0.9)], rowPayload: [completion(0)] },
      {},
    ],
    [
      "a rebuild of a published match",
      { deliveries: [completion(0.012)], derivationVersion: "0.8.12" },
      { rebuild: true },
    ],
    [
      "a staff override",
      { deliveries: [completion(0.012)] },
      { ignoreCameraCheck: true },
    ],
  ] as const) {
    test(`${name} publishes`, async () => {
      const { deriveAndPublish, released } = load(written());
      const fake = fakeSupabase(options);
      const out = await deriveAndPublish({
        supabase: fake.client,
        jobId: JOB,
        ...params,
      });
      expect(out.ok).toBe(true);
      expect(released).toEqual([]);
    });
  }
});
