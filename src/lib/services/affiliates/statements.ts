/**
 * The monthly statement sweep (T15 of docs/plans/affiliate-program.md, board
 * 6). On the 1st, every active coach or creator with a commission created,
 * approved or paid in the month just ended gets one statement for it. Player
 * invite rows earn hours, not commissions, so they never get one; an
 * affiliate with no activity gets no mail.
 *
 * Once per affiliate per month: `claimSend("affiliate_statement:<id>:<YYYY-MM>")`
 * before the send, so a second run (a retry, a manual call) sends nothing.
 * A send that fails gives its claim back, and the cron runs again on the 2nd
 * and 3rd, so a failed statement goes out on the next run.
 * A void row counts when it was created that month: the table keeps no void
 * date.
 *
 * Server only; the service-role client is handed in.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { readAllPages } from "@/lib/data/admin-range-read";
import {
  effectiveRateBps,
  monthKey,
  planName,
} from "@/lib/data/admin-affiliates-view";
import {
  affiliateStatementEmail,
  sendEmail,
  type AffiliateStatementPayment,
  type EmailMessage,
} from "@/lib/services/email";
import { claimSend } from "@/lib/services/notifications/should-notify";

import { payoutsReady, type PayoutStripe } from "./payout";
import { firstAndInitial } from "./referral-hours";
import type { CommissionStatus } from "./types";

interface StatementAffiliate {
  id: string;
  user_id: string | null;
  name: string;
  email: string | null;
  type: "coach" | "creator";
  rate_bps: number | null;
  higher_rate_bps: number | null;
  higher_rate_threshold: number | null;
  bounty_player_cents: number | null;
  bounty_player_pro_cents: number | null;
  stripe_account_id: string | null;
}

interface StatementCommission {
  affiliate_id: string;
  referred_user_id: string | null;
  plan: string;
  invoice_amount_cents: number;
  commission_cents: number;
  status: CommissionStatus;
  created_at: string;
  approved_at: string | null;
  paid_at: string | null;
}

interface StatementUser {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  plan: string | null;
  plan_status: string | null;
  referred_by_affiliate_id: string | null;
  referred_at: string | null;
}

export interface StatementRunResult {
  month: string;
  /** Affiliates with activity in the month. */
  due: number;
  sent: number;
  /** Already sent for this month. */
  skipped: number;
  failed: number;
  /** Due, but no address to send to. */
  noAddress: number;
}

/** The month before `now`'s, as [start, end) in UTC, and its "YYYY-MM". */
export function statementMonth(now: Date): {
  start: Date;
  end: Date;
  key: string;
} {
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { start, end, key: monthKey(start) };
}

function within(iso: string | null, start: Date, end: Date): boolean {
  if (!iso) return false;
  const at = Date.parse(iso);
  return at >= start.getTime() && at < end.getTime();
}

function sum(rows: readonly StatementCommission[]): number {
  return rows.reduce((total, row) => total + row.commission_cents, 0);
}

/** Undo a claim whose email did not go out. Logged, never thrown. */
async function releaseSend(
  admin: SupabaseClient,
  dedupeKey: string,
): Promise<void> {
  const { error } = await admin
    .from("notification_sends")
    .delete()
    .eq("dedupe_key", dedupeKey);
  if (error) {
    console.warn("[affiliate-statements] could not release a failed send", {
      dedupeKey,
      error: error.message,
    });
  }
}

