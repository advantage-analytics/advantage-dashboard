# Tasks — claude/project-thread-gkgfr3

> Scope: Affiliate + referral program (Phase 2) from docs/plans/affiliate-program.md: data model and RLS, ?ref= attribution, checkout code and the single 30%, commissions and approvals, admin affiliates, Settings › Affiliate with Stripe Connect, player invites, statement email. Design boards: docs/plans/affiliate-canvas/.

Run one with `/task-next`. To drain the file, loop a plain-text instruction —
**not** `/loop /task-next`, which a scheduled fire cannot invoke:

> `/loop Read .claude/skills/task-next/SKILL.md and follow it exactly — run one task from this branch's queue; do not add, edit, or reorder tasks; then stop.`

Append freely while it runs: the queue is re-read at the start of every
iteration, and the runner only ever rewrites a task's `status:` line.
Mark a task `next` to jump the queue.

Status values: `todo` (eligible to run), `next` (jump the queue), `doing` /
`done` / `blocked` (written by the runner around a dispatch), and `later`
(deferred — `/task-next`'s picker never selects it, so a loop drain skips
straight past it; promote a task to `todo` by hand once it's actually
ready).

## T1 · Add affiliate tables, referral columns and RLS

- **status:** todo
- **model:** fable
- **files:** (guess) supabase/migrations/<timestamp>_affiliate_program.sql (new), tests/affiliate-rls.spec.ts (new, on tests/fixtures/live-db.ts), src/lib/services/affiliates/types.ts (new, hand-written row types)
- **done when:**
  - [ ] One migration creates `affiliates` and `affiliate_commissions` with the columns, checks and indexes listed under "Data model" in docs/plans/affiliate-program.md (unique index on `lower(code)`, `type` and `status` checks, unique `stripe_invoice_id`, unique `stripe_account_id`, index on `affiliate_id, status`), and adds `users.referred_by_affiliate_id`, `users.referred_at` and unique `video_credits.referral_grant_key`
  - [ ] A trigger in that migration refuses any change to `users.referred_by_affiliate_id` once it is set, and the migration grants no UPDATE on the two new `users` columns to `authenticated`
  - [ ] RLS is enabled on both new tables: admins all; an affiliate may SELECT only their own `affiliates` row and its commissions, written with `(select auth.uid())`; no write policy for non-admins
  - [ ] A `security definer` function in a non-exposed schema returns first name and last initial for an affiliate's referred users, with EXECUTE revoked from `anon`
  - [ ] A live-DB spec asserts a signed-in user's update of their own `referred_by_affiliate_id` is refused, a user with no affiliate row reads zero rows from both tables, and a second service-role write over a set referral is refused
- **notes:** Source of truth is docs/plans/affiliate-program.md. The plan also asks for the migration to be applied and confirmed with the Supabase MCP `list_tables`; that proof lives outside the diff, so put the confirmation in the commit message. Live-DB specs skip against the production project unless `LIVE_DB_ALLOW_PROD=1`; never set that in a gate or loop (AGENTS.md). New functions outside `public` get no grant beyond their owner, so add the grant the affiliate read path needs. There is no generated DB types file in this repo.

## T2 · Capture `?ref=` and save the referral at account creation

- **status:** todo
- **model:** opus
- **needs:** T1
- **files:** (guess) src/lib/supabase/middleware.ts (src/proxy.ts only delegates here), src/lib/billing/referral.ts (new), src/app/(auth)/callback/route.ts, src/app/(auth)/confirm/actions.ts, src/lib/billing/plan-intent.ts, src/lib/billing/plan-intent-server.ts, src/app/onboarding/actions.ts, tests/referral-attribution.spec.ts (new), tests/plan-intent.spec.ts
- **done when:**
  - [ ] A page request carrying `?ref=CODE` gets a referral cookie with a 90-day max-age and is never redirected by the proxy; a spec asserts the cookie name, the max-age and a non-redirect response
  - [ ] At account creation the server writes `referred_by_affiliate_id` and `referred_at` with the service-role client, matching the code case-insensitively against active affiliates; a spec covers it
  - [ ] An unknown code, an inactive affiliate and a self-referral each write nothing and surface no error; a spec covers all three
  - [ ] With a coach or creator referral, onboarding ends on `/dashboard/settings/plan` with checkout opening on Player, monthly (or Player Pro when the link carried `&plan=player-pro`); with a player referral or none it ends on Home; tests/plan-intent.spec.ts covers all three
  - [ ] The diff adds no code field to src/app/(auth)/sign-up/page.tsx
