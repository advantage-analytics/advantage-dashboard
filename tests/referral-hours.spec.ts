import { execSync } from "node:child_process";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { purchaseNote } from "@/lib/billing/checkout-view";
import { planStandingFor, usageCardView } from "@/lib/billing/plan-copy";
import {
  firstAndInitial,
  readCheckoutInviter,
  readReferralHours,
  referralSource,
} from "@/lib/services/affiliates/referral-hours";

/**
 * T14 of docs/plans/affiliate-program.md (board 4): where a bonus hour from
 * a player invite shows. The friend's checkout success line, the Usage line
 * for both sides, and the reads behind them, over fixture tables. The
 * inviter's Activity row is in tests/activity-tray-rows.spec.ts.
 */

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    const rows = () =>
      (tables[table] ?? [])
        .filter((row) => filters.every((f) => f(row)))
        .map((row) => ({ ...row }));
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      like: (column: string, pattern: string) => {
        const prefix = pattern.replace(/%.*$/, "");
        filters.push((row) => String(row[column] ?? "").startsWith(prefix));
        return chain;
      },
      returns: () => chain,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: <A>(done: (v: { data: Row[]; error: null }) => A) =>
        Promise.resolve({ data: rows(), error: null }).then(done),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date("2026-12-09T12:00:00Z");
const H = 3600;
const JORDAN = "u-jordan";
const MAYA = "u-maya";

const grant = (user: string, key: string, at: string, left = H) => ({
  user_id: user,
  referral_grant_key: key,
  created_at: at,
  expires_at: "2027-12-09T10:00:00Z",
  remaining_seconds: left,
});

const db = (over: Partial<Record<string, Row[]>> = {}) =>
  fakeDb({
    users: [
      { id: JORDAN, first_name: "Jordan", last_name: "Lee" },
      {
        id: MAYA,
        first_name: "Maya",
        last_name: "Kim",
        referred_by_affiliate_id: "aff-jordan",
      },
    ],
    affiliates: [
      { id: "aff-jordan", type: "player", user_id: JORDAN, active: true },
      { id: "aff-coach", type: "coach", user_id: "u-coach", active: true },
    ],
    affiliate_referrals: [
      { affiliate_id: "aff-jordan", user_id: MAYA, display_name: "Maya K." },
    ],
    video_credits: [
      grant(JORDAN, `ref:${MAYA}:inviter`, "2026-12-09T10:00:00Z"),
      grant(MAYA, `ref:${MAYA}:invitee`, "2026-12-09T10:00:00Z"),
      { user_id: JORDAN, referral_grant_key: null, created_at: "2026-11-01" },
    ],
    ...over,
  });

test.describe("the reads", () => {
  test("names are first name and last initial", () => {
    expect(firstAndInitial("Jordan", "Lee")).toBe("Jordan L.");
    expect(firstAndInitial("Jordan", null)).toBe("Jordan");
    expect(firstAndInitial(null, null)).toBe("Player");
  });

  test("the inviter's hour names the friend; the friend's names the inviter", async () => {
    const client = db();
    const inviter = await readReferralHours({ client, userId: JORDAN });
    expect(inviter).toEqual([
      expect.objectContaining({
        side: "inviter",
        friendId: MAYA,
        name: "Maya K.",
      }),
    ]);
    const friend = await readReferralHours({
      client,
      admin: client,
      userId: MAYA,
    });
    expect(friend).toEqual([
      expect.objectContaining({ side: "invitee", name: "Jordan L." }),
    ]);
  });

  test("the checkout line's name: a player's invite only, and only around the first payment", async () => {
    expect(await readCheckoutInviter(db(), MAYA, NOW)).toBe("Jordan L.");
    // Before the webhook's grant lands, still named.
    expect(
      await readCheckoutInviter(db({ video_credits: [] }), MAYA, NOW),
    ).toBe("Jordan L.");
    // The hour came long ago: a later plan change earns nothing more.
    expect(
      await readCheckoutInviter(
        db({
          video_credits: [
            grant(MAYA, `ref:${MAYA}:invitee`, "2026-10-01T10:00:00Z"),
          ],
        }),
        MAYA,
        NOW,
      ),
    ).toBeNull();
    // A coach's code gives no hour.
    expect(
      await readCheckoutInviter(
        db({
          users: [
            { id: MAYA, referred_by_affiliate_id: "aff-coach" },
            { id: "u-coach", first_name: "Rivera", last_name: "C" },
          ],
        }),
        MAYA,
        NOW,
      ),
    ).toBeNull();
    // An invite an admin has since ended grants no hour, so none is promised.
    expect(
      await readCheckoutInviter(
        db({
          affiliates: [
            {
              id: "aff-jordan",
              type: "player",
              user_id: JORDAN,
              active: false,
            },
          ],
        }),
        MAYA,
        NOW,
      ),
    ).toBeNull();
    // No invite at all.
    expect(await readCheckoutInviter(db(), JORDAN, NOW)).toBeNull();
  });
});

