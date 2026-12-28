import { expect, test } from "@playwright/test";

import {
  requireMatchChecker,
  type MatchCheckerDependencies,
} from "@/lib/services/labels/clean-guard";
import type { AdminCheck } from "@/lib/services/programs/admin-guard";

/** Who may check a match: an admin, or the owner of a personal one. */

const MATCH = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const PERSONAL = { created_by: OWNER, program_id: null, scouting: false };

function guard(check: AdminCheck, match: object | null = PERSONAL) {
  const reads: string[] = [];
  const query = {
    select: () => query,
    eq: (_column: string, id: string) => {
      reads.push(id);
      return query;
    },
    maybeSingle: async () => ({ data: match, error: null }),
  };
  const deps = {
    checkAdmin: async () => check,
    createAdminClient: () => ({ from: () => query }),
  } as unknown as MatchCheckerDependencies;
  return { reads, ask: (id = MATCH) => requireMatchChecker(id, deps) };
}

const signedIn = (id: string): AdminCheck => ({ ok: false, status: 403, id });

test("an admin may check any match, without a read of it", async () => {
  const g = guard({ ok: true, id: OTHER });
  expect(await g.ask()).toEqual({ id: OTHER, admin: true });
  expect(g.reads).toEqual([]);
});

test("the owner of a personal match may check it, and nobody else", async () => {
  expect(await guard(signedIn(OWNER)).ask()).toEqual({
    id: OWNER,
    admin: false,
  });
  expect(await guard(signedIn(OTHER)).ask()).toBeNull();
});

test("a team match and scouting film are not their uploader's to check", async () => {
  const team = { ...PERSONAL, program_id: OTHER };
  expect(await guard(signedIn(OWNER), team).ask()).toBeNull();
  const film = { ...PERSONAL, scouting: true };
  expect(await guard(signedIn(OWNER), film).ask()).toBeNull();
});

test("signed out, unnamed, or not a match: refused before any read", async () => {
  for (const [check, id] of [
    [{ ok: false, status: 401 }, MATCH],
    [{ ok: false, status: 403 }, MATCH],
    [signedIn(OWNER), "nope"],
  ] as [AdminCheck, string][]) {
    const g = guard(check);
    expect(await g.ask(id)).toBeNull();
    expect(g.reads).toEqual([]);
  }
});
