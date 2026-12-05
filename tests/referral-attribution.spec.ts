import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";

import {
  REFERRAL_COOKIE,
  REFERRAL_MAX_AGE_SECONDS,
  decodeReferral,
  encodeReferral,
  parseReferralCode,
  referralFromSearchParams,
} from "@/lib/billing/referral";
import { claimReferral } from "@/lib/billing/referral-claim";
import { updateSession } from "@/lib/supabase/middleware";

/**
 * Affiliate attribution, T2 of docs/plans/affiliate-program.md:
 *
 *  1. The proxy keeps a well-formed `?ref=` in a 90-day cookie and never
 *     redirects.
 *  2. At account creation the referral is saved through the service-role
 *     client, the code matched case-insensitively against active affiliates.
 *  3. An unknown code, an inactive affiliate and a self-referral write
 *     nothing and raise nothing; an onboarded or already-referred account is
 *     never (re)attributed.
 */

// ---------------------------------------------------------------------------
// 1. The proxy
// ---------------------------------------------------------------------------

test.describe("the proxy keeps ?ref=", () => {
  test.beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://abcdefghijklmnopqrst.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "dummy-anon-key";
  });

  function request(path: string): NextRequest {
    return new NextRequest(`http://localhost:3000${path}`);
  }

  test("a page request with ?ref= gets a 90-day cookie and no redirect", async () => {
    const response = await updateSession(request("/sign-up?ref=CoachKim"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    const cookie = response.cookies.get(REFERRAL_COOKIE);
    expect(cookie?.value).toBe("CoachKim");
    expect(cookie?.maxAge).toBe(REFERRAL_MAX_AGE_SECONDS);
    expect(REFERRAL_MAX_AGE_SECONDS).toBe(90 * 24 * 60 * 60);
    expect(cookie?.path).toBe("/");
    expect(cookie?.httpOnly).toBe(true);
  });

  test("a link that names Player Pro carries it", async () => {
    const response = await updateSession(
      request("/?ref=coach_kim&plan=player-pro"),
    );
    expect(response.cookies.get(REFERRAL_COOKIE)?.value).toBe(
      "coach_kim.player-pro",
    );
  });

  test("no ?ref=, or a malformed one, sets nothing", async () => {
    for (const path of [
      "/sign-up",
      "/sign-up?ref=",
      "/sign-up?ref=a",
      "/sign-up?ref=has%20space",
      "/sign-up?ref=semi;colon",
      `/sign-up?ref=${"x".repeat(41)}`,
    ]) {
      const response = await updateSession(request(path));
      expect(response.cookies.get(REFERRAL_COOKIE), path).toBeUndefined();
      expect(response.headers.get("location"), path).toBeNull();
    }
  });
});

