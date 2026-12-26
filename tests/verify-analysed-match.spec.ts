import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import { pollConfirm } from "@/lib/billing/confirm-poll";
import {
  buildCheckoutView,
  initialSelection,
  purchaseNote,
  type CheckoutAccount,
  type CheckoutMode,
} from "@/lib/billing/checkout-view";
import {
  expireOpenVerifyCheckouts,
  fulfilVerifyCheckout,
  parseCheckoutBody,
  readVerifiableMatch,
} from "@/lib/services/billing/checkout";
import { fakeAdmin, fakeStripe, fakeUser } from "./fixtures/fake-billing";

/**
 * "Get this match verified": a person's check of a match that is already
 * analysed, bought from its report. $30 an hour of its video (the AI part is
 * paid for), one hour minimum, priced by the server off the job.
 */

const MATCH = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const H = 3600;

function db(
  over: {
    match?: Record<string, unknown> | null;
    job?: Record<string, unknown> | null;
    usage?: Record<string, unknown>[];
    spends?: Record<string, unknown>[];
    sessions?: Record<string, unknown>[];
    todo?: Record<string, unknown>[];
  } = {},
) {
  return fakeAdmin({
    users: [fakeUser({ id: "u1" })],
    extra: {
      processing_usage: over.usage ?? [],
      video_credit_spends: over.spends ?? [],
      label_sessions: over.sessions ?? [],
      label_todo: over.todo ?? [],
      matches:
        over.match === null
          ? []
          : [
              {
                id: MATCH,
                created_by: "u1",
                program_id: null,
                scouting: false,
                verified: false,
                ...over.match,
              },
            ],
      processing_jobs:
        over.job === null
          ? []
          : [
              {
                id: JOB,
                match_id: MATCH,
                status: "completed",
                created_at: "2027-01-10T09:00:00Z",
                completed_at: "2027-01-10T10:00:00Z",
                billable_seconds: 2.5 * H,
                results_object_key: "results/job.json",
                verify: false,
                ...over.job,
              },
            ],
    },
  });
}

test.describe("one checkout for a match at a time", () => {
  const open = (id: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      customer: "cus_1",
      status: "open",
      metadata: { kind: "verify", match_id: MATCH },
      ...over,
    }) as unknown as Stripe.Checkout.Session;

  test("earlier open checkouts for the same match are closed; others are left", async () => {
    const api = fakeStripe({
      sessions: [
        open("cs_same"),
        open("cs_other_match", {
          metadata: { kind: "verify", match_id: JOB },
        }),
        open("cs_hours", { metadata: { kind: "hours" } }),
        open("cs_done", { status: "complete" }),
        open("cs_someone", { customer: "cus_2" }),
      ],
    });
    const closed = await expireOpenVerifyCheckouts(api.stripe, "cus_1", MATCH);
    expect(closed).toBe(1);
    expect(api.names()).toEqual([
      "checkout.sessions.list",
      "checkout.sessions.expire",
    ]);
    expect(api.sessions.get("cs_same")?.status).toBe("expired");
    for (const id of ["cs_other_match", "cs_hours", "cs_someone"]) {
      expect(api.sessions.get(id)?.status).toBe("open");
    }
  });

  test("a listing that fails never stops the buyer paying", async () => {
    const broken = {
      checkout: {
        sessions: {
          list: async () => {
            throw new Error("down");
          },
        },
      },
    } as unknown as Stripe;
    expect(await expireOpenVerifyCheckouts(broken, "cus_1", MATCH)).toBe(0);
  });
});