export async function runAffiliateStatements(params: {
  admin: SupabaseClient;
  now?: Date;
  claim?: (key: string) => Promise<boolean>;
  /** Undo a claim whose email did not go out, so the next run sends it. */
  release?: (key: string) => Promise<void>;
  send?: (message: EmailMessage) => Promise<{ ok: boolean }>;
  /**
   * Asked whether each affiliate's payouts are set up (`payoutsReady()`).
   * Without it a stored account id counts as ready.
   */
  stripe?: PayoutStripe | null;
}): Promise<StatementRunResult> {
  const { admin } = params;
  const claim = params.claim ?? claimSend;
  const release = params.release ?? ((key: string) => releaseSend(admin, key));
  const send = params.send ?? sendEmail;
  const { start, end, key } = statementMonth(params.now ?? new Date());
  const result: StatementRunResult = {
    month: key,
    due: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    noAddress: 0,
  };

  const { data: affiliates, error } = await admin
    .from("affiliates")
    .select(
      "id, user_id, name, email, type, rate_bps, higher_rate_bps, higher_rate_threshold, bounty_player_cents, bounty_player_pro_cents, stripe_account_id",
    )
    .eq("active", true)
    .in("type", ["coach", "creator"])
    .returns<StatementAffiliate[]>();
  if (error) throw new Error(`affiliates read: ${error.message}`);
  if (!affiliates?.length) return result;

  const ids = affiliates.map((affiliate) => affiliate.id);
  // Every page: PostgREST caps a response, and a dropped row would drop an
  // affiliate's mail or understate what they are owed.
  const commissions = await readAllPages<StatementCommission>(
    admin
      .from("affiliate_commissions")
      .select(
        "affiliate_id, referred_user_id, plan, invoice_amount_cents, commission_cents, status, created_at, approved_at, paid_at",
      )
      .in("affiliate_id", ids)
      .order("id"),
    "commissions read",
  );

  const active = (row: StatementCommission) =>
    within(row.created_at, start, end) ||
    within(row.approved_at, start, end) ||
    within(row.paid_at, start, end);
  const due = affiliates.filter((affiliate) =>
    commissions.some((row) => row.affiliate_id === affiliate.id && active(row)),
  );
  result.due = due.length;
  if (due.length === 0) return result;

  const dueIds = due.map((affiliate) => affiliate.id);
  const referred = await readAllPages<StatementUser>(
    admin
      .from("users")
      .select(
        "id, email, first_name, last_name, plan, plan_status, referred_by_affiliate_id, referred_at",
      )
      .in("referred_by_affiliate_id", dueIds)
      .order("id"),
    "referred read",
  );
  const ownerIds = due
    .map((affiliate) => affiliate.user_id)
    .filter((id): id is string => id !== null);
  const { data: owners, error: ownersError } = ownerIds.length
    ? await admin
        .from("users")
        .select("id, email, first_name, last_name")
        .in("id", ownerIds)
        .returns<StatementUser[]>()
    : { data: [] as StatementUser[], error: null };
  if (ownersError) throw new Error(`owners read: ${ownersError.message}`);

  const userById = new Map(
    [...referred, ...(owners ?? [])].map((user) => [user.id, user]),
  );

  for (const affiliate of due) {
    const owner = affiliate.user_id ? userById.get(affiliate.user_id) : null;
    const to = affiliate.email?.trim() || owner?.email?.trim() || null;
    if (!to) {
      result.noAddress++;
      continue;
    }

    const mine = commissions.filter((row) => row.affiliate_id === affiliate.id);
    const players = referred.filter(
      (user) => user.referred_by_affiliate_id === affiliate.id,
    );
    const paying = players.filter(
      (user) =>
        user.plan !== null &&
        user.plan !== "free" &&
        user.plan_status === "active",
    ).length;
    const nameOf = (id: string | null) => {
      const user = id ? userById.get(id) : undefined;
      return user
        ? firstAndInitial(user.first_name, user.last_name)
        : "A player";
    };
    const thisMonth = mine.filter(
      (row) => row.status !== "void" && within(row.created_at, start, end),
    );
    const payments: AffiliateStatementPayment[] = thisMonth
      .sort((a, b) => b.commission_cents - a.commission_cents)
      .map((row) => ({
        name: nameOf(row.referred_user_id),
        plan: planName(row.plan),
        paidCents: row.invoice_amount_cents,
        earnedCents: row.commission_cents,
      }));

    const toBankCents = sum(mine.filter((row) => row.status === "approved"));
    const message = affiliateStatementEmail({
      to,
      firstName:
        owner?.first_name?.trim() || affiliate.name.split(/\s+/)[0] || null,
      month: start,
      type: affiliate.type,
      rateBps: effectiveRateBps(affiliate, paying),
      bountyPlayerCents: affiliate.bounty_player_cents,
      bountyPlayerProCents: affiliate.bounty_player_pro_cents,
      newSignups: players
        .filter((user) => within(user.referred_at, start, end))
        .map((user) => firstAndInitial(user.first_name, user.last_name)),
      paying,
      toBankCents,
      earnedCents: sum(thisMonth),
      paidSoFarCents: sum(mine.filter((row) => row.status === "paid")),
      // The mail reads this only when money is owed, so Stripe is asked
      // only then: a rerun over affiliates already mailed stays cheap.
      payoutsReady: await payoutsReady(
        toBankCents > 0 ? (params.stripe ?? null) : null,
        affiliate.stripe_account_id,
      ),
      payments,
    });

    const claimKey = `affiliate_statement:${affiliate.id}:${key}`;
    if (!(await claim(claimKey))) {
      result.skipped++;
      continue;
    }
    const sent = await send(message);
    if (sent.ok) {
      result.sent++;
    } else {
      result.failed++;
      await release(claimKey);
    }
  }

  return result;
}