test.describe("checkout success (the friend)", () => {
  test("referred by a player's invite: the line thanks the friend who invited", () => {
    expect(
      purchaseNote(
        { kind: "plan", plan: "player", period: "monthly" },
        "Jordan L.",
      ),
    ).toEqual({
      lead: "You're on Player.",
      rest: "Thanks for joining with Jordan L.'s invite. Your 10 hours are ready, and a receipt is on its way to your email.",
    });
  });

  test("otherwise the line is today's", () => {
    const plain = purchaseNote({
      kind: "plan",
      plan: "player",
      period: "monthly",
    });
    expect(plain.rest).not.toContain("invite");
    expect(
      purchaseNote({ kind: "plan", plan: "player", period: "monthly" }, null),
    ).toEqual(plain);
    // An upgrade isn't a first payment: no hour.
    expect(
      purchaseNote(
        { kind: "upgrade", plan: "player-pro", period: "monthly" },
        "Jordan L.",
      ).rest,
    ).not.toContain("invite");
  });
});

test.describe("Settings › Usage", () => {
  const card = (referral?: string | null) =>
    usageCardView({
      standing: planStandingFor(
        {
          kind: "personal",
          orgType: null,
          plan: "player",
          planPeriodStart: "2026-12-01T00:00:00Z",
        },
        NOW,
      ),
      usedSeconds: 1 * H,
      capSeconds: 5 * H,
      creditSeconds: 1 * H,
      nextCreditExpiresAt: "2027-12-09T00:00:00Z",
      matches: [],
      referral,
    });

  test("a referral hour is named in the line under the meter", () => {
    expect(card("from inviting Maya K.").line).toBe(
      "Player: 4h of 5h this month · Extra: 1h, from inviting Maya K. · Expires Dec 9, 2027",
    );
    expect(card("from Jordan L.'s invite").line).toContain(
      "Extra: 1h, from Jordan L.'s invite ·",
    );
  });

  test("nothing extra without one", () => {
    expect(card(null).line).toBe(
      "Player: 4h of 5h this month · Extra: 1h · Expires Dec 9, 2027",
    );
    expect(card().line).toBe(card(null).line);
  });

  test("the words, from the hours still left", async () => {
    const hours = await readReferralHours({
      client: db(),
      userId: JORDAN,
    });
    expect(referralSource(hours, NOW)).toBe("from inviting Maya K.");
    expect(
      referralSource(
        [{ ...hours[0], side: "invitee", name: "Jordan L." }],
        NOW,
      ),
    ).toBe("from Jordan L.'s invite");
    expect(referralSource([hours[0], { ...hours[0] }], NOW)).toBe(
      "from 2 invites",
    );
    // Spent, or past its date: says nothing.
    expect(
      referralSource([{ ...hours[0], remainingSeconds: 0 }], NOW),
    ).toBeNull();
    expect(
      referralSource([hours[0]], new Date("2028-01-01T00:00:00Z")),
    ).toBeNull();
    expect(referralSource([], NOW)).toBeNull();
  });
});

test("no toast for the grant", () => {
  const files = [
    "src/lib/services/affiliates/referral-hours.ts",
    "src/lib/services/affiliates/invite-hours.ts",
    "src/components/dashboard/activity/activity-tray.tsx",
    "src/app/dashboard/settings/usage/page.tsx",
    "src/components/dashboard/settings/plan-settings.tsx",
  ];
  // A toast library or call, not the word in a comment.
  const hits = execSync(
    `git grep -n -E "from \"sonner\"|toast\\(|useToast" -- ${files.join(" ")} || true`,
    { encoding: "utf8" },
  );
  expect(hits.trim()).toBe("");
});

test("a paid verified match is announced as the match, not as hours", () => {
  expect(
    purchaseNote({
      kind: "hours",
      hours: 2.5,
      seconds: 9000,
      expiresAt: "2027-12-17T00:00:00Z",
      verifiedMatch: true,
    }),
  ).toEqual({
    lead: "Verified match paid.",
    rest: "A person checks every point once it's analyzed. A receipt is on its way to your email.",
  });
});
