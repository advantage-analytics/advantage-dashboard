import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import {
  firstMonthDiscount,
  startCheckout,
} from "@/lib/services/billing/checkout";
import { applyCheckoutCode } from "@/lib/services/billing/checkout-code";
import { CODE_ATTEMPTS_PER_HOUR } from "@/lib/services/affiliates/code-attempts";

import {
  TEST_COUPON,
  fakeAdmin,
  fakeStripe,
  fakeUser,
  withEnv,
} from "./fixtures/fake-billing";

/**
 * T3 of docs/plans/affiliate-program.md: a code typed at checkout, and the one
 * decision about the first-month 30%.
 *
 *  - `/api/billing/checkout/code` answers 429 past `CODE_ATTEMPTS_PER_HOUR`,
 *    and accepts a code only for an account with no code that never paid,
 *    saving it write-once like a `?ref=` link.
 *  - `firstMonthDiscount()` is (beta OR coach/creator code) AND monthly AND
 *    first-time. Yearly never; beta plus a code is exactly one coupon.
 *  - The flag in the checkout answer and the session's `discounts` come from
 *    the same call and agree in every case.
 */

const realError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = realError;
});

const COACH = {
  id: "aff-coach",
  code: "COACHKIM",
  type: "coach",
  active: true,
  user_id: "coach",
  email: "kim@example.com",
};
const CREATOR = {
  id: "aff-creator",
  code: "MAYA",
  type: "creator",
  active: true,
  user_id: null,
  email: null,
};
const PLAYER = {
  id: "aff-player",
  code: "SAMINVITE",
  type: "player",
  active: true,
  user_id: "sam",
  email: null,
};
const RETIRED = {
  id: "aff-old",
  code: "OLDCOACH",
  type: "coach",
  active: false,
  user_id: null,
  email: null,
};
const AFFILIATES = [COACH, CREATOR, PLAYER, RETIRED];

const BUYER = {
  id: "u1",
  email: "pat@example.com",
  createdAt: "2027-02-01T00:00:00Z",
};
const BETA_BUYER = { ...BUYER, createdAt: "2026-06-01T12:00:00Z" };
const JANUARY = new Date("2027-02-15T12:00:00Z");

const always = async () => true;

async function typeCode(
  code: unknown,
  over: {
    user?: ReturnType<typeof fakeUser>;
    limiter?: (id: string) => Promise<boolean>;
    credits?: Record<string, unknown>[];
  } = {},
) {
  const db = fakeAdmin({
    users: [
      over.user ??
        fakeUser({
          id: "u1",
          onboarded_at: "2026-12-01T00:00:00Z",
          referred_by_affiliate_id: null,
          email: BUYER.email,
        }),
    ],
    affiliates: AFFILIATES.map((a) => ({ ...a })),
    credits: over.credits,
  });
  const result = await applyCheckoutCode({
    admin: db.admin,
    user: BUYER,
    body: { code },
    limiter: over.limiter ?? always,
  });
  return { result, db };
}

