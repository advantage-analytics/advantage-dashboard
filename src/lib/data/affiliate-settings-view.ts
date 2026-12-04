/**
 * Settings › Affiliate (board 7) as data — pure, so the words and figures can
 * be checked without a database (`tests/settings-affiliate.spec.ts`). The
 * loader is `affiliate-server.ts`; it reads with the viewer's own session.
 */

import {
  effectiveRateBps,
  money,
  nextPayoutDate,
  payAfter,
  planName,
  rateLabel,
  shortDate,
  type AffiliatePay,
} from "@/lib/data/admin-affiliates-view";
import type {
  AffiliateReferralRow,
  CommissionStatus,
  PendingRateChange,
} from "@/lib/services/affiliates/types";

/** The commission columns the page reads (RLS: the viewer's own). */
export interface OwnCommission {
  referred_user_id: string | null;
  plan: string;
  commission_cents: number;
  status: CommissionStatus;
  paid_at: string | null;
  created_at: string;
}

export interface AffiliateSettingsInput {
  code: string;
  /** The link without its scheme (`affiliateLink`). */
  link: string;
  pay: AffiliatePay;
  pending: PendingRateChange | null;
  commissions: readonly OwnCommission[];
  referrals: readonly Pick<
    AffiliateReferralRow,
    "user_id" | "display_name" | "plan" | "paying"
  >[];
}

export interface AffiliatePlayerRow {
  id: string;
  /** "Maya K." — first name and last initial, from the database function. */
  name: string;
  /** "Player", "Player Pro", or "On Free". */
  plan: string;
  /** "Jan 3", or "—" before their first paid invoice. */
  firstPaid: string;
  earned: string;
}

export interface AffiliateEarningsFigure {
  label: string;
  detail: string;
  amount: string;
}

export interface AffiliateSettingsView {
  link: string;
  code: string;
  /** "15% on new invoices · 7 players paying". */
  rateLine: string;
  /** "From Jan 9, new invoices earn 12%." when a cut is waiting. */
  scheduled: string | null;
  /** No commission yet: the Earnings card shows its empty line instead. */
  earningsEmpty: boolean;
  figures: AffiliateEarningsFigure[];
  /** The coach's higher-rate rule, in words; null without one. */
  tierNote: string | null;
  /** "9 signed up · 7 paying". */
  playersLine: string;
  players: AffiliatePlayerRow[];
}

function percent(bps: number): string {
  const value = bps / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The Earnings card's header line. */
function rateLine(pay: AffiliatePay, paying: number): string {
  const players = plural(paying, "player paying", "players paying");
  if (pay.type === "creator") {
    return `${rateLabel(pay, paying)} per player, on their 2nd invoice · ${players}`;
  }
  const bps = effectiveRateBps(pay, paying);
  return bps === null
    ? players
    : `${percent(bps)} on new invoices · ${players}`;
}

/** The higher rate, said from where the coach stands now. */
function tierNote(pay: AffiliatePay, paying: number): string | null {
  if (pay.type !== "coach") return null;
  const { rate_bps, higher_rate_bps, higher_rate_threshold } = pay;
  if (higher_rate_bps === null || higher_rate_threshold === null) return null;
  const base = rate_bps === null ? "less" : percent(rate_bps);
  if (paying >= higher_rate_threshold) {
    return `You stay on ${percent(higher_rate_bps)} while ${higher_rate_threshold} or more of your players are paying. Below that, new invoices earn ${base}.`;
  }
  return `At ${higher_rate_threshold} paying players, new invoices earn ${percent(higher_rate_bps)}. You have ${paying}.`;
}

/** What a waiting cut leads to, from when. */
function scheduledLine(
  pay: AffiliatePay,
  pending: PendingRateChange | null,
  paying: number,
): string | null {
  if (!pending) return null;
  const after = payAfter(pay, pending);
  const date = shortDate(pending.starts_at);
  if (pay.type === "creator") {
    return `From ${date}, your fee is ${rateLabel(after, paying)}.`;
  }
  const bps = effectiveRateBps(after, paying);
  const rule = tierNote(after, paying);
  return [
    bps === null ? null : `From ${date}, new invoices earn ${percent(bps)}.`,
    rule,
  ]
    .filter(Boolean)
    .join(" ");
}

function sum(rows: readonly OwnCommission[]): number {
  return rows.reduce((total, row) => total + row.commission_cents, 0);
}

export function affiliateSettingsView(
  input: AffiliateSettingsInput,
  now: Date,
): AffiliateSettingsView {
  const { pay, commissions, referrals } = input;
  const paying = referrals.filter((row) => row.paying).length;
  const counted = commissions.filter((row) => row.status !== "void");
  const of = (status: CommissionStatus) =>
    counted.filter((row) => row.status === status);

  const paid = of("paid");
  const lastPaid = paid
    .map((row) => row.paid_at)
    .filter((at): at is string => at !== null)
    .sort()
    .at(-1);

  const byPlayer = new Map<string, OwnCommission[]>();
  for (const row of counted) {
    if (!row.referred_user_id) continue;
    const list = byPlayer.get(row.referred_user_id) ?? [];
    list.push(row);
    byPlayer.set(row.referred_user_id, list);
  }

  const players = referrals
    .map((referral) => {
      const rows = byPlayer.get(referral.user_id) ?? [];
      const first = rows.map((row) => row.created_at).sort()[0];
      return {
        row: {
          id: referral.user_id,
          name: referral.display_name,
          plan: referral.plan === "free" ? "On Free" : planName(referral.plan),
          firstPaid: first ? shortDate(first) : "—",
          earned: money(sum(rows)),
        },
        cents: sum(rows),
      };
    })
    .sort((a, b) => b.cents - a.cents || a.row.name.localeCompare(b.row.name))
    .map(({ row }) => row);

  return {
    link: input.link,
    code: input.code,
    rateLine: rateLine(pay, paying),
    scheduled: scheduledLine(pay, input.pending, paying),
    earningsEmpty: commissions.length === 0,
    figures: [
      {
        label: "Pending",
        detail: "Each payment waits 60 days in case of a refund",
        amount: money(sum(of("pending"))),
      },
      {
        label: "Next payout",
        detail: `Approved, sent to your bank around ${shortDate(nextPayoutDate(now))}`,
        amount: money(sum(of("approved"))),
      },
      {
        label: "Paid to date",
        detail: lastPaid ? `Last paid ${shortDate(lastPaid)}` : "Nothing yet",
        amount: money(sum(paid)),
      },
    ],
    tierNote: tierNote(pay, paying),
    playersLine: `${referrals.length} signed up · ${paying} paying`,
    players,
  };
}