- **notes:** The proxy is refresh-only: set the cookie, never redirect. Decided (Cj, 2026-12-03, board 1b in docs/plans/affiliate-canvas/Arrival.html): a coach/creator link opens Player, monthly unless `&plan=` names another plan. Self-referral means the affiliate's `user_id` is the new account, or the affiliate's email matches the new account's email. Board 1: docs/plans/affiliate-canvas/SignUp.html.

## T3 · Add code validation route and the single 30% decision

- **status:** later
- **model:** fable
- **needs:** T1, T2
- **files:** (guess) src/app/api/billing/checkout/code/route.ts (new), src/lib/services/billing/checkout.ts, src/lib/services/billing/http.ts, src/lib/billing/referral.ts, openapi/advantage-api.yaml, tests/billing-checkout.spec.ts, tests/billing-checkout-code.spec.ts (new), tests/fixtures/fake-billing.ts
- **done when:**
  - [ ] A signed-in-only route validates a typed code and answers 429 once a caller passes a limit named as a constant in the diff; a spec covers the 429
  - [ ] A typed code is accepted only for an account with no saved code that has never paid, and an accepted code is saved through the same write-once server path as T2; a spec covers the refusals
  - [ ] One function decides the first-month 30%: `(betaFirstMonthOpen() || valid coach or creator code on the account)` and monthly and first-time customer; a spec table shows yearly never gets it and beta plus code yields exactly one coupon in the session's `discounts`
  - [ ] The discount flag in the checkout answer comes from the same call that builds the Stripe session; a spec asserts the two agree in every case of that table
  - [ ] openapi/advantage-api.yaml describes the new route and `npm run api:lint` passes
- **notes:** Blocked: `betaFirstMonthOpen()` lives on `claude/pricing-email-marketing-access-20f8fe` (commit 81ceda329), which must be merged into `splitstep-integration` and reach this branch first. Promote to `todo` by hand after that. The repo has no rate-limiting layer yet (see the header of src/app/api/programs/search/route.ts), so this task chooses one. Carries step 10's "one 30% max with beta + code" test. A player's invite code is accepted too but never changes the price.

## T4 · Add "Have a code?" entry to plan checkout

- **status:** later
- **model:** opus
- **needs:** T3
- **files:** (guess) src/components/dashboard/billing/plan-checkout-dialog.tsx, src/components/dashboard/billing/checkout-panel.tsx, src/lib/billing/checkout-view.ts, src/lib/billing/payment-summary.ts, tests/plan-checkout-view.spec.ts, tests/plan-checkout-dialog.spec.ts, tests/fixtures/plan-checkout-harness.tsx
- **routes:** /dashboard/settings/plan
- **done when:**
  - [ ] The "Have a code?" entry renders only when the view model says the account has no saved code and has never paid; tests/plan-checkout-view.spec.ts covers has-code, has-paid and neither
  - [ ] After a valid coach or creator code on a monthly plan, the first-month price shown is the one in the server's checkout answer and is not computed in the component; a spec asserts it
  - [ ] An invalid code, a yearly plan and a rate-limited answer each show their own message and leave the shown price unchanged; a spec covers all three
  - [ ] tests/plan-checkout-view.spec.ts has one named case per board-2b state, ten in all, each titled with the state it covers
- **notes:** Blocked behind T3 and the pricing branch. Boards 2 and 2b: docs/plans/affiliate-canvas/Checkout.html and CheckoutCode.html (the ten states and their copy). Load the advantage-analytics-design skill before UI work.

## T5 · Write and void affiliate commissions from the Stripe webhook

