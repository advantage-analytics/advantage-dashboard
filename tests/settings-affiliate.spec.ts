import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  isSettingsAffiliate,
  readAffiliateSettings,
  readOwnAffiliate,
} from "@/lib/data/affiliate-server";
import type { AffiliateSettingsView } from "@/lib/data/affiliate-settings-view";
import { visibleSettingsSections } from "@/lib/dashboard/nav";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T11 of docs/plans/affiliate-program.md: Settings › Affiliate (board 7).
 * The loader runs over fixture tables standing in for what RLS hands the
 * viewer's own session; the page renders offline to static markup.
 */

type Row = Record<string, unknown>;

/** Just the reads the loader makes, recording which tables it touched. */
function fakeDb(tables: Record<string, Row[]>) {
  const read: string[] = [];
  const from = (table: string) => {
    read.push(table);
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
      limit: () => chain,
      returns: () => chain,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: <A>(done: (v: { data: Row[]; error: null }) => A) =>
        Promise.resolve({ data: rows(), error: null }).then(done),
    };
    return chain;
  };
  return { client: { from } as unknown as SupabaseClient, read };
}

const NOW = new Date("2027-03-15T12:00:00.000Z");
const ME = "user-coach";

const coach = {
  id: "aff-coach",
  user_id: ME,
  code: "COACHRIVERA",
  type: "coach",
  active: true,
  rate_bps: 1000,
  higher_rate_bps: 1500,
  higher_rate_threshold: 5,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  pending_rate_change: null,
};

const players = [
  { first: "Maya", last: "Kim", plan: "player", paying: true },
  { first: "Leo", last: "Tanaka", plan: "player-pro", paying: true },
  { first: "Ava", last: "Santos", plan: "player", paying: true },
  { first: "Noah", last: "Reyes", plan: "player", paying: true },
  { first: "Mia", last: "Chen", plan: "player", paying: true },
  { first: "Ethan", last: "Park", plan: "free", paying: false },
];
const referrals = players.map((p, i) => ({
  affiliate_id: coach.id,
  user_id: `u${i}`,
  // What affiliates_private.my_referrals() returns: first name + initial.
  display_name: `${p.first} ${p.last[0]}.`,
  plan: p.plan,
  paying: p.paying,
}));

const commission = (
  user: string,
  cents: number,
  status: string,
  created: string,
  paidAt: string | null = null,
) => ({
  affiliate_id: coach.id,
  referred_user_id: user,
  plan: "player",
  commission_cents: cents,
  status,
  paid_at: paidAt,
  created_at: created,
});

const commissions = [
  commission(
    "u0",
    1500,
    "paid",
    "2027-01-03T10:00:00Z",
    "2027-03-01T08:00:00Z",
  ),
  commission("u0", 3750, "approved", "2027-01-20T10:00:00Z"),
  commission("u1", 4500, "pending", "2027-03-01T10:00:00Z"),
  commission("u2", 1500, "pending", "2027-01-05T10:00:00Z"),
  commission("u2", 9999, "void", "2027-02-05T10:00:00Z"),
];

const tables = (over: Partial<Record<string, Row[]>> = {}) => ({
  affiliates: [coach],
  affiliate_commissions: commissions,
  affiliate_referrals: referrals,
  ...over,
});

// ---------------------------------------------------------------------------
// Who sees it
// ---------------------------------------------------------------------------

