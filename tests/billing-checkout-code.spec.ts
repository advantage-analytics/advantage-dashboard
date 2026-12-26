import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import {
  firstMonthDiscount,
  startCheckout,
} from "@/lib/services/billing/checkout";
import {
  CODE_REFUSAL_MESSAGES,
  applyCheckoutCode,
  readCheckoutCode,
} from "@/lib/services/billing/checkout-code";
import {
  CODE_REFUSALS_PER_HOUR,
  type CodeAttemptLimiter,
} from "@/lib/services/affiliates/code-attempts";

import {
  TEST_COUPON,
  fakeAdmin,
  fakeStripe,
  fakeUser,
  withEnv,
} from "./fixtures/fake-billing";

/**
 * T3 of docs/plans/affiliate-program.md, board 2b: a code typed at checkout,
 * and the one decision about the code's 10% for 12 months.
 *
 *  - "Apply" (`/api/billing/checkout/code`) checks a code and saves nothing;
 *    after `CODE_REFUSALS_PER_HOUR` refused codes it answers 429. Only an
 *    account with no code that never paid may add one.
 *  - Checkout checks a typed code again and carries it to the webhook, which
 *    saves it when the first invoice is paid.
 *  - `firstMonthDiscount()` is (any code: coach, creator or player invite) AND
 *    first-time, monthly or yearly. There is no beta offer. The answer's flag
 *    and the session's `discounts` agree in every case.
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
  code: "COACHRIVERA",
  name: "Coach Rivera",
  type: "coach",
  active: true,
  user_id: "coach",
  email: "rivera@example.com",
};
const CREATOR = {
  id: "aff-creator",
  code: "MAYA_T",
  name: "Maya Tennis",
  type: "creator",
  active: true,
  user_id: null,
  email: null,
};
const PLAYER = {
  id: "aff-player",
  code: "JORDAN-K4R2",
  name: "Jordan L.",
  type: "player",
  active: true,
  user_id: "jordan",
  email: null,
};
const ENDED = {
  id: "aff-old",
  code: "OLDCOACH",
  name: "Old Coach",
  type: "coach",
  active: false,
  user_id: null,
  email: null,
};
const OWN = {
  id: "aff-own",
  code: "AVA-L7Q3",
  name: "Ava L.",
  type: "player",
  active: true,
  user_id: "u1",
  email: null,
};
const AFFILIATES = [COACH, CREATOR, PLAYER, ENDED, OWN];

const BUYER = {
  id: "u1",
  email: "pat@example.com",
  createdAt: "2027-02-01T00:00:00Z",
};
/** An account made before 2027 gets nothing for it any more. */
const OLD_BUYER = { ...BUYER, createdAt: "2026-06-01T12:00:00Z" };
const FEBRUARY = new Date("2027-02-15T12:00:00Z");

/** A limiter over an in-memory count of refusals. */
function memoryLimiter(): CodeAttemptLimiter & { count: () => number } {
  let refusals = 0;
  return {
    allowed: async () => refusals < CODE_REFUSALS_PER_HOUR,
    refused: async () => {
      refusals += 1;
    },
    count: () => refusals,
  };
}

function seed(
  over: {
    user?: ReturnType<typeof fakeUser>;
    credits?: Record<string, unknown>[];
  } = {},
) {
  return fakeAdmin({
    users: [
      over.user ??
        fakeUser({
          id: "u1",
          referred_by_affiliate_id: null,
          email: BUYER.email,
        }),
    ],
    affiliates: AFFILIATES.map((a) => ({ ...a })),
    credits: over.credits,
  });
}

async function apply(
  code: unknown,
  over: Parameters<typeof seed>[0] & {
    limiter?: ReturnType<typeof memoryLimiter>;
  } = {},
) {
  const db = seed(over);
  const limiter = over.limiter ?? memoryLimiter();
  const result = await applyCheckoutCode({
    admin: db.admin,
    user: BUYER,
    body: { code },
    limiter,
  });
  return { result, db, limiter };
}

const refusalOf = (result: Awaited<ReturnType<typeof applyCheckoutCode>>) =>
  result.ok
    ? null
    : [
        result.error.code,
        result.error.status,
        result.error.detail,
        result.error.message,
      ];