- **status:** todo
- **model:** fable
- **needs:** T1, T2
- **files:** (guess) src/lib/services/billing/webhook.ts, src/lib/services/affiliates/commissions.ts (new), tests/billing-webhook.spec.ts, tests/affiliate-commissions.spec.ts (new), tests/fixtures/fake-billing.ts
- **done when:**
  - [ ] `invoice.paid` for a user referred by a coach affiliate writes one `affiliate_commissions` row keyed by `stripe_invoice_id`, with `rate_bps` the rate in effect on the invoice date and `commission_cents` derived from `invoice_amount_cents`; a spec asserts the values
  - [ ] No row is written for an invoice more than 12 months after the referred user's first payment, and `higher_rate_bps` applies once `higher_rate_threshold` is reached; a spec covers both sides of each edge
  - [ ] A creator affiliate gets a fixed-fee row (`bounty_player_cents` or `bounty_player_pro_cents` by plan) on the referred user's second paid invoice only; a spec shows none on the first or third
  - [ ] `charge.refunded` and `charge.dispute.created` set the matching commission to `void` with a `voided_reason`; a spec covers both events
  - [ ] Delivering any of these events twice leaves row count and values unchanged; a spec replays each
- **notes:** The webhook already routes `invoice.paid`, `charge.refunded` and `charge.dispute.created`. Decided (Cj, 2026-12-03): `higher_rate_threshold` counts the affiliate's referred users with an active paid subscription when the invoice is paid ("5+ paying"). The pricing branch also edits billing code, so expect a merge in webhook.ts or checkout.ts.

## T6 · Grant player-invite bonus hours on the first paid invoice

- **status:** todo
- **model:** opus
- **needs:** T5
- **files:** (guess) src/lib/services/billing/webhook.ts, src/lib/services/affiliates/invite-hours.ts (new), tests/affiliate-invite-hours.spec.ts (new)
- **done when:**
  - [ ] The first paid invoice of a user referred by a player-type affiliate inserts two one-hour `video_credits` rows with `source = 'grant'`, one per side, with distinct `referral_grant_key` values of the form `ref:<user_id>:invitee` and `ref:<user_id>:inviter`; a spec asserts both rows
  - [ ] A second paid invoice, or a replay of the first, grants nothing more and does not fail the webhook; a spec covers both
  - [ ] A player-type referral writes no `affiliate_commissions` row; a spec asserts it
- **notes:** Shares the referred-user lookup T5 adds to the `invoice.paid` path. No discount and no toast for player invites. Bonus hours last 12 months like extra hours.

## T7 · Add the daily affiliate approval cron

- **status:** todo
- **model:** opus
- **needs:** T1
- **files:** (guess) vercel.json, src/app/api/cron/affiliate-approvals/route.ts (new, modelled on src/app/api/cron/first-upload-nudges/route.ts), src/lib/services/affiliates/approvals.ts (new), tests/affiliate-approvals.spec.ts (new), tests/cron-http-gate.spec.ts
- **done when:**
  - [ ] vercel.json has a daily cron for the new route, and the route answers 401 unless `authorizeCronRequest` passes
  - [ ] `pending` commissions 60 or more days old become `approved` with `approved_at` set, while `void` rows and younger rows are untouched; a spec with an injected clock covers day 59 and day 60
  - [ ] A `pending_rate_change` whose `starts_at` has passed is copied onto the affiliate's pay fields and cleared, and a future one is left alone; a spec covers both
  - [ ] A second run with the same clock changes nothing; a spec asserts it

## T8 · Build admin affiliates list and detail pages

- **status:** todo
- **model:** opus
- **needs:** T1
- **files:** (guess) src/app/admin/affiliates/(list)/page.tsx + loading.tsx (new), src/app/admin/affiliates/[id]/page.tsx + loading.tsx (new), src/lib/data/admin-affiliates-server.ts (new), src/components/admin/affiliates/ (new), src/components/admin/admin-page.tsx, src/components/admin/admin-header.tsx, src/lib/data/admin-nav-server.ts, MAP.md, tests/admin-affiliates.spec.ts (new), tests/admin-routes.spec.ts, tests/admin-loading-routes.spec.ts
- **routes:** /admin/affiliates, /admin/affiliates/[id]
- **done when:**
  - [ ] Both routes sit under src/app/admin/ so the layout's `requireAdminOrNotFound()` gates them, each has a loading.tsx, and MAP.md's generated route table lists both
  - [ ] Both pages cap their content column at 1192px and centre it through an opt-in the diff adds; no other admin page's markup or classes change
  - [ ] The list renders one row per coach or creator affiliate (name with type and organisation, code, rate, paying count, earned this month) linking to its detail page; a spec with fixture rows asserts the rendered markup
  - [ ] The detail page shows the link with Copy, rate, paying count, next payout, paid to date, and the commissions list with status, including void rows; a spec asserts it
  - [ ] With no affiliates the list renders an empty state; a spec asserts it
