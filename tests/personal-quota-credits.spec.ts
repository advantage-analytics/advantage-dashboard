import { expect, test } from "@playwright/test";

import { freeHoursReturnOn } from "@/lib/services/splitstep/config";
import {
  buildPeek,
  defaultCreditKind,
  hasPaidMatch,
  monthlyCapSecondsFor,
  peekQuota,
  readCreditBalance,
  peekRefusalMessage,
  personalRefusalMessage,
  quotaTierFor,
  splitSpend,
} from "@/lib/services/splitstep/quota";
import { smallestPackCovering } from "@/lib/services/credits/packs";
import { isUnlimitedCap, UNLIMITED_CAP_SECONDS } from "@/lib/data/usage-format";

/**
 * A player's hours without a database: free hours first, then credits, and
 * what the refusal says. There is no shared house band any more (Cj,
 * 2026-10-16). The atomic half is `reserve_personal_quota`
 * (20261016123934_video_credits_ledger.sql).
 */

const HOUR = 3600;
const PERSONAL = { kind: "personal" } as const;
const TEAM = { kind: "team" } as const;

/** The beta's figures, which ended when plans began on January 1, 2027. */
const betaCapFor = (workspace: Parameters<typeof monthlyCapSecondsFor>[0]) =>
  monthlyCapSecondsFor(workspace, new Date("2026-12-15T12:00:00Z"));

test("a pilot's personal workspace gets 10 hours; nothing else changes", () => {
  expect(
    betaCapFor({
      kind: "personal",
      orgType: null,
      individualPilot: true,
    }),
  ).toBe(10 * HOUR);
  expect(
    betaCapFor({
      kind: "personal",
      orgType: null,
      individualPilot: false,
    }),
  ).toBe(2 * HOUR);
  expect(betaCapFor({ kind: "personal", orgType: null })).toBe(2 * HOUR);
  // A team never takes the pilot figure, even if the flag were set on it.
  expect(
    betaCapFor({
      kind: "team",
      orgType: "club",
      individualPilot: true,
    }),
  ).toBe(2 * HOUR);
  expect(betaCapFor({ kind: "team", orgType: "college" })).toBe(75 * HOUR);
});

test("an admin's personal workspace is uncapped; a team they upload into is not", () => {
  const cap = betaCapFor({
    kind: "personal",
    orgType: null,
    individualPilot: true,
    unlimitedVideo: true,
  });
  expect(cap).toBe(UNLIMITED_CAP_SECONDS);
  expect(isUnlimitedCap(cap)).toBe(true);
  // Fits the reserve RPCs' `p_cap_seconds integer`.
  expect(cap).toBeLessThanOrEqual(2 ** 31 - 1);
  // Every upload fits the free hours, so no credit is ever spent.
  expect(splitSpend(buildPeek(500 * HOUR, cap, 4 * HOUR), 3 * HOUR)).toEqual({
    freeSeconds: 3 * HOUR,
    creditSeconds: 0,
    shortBySeconds: 0,
    fits: true,
  });
  expect(
    betaCapFor({
      kind: "team",
      orgType: "college",
      unlimitedVideo: true,
    }),
  ).toBe(75 * HOUR);
  expect(isUnlimitedCap(75 * HOUR)).toBe(false);
});

test("personal workspaces and custom orgs take the individual figure; colleges do not", () => {
  expect(quotaTierFor({ kind: "personal", orgType: null })).toBe("individual");
  expect(quotaTierFor({ kind: "team", orgType: "club" })).toBe("individual");
  expect(quotaTierFor({ kind: "team", orgType: "college" })).toBe("program");
});

