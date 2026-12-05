import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  HAVE_ENV,
  INSUFFICIENT_PRIVILEGE,
  SKIP_REASON,
  type Session,
  createAdminClient,
  createLogin,
  deleteAuthUsers,
  runMarker,
} from "./fixtures/live-db";
import { clearPoolLeftovers, poolLogins } from "./fixtures/live-db-pool";

/**
 * `20261204060000_affiliate_program.sql`, proven against the live database:
 *
 *  1. A signed-in player cannot set their own `referred_by_affiliate_id`
 *     (no UPDATE grant on the column).
 *  2. Once set, the referral is write-once even for the service role.
 *  3. A user with no affiliate row reads zero rows from `affiliates`,
 *     `affiliate_commissions` and `affiliate_referrals`.
 *  4. An affiliate reads only their own row and commissions, cannot change
 *     them, and sees a referred player as first name + last initial only.
 *     Nor can they read the admin's columns (notes, the email and Stripe
 *     account on file, a transfer id, a void reason).
 *  5. Codes are unique case-insensitively; a commission's invoice id is
 *     unique (a replayed webhook writes nothing new).
 *
 * The referred account is a throwaway login, deleted in `afterAll`: a set
 * referral cannot be cleared, and it holds the affiliate row in place.
 * A crashed run's rows are findable by hand:
 * `select * from affiliates where code like 'ZZRLS%'`.
 *
 * Run on demand:  npx playwright test affiliate-rls
 */

const UNIQUE_VIOLATION = "23505";

const { mark: MARK, password: PASSWORD } = runMarker("affiliate-rls");
const CODE = `ZZRLS${MARK.replace(/[^A-Za-z0-9]/g, "").slice(-20)}`;

const SLOTS = ["affiliate-rls-affiliate", "affiliate-rls-stranger"];