- **notes:** Boards 5a and 5b: docs/plans/affiliate-canvas/AdminList.html and AdminDetail.html. Load the advantage-analytics-design skill first (v3 table laws, row-click law). Run `npm run map` after adding the routes. Only the affiliate pages are centred. The "New affiliate" form is T17.

## T9 · Add per-affiliate pay editing with delayed rate cuts

- **status:** todo
- **model:** opus
- **needs:** T8
- **files:** (guess) src/app/admin/affiliates/actions.ts (new), src/components/admin/affiliates/affiliate-pay-form.tsx (new), src/app/admin/affiliates/[id]/page.tsx, src/lib/services/affiliates/pay-terms.ts (new), tests/admin-affiliate-pay.spec.ts (new)
- **routes:** /admin/affiliates/[id]
- **done when:**
  - [ ] A server action updates `rate_bps`, `higher_rate_bps`, `higher_rate_threshold`, `bounty_player_cents` and `bounty_player_pro_cents` for one affiliate and re-checks admin itself; a spec shows a non-admin caller is refused
  - [ ] A raise applies at once; lowering any of those fields leaves it unchanged and writes `pending_rate_change` with the new values and a `starts_at` 30 days out; a spec covers both
  - [ ] After a lowering, the detail page shows the scheduled change and its start date; a spec asserts the rendered markup
  - [ ] Out-of-range input (negative cents, bps outside 0 to 10000, threshold below 1) is rejected with a field error and writes nothing; a spec covers it
- **notes:** Board 5d: docs/plans/affiliate-canvas/AdminRates.html. Decided (Cj, 2026-12-03): the 30-day delay covers any pay cut, creator fees included. Affiliate creation is T17.

## T10 · Build admin payout page with Stripe Connect transfers

- **status:** later
- **model:** fable
- **needs:** T8, T12
- **files:** (guess) src/app/admin/affiliates/payout/page.tsx + loading.tsx (new), src/app/admin/affiliates/actions.ts, src/lib/services/affiliates/payout.ts (new), MAP.md, tests/affiliate-payout.spec.ts (new), tests/fixtures/fake-billing.ts
- **routes:** /admin/affiliates/payout
- **done when:**
  - [ ] The page lists each affiliate's sum of `approved` unpaid commissions; an affiliate with no `stripe_account_id` is shown as not set up and left out of the action; a spec asserts both
  - [ ] The payout action creates one Stripe transfer per affiliate to its `stripe_account_id` for that sum, with an idempotency key derived from the commissions it covers; a spec against the fake asserts destination, amount and key
  - [ ] After a successful transfer those commissions are `paid` with `paid_at` and `stripe_transfer_id`; a failed transfer leaves them `approved`; a spec covers both
  - [ ] Running the action twice transfers once; a spec asserts it
  - [ ] The action re-checks admin and never includes `pending` or `void` rows; a spec asserts it
- **notes:** Blocked: Cj must turn on Connect (Express) in the Stripe Dashboard and accept its terms first, and T12 must have put real `stripe_account_id` values on affiliates. Board 5c: docs/plans/affiliate-canvas/AdminPayout.html. Stripe Connect Express, not Wise. Specs use the fake only; no live transfer in a test.

## T11 · Build Settings › Affiliate page

- **status:** todo
- **model:** opus
- **needs:** T1
- **files:** (guess) src/app/dashboard/settings/affiliate/page.tsx + loading.tsx (new), src/app/dashboard/settings/layout.tsx, src/components/dashboard/settings/settings-navigation.tsx, src/components/dashboard/settings/affiliate-settings.tsx (new), src/lib/data/affiliate-server.ts (new), MAP.md, tests/settings-affiliate.spec.ts (new)
- **routes:** /dashboard/settings/affiliate
- **done when:**
  - [ ] The Settings navigation shows "Affiliate" only when an active coach or creator `affiliates` row has the signed-in user's id (a player-type invite row never shows it); the diff adds no `is_affiliate` flag; a spec covers shown, hidden and player-row-only
  - [ ] A direct visit without such a row does not render the page; a spec asserts it
  - [ ] The page shows the affiliate's link and code and its commission totals by status, read with the cookie-auth client in src/lib/supabase/server.ts and not the service-role client
  - [ ] Referred people appear as first name and last initial only, through T1's function; a spec asserts no full last name or email is in the rendered markup
  - [ ] The route has a loading.tsx and an empty state for an affiliate with no commissions; a spec asserts the empty state