test("an admin-granted pilot_eligible custom org takes the program figure; nothing else reads the flag", () => {
  // The grant: a club on the program figure, exactly as a college is.
  expect(
    quotaTierFor({ kind: "team", orgType: "club", pilotEligible: true }),
  ).toBe("program");
  expect(
    betaCapFor({
      kind: "team",
      orgType: "high_school",
      pilotEligible: true,
    }),
  ).toBe(75 * HOUR);
  // Explicitly false, or a constructor that never read the column: the
  // reduced figure — fail closed.
  expect(
    quotaTierFor({ kind: "team", orgType: "club", pilotEligible: false }),
  ).toBe("individual");
  expect(quotaTierFor({ kind: "team", orgType: "academy" })).toBe("individual");
  // The flag is a team fact; a personal workspace carrying it is ignored.
  expect(
    quotaTierFor({ kind: "personal", orgType: null, pilotEligible: true }),
  ).toBe("individual");
  expect(
    betaCapFor({
      kind: "personal",
      orgType: null,
      pilotEligible: true,
    }),
  ).toBe(2 * HOUR);
  // A college never needs it and is unchanged with or without it.
  expect(
    quotaTierFor({ kind: "team", orgType: "college", pilotEligible: false }),
  ).toBe("program");
});

test("free hours come first, then credits, and both count toward what fits", () => {
  const peek = buildPeek(HOUR + 36 * 60, 2 * HOUR, 3 * HOUR);
  expect(peek.freeRemainingSeconds).toBe(24 * 60);
  expect(peek.creditSeconds).toBe(3 * HOUR);
  expect(peek.remainingSeconds).toBe(3 * HOUR + 24 * 60);
  expect(peekRefusalMessage(peek, HOUR + 12 * 60, PERSONAL)).toBeNull();

  const split = splitSpend(peek, HOUR + 12 * 60);
  expect(split).toEqual({
    freeSeconds: 24 * 60,
    creditSeconds: 48 * 60,
    shortBySeconds: 0,
    fits: true,
  });
});

test("a video longer than free hours plus credits is short by the difference", () => {
  const peek = buildPeek(HOUR + 36 * 60, 2 * HOUR, 0);
  const split = splitSpend(peek, HOUR + 12 * 60);
  expect(split.fits).toBe(false);
  expect(split.shortBySeconds).toBe(48 * 60);
  // The paywall pre-selects the smallest pack that covers it.
  expect(smallestPackCovering(split.shortBySeconds).id).toBe("1h");
  expect(smallestPackCovering(90 * 60).id).toBe("5h");
  expect(smallestPackCovering(9 * HOUR).id).toBe("5h");
});

