import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

/**
 * T6's three actions, run for real with only their request-bound dependencies
 * replaced.
 *
 * NOT a live-DB spec, deliberately. `admin-program-pilot-rpcs.spec.ts` and
 * `admin-program-details-rpc.spec.ts` already prove the RPCs' own gates against
 * a real database. What is unproven is the ACTION's gate — that a non-admin
 * caller is turned away *before* `supabase.rpc` is reached — and "the RPC was
 * never invoked" is a claim about a call that did not happen, which no database
 * can witness. So `requireAdmin`, `createClient` and `revalidatePath` are stubbed
 * and every `rpc()` is recorded: the assertion is on the recording being empty.
 *
 * The module is the real `admin-team-actions.ts`, transpiled and run in a fresh
 * context — the same trick `schedule-outcome-actions.spec.ts` uses, and the only
 * way to import a `"use server"` module that pulls in `next/cache`. No request,
 * no credentials, no network, no data.
 */
type Call = { name: string; args: Record<string, unknown> };

function actions(options: { admin?: boolean; rpcError?: string } = {}): {
  actions: Record<string, (...args: unknown[]) => Promise<unknown>>;
  calls: Call[];
  refreshed: unknown[];
} {
  const calls: Call[] = [];
  const refreshed: unknown[] = [];
  const isAdmin = options.admin ?? true;

  const client = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return {
        data: null,
        error: options.rpcError ? { message: options.rpcError } : null,
      };
    },
  };

  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const code = ts.transpileModule(
    readFileSync("src/lib/services/programs/admin-team-actions.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;

  runInNewContext(code, {
    exports,
    console,
    require(name: string) {
      if (name === "next/cache")
        return {
          revalidatePath: (...args: unknown[]) => refreshed.push(args),
        };
      if (name === "@/lib/supabase/server")
        return { createClient: async () => client };
      if (name === "./admin-guard")
        return { requireAdmin: async () => (isAdmin ? { id: "admin" } : null) };
      // Nothing else is reached by the three actions under test; the module's
      // other imports are only referenced inside functions this spec never calls.
      return {};
    },
  });

  return { actions: exports, calls, refreshed };
}

const NOT_AUTHORIZED = { ok: false, error: "Not authorized." };

/** A calendar date offset from today, in the column's own `YYYY-MM-DD`. */
function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** A valid `adminSaveSchoolPilot` call, with `over` on top. */
const pilotInput = (over: Record<string, unknown> = {}) => ({
  programId: "program",
  pilotHours: 30,
  endsOn: "2027-05-31",
  freeUntil: "2027-03-31",
  note: "Agreed by phone",
  start: false,
  ...over,
});

// ── The gate: a non-admin never reaches the RPC ─────────────────────────────

test("a non-admin caller is refused and no RPC is invoked", async () => {
  const cases: Array<[string, unknown[]]> = [
    [
      "adminUpdateProgramDetails",
      [{ programId: "program", patch: { city: "Palo Alto" } }],
    ],
    ["adminSaveSchoolPilot", [pilotInput()]],
    ["adminEndPilot", ["program"]],
    ["adminRevokePilotPool", ["program"]],
  ];

  for (const [name, args] of cases) {
    const run = actions({ admin: false });
    expect(typeof run.actions[name], `${name} is exported`).toBe("function");
    expect(await run.actions[name](...args), name).toEqual(NOT_AUTHORIZED);
    expect(run.calls, `${name} reached no RPC`).toEqual([]);
    expect(run.refreshed, `${name} revalidated nothing`).toEqual([]);
  }
});

// ── Details ────────────────────────────────────────────────────────────────

test("details patch is sent as a jsonb patch of whitelisted columns", async () => {
  const run = actions();
  expect(
    await run.actions.adminUpdateProgramDetails({
      programId: "program",
      patch: {
        schoolName: "Stanford",
        team: "womens",
        city: "Palo Alto",
        state: "CA",
        staffPageUrl: "https://example.test/staff",
        primaryDomain: "stanford.edu",
        homeVenue: "Taube",
        defaultSurface: "hard",
        timeZone: "America/Los_Angeles",
        uploadPolicy: "staff",
        eventsPolicy: "owner_coaches",
        rosterPublic: true,
      },
    }),
  ).toEqual({ ok: true });

  expect(run.calls).toEqual([
    {
      name: "admin_update_program_details",
      args: {
        p_program_id: "program",
        p_patch: {
          school_name: "Stanford",
          team: "womens",
          city: "Palo Alto",
          state: "CA",
          staff_page_url: "https://example.test/staff",
          primary_domain: "stanford.edu",
          home_venue: "Taube",
          default_surface: "hard",
          time_zone: "America/Los_Angeles",
          upload_policy: "staff",
          events_policy: "owner_coaches",
          roster_public: true,
        },
      },
    },
  ]);
  expect(run.refreshed).toEqual([["/admin", "layout"]]);
});

test("an absent key is omitted, an explicit null is kept, undefined counts as absent", async () => {
  const run = actions();
  await run.actions.adminUpdateProgramDetails({
    programId: "program",
    patch: { city: null, state: undefined, homeVenue: "" },
  });
  // `city` clears the column, `homeVenue` is the RPC's own `''` → null case,
  // and `state` never left TypeScript.
  expect(run.calls[0].args.p_patch).toEqual({ city: null, home_venue: "" });
});

test("the RPC's own refusal is passed through verbatim", async () => {
  const run = actions({ rpcError: "A collegiate program must have a squad." });
  expect(
    await run.actions.adminUpdateProgramDetails({
      programId: "program",
      patch: { team: null },
    }),
  ).toEqual({ ok: false, error: "A collegiate program must have a squad." });
  expect(run.refreshed).toEqual([]);
});

// ── Saving a school pilot ──────────────────────────────────────────────────

test("a malformed date or a part hour is refused without touching the RPC", async () => {
  for (const over of [
    ...["", "31/12/2026", "2026-13-01", "2027-02-30", "tomorrow"].flatMap(
      (date) => [{ endsOn: date }, { freeUntil: date }],
    ),
    { pilotHours: 30.5 },
    { pilotHours: Number.NaN },
  ]) {
    const run = actions();
    const result = (await run.actions.adminSaveSchoolPilot(
      pilotInput(over),
    )) as { ok: boolean };
    expect(result.ok, JSON.stringify(over)).toBe(false);
    expect(run.calls, JSON.stringify(over)).toEqual([]);
    expect(run.refreshed).toEqual([]);
  }
});

test("a save sends every field to admin_save_school_pilot and revalidates", async () => {
  const run = actions();
  expect(await run.actions.adminSaveSchoolPilot(pilotInput())).toEqual({
    ok: true,
  });
  expect(run.calls).toEqual([
    {
      name: "admin_save_school_pilot",
      args: {
        p_program_id: "program",
        p_monthly_hours: 30,
        p_ends_on: "2027-05-31",
        p_free_until: "2027-03-31",
        p_note: "Agreed by phone",
        p_start: false,
      },
    },
  ]);
  expect(run.refreshed).toEqual([["/admin", "layout"]]);
});

test("empty hours and no free-until date go through as null, and a refusal is verbatim", async () => {
  const run = actions({ rpcError: "This team is not on a pilot." });
  expect(
    await run.actions.adminSaveSchoolPilot(
      pilotInput({ pilotHours: null, freeUntil: null }),
    ),
  ).toEqual({ ok: false, error: "This team is not on a pilot." });
  expect(run.calls[0].args.p_monthly_hours).toBeNull();
  expect(run.calls[0].args.p_free_until).toBeNull();
  expect(run.refreshed).toEqual([]);
});

// ── Ending a pilot ─────────────────────────────────────────────────────────

test("ending a pilot calls admin_end_pilot and revalidates", async () => {
  const run = actions();
  expect(await run.actions.adminEndPilot("program")).toEqual({ ok: true });
  expect(run.calls).toEqual([
    { name: "admin_end_pilot", args: { p_program_id: "program" } },
  ]);
  expect(run.refreshed).toEqual([["/admin", "layout"]]);

  const failed = actions({ rpcError: "not authorized" });
  expect(await failed.actions.adminEndPilot("program")).toEqual({
    ok: false,
    error: "not authorized",
  });
  expect(failed.refreshed).toEqual([]);
});

// ── Pool eligibility ───────────────────────────────────────────────────────

test("revoking the pool only ever sends false: a grant goes through the pilot save", async () => {
  const run = actions();
  expect(await run.actions.adminRevokePilotPool("program")).toEqual({
    ok: true,
  });
  expect(run.calls).toEqual([
    {
      name: "admin_set_pilot_eligible",
      args: { p_program_id: "program", p_eligible: false },
    },
  ]);
  expect(run.refreshed).toEqual([["/admin", "layout"]]);

  const failed = actions({ rpcError: "Program x not found" });
  expect(await failed.actions.adminRevokePilotPool("gone")).toEqual({
    ok: false,
    error: "Program x not found",
  });
  expect(failed.refreshed).toEqual([]);
});