- **notes:** Board 7: docs/plans/affiliate-canvas/AffiliateSettings.html. Decided (Cj, 2026-12-03): coach and creator affiliates only. Run the widget-states skill on the new cards and `npm run map` for the route. Payout buttons come in T12.

## T12 · Add Stripe Connect Express onboarding for affiliates

- **status:** later
- **model:** opus
- **needs:** T11
- **files:** (guess) src/app/api/billing/connect/route.ts (new) or a server action beside the page, src/lib/services/affiliates/connect.ts (new), src/components/dashboard/settings/affiliate-settings.tsx, openapi/advantage-api.yaml, tests/affiliate-connect.spec.ts (new), tests/fixtures/fake-billing.ts
- **routes:** /dashboard/settings/affiliate
- **done when:**
  - [ ] "Set up payouts" creates an Express account for the caller's own affiliate row when `stripe_account_id` is null, stores the id and returns an account-link URL; a caller with no affiliate row is refused; a spec against the fake covers both
  - [ ] A second call reuses the stored account and creates no new one; a spec asserts it
  - [ ] Once Stripe reports the account can receive payouts, the page shows "Manage in Stripe" in place of "Set up payouts"; a spec covers both states
  - [ ] The account link's return and refresh URLs point at `/dashboard/settings/affiliate`, and the diff adds no bank or tax input of our own
- **notes:** Blocked: Cj must turn on Connect (Express) in the Stripe Dashboard and accept its terms first. It can be built against the fake before then; it is `later` because nothing can be exercised until Connect is on. Affiliates enter bank and tax details on Stripe's form; Stripe files 1099s.

## T13 · Add the invite card to Settings › Plan

- **status:** todo
- **model:** opus
- **needs:** T1, T2
- **files:** (guess) src/components/dashboard/settings/plan-settings.tsx, src/components/dashboard/settings/invite-card.tsx (new), src/lib/services/affiliates/invite.ts (new), src/lib/billing/plan-page-view.ts, src/app/dashboard/settings/plan/page.tsx, tests/invite-card.spec.ts (new)
- **routes:** /dashboard/settings/plan
- **done when:**
  - [ ] Settings › Plan renders an invite card with the signed-in user's invite link; a spec asserts the link carries their code as `?ref=`
  - [ ] The player-type `affiliates` row behind the link is created on demand on the server with a unique code, and a second load reuses it; a spec asserts one row after two loads
  - [ ] The card shows how many invited friends have paid and the hours earned, read from the inviter-side `video_credits` rows; a spec covers zero and one
  - [ ] The card's copy states one hour each once the friend's first payment clears and mentions no discount
- **notes:** Board 3: docs/plans/affiliate-canvas/Invite.html (personal workspace only, last card on the page). The on-demand row is a server write (users cannot write `affiliates`). Load the advantage-analytics-design skill and run widget-states on the card.

## T14 · Show bonus hours on checkout success, Activity tray and Usage

- **status:** todo
- **model:** opus
- **needs:** T6, T13
- **files:** (guess) src/components/dashboard/billing/plan-checkout-dialog.tsx, src/components/dashboard/activity/activity-tray.tsx, src/lib/data/activity-server.ts, src/components/dashboard/settings/personal-usage-card.tsx, src/app/dashboard/settings/usage/page.tsx, tests/activity-tray-rows.spec.ts, tests/plan-checkout-dialog.spec.ts, tests/usage-format.spec.ts
- **routes:** /dashboard/settings/plan, /dashboard/settings/usage, /dashboard
- **done when:**
  - [ ] Checkout success shows a bonus-hour line when the paying account was referred by a player invite and omits it otherwise; a spec covers both
  - [ ] The Activity tray renders a news row for a referral hour (built like the existing JoinRow: grey glyph, no trailing word, never lights the dot), for the inviter; tests/activity-tray-rows.spec.ts covers it
  - [ ] Settings › Usage names a referral hour in the line under the meter when a `video_credits` row has a `referral_grant_key`, and says nothing extra otherwise; a spec covers both
  - [ ] The diff adds no toast for the grant