test.describe("which match can be sent", () => {
  test("the body names a match by id", () => {
    expect(parseCheckoutBody({ kind: "verify", matchId: MATCH })).toEqual({
      kind: "verify",
      matchId: MATCH,
    });
    for (const matchId of ["", "nope", 7, null, undefined]) {
      expect(parseCheckoutBody({ kind: "verify", matchId })).toBeNull();
    }
  });

  test("the owner's analysed personal match, priced by the job's own length", async () => {
    const found = await readVerifiableMatch(db().admin, "u1", MATCH);
    expect(found).toEqual({
      ok: true,
      value: { jobId: JOB, seconds: 2.5 * H },
    });
  });

  test("a length the owner wrote down is not the price: what was reserved is", async () => {
    const found = await readVerifiableMatch(
      db({
        job: { billable_seconds: 1 },
        usage: [
          {
            job_id: JOB,
            reserved_seconds: 2 * H,
            actual_seconds: null,
            released: false,
          },
        ],
        spends: [{ job_id: JOB, seconds: H, released: false }],
      }).admin,
      "u1",
      MATCH,
    );
    expect(found).toEqual({ ok: true, value: { jobId: JOB, seconds: 3 * H } });
  });

  test("a job row with no stored results is nobody's analysis: it is never the one priced", async () => {
    const found = await readVerifiableMatch(
      db({ job: { results_object_key: null, billable_seconds: 1 } }).admin,
      "u1",
      MATCH,
    );
    expect(!found.ok && found.error.detail).toBe("not_analysed");
  });

  test("somebody else's match, a team match and scouting film read as not found", async () => {
    for (const [userId, match] of [
      ["u2", {}],
      ["u1", { program_id: "p1" }],
      ["u1", { scouting: true }],
    ] as const) {
      const found = await readVerifiableMatch(
        db({ match }).admin,
        userId,
        MATCH,
      );
      expect(!found.ok && found.error.code).toBe("not_found");
    }
    const missing = await readVerifiableMatch(
      db({ match: null }).admin,
      "u1",
      MATCH,
    );
    expect(!missing.ok && missing.error.code).toBe("not_found");
  });

  test("only a finished analysis: a job still on its way is not sold a check", async () => {
    // An unfinished job's `verify` may be a client's own answer, and a later
    // submit of that job would write over a mark made here.
    for (const status of [
      "uploading",
      "uploaded",
      "submitting",
      "processing",
    ]) {
      const found = await readVerifiableMatch(
        db({ job: { status, completed_at: null } }).admin,
        "u1",
        MATCH,
      );
      expect(!found.ok && found.error.detail, status).toBe("not_analysed");
    }
  });

  test("a match an analyst has, or that waits in To do, is not sold a second check", async () => {
    const held = {
      id: "s1",
      match_id: MATCH,
      kind: "analyst",
      status: "labelling",
      assigned_to: "a1",
    };
    const detail = async (over: Parameters<typeof db>[0]) => {
      const found = await readVerifiableMatch(db(over).admin, "u1", MATCH);
      return found.ok ? "for sale" : found.error.detail;
    };
    expect(await detail({ sessions: [held] })).toBe("already_sent");
    expect(await detail({ sessions: [{ ...held, status: "submitted" }] })).toBe(
      "already_sent",
    );
    expect(await detail({ todo: [{ job_id: JOB, match_id: MATCH }] })).toBe(
      "already_sent",
    );
    // Nobody is on these, and the last two are another match's.
    for (const over of [
      { sessions: [{ ...held, assigned_to: null }] },
      { sessions: [{ ...held, status: "complete" }] },
      { sessions: [{ ...held, kind: "practice" }] },
      { sessions: [{ ...held, match_id: JOB }] },
      { todo: [{ job_id: "j2", match_id: JOB }] },
    ]) {
      expect(await detail(over), JSON.stringify(over)).toBe("for sale");
    }
  });

  test("a queue that cannot be read stops the sale", async () => {
    const { admin } = db();
    const from = admin.from.bind(admin);
    for (const down of ["label_sessions", "label_todo"]) {
      const broken = Object.assign(Object.create(admin), {
        from: (table: string) => {
          if (table !== down) return from(table);
          // Any chain of filters, answered as Supabase answers a failure.
          const failing: object = new Proxy(
            {},
            {
              get: (_, key) =>
                key === "then"
                  ? (done: (answer: unknown) => void) =>
                      done({ data: null, error: { message: "down" } })
                  : () => failing,
            },
          );
          return failing;
        },
      }) as typeof admin;
      const answer = await readVerifiableMatch(broken, "u1", MATCH).catch(
        (error: Error) => error.message,
      );
      expect(answer, down).toContain("down");
    }
  });

  test("verified, already sent, or never analysed from video: refused, saying which", async () => {
    for (const [over, detail] of [
      [{ match: { verified: true } }, "verified"],
      [{ job: { verify: true } }, "already_sent"],
      [{ job: null }, "not_analysed"],
      [{ job: { status: "failed" } }, "not_analysed"],
      [{ job: { billable_seconds: null } }, "not_analysed"],
    ] as const) {
      const found = await readVerifiableMatch(db(over).admin, "u1", MATCH);
      expect(
        !found.ok && [found.error.code, found.error.detail],
        detail,
      ).toEqual(["match_not_verifiable", detail]);
    }
  });
});

