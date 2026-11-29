import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import ts from "typescript";

import * as planDraft from "@/lib/billing/plan-draft";
import * as matchDay from "@/lib/data/match-day";
import * as seasonPoints from "@/lib/data/season-points-cache";
import * as missingFunction from "@/lib/supabase/missing-function";

/**
 * Saving a team's season plan, the real server action with its request-bound
 * dependencies replaced and every `rpc()` recorded.
 *
 * A team has one `program_plans` row. Saving next season's plan over a season
 * still running would take that season's hours away today, so it is refused
 * before the RPC is asked.
 */
type Saved = { starts_on: string; ends_on: string };

/** A day `offset` days from today, UTC. */
function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function save(
  startsOn: string,
  stored: Saved | null | { code?: string; message: string },
  admin = true,
) {
  const rpcs: string[] = [];
  let reads = 0;
  const failed = stored !== null && "message" in stored;
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => {
      reads += 1;
      return failed
        ? { data: null, error: stored }
        : { data: stored, error: null };
    },
  };
  const mocks: Record<string, unknown> = {
    "next/cache": { revalidatePath: () => {} },
    "@/lib/billing/plan-draft": planDraft,
    "@/lib/data/match-day": matchDay,
    "@/lib/data/season-points-cache": seasonPoints,
    "@/lib/supabase/missing-function": missingFunction,
    "@/lib/supabase/admin": {
      createAdminClient: () => ({ from: () => query }),
    },
    "@/lib/supabase/server": {
      createClient: async () => ({
        rpc: async (name: string) => {
          rpcs.push(name);
          return { data: null, error: null };
        },
      }),
    },
    "./admin-guard": { requireAdmin: async () => (admin ? { id: "a" } : null) },
  };
  const exports: Record<string, (input: unknown) => Promise<unknown>> = {};
  new Function(
    "require",
    "exports",
    ts.transpileModule(
      readFileSync("src/lib/services/programs/admin-plan-actions.ts", "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText,
  )((name: string) => mocks[name] ?? {}, exports);
  const result = (await exports.setProgramPlan({
    programId: "p1",
    planId: "starter",
    term: "spring",
    startsOn,
    endsOn: day(400),
    note: null,
  })) as { ok: boolean; error?: string };
  return { result, rpcs, reads };
}

const RUNNING: Saved = { starts_on: day(-30), ends_on: day(30) };

test("a later plan over a running season is refused, and nothing is saved", async () => {
  for (const running of [
    RUNNING,
    // The season's first and last days are in it.
    { starts_on: day(0), ends_on: day(30) },
    { starts_on: day(-30), ends_on: day(0) },
  ]) {
    const { result, rpcs } = await save(day(31), running);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("This team's season runs until");
    expect(rpcs).toEqual([]);
  }
});

test("everything else is saved", async () => {
  for (const [startsOn, stored] of [
    // No plan yet, one that is over, or one that has not started.
    [day(31), null],
    [day(31), { starts_on: day(-60), ends_on: day(-1) }],
    [day(31), { starts_on: day(1), ends_on: day(90) }],
    // The running season itself, replaced or corrected.
    [day(0), RUNNING],
    [day(-30), RUNNING],
    // The table is not there: the RPC's own refusal says so.
    [day(31), { code: "42P01", message: "relation does not exist" }],
  ] as const) {
    const { result, rpcs } = await save(startsOn, stored);
    expect(result, `${startsOn} over ${JSON.stringify(stored)}`).toEqual({
      ok: true,
    });
    expect(rpcs).toEqual(["admin_set_program_plan"]);
  }
});

test("a plan that could not be read might be running: refused", async () => {
  const { result, rpcs } = await save(day(31), { message: "timeout" });
  expect(result).toEqual({ ok: false, error: "Couldn't save the plan." });
  expect(rpcs).toEqual([]);
});

test("a caller who is not an admin reaches neither the read nor the RPC", async () => {
  const { result, rpcs, reads } = await save(day(31), RUNNING, false);
  expect(result).toEqual({ ok: false, error: "Not authorized." });
  expect([rpcs.length, reads]).toEqual([0, 0]);
});