test.describe("the code route", () => {
  test("signed out is a 401", async () => {
    const db = fakeAdmin({ users: [] });
    const result = await applyCheckoutCode({
      admin: db.admin,
      user: null,
      body: { code: "MAYA" },
      limiter: always,
    });
    expect(result.ok || result.error.status).toBe(401);
  });

  test(`a caller past ${CODE_ATTEMPTS_PER_HOUR} tries this hour gets 429`, async () => {
    expect(CODE_ATTEMPTS_PER_HOUR).toBe(10);
    let tries = 0;
    const limiter = async () => ++tries <= CODE_ATTEMPTS_PER_HOUR;
    for (let i = 0; i < CODE_ATTEMPTS_PER_HOUR; i++) {
      const { result } = await typeCode("NOPE", { limiter });
      expect(result.ok || result.error.code).toBe("invalid_code");
    }
    const { result, db } = await typeCode("MAYA", { limiter });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(429);
      expect(result.error.code).toBe("rate_limited");
    }
    expect(db.user("u1")?.referred_by_affiliate_id).toBeNull();
  });

  test("a coach or creator code, any case, is saved and grants the first month", async () => {
    for (const [code, type] of [
      ["coachkim", "coach"],
      ["Maya", "creator"],
    ] as const) {
      const { result, db } = await typeCode(code);
      expect(result).toEqual({
        ok: true,
        value: { affiliateType: type, firstMonthGranted: true },
      });
      expect(db.user("u1")?.referred_by_affiliate_id).toBe(
        type === "coach" ? COACH.id : CREATOR.id,
      );
    }
  });

  test("a player's invite code is saved but never changes the price", async () => {
    const { result } = await typeCode("SAMINVITE");
    expect(result).toEqual({
      ok: true,
      value: { affiliateType: "player", firstMonthGranted: false },
    });
  });

  test("refusals: malformed, unknown, inactive, own code", async () => {
    const cases: Array<
      [unknown, number, string, Parameters<typeof typeCode>[1]?]
    > = [
      ["x", 400, "bad_code"],
      [42, 400, "bad_code"],
      ["NOPE", 404, "no_match"],
      ["OLDCOACH", 404, "no_match"],
      [
        "COACHKIM",
        404,
        "no_match",
        {
          user: fakeUser({
            id: "u1",
            email: "KIM@example.com",
            referred_by_affiliate_id: null,
            onboarded_at: "x",
          }),
        },
      ],
    ];
    for (const [code, status, detail, over] of cases) {
      const { result, db } = await typeCode(code, over);
      expect(result.ok, String(code)).toBe(false);
      if (!result.ok) {
        expect(
          [result.error.code, result.error.status, result.error.detail],
          String(code),
        ).toEqual(["invalid_code", status, detail]);
      }
      expect(db.user("u1")?.referred_by_affiliate_id ?? null).toBeNull();
    }
  });

  test("refusals: an account with a code, or one that has paid", async () => {
    const cases: Array<[string, Parameters<typeof typeCode>[1]]> = [
      [
        "has_code",
        { user: fakeUser({ id: "u1", referred_by_affiliate_id: CREATOR.id }) },
      ],
      [
        "has_paid",
        {
          user: fakeUser({
            id: "u1",
            referred_by_affiliate_id: null,
            plan: "player",
            plan_status: "active",
          }),
        },
      ],
      [
        "has_paid",
        {
          user: fakeUser({
            id: "u1",
            referred_by_affiliate_id: null,
            plan_status: "canceled",
          }),
        },
      ],
      [
        "has_paid",
        {
          user: fakeUser({
            id: "u1",
            referred_by_affiliate_id: null,
            stripe_subscription_id: "sub_1",
          }),
        },
      ],
      [
        "has_paid",
        { credits: [{ id: "c1", user_id: "u1", source: "purchase" }] },
      ],
    ];
    for (const [detail, over] of cases) {
      const { result, db } = await typeCode("MAYA", over);
      expect(result.ok, detail).toBe(false);
      if (!result.ok) {
        expect([
          result.error.code,
          result.error.status,
          result.error.detail,
        ]).toEqual(["code_not_allowed", 409, detail]);
      }
      const saved = db.user("u1")?.referred_by_affiliate_id ?? null;
      expect(saved === null || saved === CREATOR.id).toBe(true);
    }
  });
});

test.describe("the single first-month decision", () => {
  // beta, referral, period, firstTime → discount
  const TABLE: Array<
    [
      boolean,
      "coach" | "creator" | "player" | null,
      "monthly" | "yearly",
      boolean,
      boolean,
    ]
  > = [
    [false, null, "monthly", true, false],
    [true, null, "monthly", true, true],
    [false, "coach", "monthly", true, true],
    [false, "creator", "monthly", true, true],
    [false, "player", "monthly", true, false],
    [true, "coach", "monthly", true, true],
    [true, "coach", "yearly", true, false],
    [false, "creator", "yearly", true, false],
    [true, null, "yearly", true, false],
    [true, "coach", "monthly", false, false],
    [false, "creator", "monthly", false, false],
  ];

  for (const [beta, referral, period, firstTime, want] of TABLE) {
    const name = `${beta ? "beta" : "no beta"}, ${referral ?? "no code"}, ${period}, ${firstTime ? "first-time" : "paid before"} → ${want ? "30%" : "full price"}`;
    test(name, async () => {
      expect(
        firstMonthDiscount({ period, firstTime, betaOpen: beta, referral }),
      ).toBe(want);

      const affiliate = AFFILIATES.find((a) => a.type === referral && a.active);
      const db = fakeAdmin({
        users: [
          fakeUser({
            id: "u1",
            referred_by_affiliate_id: affiliate?.id ?? null,
            ...(firstTime
              ? {}
              : {
                  plan: "free",
                  plan_status: "canceled",
                  stripe_customer_id: "cus_1",
                }),
          }),
        ],
        affiliates: AFFILIATES.map((a) => ({ ...a })),
      });
      const api = fakeStripe({});
      const result = await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, () =>
        startCheckout({
          stripe: api.stripe,
          admin: db.admin,
          user: beta ? BETA_BUYER : BUYER,
          body: { kind: "plan", plan: "player", period },
          now: beta ? new Date("2027-01-15T12:00:00Z") : JANUARY,
        }),
      );
      expect(result.ok).toBe(true);
      const session = api.argsOf(
        "checkout.sessions.create",
      )?.[0] as Stripe.Checkout.SessionCreateParams;
      const coupons = (session.discounts ?? []).map((d) => d.coupon);
      // The flag and the session agree, and there is never more than one.
      expect(result.ok && result.value.firstMonthDiscount).toBe(want);
      expect(coupons).toEqual(want ? [TEST_COUPON] : []);
    });
  }

  test("a deactivated coach's code no longer gives the discount", async () => {
    const db = fakeAdmin({
      users: [fakeUser({ id: "u1", referred_by_affiliate_id: RETIRED.id })],
      affiliates: AFFILIATES.map((a) => ({ ...a })),
    });
    const api = fakeStripe({});
    const result = await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, () =>
      startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: BUYER,
        body: { kind: "plan", plan: "player", period: "monthly" },
        now: JANUARY,
      }),
    );
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
  });
});
