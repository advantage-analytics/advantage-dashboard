/**
 * Admin › Affiliates (boards 5a and 5b) as data — client-safe and pure, so
 * the words and figures each row prints can be checked without a database
 * (`tests/admin-affiliates.spec.ts`). The loader is
 * `admin-affiliates-server.ts`.
 */

import { receiptAmount } from "@/lib/billing/checkout-view";
import type {
  AffiliateType,
  CommissionStatus,
  PendingRateChange,
} from "@/lib/services/affiliates/types";
import { APPROVAL_DAYS } from "@/lib/services/affiliates/approvals";

export type CommissionedType = Exclude<AffiliateType, "player">;

/** What the pay columns need from an `affiliates` row. */
export interface AffiliatePay {
  type: CommissionedType;
  rate_bps: number | null;
  higher_rate_bps: number | null;
  higher_rate_threshold: number | null;
  bounty_player_cents: number | null;
  bounty_player_pro_cents: number | null;
}

/** One row of the list (board 5a). */
export interface AdminAffiliateRow {
  id: string;
  name: string;
  type: CommissionedType;
  organization: string | null;
  code: string;
  active: boolean;
  createdAt: string;
  /** "15%", or a creator's "$50 / $100". */
  rate: string;
  /** Referred accounts on a paid plan that is active now. */
  paying: number;
  /** Earned in the current month, void left out. */
  earnedCents: number;
}

/** One commission on the detail page (board 5b). */
export interface AdminCommissionRow {
  id: string;
  /** When the invoice was paid (the row's `created_at`). */
  paidAt: string;
  /** "Maya Kim"; null when the account is gone. */
  player: string | null;
  plan: string;
  invoiceCents: number;
  rateBps: number | null;
  commissionCents: number;
  status: CommissionStatus;
  approvedAt: string | null;
  paidOutAt: string | null;
  voidedReason: string | null;
}