test.describe("Apply", () => {
  test("signed out is a 401", async () => {
    const db = seed();
    const result = await applyCheckoutCode({
      admin: db.admin,
      user: null,
      body: { code: "MAYA_T" },
      limiter: memoryLimiter(),
    });
    expect(result.ok || result.error.status).toBe(401);
  });

  test("a coach, creator or player invite code, any case, is accepted, named and saves nothing", async () => {
    for (const [code, owner, type] of [
      ["coachrivera", "Coach Rivera", "coach"],
      ["maya_t", "Maya Tennis", "creator"],
      ["jordan-k4r2", "Jordan L.", "player"],
    ] as const) {
      const { result, db } = await apply(code);
      expect(result).toEqual({
        ok: true,
        value: {
          affiliateType: type,
          ownerName: owner,
          firstMonthGranted: true,
        },
      });
      expect(db.user("u1")?.referred_by_affiliate_id).toBeNull();
      expect(db.writes).toHaveLength(0);
    }
  });

  test("unknown, ended and own codes each have their own message", async () => {
    const cases: Array<[unknown, number, string]> = [
      ["x", 400, "malformed"],
      ["COACHRIVRA", 404, "unknown"],
      ["OLDCOACH", 410, "ended"],
      ["ava-l7q3", 409, "own"],
    ];
    for (const [code, status, reason] of cases) {
      const { result, limiter } = await apply(code);
      expect(refusalOf(result), String(code)).toEqual([
        "invalid_code",
        status,
        reason,
        CODE_REFUSAL_MESSAGES[reason as keyof typeof CODE_REFUSAL_MESSAGES],
      ]);
      expect(!result.ok && result.error.clientDetail).toEqual({ reason });
      expect(limiter.count()).toBe(1);
    }
    expect(CODE_REFUSAL_MESSAGES.unknown).toBe(
      "We don't know that code. Check the spelling, or leave it blank.",
    );
    expect(CODE_REFUSAL_MESSAGES.ended).toBe("That code has ended.");
  });

  test("the same email as the code's owner is their own code", async () => {
    const db = seed();
    const result = await applyCheckoutCode({
      admin: db.admin,
      user: { ...BUYER, email: "RIVERA@example.com" },
      body: { code: "COACHRIVERA" },
      limiter: memoryLimiter(),
    });
    expect(!result.ok && result.error.detail).toBe("own");
  });

  test(`after ${CODE_REFUSALS_PER_HOUR} refused codes in an hour: 429, even for a good one`, async () => {
    expect(CODE_REFUSALS_PER_HOUR).toBe(5);
    const limiter = memoryLimiter();
    for (let i = 0; i < CODE_REFUSALS_PER_HOUR; i++) {
      const { result } = await apply("NOPE", { limiter });
      expect(!result.ok && result.error.code).toBe("invalid_code");
    }
    const { result } = await apply("COACHRIVERA", { limiter });
    expect(refusalOf(result)).toEqual([
      "rate_limited",
      429,
      "code_refusals",
      "Too many tries. Try again later.",
    ]);
  });

  test("an accepted code is not a refusal", async () => {
    const limiter = memoryLimiter();
    for (let i = 0; i < 10; i++) await apply("COACHRIVERA", { limiter });
    expect(limiter.count()).toBe(0);
  });

  test("an account with a code, or one that has paid, cannot add one", async () => {
    const cases: Array<[string, Parameters<typeof seed>[0]]> = [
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
      const { result, limiter } = await apply("MAYA_T", over);
      expect(
        !result.ok && [
          result.error.code,
          result.error.status,
          result.error.detail,
        ],
      ).toEqual(["code_not_allowed", 409, detail]);
      expect(limiter.count()).toBe(0);
    }
  });
});

async function planCheckout(
  body: Record<string, unknown>,
  over: {
    user?: ReturnType<typeof fakeUser>;
    credits?: Record<string, unknown>[];
    /** An account made before 2027: priced exactly like any other. */
    old?: boolean;
    limiter?: ReturnType<typeof memoryLimiter>;
  } = {},
) {
  const db = seed({ user: over.user, credits: over.credits });
  const limiter = over.limiter ?? memoryLimiter();
  const api = fakeStripe({});
  const result = await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, () =>
    startCheckout({
      stripe: api.stripe,
      admin: db.admin,
      user: over.old ? OLD_BUYER : BUYER,
      body: { kind: "plan", plan: "player", period: "monthly", ...body },
      now: over.old ? new Date("2027-01-15T12:00:00Z") : FEBRUARY,
      limiter,
    }),
  );
  const session = api.argsOf("checkout.sessions.create")?.[0] as
    (Stripe.Checkout.SessionCreateParams & Record<string, unknown>) | undefined;
  return { result, db, session, limiter };
}

