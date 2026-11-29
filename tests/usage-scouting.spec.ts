import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";
import type { ProgramUsage } from "@/lib/data/usage-server";

/**
 * Settings › Usage's scouting share: the real `usage-server.ts` over the real
 * allowance and quota modules, with only the Supabase client stubbed. Pins
 * that the share is read over the period the total is, that nothing but this
 * page reads it, and that every failure leaves the card as it was.
 */

const realError = console.error;
test.afterEach(() => {
  console.error = realError;
});

type Rpc = { data?: unknown; error?: { code?: string; message: string } };
type Answers = Record<string, Rpc | Error>;

const MISSING: Rpc = { error: { code: "PGRST202", message: "not found" } };
const BEFORE = new Date("2026-11-25T12:00:00Z");
const AFTER = new Date("2027-02-10T12:00:00Z");
const PROGRAM = "11111111-1111-4111-8111-111111111111";

/** A team on a season plan from February 1, 2027. */
const TIER = {
  orgType: "college",
  pilotEligible: false,
  programPlan: {
    planId: "program",
    planTerm: "spring",
    startsOn: "2027-01-15",
    endsOn: "2027-06-15",
  },
};

const LINES: Rpc = {
  data: [
    {
      user_id: "u1",
      display_name: "Coach Rivera",
      used_seconds: 3600,
      match_count: 2,
    },
  ],
};

function load(answers: Answers) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const logged: string[] = [];
  // The loader hands modules this process's own console.
  console.error = (message: string) => {
    logged.push(message);
  };
  const loader = createLoader({
    stubs: {
      "@/lib/supabase/server": {
        createClient: async () => ({
          rpc: async (fn: string, args: Record<string, unknown>) => {
            calls.push({ fn, args });
            const answer = answers[fn] ?? MISSING;
            if (answer instanceof Error) throw answer;
            return { data: answer.data ?? null, error: answer.error ?? null };
          },
        }),
      },
    },
  });
  const mod = loader.load("src/lib/data/usage-server.ts") as Record<
    "getProgramUsage" | "getProgramUsageWithScouting",
    (
      programId: string,
      month: string,
      tier: unknown,
      now: Date,
    ) => Promise<ProgramUsage>
  >;
  return { ...mod, calls, logged };
}

const named = <T extends { fn: string }>(calls: T[], prefix: string) =>
  calls.filter((call) => call.fn.startsWith(prefix));

const MONTHLY: Answers = {
  program_usage_total: { data: 3600 },
  program_usage_by_member: LINES,
  program_scouting_usage: { data: 2400 },
};
const WINDOWED: Answers = {
  program_usage_total_between: { data: 3600 },
  program_usage_by_member_between: LINES,
  program_scouting_usage_between: { data: 2400 },
};

test("a calendar month: the share is read for the month the total is", async () => {
  const { getProgramUsageWithScouting, calls } = load(MONTHLY);
  const usage = await getProgramUsageWithScouting(
    PROGRAM,
    "2026-11-01",
    TIER,
    BEFORE,
  );
  expect(usage.usedSeconds).toBe(3600);
  expect(usage.scoutingSeconds).toBe(2400);
  const total = calls.find((c) => c.fn === "program_usage_total");
  const share = named(calls, "program_scouting");
  expect(share).toHaveLength(1);
  expect(share[0].fn).toBe("program_scouting_usage");
  expect(share[0].args).toEqual(total?.args);
});

test("a stepped-back month reads that month, even after plans begin", async () => {
  const { getProgramUsageWithScouting, calls } = load(MONTHLY);
  const usage = await getProgramUsageWithScouting(
    PROGRAM,
    "2026-11-01",
    TIER,
    AFTER,
  );
  expect(usage.scoutingSeconds).toBe(2400);
  expect(named(calls, "program_scouting")[0]).toEqual({
    fn: "program_scouting_usage",
    args: { p_program_id: PROGRAM, p_billing_month: "2026-11-01" },
  });
});

