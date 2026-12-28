import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  affiliateLink,
  listAdminAffiliates,
  readAdminAffiliate,
} from "@/lib/data/admin-affiliates-server";
import type {
  AdminAffiliateDetail,
  AdminAffiliateRow,
} from "@/lib/data/admin-affiliates-view";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T8 of docs/plans/affiliate-program.md: Admin › Affiliates (boards 5a and
 * 5b). The loaders run over fixture tables; the pages render offline to
 * static markup and are read for what they print.
 */

type Row = Record<string, unknown>;

/** Just the reads the loaders make. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let order: { column: string; ascending: boolean } | null = null;
    const rows = () => {
      const found = tables[table].filter((row) => filters.every((f) => f(row)));
      if (order) {
        const { column, ascending } = order;
        found.sort(
          (a, b) =>
            String(a[column]).localeCompare(String(b[column])) *
            (ascending ? 1 : -1),
        );
      }
      return found.map((row) => ({ ...row }));
    };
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
      gte: (column: string, value: string) => {
        filters.push((row) => String(row[column]) >= value);
        return chain;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        order = { column, ascending: options?.ascending ?? true };
        return chain;
      },
      range: async (start: number, end: number) => ({
        data: rows().slice(start, end + 1),
        error: null,
      }),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: <A>(resolve: (v: { data: Row[]; error: null }) => A) =>
        Promise.resolve({ data: rows(), error: null }).then(resolve),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date("2027-03-15T12:00:00.000Z");
const allowed = async () => ({ id: "admin" });

const pay = {
  rate_bps: 1000,
  higher_rate_bps: 1500,
  higher_rate_threshold: 5,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  stripe_account_id: null,
};
const RIVERA = {
  id: "aff-rivera",
  name: "Daniel Rivera",
  email: "daniel@riveratennis.com",
  organization: "Rivera Tennis Academy",
  code: "COACHRIVERA",
  type: "coach",
  active: true,
  created_at: "2026-12-01T00:00:00.000Z",
  ...pay,
  stripe_account_id: "acct_1",
};
const OKAFOR = {
  id: "aff-okafor",
  name: "Matt Okafor",
  email: null,
  organization: "YouTube",
  code: "OKAFOR",
  type: "creator",
  active: true,
  created_at: "2027-01-10T00:00:00.000Z",
  ...pay,
  rate_bps: null,
  higher_rate_bps: null,
  higher_rate_threshold: null,
  bounty_player_cents: 5000,
  bounty_player_pro_cents: 10000,
};
const WHITLOCK = {
  id: "aff-whitlock",
  name: "Sam Whitlock",
  email: null,
  organization: null,
  code: "WHITLOCK",
  type: "coach",
  active: false,
  created_at: "2027-02-27T00:00:00.000Z",
  ...pay,
};
const JORDAN = {
  ...WHITLOCK,
  id: "aff-jordan",
  name: "Jordan L.",
  code: "JORDAN-K4R2",
  type: "player",
  active: true,
};

const paying = (id: string, affiliate: string, extra: Row = {}): Row => ({
  id,
  referred_by_affiliate_id: affiliate,
  plan: "player",
  plan_status: "active",
  first_name: null,
  last_name: null,
  ...extra,
});

function commission(
  id: string,
  affiliate: string,
  created: string,
  cents: number,
  status = "pending",
  extra: Row = {},
): Row {
  return {
    id,
    affiliate_id: affiliate,
    referred_user_id: "u-maya",
    plan: "player",
    invoice_amount_cents: 15000,
    rate_bps: 1500,
    commission_cents: cents,
    status,
    approved_at: null,
    paid_at: null,
    voided_reason: null,
    created_at: created,
    ...extra,
  };
}

function world() {
  return fakeDb({
    affiliates: [WHITLOCK, OKAFOR, RIVERA, JORDAN],
    users: [
      ...["a", "b", "c", "d", "e"].map((x) => paying(`u-${x}`, "aff-rivera")),
      paying("u-maya", "aff-rivera", { first_name: "Maya", last_name: "Kim" }),
      paying("u-leo", "aff-rivera", {
        first_name: "Leo",
        last_name: "Tran",
        plan: "player-pro",
      }),
      paying("u-gone", "aff-rivera", { plan: "free", plan_status: "canceled" }),
      paying("u-late", "aff-rivera", { plan_status: "past_due" }),
      paying("u-o1", "aff-okafor"),
      paying("u-w1", "aff-whitlock"),
    ],
    affiliate_commissions: [
      commission("c1", "aff-rivera", "2027-03-03T10:00:00.000Z", 2250),
      commission(
        "c2",
        "aff-rivera",
        "2027-03-01T10:00:00.000Z",
        4500,
        "pending",
        {
          referred_user_id: "u-leo",
          plan: "player-pro",
          invoice_amount_cents: 30000,
        },
      ),
      commission("c3", "aff-rivera", "2027-03-02T10:00:00.000Z", 9000, "void", {
        voided_reason: "refunded",
      }),
      commission(
        "c4",
        "aff-rivera",
        "2027-01-05T10:00:00.000Z",
        1500,
        "approved",
        {
          rate_bps: 1000,
        },
      ),
      commission("c5", "aff-rivera", "2026-12-20T10:00:00.000Z", 1500, "paid", {
        rate_bps: 1000,
        paid_at: "2027-03-01T00:00:00.000Z",
      }),
      commission(
        "c6",
        "aff-okafor",
        "2027-03-05T10:00:00.000Z",
        5000,
        "pending",
        {
          rate_bps: null,
        },
      ),
      commission("c7", "aff-whitlock", "2027-02-20T10:00:00.000Z", 1500),
    ],
  });
}

// ---------------------------------------------------------------------------
// Rendering, offline
// ---------------------------------------------------------------------------

const passthrough = (tag: string) =>
  function Stub(props: Record<string, unknown>) {
    const { children, ...rest } = props;
    const attrs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest))
      if (typeof value !== "function" && typeof value !== "object")
        attrs[key] = value;
    return React.createElement(tag, attrs, children as React.ReactNode);
  };
const loader = createLoader({
  stubs: { "next/link": { __esModule: true, default: passthrough("a") } },
});
const { AffiliatesPageContent } = loader.load(
  "src/components/admin/affiliates/affiliates-page-content.tsx",
) as {
  AffiliatesPageContent: React.ComponentType<{
    rows: AdminAffiliateRow[];
    earnedHeading: string;
  }>;
};
const { AffiliateDetail } = loader.load(
  "src/components/admin/affiliates/affiliate-detail.tsx",
) as {
  AffiliateDetail: React.ComponentType<{
    affiliate: AdminAffiliateDetail;
    now: string;
    showAll: boolean;
  }>;
};

const html = (node: React.ReactElement) =>
  renderToStaticMarkup(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test.describe("the list (board 5a)", () => {
  test("one row per coach or creator, players left out, with rate, paying and this month's earnings", async () => {
    const rows = await listAdminAffiliates(NOW, world(), allowed);
    expect(
      rows.map((r) => [
        r.name,
        r.code,
        r.rate,
        r.paying,
        r.earnedCents,
        r.active,
      ]),
    ).toEqual([
      // 7 paying (5 + Maya + Leo): the higher rate. c3 is void.
      ["Daniel Rivera", "COACHRIVERA", "15%", 7, 6750, true],
      ["Matt Okafor", "OKAFOR", "$50 / $100", 1, 5000, true],
      // Inactive last; February's commission is not March's.
      ["Sam Whitlock", "WHITLOCK", "10%", 1, 0, false],
    ]);

    const markup = html(
      React.createElement(AffiliatesPageContent, {
        rows,
        earnedHeading: "Earned, March",
      }),
    );
    expect(markup).toContain('data-centred-column=""');
    expect(markup).toContain("max-w-[1192px]");
    const words = text(markup);
    for (const line of [
      "Affiliates",
      "Coaches and creators you've added.",
      "Affiliate Code Rate Paying Earned, March",
      "Daniel Rivera Coach · Rivera Tennis Academy COACHRIVERA 15% 7 $67.50",
      "Matt Okafor Creator · YouTube OKAFOR $50 / $100 1 $50.00",
      "Sam Whitlock Inactive Coach · since Feb 27 WHITLOCK 10% 1 $0",
    ]) {
      expect(words).toContain(line);
    }
    expect(markup).toContain('href="/admin/affiliates/aff-rivera"');
    expect(words).not.toContain("Jordan");
  });

  test("with no affiliates, an empty state", async () => {
    const rows = await listAdminAffiliates(
      NOW,
      fakeDb({ affiliates: [JORDAN], users: [], affiliate_commissions: [] }),
      allowed,
    );
    expect(rows).toEqual([]);
    const markup = html(
      React.createElement(AffiliatesPageContent, {
        rows,
        earnedHeading: "Earned, March",
      }),
    );
    expect(markup).toContain('role="status"');
    expect(text(markup)).toContain("No affiliates yet");
  });

  test("the loader runs the admin gate first", async () => {
    const refused = async () => {
      throw new Error("NEXT_NOT_FOUND");
    };
    await expect(listAdminAffiliates(NOW, world(), refused)).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    await expect(
      readAdminAffiliate("aff-rivera", { admin: world(), guard: refused }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

test.describe("the detail page (board 5b)", () => {
  const read = (all = false) =>
    readAdminAffiliate("aff-rivera", {
      all,
      now: NOW,
      admin: world(),
      guard: allowed,
      base: "https://app.advantage-analytics.com",
    });

  test("link with Copy, rate, paying, next payout, paid to date, and every commission with its status", async () => {
    const affiliate = (await read())!;
    expect(affiliate).toMatchObject({
      link: "app.advantage-analytics.com/sign-up?ref=COACHRIVERA",
      payoutsReady: true,
      paying: 7,
      signedUp: 9,
      nextPayoutCents: 1500,
      paidToDateCents: 1500,
      commissionCount: 5,
    });
    const markup = html(
      React.createElement(AffiliateDetail, {
        affiliate,
        now: NOW.toISOString(),
        showAll: false,
      }),
    );
    expect(markup).toContain("max-w-[1192px]");
    const words = text(markup);
    for (const line of [
      "Affiliates",
      "Daniel Rivera",
      "Coach · Rivera Tennis Academy · daniel@riveratennis.com",
      "app.advantage-analytics.com/sign-up?ref=COACHRIVERA Copy",
      "Payouts ready · Stripe",
      "Rate 15% 5+ paying",
      "Paying 7 of 9 signed up",
      "Next payout $15.00 Apr 1",
      "Paid to date $15.00 since Mar",
      "Commissions",
      "Newest first · each waits 30 days",
      "Paid Player Plan Invoice Rate Earned Status",
      "Mar 3 Maya Kim Player $150.00 15% $22.50 Pending Apr 2",
      "Mar 2 Maya Kim Player $150.00 15% $90.00 Void refunded",
      "Mar 1 Leo Tran Player Verified $300.00 15% $45.00 Pending Mar 31",
      "Jan 5 Maya Kim Player $150.00 10% $15.00 Approved Apr 1 payout",
      "Dec 20 Maya Kim Player $150.00 10% $15.00 Paid Mar 1",
    ]) {
      expect(words).toContain(line);
    }
    expect(markup).toContain('data-status="void"');
  });

  test("past 20 commissions, Show all", async () => {
    const many = fakeDb({
      affiliates: [RIVERA],
      users: [],
      affiliate_commissions: Array.from({ length: 23 }, (_, i) =>
        commission(
          `m${i}`,
          "aff-rivera",
          `2027-02-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
          100,
        ),
      ),
    });
    const some = (await readAdminAffiliate("aff-rivera", {
      now: NOW,
      admin: many,
      guard: allowed,
    }))!;
    expect(some.commissions).toHaveLength(20);
    expect(some.commissions[0].id).toBe("m22");
    expect(
      text(
        html(
          React.createElement(AffiliateDetail, {
            affiliate: some,
            now: NOW.toISOString(),
            showAll: false,
          }),
        ),
      ),
    ).toContain("Show all 23");
    const all = (await readAdminAffiliate("aff-rivera", {
      all: true,
      now: NOW,
      admin: many,
      guard: allowed,
    }))!;
    expect(all.commissions).toHaveLength(23);
  });

  test("an unknown id, or a player's invite row, is nobody's page", async () => {
    expect(
      await readAdminAffiliate("nope", { admin: world(), guard: allowed }),
    ).toBeNull();
    expect(
      await readAdminAffiliate("aff-jordan", {
        admin: world(),
        guard: allowed,
      }),
    ).toBeNull();
  });

  test("the link is the app's sign-up with the code", () => {
    expect(affiliateLink("A B", "http://localhost:3000")).toBe(
      "localhost:3000/sign-up?ref=A%20B",
    );
  });
});

test.describe("wiring", () => {
  test("both routes sit under the gated admin layout, each with its own loading.tsx", () => {
    const read = (path: string) =>
      readFileSync(resolve(process.cwd(), path), "utf8");
    for (const dir of ["(list)", "[affiliateId]"]) {
      expect(read(`src/app/admin/affiliates/${dir}/page.tsx`)).toContain(
        "export const dynamic",
      );
      expect(read(`src/app/admin/affiliates/${dir}/loading.tsx`)).toContain(
        "export default function",
      );
    }
    expect(read("src/app/admin/layout.tsx")).toContain(
      "await requireAdminOrNotFound()",
    );
    const map = read("MAP.md");
    expect(map).toContain("/admin/affiliates");
    expect(map).toContain("/admin/affiliates/[affiliateId]");
  });

  test("only the affiliate pages opt in to the centred column", () => {
    const users = execSync('grep -rl "AdminPage centred" src', {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .sort();
    expect(users).toEqual([
      "src/components/admin/affiliates/affiliate-detail.tsx",
      "src/components/admin/affiliates/affiliate-payout.tsx",
      "src/components/admin/affiliates/affiliates-page-content.tsx",
    ]);
  });
});