test.describe("the cookie value", () => {
  test("codes match the affiliates.code check", () => {
    expect(parseReferralCode("COACH-10")).toBe("COACH-10");
    expect(parseReferralCode(" kim_2027 ")).toBe("kim_2027");
    expect(parseReferralCode(["first", "second"])).toBe("first");
    expect(parseReferralCode("a")).toBeNull();
    expect(parseReferralCode("50%off")).toBeNull();
    expect(parseReferralCode(42)).toBeNull();
  });

  test("encode and decode round-trip; a plan other than Pro is dropped", () => {
    const pro = referralFromSearchParams(
      new URLSearchParams("ref=KIM&plan=player-pro"),
    )!;
    expect(decodeReferral(encodeReferral(pro))).toEqual(pro);
    expect(
      referralFromSearchParams(new URLSearchParams("ref=KIM&plan=free")),
    ).toEqual({ code: "KIM", plan: null });
    expect(
      referralFromSearchParams(new URLSearchParams("ref=KIM&plan=coach-pro")),
    ).toEqual({ code: "KIM", plan: "player-pro" });
    expect(decodeReferral("KIM.bogus")).toEqual({ code: "KIM", plan: null });
    expect(decodeReferral("")).toBeNull();
    expect(decodeReferral("x.player")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2–3. Saving it
// ---------------------------------------------------------------------------

type Affiliate = {
  id: string;
  code: string;
  type: "coach" | "creator" | "player";
  active: boolean;
  user_id: string | null;
  email: string | null;
};

type UserRow = {
  id: string;
  email: string | null;
  onboarded_at: string | null;
  referred_by_affiliate_id: string | null;
  referred_at: string | null;
};

/**
 * A service-role client over two in-memory tables, enough for the reads and
 * the one guarded update `claimReferral` makes. `ilike` here is exact match
 * ignoring case after unescaping, which is what an escaped pattern means.
 */
function fakeAdmin(users: UserRow[], affiliates: Affiliate[]) {
  const writes: Array<{ id: string; patch: Partial<UserRow> }> = [];
  function query(table: "users" | "affiliates") {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let patch: Partial<UserRow> | null = null;
    const rows = () =>
      (
        (table === "users" ? users : affiliates) as Record<string, unknown>[]
      ).filter((r) => filters.every((f) => f(r)));
    const builder = {
      select: () => builder,
      update: (p: Partial<UserRow>) => {
        patch = p;
        return builder;
      },
      eq: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v);
        return builder;
      },
      is: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v);
        return builder;
      },
      ilike: (col: string, pattern: string) => {
        const wanted = pattern.replace(/\\(.)/g, "$1").toLowerCase();
        filters.push((r) => String(r[col]).toLowerCase() === wanted);
        return builder;
      },
      maybeSingle: async () => {
        const found = rows();
        return { data: found[0] ?? null, error: null };
      },
      then: (
        resolve: (v: { data: unknown; error: null }) => unknown,
        reject: (e: unknown) => unknown,
      ) => {
        const found = rows();
        if (patch) {
          for (const r of found) {
            Object.assign(r, patch);
            writes.push({ id: r.id as string, patch });
          }
        }
        return Promise.resolve({
          data: found.map((r) => ({ id: r.id })),
          error: null,
        }).then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    client: { from: query } as unknown as SupabaseClient,
    writes,
  };
}

const COACH: Affiliate = {
  id: "aff-coach",
  code: "Coach_Kim",
  type: "coach",
  active: true,
  user_id: "coach-user",
  email: "kim@example.com",
};
const RETIRED: Affiliate = {
  id: "aff-retired",
  code: "OLDCODE",
  type: "creator",
  active: false,
  user_id: null,
  email: null,
};

function newUser(over: Partial<UserRow> = {}): UserRow {
  return {
    id: "new-user",
    email: "pat@example.com",
    onboarded_at: null,
    referred_by_affiliate_id: null,
    referred_at: null,
    ...over,
  };
}

test.describe("saving the referral at account creation", () => {
  test("a known code, any case, is saved through the service role", async () => {
    const user = newUser();
    const { client, writes } = fakeAdmin([user], [COACH, RETIRED]);
    const type = await claimReferral(
      client,
      { id: user.id, email: user.email },
      { code: "coach_KIM", plan: null },
    );
    expect(type).toBe("coach");
    expect(writes).toHaveLength(1);
    expect(user.referred_by_affiliate_id).toBe("aff-coach");
    expect(typeof user.referred_at).toBe("string");
  });

  test("`_` in a code is a literal, not a wildcard", async () => {
    const user = newUser();
    const { client, writes } = fakeAdmin([user], [COACH]);
    expect(
      await claimReferral(client, user, { code: "CoachXKim", plan: null }),
    ).toBeNull();
    expect(writes).toHaveLength(0);
  });

  for (const [name, code, setup] of [
    ["an unknown code", "NOPE", () => ({ user: newUser() })],
    ["an inactive affiliate", "oldcode", () => ({ user: newUser() })],
    [
      "the affiliate's own account",
      "coach_kim",
      () => ({ user: newUser({ id: "coach-user" }) }),
    ],
    [
      "the affiliate's email",
      "coach_kim",
      () => ({ user: newUser({ email: "KIM@example.com " }) }),
    ],
    [
      "an account that has finished onboarding",
      "coach_kim",
      () => ({ user: newUser({ onboarded_at: "2026-11-01T00:00:00Z" }) }),
    ],
  ] as const) {
    test(`${name} writes nothing and raises nothing`, async () => {
      const { user } = setup();
      const { client, writes } = fakeAdmin([user], [COACH, RETIRED]);
      const errors: unknown[] = [];
      const original = console.error;
      console.error = (...args: unknown[]) => errors.push(args);
      try {
        expect(await claimReferral(client, user, { code, plan: null })).toBe(
          null,
        );
      } finally {
        console.error = original;
      }
      expect(writes).toHaveLength(0);
      expect(user.referred_by_affiliate_id).toBeNull();
      expect(errors).toHaveLength(0);
    });
  }

  test("an account already referred keeps its referral and reports its type", async () => {
    const user = newUser({ referred_by_affiliate_id: "aff-coach" });
    const other: Affiliate = {
      ...COACH,
      id: "aff-2",
      code: "OTHER",
      user_id: null,
      email: null,
      type: "creator",
    };
    const { client, writes } = fakeAdmin([user], [COACH, other]);
    expect(
      await claimReferral(client, user, { code: "OTHER", plan: null }),
    ).toBe("coach");
    expect(writes).toHaveLength(0);
    expect(user.referred_by_affiliate_id).toBe("aff-coach");
  });

  test("a saved referral whose code has since ended reports none", async () => {
    const user = newUser({ referred_by_affiliate_id: "aff-retired" });
    const { client, writes } = fakeAdmin([user], [COACH, RETIRED]);
    expect(
      await claimReferral(client, user, { code: "coach_kim", plan: null }),
    ).toBeNull();
    expect(writes).toHaveLength(0);
    expect(user.referred_by_affiliate_id).toBe("aff-retired");
  });

  test("no cookie and no saved referral is no referral", async () => {
    const user = newUser();
    const { client, writes } = fakeAdmin([user], [COACH]);
    expect(await claimReferral(client, user, null)).toBeNull();
    expect(writes).toHaveLength(0);
  });

  test("a failing database is logged, never thrown", async () => {
    const client = {
      from: () => {
        throw new Error("boom");
      },
    } as unknown as SupabaseClient;
    const original = console.error;
    console.error = () => {};
    try {
      expect(
        await claimReferral(client, newUser(), { code: "X1", plan: null }),
      ).toBeNull();
    } finally {
      console.error = original;
    }
  });
});