test.describe("a paid check", () => {
  const session = (over: Record<string, unknown> = {}) =>
    ({
      id: "cs_test_verify00000",
      mode: "payment",
      payment_status: "paid",
      created: Date.UTC(2027, 1, 10) / 1000,
      payment_intent: "pi_verify",
      amount_total: 7500,
      currency: "usd",
      metadata: {
        kind: "verify",
        match_id: MATCH,
        job_id: JOB,
        seconds: String(2.5 * H),
        user_id: "u1",
      },
      ...over,
    }) as unknown as Stripe.Checkout.Session;

  test("marks the job, queues it for the labellers once, and records the purchase", async () => {
    const store = db();
    const queued: string[] = [];
    const told: string[][] = [];
    const deps = {
      queue: async (_admin: unknown, jobId: string) => {
        const first = !queued.includes(jobId);
        queued.push(jobId);
        return first;
      },
      notify: async (_admin: unknown, jobIds: string[]) => {
        told.push(jobIds);
      },
    };
    const first = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      eventId: "evt_1",
      deps,
    });
    expect(first).toEqual({
      ok: true,
      created: true,
      matchId: MATCH,
      queued: true,
      duplicate: false,
    });
    expect(store.tables.processing_jobs[0].verify).toBe(true);
    // Nothing left to spend: no upload can draw on a check that was used.
    expect(store.tables.video_credits).toHaveLength(1);
    expect(store.tables.video_credits[0]).toMatchObject({
      user_id: "u1",
      seconds: 2.5 * H,
      remaining_seconds: 0,
      kind: "verified",
      pack: "match",
      amount_cents: 7500,
    });

    // The webhook and the confirm page both arrive: one purchase, one email.
    const again = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      expectedUserId: "u1",
      deps,
    });
    expect(again.ok && [again.created, again.queued]).toEqual([false, false]);
    expect(store.tables.video_credits).toHaveLength(1);
    expect(told).toEqual([[JOB]]);
  });

  test("a second payment for the same match is said to be one: nothing new was bought", async () => {
    const store = db();
    const deps = {
      queue: async () => false,
      notify: async () => undefined,
    };
    const first = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      deps: { ...deps, queue: async () => true },
    });
    expect(first.ok && first.duplicate).toBe(false);
    // Another session, paid too (two tabs): recorded, and flagged.
    const second = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session({
        id: "cs_test_second0000000",
        payment_intent: "pi_second",
      }),
      deps,
    });
    expect(second).toMatchObject({ ok: true, created: true, duplicate: true });
    expect(store.tables.video_credits).toHaveLength(2);
    // The same session seen again (webhook, then confirm) is not a second payment.
    const repeat = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      deps,
    });
    expect(repeat.ok && repeat.duplicate).toBe(false);
  });

  test("a match Advantage verified while the buyer was paying is flagged too", async () => {
    const store = db({ match: { verified: true } });
    const paid = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      deps: { queue: async () => true, notify: async () => undefined },
    });
    expect(paid).toMatchObject({ ok: true, created: true, duplicate: true });
  });

  test("the job is gone by the time it is paid: nothing is queued, and it is said", async () => {
    const store = db({ job: null });
    const queued: string[] = [];
    const result = await fulfilVerifyCheckout({
      admin: store.admin,
      session: session(),
      deps: {
        queue: async (_admin: unknown, jobId: string) => {
          queued.push(jobId);
          return true;
        },
        notify: async () => {},
      },
    });
    // The purchase is still recorded: the money was taken.
    expect(result).toMatchObject({ ok: true, created: true, queued: false });
    expect(store.tables.video_credits).toHaveLength(1);
    expect(queued).toEqual([]);
  });

  test("unpaid, another buyer's, or a session it cannot read: nothing is marked", async () => {
    for (const [over, expectedUserId, reason] of [
      [{ payment_status: "unpaid" }, "u1", "unpaid"],
      [{}, "u2", "wrong_user"],
      [{ metadata: { kind: "verify", user_id: "u1" } }, "u1", "bad_metadata"],
      [{ metadata: { kind: "hours" } }, "u1", "not_verify"],
    ] as const) {
      const store = db();
      const result = await fulfilVerifyCheckout({
        admin: store.admin,
        session: session(over),
        expectedUserId,
        deps: { queue: async () => true, notify: async () => {} },
      });
      expect(!result.ok && result.reason, reason).toBe(reason);
      expect(store.tables.processing_jobs[0].verify).toBe(false);
      expect(store.tables.video_credits).toHaveLength(0);
    }
  });
});

