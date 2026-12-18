import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { readInviteCard } from "@/lib/data/invite-server";
import { inviteCardView, type InviteCardView } from "@/lib/data/invite-view";
import {
  ensureInviteAffiliate,
  inviteCode,
} from "@/lib/services/affiliates/invite";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T13 of docs/plans/affiliate-program.md: the invite card on Settings › Plan
 * (board 3). The service-role write and the viewer's own reads run over
 * fixture tables; the card renders offline to static markup.
 */

type Row = Record<string, unknown>;

/** Reads, plus inserts that honour `affiliates`' unique user_id and code. */
function fakeDb(tables: Record<string, Row[]>) {
  let inserts = 0;
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let pending: Row | null = null;
    const rows = () =>
      (tables[table] ?? [])
        .filter((row) => filters.every((f) => f(row)))
        .map((row) => ({ ...row }));
    const write = () => {
      inserts++;
      const list = (tables[table] ??= []);
      const clash = list.some(
        (row) =>
          row.user_id === pending!.user_id ||
          String(row.code).toLowerCase() ===
            String(pending!.code).toLowerCase(),
      );
      if (clash)
        return { data: null, error: { code: "23505", message: "dup" } };
      // `active` defaults to true, as the column does.
      const row = { id: `aff-${list.length + 1}`, active: true, ...pending! };
      list.push(row);
      return { data: { ...row }, error: null };
    };
    const chain = {
      select: () => chain,
      insert: (row: Row) => {
        pending = row;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return chain;
      },
      like: (column: string, pattern: string) => {
        const re = new RegExp(
          `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`,
        );
        filters.push((row) => re.test(String(row[column] ?? "")));
        return chain;
      },
      returns: () => chain,
      single: async () => write(),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: <A>(done: (v: { data: Row[]; error: null }) => A) =>
        Promise.resolve({ data: rows(), error: null }).then(done),
    };
    return chain;
  };
  return {
    client: { from } as unknown as SupabaseClient,
    tables,
    inserts: () => inserts,
  };
}

const ME = "user-jordan";
const BASE = "https://app.example.com";

const load = (db: ReturnType<typeof fakeDb>) =>
  readInviteCard({
    userId: ME,
    name: "Jordan Kim",
    firstName: "Jordan",
    admin: db.client,
    client: db.client,
    base: BASE,
  });

test.describe("the row behind the link", () => {
  test("a code is their first name and four characters", () => {
    const seq = [0, 1, 2, 3];
    expect(inviteCode("Jordan", () => seq.shift()!)).toBe("JORDAN-ABCD");
    expect(inviteCode("José-Luis", () => 0)).toBe("JOSELUIS-AAAA");
    expect(inviteCode(null, () => 0)).toBe("PLAYER-AAAA");
    expect(inviteCode("Jordan")).toMatch(/^JORDAN-[A-Z2-9]{4}$/);
  });

  test("made on the first load, reused on the second: one row", async () => {
    const db = fakeDb({
      affiliates: [],
      affiliate_referrals: [],
      video_credits: [],
    });
    const first = await load(db);
    const second = await load(db);
    expect(db.tables.affiliates).toHaveLength(1);
    expect(db.tables.affiliates[0]).toMatchObject({
      user_id: ME,
      type: "player",
      name: "Jordan Kim",
    });
    expect(second!.code).toBe(first!.code);
    expect(db.inserts()).toBe(1);
  });

  test("a taken code is tried again with another", async () => {
    const db = fakeDb({
      affiliates: [
        { id: "x", user_id: "other", code: "JORDAN-AAAA", type: "player" },
      ],
    });
    const picks = [0, 0, 0, 0, 1, 1, 1, 1];
    const row = await ensureInviteAffiliate({
      admin: db.client,
      userId: ME,
      name: "Jordan Kim",
      firstName: "Jordan",
      random: () => picks.shift() ?? 2,
    });
    expect(row.code).toBe("JORDAN-BBBB");
    expect(db.tables.affiliates).toHaveLength(2);
  });

  test("an invite an admin ended gets no card", async () => {
    const db = fakeDb({
      affiliates: [
        {
          id: "p",
          user_id: ME,
          code: "JORDAN-K4R2",
          type: "player",
          active: false,
        },
      ],
    });
    expect(await load(db)).toBeNull();
    expect(db.tables.affiliates).toHaveLength(1);
  });

  test("a coach or creator gets no invite card", async () => {
    const db = fakeDb({
      affiliates: [{ id: "c", user_id: ME, code: "COACH", type: "coach" }],
    });
    expect(await load(db)).toBeNull();
    expect(db.tables.affiliates).toHaveLength(1);
  });
});