test("a personal refusal names the next step, never an allowance", () => {
  const october = new Date("2026-10-16T12:00:00Z");
  const message = personalRefusalMessage({
    neededSeconds: HOUR + 12 * 60,
    remainingSeconds: 24 * 60,
    now: october,
  });
  expect(message).toBe(
    "This video needs 1h 12m. You have 24m left. Add hours on Settings › " +
      "Plan to send it now, shorten the trim, or wait for your free hours on Nov 1.",
  );
  expect(message).not.toContain("allowance");
  expect(
    personalRefusalMessage({
      neededSeconds: 60,
      remainingSeconds: 0,
      now: october,
    }),
  ).toMatch(/^You're out of video hours\./);
});

test("in December free hours end rather than reset, so nobody is told to wait", () => {
  const december = new Date("2026-12-10T12:00:00Z");
  expect(freeHoursReturnOn(december)).toBeNull();
  expect(freeHoursReturnOn(new Date("2026-11-30T23:00:00Z"))).toBe("Dec 1");
  expect(
    personalRefusalMessage({
      neededSeconds: HOUR,
      remainingSeconds: 0,
      now: december,
    }),
  ).toBe(
    "You're out of video hours. Add hours on Settings › Plan to send it now, or shorten the trim.",
  );
});

test("a team refusal keeps its allowance wording and never offers credits", () => {
  const peek = buildPeek(74 * HOUR, 75 * HOUR, 0);
  const message = peekRefusalMessage(peek, 2 * HOUR, TEAM);
  expect(message).toContain("monthly allowance");
  expect(message).not.toContain("Plan");
});

test("no refusal mentions splitstep or a shared booking", () => {
  const messages = [
    peekRefusalMessage(buildPeek(2 * HOUR, 2 * HOUR, 0), 600, PERSONAL),
    peekRefusalMessage(buildPeek(75 * HOUR, 75 * HOUR, 0), 600, TEAM),
  ];
  for (const message of messages) {
    expect(message?.toLowerCase()).not.toContain("splitstep");
    expect(message?.toLowerCase()).not.toContain("fully booked");
  }
});

test.describe("January 2027: two kinds of hours and the free match", () => {
  test("an upload spends the plan's kind unless something chooses otherwise", () => {
    expect(defaultCreditKind("player-pro")).toBe("verified");
    expect(defaultCreditKind("player")).toBe("ai");
    expect(defaultCreditKind("free")).toBe("ai");
    expect(defaultCreditKind(null)).toBe("ai");
  });

  test("the free match covers a video up to 2 hours on its own, never added to credits", () => {
    const peek = { ...buildPeek(0, 0, HOUR), freeMatchSeconds: 2 * HOUR };
    expect(peekRefusalMessage(peek, 2 * HOUR, PERSONAL)).toBeNull();
    expect(peekRefusalMessage(peek, 90 * 60, PERSONAL)).toBeNull();
    // 2h30m: the free match is too short and an hour of credits too few.
    expect(peekRefusalMessage(peek, 2.5 * HOUR, PERSONAL)).not.toBeNull();
    // Used: nothing but credits.
    const used = buildPeek(0, 0, HOUR);
    expect(peekRefusalMessage(used, 90 * 60, PERSONAL)).not.toBeNull();
  });

  test("the credit balance can read one kind", async () => {
    const filters: [string, unknown][] = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      gt: () => query,
      order: async () => ({ data: [], error: null }),
    };
    const supabase = { from: () => query } as never;
    await readCreditBalance(supabase, "u1", new Date(), "verified");
    expect(filters).toContainEqual(["kind", "verified"]);
    filters.length = 0;
    await readCreditBalance(supabase, "u1", new Date());
    expect(filters.some(([column]) => column === "kind")).toBe(false);
  });
});

test.describe("a paid match: one upload, then ordinary verified hours", () => {
  const client = (
    credits: { id: string }[],
    spent: { credit_id: string }[],
  ) => {
    const query = (rows: unknown[]) => {
      const q = {
        select: () => q,
        eq: () => q,
        gt: () => q,
        in: () => q,
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: rows, error: null }),
      };
      return q;
    };
    return {
      from: (table: string) =>
        query(table === "video_credit_spends" ? spent : credits),
    } as never;
  };

  test("an unused paid match makes the next upload verified", async () => {
    expect(await hasPaidMatch(client([{ id: "m1" }], []), "u1")).toBe(true);
  });

  test("once an upload uses it, it no longer does", async () => {
    expect(
      await hasPaidMatch(client([{ id: "m1" }], [{ credit_id: "m1" }]), "u1"),
    ).toBe(false);
  });

  test("no paid match, no change", async () => {
    expect(await hasPaidMatch(client([], []), "u1")).toBe(false);
  });
});

