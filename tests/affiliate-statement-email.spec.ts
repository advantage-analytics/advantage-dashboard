import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import type { PayoutStripe } from "@/lib/services/affiliates/payout";
import type { SupabaseClient } from "@supabase/supabase-js";

import { GET } from "@/app/api/cron/affiliate-statements/route";
import {
  affiliateStatementEmail,
  type AffiliateStatementInput,
  type EmailMessage,
} from "@/lib/services/email";
import {
  runAffiliateStatements,
  statementMonth,
} from "@/lib/services/affiliates/statements";

/**
 * T15 of docs/plans/affiliate-program.md: the monthly affiliate statement
 * (board 6). The template renders through the shell; the sweep runs over
 * fixture tables with the claim and the send recorded, so nothing sends.
 */

const SITE = "https://app.example.test";

test.beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = SITE;
});

const MARCH: AffiliateStatementInput = {
  to: "daniel@club.test",
  firstName: "Daniel",
  month: new Date("2027-03-01T00:00:00Z"),
  type: "coach",
  rateBps: 1500,
  bountyPlayerCents: null,
  bountyPlayerProCents: null,
  newSignups: ["Leo T."],
  paying: 7,
  toBankCents: 3000,
  earnedCents: 6750,
  paidSoFarCents: 1500,
  payoutsReady: true,
  payments: [
    {
      name: "Leo T.",
      plan: "Player Verified",
      paidCents: 30000,
      earnedCents: 4500,
    },
    { name: "Maya K.", plan: "Player", paidCents: 15000, earnedCents: 2250 },
  ],
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

test.describe("the email", () => {
  test("board 6: the month, what goes to the bank, earned, paid so far", () => {
    const m = affiliateStatementEmail(MARCH);
    expect(m.subject).toBe("March referrals: $30.00 goes to your bank April 1");
    expect(m.from).toContain("Cj");
    expect(m.tags).toEqual({ type: "affiliate_statement" });
    const page = text(m.html);
    expect(page).toContain("MARCH 2027");
    expect(page).toContain("$30.00 goes to your bank on April 1");
    expect(page).toContain("Hi Daniel,");
    expect(page).toContain(
      "Leo T. signed up with your link in March, so 7 of your players are paying now. You earn 15% of everything they pay.",
    );
    expect(page).toMatch(/Going to your bank April 1 \$30\.00/);
    expect(page).toMatch(/Earned in March \$67\.50 · pays out in May/);
    expect(page).toMatch(/Paid to you so far \$15\.00/);
    expect(page).toContain("MARCH PAYMENTS");
    expect(page).toMatch(
      /Leo T\. · Player Verified They paid \$300\.00 \$45\.00/,
    );
    expect(page).toContain(
      "Each payment waits 30 days before it pays out, in case of a refund.",
    );
    expect(page).toContain("See your players");
    expect(m.html).toContain(`${SITE}/dashboard/settings/affiliate`);
    expect(page).toContain("say you're paid for it");
    // Plain text rides along.
    expect(m.text).toContain("$30.00 goes to your bank on April 1");
  });

  test("nothing to pay out", () => {
    const m = affiliateStatementEmail({ ...MARCH, toBankCents: 0 });
    expect(m.subject).toBe("Your March referrals");
    const page = text(m.html);
    expect(page).toMatch(/Next payout none this month/);
  });

  test("payouts not set up", () => {
    const m = affiliateStatementEmail({ ...MARCH, payoutsReady: false });
    const page = text(m.html);
    expect(page).toContain("$30.00 is waiting for your bank details");
    expect(page).toContain("Set up payouts");
    expect(page).not.toContain("See your players");
  });

  test("creators", () => {
    const m = affiliateStatementEmail({
      ...MARCH,
      type: "creator",
      rateBps: null,
      bountyPlayerCents: 5000,
      bountyPlayerProCents: 10000,
      newSignups: [],
    });
    expect(text(m.html)).toContain(
      "7 of your players are paying now. You earn $50 for each new Player and $100 for each Player Verified once they pay a second month.",
    );
  });
});

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    const rows = () =>
      (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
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
      returns: () => chain,
      order: () => chain,
      range: async (start: number, end: number) => ({
        data: rows()
          .slice(start, end + 1)
          .map((r) => ({ ...r })),
        error: null,
      }),
      then: <A>(done: (v: { data: Row[]; error: null }) => A) =>
        Promise.resolve({
          data: rows().map((r) => ({ ...r })),
          error: null,
        }).then(done),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date("2027-04-01T08:00:00Z");
const affiliate = (id: string, over: Row = {}) => ({
  id,
  user_id: `owner-${id}`,
  name: `Coach ${id}`,
  email: `${id}@club.test`,
  type: "coach",
  active: true,
  rate_bps: 1500,
  higher_rate_bps: null,
  higher_rate_threshold: null,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  stripe_account_id: "acct_1",
  ...over,
});
const commission = (affiliateId: string, over: Row = {}) => ({
  affiliate_id: affiliateId,
  referred_user_id: "u-leo",
  plan: "player-pro",
  invoice_amount_cents: 30000,
  commission_cents: 4500,
  status: "pending",
  created_at: "2027-03-10T10:00:00Z",
  approved_at: null,
  paid_at: null,
  ...over,
});

function world() {
  return fakeDb({
    affiliates: [
      affiliate("busy"),
      affiliate("quiet"),
      affiliate("old", { active: false }),
      affiliate("invite", { type: "player" }),
    ],
    affiliate_commissions: [
      commission("busy"),
      commission("busy", {
        referred_user_id: "u-maya",
        plan: "player",
        commission_cents: 3000,
        status: "approved",
        created_at: "2027-01-05T10:00:00Z",
        approved_at: "2027-03-06T07:00:00Z",
      }),
      // Quiet: activity in February only.
      commission("quiet", { created_at: "2027-02-10T10:00:00Z" }),
      commission("old"),
      commission("invite"),
    ],
    users: [
      {
        id: "owner-busy",
        email: "daniel@club.test",
        first_name: "Daniel",
        last_name: "Rivera",
      },
      {
        id: "u-leo",
        first_name: "Leo",
        last_name: "Tanaka",
        plan: "player-pro",
        plan_status: "active",
        referred_by_affiliate_id: "busy",
        referred_at: "2027-03-02T10:00:00Z",
      },
      {
        id: "u-maya",
        first_name: "Maya",
        last_name: "Kim",
        plan: "player",
        plan_status: "active",
        referred_by_affiliate_id: "busy",
        referred_at: "2026-12-20T10:00:00Z",
      },
    ],
  });
}

function recorder() {
  const claimed = new Set<string>();
  const sent: EmailMessage[] = [];
  return {
    sent,
    claim: async (key: string) => {
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    },
    send: async (message: EmailMessage) => {
      sent.push(message);
      return { ok: true };
    },
  };
}

test.describe("the sweep", () => {
  test("the month is the one just ended", () => {
    expect(statementMonth(NOW)).toEqual({
      start: new Date("2027-03-01T00:00:00Z"),
      end: new Date("2027-04-01T00:00:00Z"),
      key: "2027-03",
    });
    expect(statementMonth(new Date("2027-01-01T08:00:00Z")).key).toBe(
      "2026-12",
    );
  });

  test("mails only active coaches and creators with last month's activity", async () => {
    const rec = recorder();
    const result = await runAffiliateStatements({
      admin: world(),
      now: NOW,
      ...rec,
    });
    expect(result).toMatchObject({ month: "2027-03", due: 1, sent: 1 });
    expect(rec.sent.map((m) => m.to)).toEqual(["busy@club.test"]);
    const page = text(rec.sent[0].html);
    expect(page).toContain("Hi Daniel,");
    expect(page).toContain(
      "Leo T. signed up with your link in March, so 2 of your players are paying now.",
    );
    expect(page).toMatch(/Going to your bank April 1 \$30\.00/);
    expect(page).toMatch(/Earned in March \$45\.00/);
    expect(page).toMatch(
      /Leo T\. · Player Verified They paid \$300\.00 \$45\.00/,
    );
    expect(page).not.toContain("Tanaka");
  });

  test("an affiliate who left Stripe's form unfinished is told the money is waiting, not on its way", async () => {
    const stripe = (enabled: boolean) =>
      ({
        accounts: { retrieve: async () => ({ payouts_enabled: enabled }) },
      }) as unknown as PayoutStripe;
    const unfinished = recorder();
    await runAffiliateStatements({
      admin: world(),
      now: NOW,
      stripe: stripe(false),
      ...unfinished,
    });
    expect(unfinished.sent[0].subject).toContain(
      "is waiting for your bank details",
    );
    const finished = recorder();
    await runAffiliateStatements({
      admin: world(),
      now: NOW,
      stripe: stripe(true),
      ...finished,
    });
    expect(finished.sent[0].subject).toContain("goes to your bank");
  });

  test("reads every page of commissions, past one response's cap", async () => {
    const db = fakeDb({
      affiliates: [affiliate("busy")],
      affiliate_commissions: Array.from({ length: 1200 }, (_, i) =>
        commission("busy", { commission_cents: 100, id: `c${i}` }),
      ),
      users: [{ id: "owner-busy", email: "daniel@club.test" }],
    });
    const rec = recorder();
    await runAffiliateStatements({ admin: db, now: NOW, ...rec });
    expect(text(rec.sent[0].html)).toMatch(/Earned in March \$1,200\.00/);
  });

  test("a second sweep for the same month sends nothing again", async () => {
    const rec = recorder();
    const db = world();
    await runAffiliateStatements({ admin: db, now: NOW, ...rec });
    const again = await runAffiliateStatements({ admin: db, now: NOW, ...rec });
    expect(again).toMatchObject({ due: 1, sent: 0, skipped: 1 });
    expect(rec.sent).toHaveLength(1);
  });

  test("a failed send gives its claim back, and the next run sends it", async () => {
    const claimed = new Set<string>();
    const sent: EmailMessage[] = [];
    let up = false;
    const run = () =>
      runAffiliateStatements({
        admin: world(),
        now: NOW,
        claim: async (key) => {
          if (claimed.has(key)) return false;
          claimed.add(key);
          return true;
        },
        release: async (key) => {
          claimed.delete(key);
        },
        send: async (message) => {
          if (!up) return { ok: false };
          sent.push(message);
          return { ok: true };
        },
      });
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(claimed.size).toBe(0);
    up = true;
    expect(await run()).toMatchObject({ sent: 1, failed: 0 });
    expect(await run()).toMatchObject({ sent: 0, skipped: 1 });
    expect(sent).toHaveLength(1);
  });

  test("the claim key is per affiliate per month", async () => {
    const keys: string[] = [];
    await runAffiliateStatements({
      admin: world(),
      now: NOW,
      claim: async (key) => {
        keys.push(key);
        return false;
      },
      send: async () => ({ ok: true }),
    });
    expect(keys).toEqual(["affiliate_statement:busy:2027-03"]);
  });
});

test("the route is a cron on the 1st (again on the 2nd and 3rd for failures), and checks the bearer before the service role", async () => {
  const vercel = JSON.parse(
    readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"),
  ) as { crons: Array<{ path: string; schedule: string }> };
  expect(vercel.crons).toContainEqual({
    path: "/api/cron/affiliate-statements",
    schedule: "0 8 1-3 * *",
  });

  const src = readFileSync(
    resolve(process.cwd(), "src/app/api/cron/affiliate-statements/route.ts"),
    "utf8",
  );
  const auth = src.indexOf(
    "authorizeCronRequest(request, process.env.CRON_SECRET)",
  );
  const refuse = src.indexOf("status: 401");
  const admin = src.indexOf("createAdminClient()");
  expect(auth).toBeGreaterThan(-1);
  expect(refuse).toBeGreaterThan(auth);
  expect(admin).toBeGreaterThan(refuse);

  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "a-secret-long-enough-for-the-check-0123456789";
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const headers of [{}, { authorization: "Bearer wrong" }] as Record<
      string,
      string
    >[]) {
      const answer = await GET(
        new Request("http://localhost/api/cron/affiliate-statements", {
          headers,
        }),
      );
      expect(answer.status).toBe(401);
    }
  } finally {
    console.warn = warn;
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  }
});