test.describe("Affiliate in the settings rail", () => {
  test("listed only for a coach or creator affiliate", () => {
    const ids = (isAffiliate: boolean) =>
      visibleSettingsSections({ hasTeam: false, isAffiliate }).map((s) => s.id);
    expect(ids(true)).toContain("affiliate");
    expect(ids(false)).not.toContain("affiliate");
    // Right after Plan, as on the board.
    expect(ids(true).indexOf("affiliate")).toBe(ids(true).indexOf("plan") + 1);
  });

  test("shown for an active coach row on the viewer's account", async () => {
    const { client } = fakeDb(tables());
    expect(await isSettingsAffiliate({ client, userId: ME })).toBe(true);
  });

  test("hidden without a row, for someone else's row, and when signed out", async () => {
    const { client } = fakeDb(tables({ affiliates: [] }));
    expect(await isSettingsAffiliate({ client, userId: ME })).toBe(false);
    const other = fakeDb(tables());
    expect(
      await isSettingsAffiliate({ client: other.client, userId: "someone" }),
    ).toBe(false);
    expect(
      await isSettingsAffiliate({ client: other.client, userId: null }),
    ).toBe(false);
  });

  test("a player's invite row never shows it", async () => {
    const { client } = fakeDb(
      tables({ affiliates: [{ ...coach, type: "player" }] }),
    );
    expect(await isSettingsAffiliate({ client, userId: ME })).toBe(false);
  });

  test("an inactive coach row doesn't either", async () => {
    const { client } = fakeDb(
      tables({ affiliates: [{ ...coach, active: false }] }),
    );
    expect(await readOwnAffiliate({ client, userId: ME })).toBeNull();
  });

  test("a direct visit without such a row renders nothing: the page is not found", async () => {
    const { client } = fakeDb(
      tables({ affiliates: [{ ...coach, type: "player" }] }),
    );
    expect(
      await readAffiliateSettings({ client, userId: ME, now: NOW }),
    ).toBeNull();
    const page = readFileSync(
      resolve("src/app/dashboard/settings/affiliate/page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/if \(!view\) notFound\(\);/);
  });

  test("the route has a loading.tsx", () => {
    expect(
      existsSync(resolve("src/app/dashboard/settings/affiliate/loading.tsx")),
    ).toBe(true);
  });

  test("reads with the viewer's session, never the service-role client", () => {
    for (const file of [
      "src/lib/data/affiliate-server.ts",
      "src/app/dashboard/settings/affiliate/page.tsx",
      "src/app/dashboard/settings/layout.tsx",
    ]) {
      const source = readFileSync(resolve(file), "utf8");
      expect(source, file).not.toMatch(/supabase\/admin|createAdminClient/);
    }
    expect(
      readFileSync(resolve("src/lib/data/affiliate-server.ts"), "utf8"),
    ).toMatch(/from "@\/lib\/supabase\/server"/);
  });
});

// ---------------------------------------------------------------------------
// What it shows
// ---------------------------------------------------------------------------

const loader = createLoader({});
const { AffiliateSettings } = loader.load(
  "src/components/dashboard/settings/affiliate-settings.tsx",
) as {
  AffiliateSettings: React.ComponentType<{ view: AffiliateSettingsView }>;
};

const text = (view: AffiliateSettingsView) =>
  renderToStaticMarkup(React.createElement(AffiliateSettings, { view }))
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

async function load(over: Partial<Record<string, Row[]>> = {}) {
  const { client, read } = fakeDb(tables(over));
  const view = await readAffiliateSettings({
    client,
    userId: ME,
    now: NOW,
    base: "https://app.example.com",
  });
  return { view: view!, read };
}

test.describe("Settings › Affiliate", () => {
  test("link, code, and totals by status", async () => {
    const { view, read } = await load();
    expect(read).toEqual(
      expect.arrayContaining([
        "affiliates",
        "affiliate_commissions",
        "affiliate_referrals",
      ]),
    );
    const page = text(view);
    expect(page).toContain("app.example.com/sign-up?ref=COACHRIVERA");
    expect(page).toContain("Copy");
    expect(page).toContain("your code at checkout: COACHRIVERA");
    // Five paying reach the threshold of 5: 15%.
    expect(page).toContain("15% on new invoices · 5 players paying");
    // Pending: 45.00 + 15.00; void left out.
    expect(page).toMatch(/Pending Each payment waits 30 days.*\$60\.00/);
    expect(page).toMatch(
      /Next payout Approved, sent to your bank around Apr 1 \$37\.50/,
    );
    expect(page).toMatch(/Paid to date Last paid Mar 1 \$15\.00/);
    expect(page).toContain(
      "You stay on 15% while 5 or more of your players are paying. Below that, new invoices earn 10%.",
    );
  });

  test("players as first name and last initial, with plan and earnings", async () => {
    const { view } = await load();
    const page = text(view);
    expect(page).toContain("6 signed up · 5 paying");
    expect(page).toMatch(/Maya K\. Player Jan 3 \$52\.50/);
    expect(page).toMatch(/Leo T\. Player Verified Mar 1 \$45\.00/);
    expect(page).toMatch(/Ethan P\. On Free — \$0/);
    for (const p of players) {
      expect(page).not.toContain(p.last);
    }
    expect(page).not.toMatch(/@/);
  });

  test("below the threshold the base rate, and how to reach the higher one", async () => {
    const { view } = await load({
      affiliate_referrals: referrals.map((r, i) => ({
        ...r,
        paying: i < 3,
      })),
    });
    const page = text(view);
    expect(page).toContain("10% on new invoices · 3 players paying");
    expect(page).toContain(
      "At 5 paying players, new invoices earn 15%. You have 3.",
    );
  });

  test("a waiting cut says what and from when", async () => {
    const { view } = await load({
      affiliates: [
        {
          ...coach,
          pending_rate_change: {
            higher_rate_bps: 1200,
            starts_at: "2027-04-09T00:00:00.000Z",
          },
        },
      ],
    });
    expect(text(view)).toContain("From Apr 9, new invoices earn 12%.");
  });

  test("a creator's fees per plan", async () => {
    const { view } = await load({
      affiliates: [
        {
          ...coach,
          type: "creator",
          rate_bps: null,
          higher_rate_bps: null,
          higher_rate_threshold: null,
          bounty_player_cents: 5000,
          bounty_player_pro_cents: 10000,
        },
      ],
    });
    const page = text(view);
    expect(page).toContain(
      "$50 / $100 per player, on their 2nd invoice · 5 players paying",
    );
    expect(page).not.toContain("You stay on");
  });

  test("no commissions and no players: the empty states", async () => {
    const { view } = await load({
      affiliate_commissions: [],
      affiliate_referrals: [],
    });
    const markup = renderToStaticMarkup(
      React.createElement(AffiliateSettings, { view }),
    );
    expect(markup).toContain('data-empty="earnings"');
    expect(markup).toContain('data-empty="players"');
    const page = text(view);
    expect(page).toContain("Nothing earned yet.");
    expect(page).toContain("No players yet.");
    expect(page).toContain("0 signed up · 0 paying");
    expect(page).toContain("Copy");
  });
});
