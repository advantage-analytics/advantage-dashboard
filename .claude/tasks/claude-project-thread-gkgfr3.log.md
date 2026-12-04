# Run log — claude/project-thread-gkgfr3

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## 2026-12-04 · T1 · done

Applied to the live DB via the Supabase MCP as `affiliate_program` (Cj approved). Catalog confirmed:
both tables have RLS with admin-all + select-own policies; anon has no grants; `authenticated`
has no UPDATE on `users.referred_by_affiliate_id` / `referred_at`; write-once trigger present;
`affiliates_private.my_referrals()` executable by authenticated, not anon; all listed indexes exist.
Behaviour proven on a scratch Postgres with stubbed auth. `tests/affiliate-rls.spec.ts` not run
(no Supabase keys in the cloud session). T3/T4 promoted to todo: pricing branch has merged.

## 2026-12-04 · T2 · done

`?ref=` → 90-day httpOnly `ref` cookie in `updateSession` (both paths, never redirects; last click
wins; `&plan=player-pro` carried). Saved via service role in `claimReferral` on `/confirm`,
`/callback` and again before onboarding stamps `onboarded_at` (only un-onboarded, unreferred
accounts; unknown/inactive/self dropped silently). Onboarding lands a coach/creator referral on
Settings › Plan (Player or Player Pro, monthly) after any landing-site plan intent. Specs:
referral-attribution, plan-intent (+ callback-login-analytics, confirm-action, live-db-target-guard
still green). affiliate-rls.spec.ts added to LIVE_DB_SPECS.

## 2026-12-04 · T3 · done (migration pending) — superseded below

`firstMonthDiscount()` is the one decision (beta OR active coach/creator referral) AND monthly AND
first-time; startCheckout's flag is `coupon !== null` from it. `POST /api/billing/checkout/code`
(applyCheckoutCode): 429 past CODE_ATTEMPTS_PER_HOUR=10 via `take_affiliate_code_attempt()`,
409 has_code/has_paid, 400/404 invalid_code, saves through claimReferral({typedAtCheckout}).
Spec: billing-checkout-code (11-row table). OpenAPI entry added; `npm run api:lint` needs the
Postman CLI, not installed in the cloud session; Redocly lint says valid. Migration
20261204070000_affiliate_code_attempts.sql NOT yet applied to prod (approval asked).

## 2026-12-04 · T3 · reworked to board 2b

The design boards were recovered from the canvas into docs/plans/affiliate-canvas/. Board 2b
differs from the task text: Apply checks a code and SAVES NOTHING; checkout checks it again
(`body.code`) and puts `affiliate_id` + `affiliate_typed` in session and subscription metadata;
the webhook (T5) saves it when the first invoice is paid, so Remove leaves no trace. Refusals:
malformed 400 / unknown 404 / own 409 / ended 410, each with board copy; 429 after
CODE_REFUSALS_PER_HOUR=5 refused codes (only refusals recorded). Checkout answer gains
`referral {affiliateType, ownerName, saved}`.

## 2026-12-04 · T4 · done

"Have a code?" in the plan checkout dialog (board 2b). View model: src/lib/billing/checkout-code-view.ts
(link / field / strip, the ten states); buildCheckoutView takes `codeEntry`, account gains `code`
(`entry` | `saved`, from `readCheckoutCode()` on Settings › Plan, Free only). The 30% follows the
server's `firstMonthGranted`; the pay step follows checkout's `firstMonthDiscount`. A typed code
rides the plan action to `/api/billing/checkout` as `code`; a refusal there re-opens the field.
Only the Settings › Plan dialog gets a code (the upload paywall does not). Specs: plan-checkout-view
(ten board-2b cases + entry rule), plan-checkout-dialog (strip drawn), billing-checkout-code
(readCheckoutCode), new plan-checkout-code-browser (needs launchOptions.executablePath
/opt/pw-browsers/chromium in the cloud session: the repo's Playwright wants chromium-1200).

## 2026-12-04 · T5 · done

src/lib/services/affiliates/commissions.ts, wired in webhook.ts. `invoice.paid` syncs first, then:
saves a typed code (subscription metadata `affiliate_typed`, billing_reason subscription_create,
guarded `is null`), then one `affiliate_commissions` row per invoice (insert, 23505 = duplicate).
Coach: rate on the invoice date (`pending_rate_change` from `starts_at`), higher rate when the
affiliate's referred users with plan_status 'active' on a paid plan >= threshold (the buyer
counts), amount = min(amount_paid, total_excluding_tax), window = paid before first paid invoice