const loader = createLoader({});
const { InviteCard } = loader.load(
  "src/components/dashboard/settings/invite-card.tsx",
) as { InviteCard: React.ComponentType<{ view: InviteCardView }> };

const render = (view: InviteCardView) =>
  renderToStaticMarkup(React.createElement(InviteCard, { view }))
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
const text = (markup: string) =>
  markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const mine = {
  id: "aff-1",
  user_id: ME,
  code: "JORDAN-K4R2",
  type: "player",
  active: true,
};
const friend = (id: string, name: string, at: string, plan = "free") => ({
  affiliate_id: "aff-1",
  user_id: id,
  display_name: name,
  referred_at: at,
  plan,
  paying: plan !== "free",
});

test.describe("the card", () => {
  test("the link carries their code as ?ref=, and the row names the code", async () => {
    const view = await load(fakeDb({ affiliates: [mine] }));
    expect(view!.link).toBe("app.example.com/sign-up?ref=JORDAN-K4R2");
    const page = text(render(view!));
    expect(page).toContain("Copy your link");
    expect(page).toContain("or code JORDAN-K4R2");
  });

  test("no invites: nothing earned, none of this year's ten used", async () => {
    const view = await load(
      fakeDb({
        affiliates: [mine],
        affiliate_referrals: [],
        video_credits: [],
      }),
    );
    expect(view!.paid).toBe(0);
    expect(view!.paidThisYear).toBe(0);
    expect(view!.earned).toBeNull();
    expect(text(render(view!))).toContain("0 of 10 friends this year");
  });

  test("one friend paid: counted from the inviter-side grant", async () => {
    const view = await load(
      fakeDb({
        affiliates: [mine],
        affiliate_referrals: [
          friend("u-maya", "Maya K.", "2026-11-20T10:00:00Z", "player"),
          friend("u-ethan", "Ethan P.", "2026-11-27T10:00:00Z"),
        ],
        video_credits: [
          // Theirs: the one that counts.
          {
            user_id: ME,
            referral_grant_key: "ref:u-maya:inviter",
            created_at: "2026-12-01T09:00:00Z",
          },
          // A bought pack and the friend's own hour don't.
          {
            user_id: ME,
            referral_grant_key: null,
            created_at: "2026-11-01T00:00:00Z",
          },
          {
            user_id: "u-maya",
            referral_grant_key: "ref:u-maya:invitee",
            created_at: "2026-12-01T09:00:00Z",
          },
        ],
      }),
    );
    expect(view!.paid).toBe(1);
    expect(view!.invites.map((row) => row.status)).toEqual([
      "Subscribed",
      "Pending",
    ]);
  });

  test("this year's count leaves out a friend rewarded over 12 months ago", () => {
    const view = inviteCardView({
      link: "app.example.com/sign-up?ref=JORDAN-K4R2",
      code: "JORDAN-K4R2",
      referrals: [],
      grants: [
        {
          referral_grant_key: "ref:u-old:inviter",
          created_at: "2025-12-01T00:00:00Z",
        },
        {
          referral_grant_key: "ref:u-new:inviter",
          created_at: "2026-12-01T00:00:00Z",
        },
      ],
      now: new Date("2026-12-18T00:00:00Z"),
    });
    expect(view.paid).toBe(2);
    expect(view.paidThisYear).toBe(1);
    expect(text(render(view))).toContain("1 of 10 friends this year");
  });

  test("the copy: 10% off for friends, 2 verified hours for the inviter", async () => {
    const view = await load(fakeDb({ affiliates: [mine] }));
    const page = text(render(view!));
    expect(page).toContain("Give 10% off, get a match on us");
    expect(page).toContain(
      "Friends get 10% off their plan for a year. You get 2 verified hours for each one who subscribes.",
    );
  });

  test("Settings › Plan shows it in the personal workspace only, last", () => {
    const page = readFileSync(
      resolve("src/app/dashboard/settings/plan/page.tsx"),
      "utf8",
    );
    expect(page).toMatch(
      /context\.active\.kind === "personal"\s*\?\s*readInviteCard\(/,
    );
    const settings = readFileSync(
      resolve("src/components/dashboard/settings/plan-settings.tsx"),
      "utf8",
    );
    const card = settings.indexOf("<InviteCard");
    expect(card).toBeGreaterThan(settings.lastIndexOf("</SettingsCard>"));
  });
});
