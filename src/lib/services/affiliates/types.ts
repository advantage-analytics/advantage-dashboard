/**
 * Row types for the affiliate program's tables, hand-written to match
 * `supabase/migrations/20261204060000_affiliate_program.sql` (this repo has no
 * generated database types). Plan: docs/plans/affiliate-program.md.
 */

export type AffiliateType = "coach" | "creator" | "player";

export type CommissionStatus = "pending" | "approved" | "paid" | "void";

/**
 * A pay cut waiting out its 30 days (`pay-terms.ts`); only the fields that
 * change are present. The daily run applies it (`approvals.ts`).
 */
export interface PendingRateChange {
  rate_bps?: number | null;
  higher_rate_bps?: number | null;
  higher_rate_threshold?: number | null;
  bounty_player_cents?: number | null;
  bounty_player_pro_cents?: number | null;
  /** ISO timestamp the new rates take effect. */
  starts_at: string;
}

/** `public.affiliates`. Rates are basis points (1000 = 10%). */
export interface AffiliateRow {
  id: string;
  user_id: string | null;
  name: string;
  email: string | null;
  /** "Rivera Tennis Academy", "YouTube": shown beside the type. */
  organization: string | null;
  code: string;
  type: AffiliateType;
  rate_bps: number | null;
  higher_rate_bps: number | null;
  higher_rate_threshold: number | null;
  bounty_player_cents: number | null;
  bounty_player_pro_cents: number | null;
  pending_rate_change: PendingRateChange | null;
  active: boolean;
  stripe_account_id: string | null;
  notes: string | null;
  created_at: string;
}

/** `public.affiliate_commissions`: one row per paid invoice. */
export interface AffiliateCommissionRow {
  id: string;
  affiliate_id: string;
  referred_user_id: string | null;
  stripe_invoice_id: string;
  plan: string;
  invoice_amount_cents: number;
  rate_bps: number | null;
  commission_cents: number;
  status: CommissionStatus;
  approved_at: string | null;
  paid_at: string | null;
  stripe_transfer_id: string | null;
  voided_reason: string | null;
  created_at: string;
}

/** `public.affiliate_referrals`: a referred account as its affiliate sees it. */
export interface AffiliateReferralRow {
  affiliate_id: string;
  user_id: string;
  /** First name + last initial, e.g. "Pat S." */
  display_name: string;
  referred_at: string | null;
  /** Their plan now: "free", "player", "player-pro". */
  plan: string;
  /** On a paid plan whose status is active. */
  paying: boolean;
}

/** The referral columns on `public.users`. Server-written, write once. */
export interface UserReferralColumns {
  referred_by_affiliate_id: string | null;
  referred_at: string | null;
}