- 12 calendar months (paid history from `stripe.invoices.list`, status paid, amount > 0; more
  than one page = past every window). Creator: bounty by plan on paid invoice #2 only. Refund
  (amount_refunded > 0) / dispute: invoice via charge.invoice or the payment intent's `invoice`
  (acacia-pinned client), voids pending/approved rows; a paid-out row is logged and left. The
  webhook answer adds `commission` only when one was written or was a duplicate.
  Spec: tests/affiliate-commissions.spec.ts (16).

## 2026-12-04 · T6 · done

src/lib/services/affiliates/invite-hours.ts, called from recordInvoiceCommission for a player
affiliate on the account's first paid invoice (paid history position 1): one-hour `grant` rows,
12 months from the invoice's paid time (`extraHoursExpiry`), keys `ref:<friend>:invitee` /
`ref:<friend>:inviter`; 23505 = replay, 23503 on the inviter side = account gone. No commission
row. Webhook answer adds `inviteHours: <new rows>`. Spec: tests/affiliate-invite-hours.spec.ts.

## 2026-12-04 · T7 · done

GET /api/cron/affiliate-approvals (vercel.json, daily 07:00 UTC) → runAffiliateApprovals
(src/lib/services/affiliates/approvals.ts): pending commissions with created_at <= now − 60 days
→ approved (approved_at = now); due pending_rate_change copied onto rate fields and cleared,
guarded on the same starts_at. cron-http-gate.spec.ts is about pg_cron gating, not this route;
the route's own checks are in tests/affiliate-approvals.spec.ts.

## 2026-12-04 · T8 · done

/admin/affiliates (list) and /admin/affiliates/[affiliateId] with loading.tsx each; MAP.md
regenerated. `AdminPage centred` (1192px, mx-auto) is the opt-in; only the two affiliate
components use it. Affiliates tab added to the admin header (board shows it). Loader
src/lib/data/admin-affiliates-server.ts (guard + admin client injectable for specs), pure view
src/lib/data/admin-affiliates-view.ts. Organisation needed a column: new migration
20261204080000_affiliate_organization.sql (NOT yet applied; the pages read `organization`, so
apply it with the T3 one before this branch ships). Payout and New affiliate buttons are left off
the header until T10/T17. The link is `<siteUrl>/sign-up?ref=CODE` (the app's proxy keeps ?ref=;
the landing site's root may not). Not checked in a browser: admin pages need a signed-in admin.

## 2026-12-04 · T9 · done

Edit pay dialog on /admin/affiliates/[affiliateId] (affiliate-pay-dialog.tsx) → server action
saveAffiliatePay (src/app/admin/affiliates/actions.ts) → updateAffiliatePay in
src/lib/services/affiliates/pay-terms.ts, which checks admin before touching the service-role
client. Raises apply at once; a cut waits in pending_rate_change with starts_at 30 days out. A
raised higher-rate threshold counts as a cut. A new edit replaces any change already waiting.
PendingRateChange now carries the bounty fields; ratesOn/approvals read every pay field. The Rate
figure shows the waiting change ("12% from Jan 9"). Not built: board 5d's "they get an email now"
(belongs with T15's mailer). Spec: tests/admin-affiliate-pay.spec.ts.

## 2026-12-04 · T11 · done

/dashboard/settings/affiliate (page + loading.tsx, MAP.md). settings/layout.tsx is now a server
component that reads `isSettingsAffiliate()` and renders the old client layout as
`SettingsShell`; the rail filters through `visibleSettingsSections({hasTeam, isAffiliate})`.
Reads (src/lib/data/affiliate-server.ts) use the cookie-auth client only: own active coach/creator
row (filtered on user_id, since an admin session reads every row), own commissions, and
`affiliate_referrals`. The board's Plan column and "N paying" needed the referred player's plan,
which RLS hides, so new migration 20261204090000_affiliate_referrals_plan.sql adds `plan` and
`paying` to my_referrals() (NOT yet applied; affiliate-rls.spec's column list updated). Payouts
card left for T12; the board's "(terms)" link left out (no affiliate terms page yet). CopyLink is
shared now (components/dashboard/shared/copy-link.tsx). Spec: tests/settings-affiliate.spec.ts.

## 2026-12-04 · T13 · done

Invite card (components/dashboard/settings/invite-card.tsx) last in PlanSettings, passed only when
the active workspace is personal (plan/page.tsx; a failed read drops the card). The player-type
row is made on demand by ensureInviteAffiliate (src/lib/services/affiliates/invite.ts, service
role): code FIRSTNAME-XXXX from an unambiguous alphabet, retried on 23505, re-read on a race
(user_id is unique). A coach/creator gets no card. Friends come from `affiliate_referrals` and the
hours from the viewer's own `ref:%:inviter` video_credits rows (invite-server.ts, cookie client).
Only shown in the new-plans branch (PlanSettings), not the beta's PersonalPlan. "Referral terms"
link left out (no page). Spec: tests/invite-card.spec.ts.

## 2026-12-04 · T14 · done

src/lib/services/affiliates/referral-hours.ts reads the viewer's `ref:%` video_credits rows (own
session); inviter-side names come from `affiliate_referrals`, the friend's inviter name via the
service role keyed on the friend's own id (readInviterName). Checkout success: purchaseNote(result,
invitedBy) says "You're on Player. 6 hours this month, 1 of them from Jordan L.'s invite." for a
first plan when readCheckoutInviter finds a player invite whose hour is still to come or <1 day
old; coach/creator codes and upgrades keep today's line. Activity tray: ReferralRow (Gift glyph,
grey, links to Usage, never lights the dot), personal workspace, last 14 days, via
getReferralNews. Usage: usageCardView({referral}) → "Extra: 1h, from inviting Maya K. · Expires …".
No toast. Not built: board 4's "strip shows once on the next Plan visit if the webhook lands
later" (needs a seen-flag). Specs: tests/referral-hours.spec.ts, tests/activity-tray-rows.spec.ts.