test.describe("checkout with a typed code", () => {
  test("checked again, carried to the webhook, and not saved yet", async () => {
    const { result, db, session } = await planCheckout({ code: "coachrivera" });
    expect(result.ok && result.value.firstMonthDiscount).toBe(true);
    expect(result.ok && result.value.referral).toEqual({
      affiliateType: "coach",
      ownerName: "Coach Rivera",
      saved: false,
    });
    expect(session?.metadata).toMatchObject({
      affiliate_id: COACH.id,
      affiliate_typed: "1",
    });
    expect(session?.subscription_data?.metadata).toMatchObject({
      affiliate_id: COACH.id,
      affiliate_typed: "1",
    });
    expect(db.user("u1")?.referred_by_affiliate_id).toBeNull();
  });

  test("a code that fails the second check opens nothing", async () => {
    for (const [code, reason] of [
      ["OLDCOACH", "ended"],
      ["nope-nope", "unknown"],
      ["AVA-L7Q3", "own"],
      ["!", "malformed"],
    ]) {
      const { result, session } = await planCheckout({ code });
      expect(!result.ok && result.error.detail, code).toBe(reason);
      expect(session).toBeUndefined();
    }
  });

  test("typed codes here count toward the same refusal limit", async () => {
    const limiter = memoryLimiter();
    for (let i = 0; i < CODE_REFUSALS_PER_HOUR; i++) {
      const { result } = await planCheckout({ code: "NOPE" }, { limiter });
      expect(!result.ok && result.error.detail).toBe("unknown");
    }
    expect(limiter.count()).toBe(CODE_REFUSALS_PER_HOUR);
    const { result, session } = await planCheckout(
      { code: "COACHRIVERA" },
      { limiter },
    );
    expect(!result.ok && [result.error.code, result.error.status]).toEqual([
      "rate_limited",
      429,
    ]);
    expect(session).toBeUndefined();
  });

  test("a saved code wins over a typed one, and shows as saved", async () => {
    const { result, session } = await planCheckout(
      { code: "MAYA_T" },
      { user: fakeUser({ id: "u1", referred_by_affiliate_id: COACH.id }) },
    );
    expect(result.ok && result.value.referral).toEqual({
      affiliateType: "coach",
      ownerName: "Coach Rivera",
      saved: true,
    });
    expect(session?.metadata).toMatchObject({ affiliate_id: COACH.id });
    expect(session?.metadata).not.toHaveProperty("affiliate_typed");
  });

  test("a typed code on a returning customer is refused", async () => {
    const { result } = await planCheckout(
      { code: "COACHRIVERA" },
      {
        user: fakeUser({
          id: "u1",
          plan: "free",
          plan_status: "canceled",
          stripe_customer_id: "cus_1",
        }),
      },
    );
    expect(!result.ok && [result.error.code, result.error.detail]).toEqual([
      "code_not_allowed",
      "has_paid",
    ]);
  });

  test("a typed code after buying hours is refused, as Apply refuses it", async () => {
    const { result, session } = await planCheckout(
      { code: "COACHRIVERA" },
      { credits: [{ id: "c1", user_id: "u1", source: "purchase" }] },
    );
    expect(!result.ok && [result.error.code, result.error.detail]).toEqual([
      "code_not_allowed",
      "has_paid",
    ]);
    expect(session).toBeUndefined();
  });

  test("hours never carry a code", async () => {
    const db = seed({
      user: fakeUser({
        id: "u1",
        plan: "player",
        plan_status: "active",
        referred_by_affiliate_id: null,
      }),
    });
    const api = fakeStripe({});
    const result = await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, () =>
      startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: BUYER,
        body: { kind: "hours", hours: 2, code: "COACHRIVERA" },
        now: FEBRUARY,
      }),
    );
    expect(result.ok && result.value.referral).toBeNull();
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
    expect(
      (api.argsOf("checkout.sessions.create")?.[0] as { discounts?: unknown })
        .discounts,
    ).toBeUndefined();
  });
});