- **notes:** Board 4: docs/plans/affiliate-canvas/BonusHour.html. The invite card is T13. Use the trace-route skill before editing, since several dashboard components share names.

## T15 · Send the monthly affiliate statement email

- **status:** todo
- **model:** opus
- **needs:** T5
- **files:** (guess) src/lib/services/email/templates/affiliate-statement.ts (new), src/lib/services/affiliates/statements.ts (new), src/app/api/cron/affiliate-statements/route.ts (new), vercel.json, tests/affiliate-statement-email.spec.ts (new, modelled on tests/plans-2027-notice-email.spec.ts), tests/cron-http-gate.spec.ts
- **done when:**
  - [ ] The statement is built through src/lib/services/email/shell.ts; a spec asserts the rendered HTML carries the month, the amount going to the bank, earned this month and paid so far
  - [ ] vercel.json has a cron on the 1st of the month for the new route, and the route answers 401 unless `authorizeCronRequest` passes
  - [ ] The sweep mails only active coach or creator affiliates with at least one commission created, approved, paid or voided in the previous calendar month; a spec covers one with activity and one without
  - [ ] A second sweep for the same month sends nothing again; a spec asserts it
- **notes:** Board 6: docs/plans/affiliate-canvas/Email.html (final copy, including the other-month variants). Read docs/email-system.md first. Player-type rows earn hours, not commissions, so they never get a statement.

## T16 · Close the affiliate test list

- **status:** todo
- **model:** opus
- **needs:** T2, T5, T6, T7, T9
- **files:** (guess) tests/affiliate-program.spec.ts (new), plus gaps in tests/referral-attribution.spec.ts, tests/affiliate-commissions.spec.ts, tests/affiliate-invite-hours.spec.ts, tests/affiliate-approvals.spec.ts
- **done when:**
  - [ ] A comment table at the top of tests/affiliate-program.spec.ts maps every case in step 10 of docs/plans/affiliate-program.md to a spec file and test title that exists in the tree
  - [ ] Named tests cover attribution from a link and a dropped self-referral
  - [ ] Named tests cover commission on a paid invoice, no duplicate on replay and void on refund
  - [ ] Named tests cover the 12-month cutoff, the higher-rate tier and the creator fee on the second invoice
  - [ ] Named tests cover bonus hours granted once, and a lowered rate that is not used on day 29 and is used from day 30 for a commission on an invoice of that date
- **notes:** Each earlier task ships its own specs; this one fills gaps and proves the list is complete. The "one 30% max with beta + code" case is carried by T3, which is `later`; list it in the table as "T3" so this task does not wait on the pricing branch.

## T17 · Add the New affiliate form to the admin list

- **status:** todo
- **model:** opus
- **needs:** T8
- **files:** (guess) src/app/admin/affiliates/actions.ts, src/components/admin/affiliates/new-affiliate-dialog.tsx (new), src/app/admin/affiliates/(list)/page.tsx, tests/admin-affiliate-create.spec.ts (new)
- **routes:** /admin/affiliates
- **done when:**
  - [ ] A server action creates a coach or creator `affiliates` row from type, name, email and code, re-checks admin itself, and a spec shows a non-admin caller is refused
  - [ ] Pay fields default to coach 10% / 15% from 5 paying, or creator $50 / $100, and can be changed before saving; a spec asserts the stored defaults for each type
  - [ ] A code already in use (case-insensitive) is refused with a field error and writes nothing; a spec covers it
  - [ ] An optional "Their Advantage account" lookup by email sets `user_id` when it matches exactly one user and leaves it null otherwise; a spec covers match and no match
- **notes:** Board 5a's dialog: docs/plans/affiliate-canvas/AdminList.html (440px Dialog v3, underline fields, Cancel + "Add affiliate"). Sending the Stripe payout setup email is T12's concern; this task only creates the row.
