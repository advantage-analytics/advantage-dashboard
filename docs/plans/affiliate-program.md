# Affiliate + referral program: Phase 2 build plan

Design approved by Cj on 2026-12-03. Canvas: https://claude.ai/artifact/E4wTY7DRtbnupr3ApxdRTc
(boards are numbered below as on the canvas). This replaces the "Phase 2" outline in the
original handoff wherever they differ.

## Decisions that differ from the handoff

- **Sign-up form is unchanged.** `?ref=CODE` is kept 90 days in a cookie and saved on the
  account when it's created. No code field on `/sign-up`.
- **After onboarding**, a coach or creator link opens Settings › Plan with checkout open and
  the 30% applied, through the existing plan-intent path (`src/lib/billing/plan-intent.ts`).
  A player's invite link lands on Home as usual.
- **Typed codes go in at checkout** ("Have a code?"), shown only to an account with no code
  that has never paid (board 2b, ten states).
- **30% first month:** coach or creator code, monthly plans, first-time customers. Beta
  accounts keep it without a code through 2027-03-31 (`betaFirstMonthOpen()`, built on
  `claude/pricing-email-marketing-access-20f8fe`, commit 81ceda329). One 30% at most; yearly
  never gets it.
- **Player invites:** +1 hour each side once the friend's first payment clears. No discount,
  no toast (board 4: checkout success line, Activity tray news row, invite card, Usage line).
- **Pay per affiliate:** coach rate, higher rate and its threshold, creator fee per plan, all
  editable per affiliate (boards 5a, 5d). Lowering a rate starts 30 days later.
- **Payouts: Stripe Connect Express**, not Wise (board 5c). Affiliates add their bank and tax
  details on Stripe's form; Stripe files 1099s.
- **Settings › Affiliate** (board 7), shown when an active `affiliates` row has
  `user_id = auth.uid()`. No `is_affiliate` flag.
- **Admin affiliate pages are centred** (content column max 1192px on white). Other admin
  pages are untouched.

## Live database, checked 2026-12-03

- No `affiliates`, `affiliate_commissions` or referral tables exist.
- `users` has no `referred_by_code` / `referred_at`; it has `first_name`, `last_name`,
  `plan*`, `stripe_customer_id`, `stripe_subscription_id`, `created_at`.
- `users` UPDATE is column-scoped. The new referral columns must **not** be granted to
  `authenticated`: only the server writes them, so a player can't set their own code.
- `video_credits.source` already allows `'grant'`; `pack` may be null. There is no column that
  ties a grant to a referral, so idempotency needs one (below).
- The Stripe webhook (`src/lib/services/billing/webhook.ts`) already routes `invoice.paid`,
  `charge.refunded` and `charge.dispute.created`.
- Crons live in `vercel.json` + `src/app/api/cron/*`.

## Data model (one migration, then confirm with `list_tables`)

- `affiliates`: `id uuid pk`, `user_id uuid null unique references users on delete set null`,
  `name`, `email`, `code text not null`, unique index on `lower(code)`,
  `type text check (type in ('coach','creator','player'))`, `rate_bps int`,
  `higher_rate_bps int`, `higher_rate_threshold int`, `bounty_player_cents int`,
  `bounty_player_pro_cents int`, `pending_rate_change jsonb null` (rate + starts_at),
  `active bool default true`, `stripe_account_id text null unique`, `notes`, `created_at`.
  Player-type rows are created on demand for the invite link.
- `users`: add `referred_by_affiliate_id uuid null references affiliates`, `referred_at`.
  Write-once (trigger refuses a change once set). No grant to `authenticated`.
- `affiliate_commissions`: `id`, `affiliate_id` (index with `status`), `referred_user_id`,
  `stripe_invoice_id text unique`, `plan`, `invoice_amount_cents`, `rate_bps`,
  `commission_cents`, `status check in ('pending','approved','paid','void')`,
  `approved_at`, `paid_at`, `stripe_transfer_id`, `voided_reason`, `created_at`.
- `video_credits`: add `referral_grant_key text null unique` (e.g. `ref:<user_id>:invitee`)
  so each side's hour is granted once.
- RLS: admins all; an affiliate selects their own `affiliates` row and its commissions with
  `(select auth.uid())`. Player names reach affiliates only through one `security definer`
  function returning first name + last initial (in a non-exposed schema, `EXECUTE` revoked
  from `anon`).

## Build order (each a task with its own done-when)

1. **Migration + types** as above. Done when: tables, constraints, RLS and grants match
   this list in the live DB, and a live-DB spec shows a user can't write their own referral.
2. **Attribution.** Capture `?ref=` into a 90-day cookie in `src/proxy.ts` (refresh-only
   proxy, so set the cookie, never redirect). Save it at account creation; carry it through
   plan-intent so onboarding ends on Settings › Plan for coach/creator codes. Done when: a
   sign-up from a link is referred, a self-referral or unknown code is dropped silently.
3. **Checkout.** Code entry (2b), validation route (rate-limited), and the single 30%
   decision: `betaFirstMonthOpen() || validAffiliateCode`, monthly, first-time, once.
   Depends on the pricing branch merging first. Done when: board 2 and 2b states render and
   the price shown always matches the Stripe session.
4. **Webhook.** On `invoice.paid`: commission row by invoice id (coach rate by date,
   12-month window, tier; creator fee on the 2nd paid invoice); player-invite hours on the
   first paid invoice. Void on refund/dispute. Done when: replaying a webhook changes nothing.
5. **Approval cron.** Daily: `pending` → `approved` after 60 days if not void; apply pending
   rate changes when due.
6. **Admin** `/admin/affiliates` (5a list, 5b detail, 5c payout, 5d pay edit), centred,
   behind the existing admin guard. Payout creates Stripe transfers to Connect accounts.
7. **Settings › Affiliate** (board 7) and **Stripe Connect onboarding** (Express account
   links, "Set up payouts", "Manage in Stripe").
8. **Player side:** invite card on Settings › Plan (board 3), bonus-hour surfaces (board 4).
9. **Statement email** (board 6) through `src/lib/services/email/shell.ts`, on the 1st, only
   for affiliates with activity.
10. **Tests:** the handoff's list (attribution, self-referral, commission on paid invoice, no
    duplicate on replay, void on refund, 12-month cutoff, 15% tier, creator fee on 2nd
    invoice, bonus hours once) plus: one 30% max with beta + code, rate change after 30 days.

## Before building: Cj's steps in Stripe

- Turn on **Connect** (Express) in the Stripe Dashboard and accept its terms.
- Optional, separate: turn on **ACH Direct Debit** for college invoices.

## Not in this build

- Bank payment in player checkout (parked, canvas https://claude.ai/artifact/3LVmpLMwmGwo8VQeZ4ANHA).
- The Admin › Teams "Send invoice" flow and own pay page (designed on the same canvas, its
  own build).
- Centring the other admin pages.