export interface AdminAffiliateDetail extends AdminAffiliateRow {
  email: string | null;
  /** The referral link, without its scheme: "app.example.com/sign-up?ref=X". */
  link: string;
  /** A Stripe Connect account is attached. */
  payoutsReady: boolean;
  /** Accounts that signed up with the code. */
  signedUp: number;
  /** Approved, not yet paid out. */
  nextPayoutCents: number;
  paidToDateCents: number;
  /** The first paid-out commission's payout date, or null. */
  firstPaidAt: string | null;
  commissions: AdminCommissionRow[];
  /** Every commission, when `commissions` holds fewer. */
  commissionCount: number;
  pay: AffiliatePay;
  /** A pay cut waiting out its 30 days. */
  pending: PendingRateChange | null;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT = MONTHS.map((month) => month.slice(0, 3));
const DAY_MS = 24 * 60 * 60 * 1000;

/** "$157.50", and "$0" for nothing. */
export function money(cents: number): string {
  return cents === 0 ? "$0" : receiptAmount(cents);
}

/** "$50": a whole fee without cents. */
function fee(cents: number | null): string {
  if (cents === null) return "—";
  return cents % 100 === 0 ? `$${cents / 100}` : receiptAmount(cents);
}

export function percent(bps: number): string {
  const value = bps / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

/** A coach's rate in force at `paying` paying referrals. */
export function effectiveRateBps(
  pay: AffiliatePay,
  paying: number,
): number | null {
  if (
    pay.higher_rate_bps !== null &&
    pay.higher_rate_threshold !== null &&
    paying >= pay.higher_rate_threshold
  ) {
    return pay.higher_rate_bps;
  }
  return pay.rate_bps;
}

/** The Rate column: "15%", or a creator's fee per plan, "$50 / $100". */
export function rateLabel(pay: AffiliatePay, paying: number): string {
  if (pay.type === "creator") {
    return `${fee(pay.bounty_player_cents)} / ${fee(pay.bounty_player_pro_cents)}`;
  }
  const bps = effectiveRateBps(pay, paying);
  return bps === null ? "—" : percent(bps);
}

/** Under the detail page's rate: why it is that rate. */
export function rateDetail(pay: AffiliatePay, paying: number): string {
  if (pay.type === "creator")
    return "Player / Player Verified, on the 2nd invoice";
  if (pay.higher_rate_bps === null || pay.higher_rate_threshold === null) {
    return "Every paid invoice, 12 months";
  }
  return paying >= pay.higher_rate_threshold
    ? `${pay.higher_rate_threshold}+ paying`
    : `${percent(pay.higher_rate_bps)} from ${pay.higher_rate_threshold} paying`;
}

/** "Feb 27" in UTC. */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  return `${SHORT[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "Coach · Rivera Tennis Academy"; an inactive one says since when. */
export function affiliateSubtitle(row: {
  type: CommissionedType;
  organization: string | null;
  active: boolean;
  createdAt: string;
}): string {
  const type = row.type === "coach" ? "Coach" : "Creator";
  if (!row.active) return `${type} · since ${shortDate(row.createdAt)}`;
  return row.organization ? `${type} · ${row.organization}` : type;
}

/** "Earned, March": the list's money column, named for this month. */
export function earnedHeading(now: Date): string {
  return `Earned, ${MONTHS[now.getUTCMonth()]}`;
}

/** The first of next month, UTC: when approved commissions are paid out. */
export function nextPayoutDate(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  ).toISOString();
}

/** "Player Verified" for `player-pro`, the plan's stored id. */
export function planName(plan: string): string {
  if (plan === "player-pro") return "Player Verified";
  if (plan === "player") return "Player";
  return plan;
}

/** The Status column's pill word and the line beside it. */
export function commissionStatus(
  row: AdminCommissionRow,
  now: Date,
): { label: string; detail: string } {
  switch (row.status) {
    case "pending":
      return {
        label: "Pending",
        detail: shortDate(
          new Date(
            Date.parse(row.paidAt) + APPROVAL_DAYS * DAY_MS,
          ).toISOString(),
        ),
      };
    case "approved":
      return {
        label: "Approved",
        detail: `${shortDate(nextPayoutDate(now))} payout`,
      };
    case "paid":
      return {
        label: "Paid",
        detail: row.paidOutAt ? shortDate(row.paidOutAt) : "",
      };
    case "void":
      return { label: "Void", detail: row.voidedReason ?? "" };
  }
}

/** "Rate" for a commission: "15%", or "Fee" for a creator's fixed fee. */
export function commissionRate(row: AdminCommissionRow): string {
  return row.rateBps === null ? "Fee" : percent(row.rateBps);
}

/** The month a UTC instant falls in, as "2027-03". */
export function monthKey(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "since Dec": the first payout's month. */
export function paidSince(iso: string | null): string {
  return iso ? `since ${SHORT[new Date(iso).getUTCMonth()]}` : "Nothing yet";
}

/** Sort the list: active first, then by most paying, then by name. */
export function sortAffiliates(rows: AdminAffiliateRow[]): AdminAffiliateRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      b.paying - a.paying ||
      a.name.localeCompare(b.name),
  );
}

/** The pay a waiting change leads to. */
export function payAfter(
  pay: AffiliatePay,
  pending: PendingRateChange,
): AffiliatePay {
  const next = { ...pay };
  for (const field of [
    "rate_bps",
    "higher_rate_bps",
    "higher_rate_threshold",
    "bounty_player_cents",
    "bounty_player_pro_cents",
  ] as const) {
    if (field in pending) next[field] = pending[field] ?? null;
  }
  return next;
}

/**
 * The Rate fact's line when a cut is waiting (board 5d): "12% from Jan 9",
 * or a creator's "$40 / $100 from Jan 9".
 */
export function scheduledPayLine(
  pay: AffiliatePay,
  pending: PendingRateChange | null,
  paying: number,
): string | null {
  if (!pending) return null;
  return `${rateLabel(payAfter(pay, pending), paying)} from ${shortDate(pending.starts_at)}`;
}