test.describe("what the player is shown", () => {
  const account: CheckoutAccount = {
    plan: "player",
    period: "monthly",
    planLeftSeconds: 4 * H,
    extraSeconds: 0,
    resetsOn: null,
    firstMonthEligible: false,
    pastDue: false,
  };
  const view = (neededSeconds: number, plan: CheckoutAccount["plan"]) => {
    const mode: CheckoutMode = {
      kind: "verify-match",
      neededSeconds,
      matchId: MATCH,
    };
    const who = { ...account, plan };
    return buildCheckoutView({
      mode,
      account: who,
      selection: initialSelection(mode, who),
    });
  };

  test("the exact price for this video before payment, at $30 an hour", () => {
    for (const plan of ["player", "free"] as const) {
      const v = view(2.5 * H, plan);
      expect(v.scene).toBe("verify-match");
      expect(v.band.offer).toBe("2h 30m of video: $75");
      expect(v.band.offerDetail).toBe("$30 an hour · Paid once");
      expect(v.rows).toHaveLength(1);
      expect(v.rows[0]).toMatchObject({
        name: "Verify this match",
        price: "$75",
        then: "once",
      });
      expect(v.primary).toBe("Continue to pay $75");
      expect(v.action).toEqual({
        kind: "hours",
        hours: 2.5,
        amountCents: 7500,
        verifyMatchId: MATCH,
      });
      // It says what the check replaces.
      expect(v.aside).toContain("replaces this match's points");
    }
  });

  test("a short video is charged the one hour minimum, and says so", () => {
    const v = view(20 * 60, "player");
    expect(v.rows[0].price).toBe("$30");
    expect(v.band.offerDetail).toBe("$30 an hour, 1 hour minimum · Paid once");
  });

  test("after it is paid: what happens next, not hours added", () => {
    expect(purchaseNote({ kind: "verify", matchId: MATCH })).toEqual({
      lead: "Sent to be verified.",
      rest: "A person at Advantage checks every point. The match reads Verified by Advantage when it's done, and a receipt is on its way to your email.",
    });
  });

  test("the confirm answer comes back as a verification, not a plan", async () => {
    const outcome = await pollConfirm({
      ask: async () => ({
        ok: true,
        status: 200,
        body: { kind: "verify", matchId: MATCH },
      }),
      attempts: 1,
      wait: async () => {},
      unsure: false,
    });
    expect(outcome).toEqual({
      kind: "done",
      result: { kind: "verify", matchId: MATCH },
    });
  });
});
