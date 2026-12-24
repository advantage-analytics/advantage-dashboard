import { expect, test } from "@playwright/test";

import {
  CHECK_BEAT_CONFLICT,
  recordMatchCheckBeat,
  type CheckBeatDependencies,
} from "@/lib/services/labels/check-beats-session";

/** Minutes spent in Check match: who may add one, and what is written. */

const MATCH = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

function deps(over: Partial<CheckBeatDependencies> = {}, message?: string) {
  const writes: unknown[] = [];
  const db = {
    from: (table: string) => ({
      upsert: async (row: unknown, options: unknown) => {
        writes.push({ table, row, options });
        return { error: message ? { message } : null };
      },
    }),
  };
  return {
    writes,
    deps: {
      requireMatchChecker: async () => ({ id: USER, admin: false }),
      createAdminClient: () => db,
      now: () => Date.parse("2026-12-24T03:15:42.318Z"),
      ...over,
    } as unknown as CheckBeatDependencies,
  };
}

test("a checker's minute is kept once, on the server's clock", async () => {
  const d = deps();
  expect(await recordMatchCheckBeat(MATCH, d.deps)).toEqual({ ok: true });
  expect(d.writes).toEqual([
    {
      table: "match_check_beats",
      row: {
        match_id: MATCH,
        user_id: USER,
        minute: "2026-12-24T03:15:00.000Z",
      },
      options: { onConflict: CHECK_BEAT_CONFLICT, ignoreDuplicates: true },
    },
  ]);
});

test("nobody else's is, nor one for something that is not a match", async () => {
  const d = deps({ requireMatchChecker: async () => null });
  expect(await recordMatchCheckBeat(MATCH, d.deps)).toHaveProperty("error");
  expect(await recordMatchCheckBeat("nope", deps().deps)).toHaveProperty(
    "error",
  );
  expect(d.writes).toEqual([]);
});

test("a write that fails is answered, never thrown", async () => {
  expect(
    await recordMatchCheckBeat(MATCH, deps({}, "no such table").deps),
  ).toHaveProperty("error");
});