test("a season's window: the share is read between the same two instants", async () => {
  const { getProgramUsageWithScouting, calls } = load(WINDOWED);
  const usage = await getProgramUsageWithScouting(
    PROGRAM,
    "2027-02-01",
    TIER,
    AFTER,
  );
  expect(usage.usedSeconds).toBe(3600);
  expect(usage.scoutingSeconds).toBe(2400);
  const total = calls.find((c) => c.fn === "program_usage_total_between");
  const share = named(calls, "program_scouting");
  expect(share).toHaveLength(1);
  expect(share[0].fn).toBe("program_scouting_usage_between");
  expect(share[0].args).toEqual(total?.args);
  expect(share[0].args.p_window_start).toBeTruthy();
});

test("the window's total fell back to the month: no share beside it", async () => {
  const { getProgramUsageWithScouting } = load({
    program_usage_total: { data: 3600 },
    program_usage_by_member: LINES,
    program_scouting_usage_between: { data: 2400 },
  });
  const usage = await getProgramUsageWithScouting(
    PROGRAM,
    "2027-02-01",
    TIER,
    AFTER,
  );
  expect(usage.usedSeconds).toBe(3600);
  expect(usage).not.toHaveProperty("scoutingSeconds");
});

test("the functions are not on this database: the card is unchanged, quietly", async () => {
  for (const [answers, month, now, name] of [
    [MONTHLY, "2026-11-01", BEFORE, "program_scouting_usage"],
    [WINDOWED, "2027-02-01", AFTER, "program_scouting_usage_between"],
  ] as const) {
    const loaded = load({ ...answers, [name]: MISSING });
    expect(
      await loaded.getProgramUsageWithScouting(PROGRAM, month, TIER, now),
    ).toEqual(await loaded.getProgramUsage(PROGRAM, month, TIER, now));
    // Never the month's share for a window's total.
    expect(
      new Set(named(loaded.calls, "program_scouting").map((c) => c.fn)),
    ).toEqual(new Set([name]));
    expect(loaded.logged).toEqual([]);
  }
});

test("a failed or thrown read is logged and leaves the card unchanged", async () => {
  for (const failure of [
    { error: { code: "57014", message: "timeout" } },
    new Error("network"),
  ]) {
    const { getProgramUsageWithScouting, logged } = load({
      ...MONTHLY,
      program_scouting_usage: failure,
    });
    const usage = await getProgramUsageWithScouting(
      PROGRAM,
      "2026-11-01",
      TIER,
      BEFORE,
    );
    expect(usage.usedSeconds).toBe(3600);
    expect(usage.lines).toHaveLength(1);
    expect(usage).not.toHaveProperty("scoutingSeconds");
    expect(logged).toEqual(["[usage] could not read scouting usage"]);
  }
});

test("no share when it is zero, larger than the total, or the total failed", async () => {
  for (const answers of [
    { ...MONTHLY, program_scouting_usage: { data: 0 } },
    { ...MONTHLY, program_scouting_usage: { data: "0" } },
    { ...MONTHLY, program_scouting_usage: { data: 3601 } },
    { ...MONTHLY, program_usage_total: { error: { message: "down" } } },
  ] satisfies Answers[]) {
    const usage = await load(answers).getProgramUsageWithScouting(
      PROGRAM,
      "2026-11-01",
      TIER,
      BEFORE,
    );
    expect(usage).not.toHaveProperty("scoutingSeconds");
  }
});

test("every other figure is identical with and without the share", async () => {
  const loaded = load(MONTHLY);
  const { scoutingSeconds, ...rest } = await loaded.getProgramUsageWithScouting(
    PROGRAM,
    "2026-11-01",
    TIER,
    BEFORE,
  );
  expect(scoutingSeconds).toBe(2400);
  expect(rest).toEqual(
    await loaded.getProgramUsage(PROGRAM, "2026-11-01", TIER, BEFORE),
  );
});

test("getProgramUsage itself never reads the share", async () => {
  for (const [answers, month, now] of [
    [MONTHLY, "2026-11-01", BEFORE],
    [WINDOWED, "2027-02-01", AFTER],
  ] as const) {
    const { getProgramUsage, calls } = load(answers);
    const usage = await getProgramUsage(PROGRAM, month, TIER, now);
    expect(usage).not.toHaveProperty("scoutingSeconds");
    expect(calls).toHaveLength(2);
    expect(named(calls, "program_scouting")).toEqual([]);
  }
});