## 2026-12-04 · T15 · done

affiliateStatementEmail (email/templates/affiliate-statement.ts, exported + listed in index.ts),
signed by Cj (OUTREACH_FROM, reply-to team@). Three variants: money going out, waiting for bank
details (no stripe_account_id → "Set up payouts", links to Settings › Affiliate until T12), nothing
to pay out. runAffiliateStatements (services/affiliates/statements.ts) via GET
/api/cron/affiliate-statements, vercel.json "0 8 1 * *" (after the 07:00 approvals run). Activity
= a commission created, approved or paid last month; void counted only by created_at (no void
date column). Once per affiliate per month via claimSend("affiliate_statement:<id>:<YYYY-MM>").
Until T12 ships every statement with money owed reads "waiting for your bank details".
"Earned in March … pays out in May" follows the board. Spec: tests/affiliate-statement-email.spec.ts.

## 2026-12-04 · T17 · done

New affiliate button in the list header → NewAffiliateDialog (PilotDialog, CountPills Coach /
Creator, underline Fields incl. Organization) → addAffiliate action → createAffiliate
(services/affiliates/create.ts): admin re-checked before the service role, defaults coach
10% / 15% from 5, creator $50 / $100 (switching type resets pay), code checked case-insensitively
with `_` escaped plus the 23505 fallback, account lookup by exact email sets user_id only on one
match; an account that already has a row (e.g. a player invite) is refused with a field error.
Opens the new affiliate's page after saving. Board's live "Available" hint not built (checked on
save). Payout setup email is T12's. Spec: tests/admin-affiliate-create.spec.ts.

## 2026-12-04 · T16 · done

tests/affiliate-program.spec.ts: the comment table maps every step-10 case to a spec file and
test title, and two tests check the map (each title still exists in its file, and the table and
the map agree). "One 30% max with beta + code" is listed as T3 (parked). The one gap was the
day-29/day-30 case: new "a lowered rate is not used on day 29 and is used from day 30" in
tests/affiliate-commissions.spec.ts runs planPayChange's pending cut through the webhook on both
days. All affiliate specs: 109 passed, 9 skipped (live-DB RLS spec).
