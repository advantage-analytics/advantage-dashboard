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
