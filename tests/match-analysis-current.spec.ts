import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `loadCurrentMatchAnalysis` (src/lib/data/match-analysis-current-server.ts):
 * a page skips the vendor catch-up and the stalled-upload sweep when no job
 * is in flight, and does exactly what it did before when one is.
 *
 * What must hold:
 *  - nothing in flight: one stored read, no reconcile, no reap;
 *  - a job waiting on the vendor: reconcile, then a second read;
 *  - the viewer's own upload open: a second read that reaps, no reconcile;
 *  - a check that fails counts as "in flight", never as "nothing to do";
 *  - a match the viewer cannot read never starts the service-role catch-up,
 *    and the question is not asked at all when there is nothing to catch up.
 */

type Read = { reap: boolean };

function load(state: {
  waiting: boolean | "throws";
  uploadOpen: boolean | "errors";
}) {
  const reads: Read[] = [];
  const reconciled: string[] = [];
  const loader = createLoader({
    globals: { Error, Map, Promise, console },
    stubs: {
      "@/lib/data/match-analysis-server": {
        loadMatchAnalysis: async (
          _supabase: unknown,
          _ids: string[],
          options: { reap?: boolean } = {},
        ) => {
          reads.push({ reap: options.reap === true });
          return new Map([["m-1", { read: reads.length }]]);
        },
      },
      "@/lib/data/reconcile-budget-server": {
        reconcileWithinBudget: async (_ids: string[], tag: string) => {
          reconciled.push(`budget:${tag}`);
        },
      },
      "@/lib/services/splitstep/reconcile": {
        matchJobsNeedReconcile: async () => {
          if (state.waiting === "throws") throw new Error("no service role");
          return state.waiting;
        },
        reconcileBeforePageRead: async (_ids: string[], tag: string) => {
          reconciled.push(tag);
        },
      },
      "@/lib/supabase/admin": { createAdminClient: () => ({}) },
    },
  });
  const mod = loader.load("src/lib/data/match-analysis-current-server.ts");
  // The viewer's own client: only the open-upload question reads through it.
  const supabase = {
    from: () => ({
      select: () => ({
        in: () => ({
          limit: async () =>
            state.uploadOpen === "errors"
              ? { data: null, error: { message: "down" } }
              : { data: state.uploadOpen ? [{ id: "j-1" }] : [], error: null },
        }),
      }),
    }),
  };
  const read = (
    options: {
      reap?: boolean;
      budgetMs?: number;
      readable?: () => Promise<boolean>;
    } = {},
  ) =>
    (
      mod.loadCurrentMatchAnalysis as (
        supabase: unknown,
        ids: string[],
        tag: string,
        options: unknown,
      ) => Promise<Map<string, { read: number }>>
    )(supabase, ["m-1"], "matches", options);
  return { read, reads, reconciled };
}

test("nothing in flight: the stored read is the answer, nothing else runs", async () => {
  const { read, reads, reconciled } = load({
    waiting: false,
    uploadOpen: false,
  });
  const jobs = await read({ reap: true });
  expect(reads).toEqual([{ reap: false }]);
  expect(reconciled).toEqual([]);
  expect(jobs.get("m-1")).toEqual({ read: 1 });
});

test("a job waiting on the vendor: reconcile, then read again", async () => {
  const { read, reads, reconciled } = load({
    waiting: true,
    uploadOpen: false,
  });
  const jobs = await read({ reap: true });
  expect(reconciled).toEqual(["matches"]);
  expect(reads).toEqual([{ reap: false }, { reap: false }]);
  expect(jobs.get("m-1")).toEqual({ read: 2 });
});

test("a budget sends the catch-up through reconcileWithinBudget", async () => {
  const { read, reconciled } = load({ waiting: true, uploadOpen: false });
  await read({ budgetMs: 1500 });
  expect(reconciled).toEqual(["budget:matches"]);
});

test("the viewer's own upload open: the second read reaps, no reconcile", async () => {
  const { read, reads, reconciled } = load({
    waiting: false,
    uploadOpen: true,
  });
  await read({ reap: true });
  expect(reconciled).toEqual([]);
  expect(reads).toEqual([{ reap: false }, { reap: true }]);
});

test("a caller that does not reap never asks about uploads", async () => {
  const { read, reads } = load({ waiting: false, uploadOpen: true });
  await read();
  expect(reads).toEqual([{ reap: false }]);
});

test("a check that fails counts as in flight", async () => {
  const { read, reads, reconciled } = load({
    waiting: "throws",
    uploadOpen: "errors",
  });
  await read({ reap: true });
  expect(reconciled).toEqual(["matches"]);
  expect(reads).toEqual([{ reap: false }, { reap: true }]);
});

test("a match the viewer cannot read never starts the catch-up", async () => {
  const { read, reads, reconciled } = load({
    waiting: true,
    uploadOpen: false,
  });
  await read({ readable: async () => false });
  expect(reconciled).toEqual([]);
  expect(reads).toEqual([{ reap: false }]);
});

test("whether the match is readable is not asked when nothing is waiting", async () => {
  const { read } = load({ waiting: false, uploadOpen: false });
  let asked = 0;
  await read({
    readable: async () => {
      asked += 1;
      return true;
    },
  });
  expect(asked).toBe(0);
});