test.describe("affiliate tables RLS (live)", () => {
  test.describe.configure({ mode: "serial", timeout: 60_000 });
  test.skip(!HAVE_ENV, SKIP_REASON);

  let admin: SupabaseClient;
  let affiliate: Session; // owns the affiliates row
  let stranger: Session; // signed in, no affiliate row
  let referred: Session; // throwaway account referred by the affiliate
  const authUserIds: string[] = [];

  let affiliateId: string | null = null;
  const otherAffiliateIds: string[] = [];

  async function sweepAffiliates(ids: string[]) {
    if (ids.length === 0) return;
    const c = await admin
      .from("affiliate_commissions")
      .delete()
      .in("affiliate_id", ids);
    if (c.error) throw new Error(`commissions sweep: ${c.error.message}`);
    // Referred throwaway accounts hold the affiliate row in place.
    const users = await admin
      .from("users")
      .select("id")
      .in("referred_by_affiliate_id", ids);
    if (users.error) throw new Error(`referred sweep: ${users.error.message}`);
    await deleteAuthUsers(
      admin,
      ((users.data ?? []) as { id: string }[]).map((u) => u.id),
    );
    const a = await admin.from("affiliates").delete().in("id", ids);
    if (a.error) throw new Error(`affiliates sweep: ${a.error.message}`);
  }

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    admin = createAdminClient();

    const leftoverIds = await clearPoolLeftovers(admin, SLOTS);
    if (leftoverIds.length > 0) {
      const old = await admin
        .from("affiliates")
        .select("id")
        .in("user_id", leftoverIds);
      if (old.error) throw new Error(`leftovers: ${old.error.message}`);
      await sweepAffiliates(
        ((old.data ?? []) as { id: string }[]).map((a) => a.id),
      );
    }

    [affiliate, stranger] = await poolLogins(admin, SLOTS);
    referred = await createLogin(admin, "referred", {
      mark: MARK,
      password: PASSWORD,
      authUserIds,
    });

    const row = await admin
      .from("affiliates")
      .insert({
        user_id: affiliate.userId,
        name: `ZZ RLS ${MARK}`,
        code: CODE,
        type: "coach",
        rate_bps: 1000,
      })
      .select("id")
      .single();
    if (row.error) throw new Error(`affiliate: ${row.error.message}`);
    affiliateId = row.data.id as string;

    const named = await admin
      .from("users")
      .update({ first_name: "Pat", last_name: "smith" })
      .eq("id", referred.userId);
    if (named.error) throw new Error(`name: ${named.error.message}`);

    const refer = await admin
      .from("users")
      .update({
        referred_by_affiliate_id: affiliateId,
        referred_at: new Date().toISOString(),
      })
      .eq("id", referred.userId);
    if (refer.error) throw new Error(`refer: ${refer.error.message}`);

    const commission = await admin.from("affiliate_commissions").insert({
      affiliate_id: affiliateId,
      referred_user_id: referred.userId,
      stripe_invoice_id: `in_${MARK}`,
      plan: "player",
      invoice_amount_cents: 15000,
      rate_bps: 1000,
      commission_cents: 1500,
    });
    if (commission.error) {
      throw new Error(`commission: ${commission.error.message}`);
    }
  });

  test.afterAll(async () => {
    if (!admin) return;
    const ids = [...otherAffiliateIds];
    if (affiliateId) ids.push(affiliateId);
    await sweepAffiliates(ids);
    await deleteAuthUsers(admin, authUserIds);
  });

  test("a player cannot set their own referral", async () => {
    const write = await stranger.client
      .from("users")
      .update({ referred_by_affiliate_id: affiliateId })
      .eq("id", stranger.userId);
    expect(write.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    const after = await admin
      .from("users")
      .select("referred_by_affiliate_id")
      .eq("id", stranger.userId)
      .single();
    expect(after.error).toBeNull();
    expect(after.data?.referred_by_affiliate_id).toBeNull();
  });

  test("a referred player cannot change theirs either", async () => {
    const write = await referred.client
      .from("users")
      .update({ referred_by_affiliate_id: null })
      .eq("id", referred.userId);
    expect(write.error?.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test("a set referral is write-once, even for the service role", async () => {
    const other = await admin
      .from("affiliates")
      .insert({
        name: `ZZ RLS other ${MARK}`,
        code: `${CODE}B`,
        type: "creator",
      })
      .select("id")
      .single();
    expect(other.error).toBeNull();
    otherAffiliateIds.push(other.data!.id as string);

    const overwrite = await admin
      .from("users")
      .update({ referred_by_affiliate_id: other.data!.id })
      .eq("id", referred.userId);
    expect(overwrite.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    const clear = await admin
      .from("users")
      .update({ referred_by_affiliate_id: null })
      .eq("id", referred.userId);
    expect(clear.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    const after = await admin
      .from("users")
      .select("referred_by_affiliate_id")
      .eq("id", referred.userId)
      .single();
    expect(after.data?.referred_by_affiliate_id).toBe(affiliateId);
  });

  test("a user with no affiliate row reads nothing", async () => {
    for (const table of [
      "affiliates",
      "affiliate_commissions",
      "affiliate_referrals",
    ]) {
      // `*` names columns `authenticated` cannot read; `id` is granted.
      const read = await stranger.client
        .from(table)
        .select(table === "affiliate_referrals" ? "*" : "id");
      expect(read.error, table).toBeNull();
      expect(read.data, table).toHaveLength(0);
    }
  });

  test("a non-admin cannot create an affiliate", async () => {
    const insert = await stranger.client.from("affiliates").insert({
      user_id: stranger.userId,
      name: "Self made",
      code: `${CODE}S`,
      type: "coach",
    });
    expect(insert.error?.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test("an affiliate reads only their own row and commissions", async () => {
    const rows = await affiliate.client.from("affiliates").select("id");
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([{ id: affiliateId }]);

    const commissions = await affiliate.client
      .from("affiliate_commissions")
      .select("stripe_invoice_id");
    expect(commissions.error).toBeNull();
    expect(commissions.data).toEqual([{ stripe_invoice_id: `in_${MARK}` }]);
  });

  test("an affiliate cannot read the admin's columns on their own rows", async () => {
    // 20261204100000_affiliate_column_grants.sql
    for (const column of ["notes", "email", "stripe_account_id"]) {
      const read = await affiliate.client.from("affiliates").select(column);
      expect(read.error?.code, column).toBe(INSUFFICIENT_PRIVILEGE);
    }
    for (const column of ["stripe_transfer_id", "voided_reason"]) {
      const read = await affiliate.client
        .from("affiliate_commissions")
        .select(column);
      expect(read.error?.code, column).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test("an affiliate cannot change their own pay or commissions", async () => {
    await affiliate.client
      .from("affiliates")
      .update({ rate_bps: 9000 })
      .eq("id", affiliateId!);
    await affiliate.client
      .from("affiliate_commissions")
      .update({ status: "approved" })
      .eq("affiliate_id", affiliateId!);

    const pay = await admin
      .from("affiliates")
      .select("rate_bps")
      .eq("id", affiliateId!)
      .single();
    expect(pay.data?.rate_bps).toBe(1000);
    const status = await admin
      .from("affiliate_commissions")
      .select("status")
      .eq("affiliate_id", affiliateId!);
    expect(status.data).toEqual([{ status: "pending" }]);
  });

  test("an affiliate sees a referred player as first name + last initial", async () => {
    const read = await affiliate.client.from("affiliate_referrals").select("*");
    expect(read.error).toBeNull();
    expect(read.data).toHaveLength(1);
    expect(read.data![0]).toMatchObject({
      affiliate_id: affiliateId,
      user_id: referred.userId,
      display_name: "Pat S.",
    });
    expect(Object.keys(read.data![0]).sort()).toEqual(
      [
        "affiliate_id",
        "display_name",
        "paying",
        "plan",
        "referred_at",
        "user_id",
      ].sort(),
    );
  });

  test("codes are unique case-insensitively; invoices once", async () => {
    const dup = await admin
      .from("affiliates")
      .insert({ name: "Dup", code: CODE.toLowerCase(), type: "creator" });
    expect(dup.error?.code).toBe(UNIQUE_VIOLATION);

    const replay = await admin.from("affiliate_commissions").insert({
      affiliate_id: affiliateId,
      referred_user_id: referred.userId,
      stripe_invoice_id: `in_${MARK}`,
      plan: "player",
      invoice_amount_cents: 15000,
      commission_cents: 1500,
    });
    expect(replay.error?.code).toBe(UNIQUE_VIOLATION);
  });
});
