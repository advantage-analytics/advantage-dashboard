# January 2027 pricing — database stage (PR 2)

The second of five PRs for the January 2027 player lineup (catalog → **database** →
Stripe and checkout → automatic verification → emails). The catalog stage (#1002)
put the figures in `src/lib/billing/plans.ts`; this stage gives the database the
three things those figures need and it lacks: two kinds of hours, a free first
match, and a record of which matches a person checks.

Nothing here charges anyone. Stripe, the $69 match and the 10% codes are the next
PR; the upload switch and the labeller queue the one after.

## What the live database has today

- `video_credits` — extra hours, one row per purchase or grant, spent soonest
  expiry first. No kind: every hour is the same hour. One row exists (a grant).
- `processing_usage` — one row per analysed job; `paid_basis` is `plan`,
  `extra_hours`, `season` or `pilot`.
- `reserve_plan_personal_quota()` — spends the plan's hours, then credits.
- `label_review_eligibility()` — a match is offered to labellers when its usage
  row's `paid_basis` is `plan`, `season` or `pilot`.
- Affiliate commissions clear after `APPROVAL_DAYS = 60`.

## Changes

### 1. Two kinds of hours: `video_credits.kind`

`kind text not null default 'ai' check (kind in ('ai', 'verified'))`.

- The existing grant becomes `ai`.
- Player's extra hours ($5) are `ai`; Player Verified's extra hours ($35) and a
  friend's reward are `verified`. Verified hours stay verified after moving down
  a plan.
- Spending reads only the kind the match needs (below).

### 2. One verification record per match: `processing_jobs.verify`

`verify boolean not null default false`, written when the job's hours are
reserved. True means a person checks this match: every Player Verified match, a
college match, a paid $69 match, or a Player match with the switch on. This is
what the labeller queue and "Verification pending" read from now on, instead of
inferring it from how the match was paid for.

### 3. The free first match: `paid_basis = 'free_match'`

- `paid_basis` gains `free_match`.
- A partial unique index allows one live free match per account:
  `unique (account_id) where paid_basis = 'free_match' and released = false`.
  A failed or cancelled analysis releases its row and gives the match back.
- Every account has it, whatever its plan history (the December email promises
  it). It covers up to 2 hours (`FREE_MATCH_HOURS`), AI analysis only, once.

### 4. Reserving hours: `reserve_plan_personal_quota(…, p_verify boolean)`

A new last argument, default `false` so existing callers keep working.

| Account         | `p_verify` false                                                                         | `p_verify` true                                                   |
| --------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Free            | The free match if unused and the video is 2 hours or less; else AI credits; else refused | Verified credits only (a paid $69 match, from PR 3); else refused |
| Player          | Plan hours, then AI credits                                                              | Verified credits only; else refused (the upload offers to pay)    |
| Player Verified | AI credits only (allowed once the verified hours are gone)                               | Plan hours, then verified credits                                 |

`paid_basis` stays what paid: `plan`, `extra_hours`, `free_match`. The job's
`verify` is set from `p_verify`. Team reservations are untouched: a college
program's matches are verified by its plan.

### 5. Who labellers see: `label_review_eligibility()`

Eligible when the match was analysed before plans began (unchanged), when any live job for the match has `verify = true`, or when a team's season or pilot paid for it (every college match is verified). A Player match sent as AI is no longer offered. Queueing
these automatically, and the "Verification pending" state, are the automatic
verification stage (PR 4).

### 6. The friend reward

When a friend's first SUBSCRIPTION invoice is paid, the inviter gets 2 verified
hours lasting 12 months; the friend gets their 10% code discount at checkout
(PR 3) and no hour. At most 10 rewarded friends per inviter in any 12 months.
Keyed by the friend's account as today, so a replay grants nothing.

### 7. Commissions clear in 30 days

`APPROVAL_DAYS` 60 → 30 (`src/lib/services/affiliates/approvals.ts`). Code only.

## Not in this PR

- The 10%-of-revenue affiliate commission replaces today's per-plan bounties. It
  is its own change, with the admin rate edit, after the Stripe stage.
- Moving a yearly Player to Player Verified (PR 3).

## How it ships

- One migration file under `supabase/migrations/`, applied to the live project
  only after Cj approves it, through `apply_migration`. `video_credits` and
  `processing_jobs` gain columns with constant defaults, which is a metadata-only
  change in Postgres; `processing_usage` is small, so the index builds in a moment.
- `tests/plans-2027-hour-kinds-migration.spec.ts` pins the rules the SQL
  spells (the live-database specs skip against production).
- `p_verify` defaults to null, meaning "as the plan says" (Player Verified true,
  everyone else false), so today's callers need no change until the upload
  switch arrives in PR 4.
- PR 4 sends it: the last step's switch posts `verify` to `/api/splitstep/jobs`,
  which records it on the job at the claim and passes it to the reservation; a
  retry reads a recorded yes back from the row, and a resubmission carries the
  parent's. A verified job joins the labellers' To do even with Auto To-do off.
- Extra hours bought at checkout carry the buyer's plan's kind in the session
  metadata (`hour_kind`); the friend reward is written `verified`.