test.describe("the upload's pre-check reads the hours that upload spends", () => {
  const NOW = new Date("2027-02-10T12:00:00Z");
  /** A database with usage rows, credits by kind, and free matches used. */
  const client = (input: {
    usedSeconds?: number;
    credits?: Partial<Record<"ai" | "verified", number>>;
    freeMatchesUsed?: number;
  }) => {
    const kindsRead: unknown[] = [];
    const from = (table: string) => {
      const filters: [string, unknown][] = [];
      let head = false;
      const rows = () => {
        if (table === "processing_usage") {
          if (head) return { count: input.freeMatchesUsed ?? 0, error: null };
          return {
            data: [
              {
                reserved_seconds: input.usedSeconds ?? 0,
                actual_seconds: null,
              },
            ],
            error: null,
          };
        }
        if (table === "video_credits") {
          // The paid-match read selects ids only: none here.
          if (filters.some(([column]) => column === "pack")) {
            return { data: [], error: null };
          }
          const kind = filters.find(([column]) => column === "kind")?.[1];
          kindsRead.push(kind);
          const seconds = input.credits?.[kind as "ai" | "verified"] ?? 0;
          return {
            data:
              seconds > 0
                ? [
                    {
                      remaining_seconds: seconds,
                      expires_at: "2028-01-01T00:00:00Z",
                      source: "pack",
                    },
                  ]
                : [],
            error: null,
          };
        }
        return { data: [], error: null };
      };
      const q = {
        select: (_columns: string, options?: { head?: boolean }) => {
          head = options?.head === true;
          return q;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return q;
        },
        gt: () => q,
        gte: () => q,
        lt: () => q,
        in: () => q,
        order: () => q,
        then: (resolve: (v: unknown) => void) => resolve(rows()),
      };
      return q;
    };
    return { supabase: { from } as never, kindsRead };
  };
  const workspace = (plan: string) =>
    ({
      id: "u1",
      kind: "personal",
      orgType: null,
      timeZone: "UTC",
      plan,
      planPeriodStart: "2027-02-01T00:00:00Z",
      planStatus: "active",
    }) as never;

  test("Player Verified sending unverified: AI credits count, the plan's verified hours do not", async () => {
    const { supabase, kindsRead } = client({ credits: { ai: 3 * HOUR } });
    const peek = await peekQuota(supabase, workspace("player-pro"), NOW, false);
    expect(kindsRead).toEqual(["ai"]);
    expect(peek.remainingSeconds).toBe(3 * HOUR);
    expect(peekRefusalMessage(peek, 2 * HOUR, PERSONAL)).toBeNull();
    expect(peekRefusalMessage(peek, 4 * HOUR, PERSONAL)).not.toBeNull();
  });

  test("Player with Verify on: verified credits count, the plan's AI hours do not", async () => {
    const { supabase, kindsRead } = client({ credits: { verified: 2 * HOUR } });
    const peek = await peekQuota(supabase, workspace("player"), NOW, true);
    // Verified hours, and a paid check (a Player's other way to send one).
    expect(kindsRead).toEqual(["verified", "check"]);
    expect(peek.remainingSeconds).toBe(2 * HOUR);
  });

  test("Player with Verify on and a paid check: the video may be as long as the check and the plan hours left", async () => {
    // 10 plan hours, 4 used: 6 left. A check for a 3 hour video.
    const { supabase } = client({
      usedSeconds: 4 * HOUR,
      credits: { check: 3 * HOUR } as never,
    });
    const peek = await peekQuota(supabase, workspace("player"), NOW, true);
    expect(peek.remainingSeconds).toBe(3 * HOUR);
    // Never added to verified hours: one way or the other.
    const both = client({
      usedSeconds: 4 * HOUR,
      credits: { check: 3 * HOUR, verified: 5 * HOUR } as never,
    });
    expect(
      (await peekQuota(both.supabase, workspace("player"), NOW, true))
        .remainingSeconds,
    ).toBe(5 * HOUR);
  });

  test("no answer, or the plan's own kind: the plan's hours as before", async () => {
    for (const verify of [undefined, null, true] as const) {
      const { supabase } = client({ usedSeconds: 4 * HOUR });
      const peek = await peekQuota(
        supabase,
        workspace("player-pro"),
        NOW,
        verify,
      );
      expect(peek.remainingSeconds).toBe(6 * HOUR);
    }
  });

  test("the free match is AI only: Verify on does not offer it", async () => {
    const off = await peekQuota(client({}).supabase, workspace("free"), NOW);
    expect(off.freeMatchSeconds).toBe(2 * HOUR);
    const on = await peekQuota(
      client({}).supabase,
      workspace("free"),
      NOW,
      true,
    );
    expect(on.freeMatchSeconds).toBeUndefined();
    const used = await peekQuota(
      client({ freeMatchesUsed: 1 }).supabase,
      workspace("free"),
      NOW,
    );
    expect(used.freeMatchSeconds).toBeUndefined();
  });
});
