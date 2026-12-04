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
