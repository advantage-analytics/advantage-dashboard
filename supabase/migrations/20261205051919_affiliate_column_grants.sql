-- Affiliate program: what a signed-in account may read of the affiliate
-- tables, column by column.
--
-- 20261204060000 granted `authenticated` whole-table SELECT (and writes) on
-- `affiliates` and `affiliate_commissions`. Row security keeps an affiliate to
-- their own rows, but not to their own columns: through the API with their
-- session they could read Cj's private `notes`, the `email` and
-- `stripe_account_id` on file, and a commission's `stripe_transfer_id` and
-- `voided_reason`. Every admin read and write goes through the service role
-- (Admin › Affiliates, the webhook, the crons), so `authenticated` needs only
-- the columns an affiliate's own pages read, and no writes at all.
--
-- The admin policies stay: they still let an admin's own session see every
-- row, through these same columns.

revoke select, insert, update, delete
  on public.affiliates, public.affiliate_commissions
  from authenticated;

grant select (
  id, user_id, name, code, type, organization,
  rate_bps, higher_rate_bps, higher_rate_threshold,
  bounty_player_cents, bounty_player_pro_cents, pending_rate_change,
  active, created_at
) on public.affiliates to authenticated;

grant select (
  id, affiliate_id, referred_user_id, stripe_invoice_id, plan,
  invoice_amount_cents, rate_bps, commission_cents, status,
  approved_at, paid_at, created_at
) on public.affiliate_commissions to authenticated;