test.describe("the single first-month decision", () => {
  // referral, period, firstTime → discount. A code is the only reason; every
  // type of code gives it, monthly or yearly, and a returning customer never.
  const TABLE: Array<
    [
      "coach" | "creator" | "player" | null,
      "monthly" | "yearly",
      boolean,
      boolean,
    ]
  > = [
    [null, "monthly", true, false],
    [null, "yearly", true, false],
    ["coach", "monthly", true, true],
    ["creator", "monthly", true, true],
    ["player", "monthly", true, true],
    ["coach", "yearly", true, true],
    ["creator", "yearly", true, true],
    ["player", "yearly", true, true],
    ["coach", "monthly", false, false],
    ["creator", "yearly", false, false],
    ["player", "monthly", false, false],
  ];

  for (const [referral, period, firstTime, want] of TABLE) {
    const name = `${referral ?? "no code"}, ${period}, ${firstTime ? "first-time" : "paid before"} → ${want ? "10% for 12 months" : "full price"}`;
    test(name, async () => {
      expect(firstMonthDiscount({ firstTime, referral })).toBe(want);

      const affiliate = AFFILIATES.find(
        (a) => a.type === referral && a.active && a.user_id !== "u1",
      );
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
          user: BUYER,
          body: { kind: "plan", plan: "player", period },
          now: FEBRUARY,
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

  test("the beta is over: an account made before 2027, with no code, pays the list price", async () => {
    const { result, session } = await planCheckout({}, { old: true });
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
    expect(session?.discounts).toBeUndefined();
  });

  test("an old account with a code gets the one coupon, not two", async () => {
    const { result, session } = await planCheckout(
      { code: "COACHRIVERA" },
      { old: true },
    );
    expect(result.ok && result.value.firstMonthDiscount).toBe(true);
    expect(session?.discounts).toEqual([{ coupon: TEST_COUPON }]);
  });

  test("a deactivated coach's code no longer gives the discount", async () => {
    const db = fakeAdmin({
      users: [fakeUser({ id: "u1", referred_by_affiliate_id: ENDED.id })],
      affiliates: AFFILIATES.map((a) => ({ ...a })),
    });
    const api = fakeStripe({});
    const result = await withEnv({ NEXT_PUBLIC_PLANS_ON_SALE: "1" }, () =>
      startCheckout({
        stripe: api.stripe,
        admin: db.admin,
        user: BUYER,
        body: { kind: "plan", plan: "player", period: "monthly" },
        now: FEBRUARY,
      }),
    );
    expect(result.ok && result.value.firstMonthDiscount).toBe(false);
  });
});

test.describe("what the plan dialog is told about codes (T4)", () => {
  test("neither a code nor a payment: offered the field", async () => {
    expect(await readCheckoutCode(seed().admin, "u1")).toEqual({
      kind: "entry",
    });
  });

  test("a saved code, never paid: its strip, by the code", async () => {
    const db = seed({
      user: fakeUser({ id: "u1", referred_by_affiliate_id: "aff-coach" }),
    });
    expect(await readCheckoutCode(db.admin, "u1")).toEqual({
      kind: "saved",
      code: "COACHRIVERA",
      ownerName: "Coach Rivera",
      affiliateType: "coach",
    });
  });

  test("paid before: nothing, with or without a code", async () => {
    for (const over of [
      { user: fakeUser({ id: "u1", stripe_subscription_id: "sub_1" }) },
      { user: fakeUser({ id: "u1", plan_status: "canceled" }) },
      { credits: [{ id: "c1", user_id: "u1", source: "purchase" }] },
      {
        user: fakeUser({
          id: "u1",
          referred_by_affiliate_id: "aff-coach",
          plan_status: "canceled",
        }),
      },
    ]) {
      expect(await readCheckoutCode(seed(over).admin, "u1")).toBeNull();
    }
  });

  test("a saved code that has ended: nothing", async () => {
    const db = seed({
      user: fakeUser({ id: "u1", referred_by_affiliate_id: "aff-old" }),
    });
    expect(await readCheckoutCode(db.admin, "u1")).toBeNull();
  });
});
