# Ask limits that follow the plan

Built 2026-11-29 (PR #870) with decision 1 as settled and 2–5 as recommended.

## The problem

Live `ask_reserve_question()` and `ask_quota()` allow **20 questions a month
for everyone** except platform admins. Nothing reads the caller's plan.

| Who                       | Promised on the landing site | `src/lib/billing/plans.ts` | What they get today |
| ------------------------- | ---------------------------- | -------------------------- | ------------------- |
| Free                      | 20                           | 20                         | 20                  |
| Player                    | Unlimited                    | 150                        | 20                  |
| Player Pro                | Unlimited                    | 300                        | 20                  |
| Starter / Program / Elite | 500 / 1,000 / 2,000, shared  | 500 / 1,000 / 2,000 pool   | 20 a person         |

Nobody is affected yet: all 106 accounts are Free and no team has a season
plan. `NEXT_PUBLIC_PLANS_ON_SALE` is set in Production, so a plan can be bought
the moment `main` deploys.

Real use so far says nothing about the right numbers: of 133 questions since
October, 130 were platform admins' (the largest month was 77). No other account
has asked more than one in a month.

## Decisions for Cj

1. **SETTLED (Cj, 2026-11-29): B, Unlimited.** Player and Player Pro see
   "Unlimited questions" and no count. 150 and 300 a month are a fair-use limit,
   enforced and never printed: not on the meter, the composer, the refusal, the
   connector's reply or the plan pages. The landing keeps Unlimited and gains the
   words "fair use". Free keeps its 20 and its segments; a team pool shows its
   count. Cost does not decide it: by `docs/llm-setup.md` a question is about
   $0.006 on Gemini (what Production runs) and $0.04 on Sonnet, so 300 is about
   $1.80 or $12 a month. Boards: "Limits by plan" on the Ask Question Allowance
   canvas (https://claude.ai/artifact/MUZjKyh5oWh4TVSjxgwvkv).
2. **Pilot teams keep 20 a person.** Recommended: no figure was ever set for
   them, and they end May 31, 2027 at the latest.
3. **Agent mode counts as 1 for now.** Decision 9 says 3, "said before it
   runs". Agent mode today is one server switch (`ASK_AGENT`), not something a
   person chooses, so charging 3 would triple every question. Build the weight
   with the choice, when there is one.
4. **The month is the calendar month** (UTC, resets on the 1st), not the
   billing date. It is what the meter says today, and a team pool needs it.
   Upgrading mid-month raises the limit at once and keeps what is used.
5. **A team pool's meter.** Today it draws one segment per question; 500 to
   2,000 cannot. Recommended: the plain bar on the boards. A layout change, so
   before/after screenshots and a yes before it is committed.

## The rule

Who pays for a question, decided in the database from what it already knows:

1. A platform admin: no limit.
2. Asked in a team's scope, the caller is a member, and the team has a
   `program_plans` row whose `starts_on`–`ends_on` includes today: the **team's
   pool**. The caller's own month is not touched.
3. Anything else: the caller's own month, by `users.plan`
   (20 / 150 / 300). A team with no plan, a pilot team, and the connector's
   personal questions land here.

A spent pool refuses; it does not fall back to the caller's own questions, so
the refusal is always about the thing named in it.

Failed payments: `users.plan` stays until Stripe's retries end (decision 7's
rule), so Ask follows it with no rule of its own.

## Database: one migration

`supabase/migrations/<next>_ask_plan_limits.sql`

- `ask_usage.program_id uuid null references programs on delete cascade`, and a
  partial index `(program_id, billing_month) where program_id is not null`.
  Null is a personal question. Cascade, not set null: a deleted team's
  questions must not land on its members' own months.
- `ask_question_cap(p_user uuid, p_program_id uuid)`, internal: no grant to
  `anon`, `authenticated` or a connector. Returns the cap and whose pool it is.
  The figures are constants here. They cannot come from the caller: a signed-in
  user can call the RPC from the browser.
- `ask_reserve_question(p_program_id uuid default null)` and
  `ask_quota(p_program_id uuid default null)` replace the zero-argument ones
  (drop, then create: an overload beside the old one would be ambiguous).
  Re-grant `authenticated` and `service_role`; `anon` stays out.
  - Counts personal questions with `program_id is null`, a pool by `program_id`.
  - Membership is checked inside. A program the caller is not in is treated as
    no program, never as an error that says it exists.
  - One advisory lock per account or per pool, never both.
  - Same answer shape plus `scope: 'personal' | 'team'`. For a paid personal
    plan `cap` comes back null with `limit_reached` beside it: null already means
    "Unlimited" to every reader, so the fair-use figure never reaches a browser.
    The refusal's message carries no figure either.
- `ask_release_question()` is unchanged: it deletes by id and user.
- The connector's write guard matches on the function's path, which does not
  change.

**Safe in either order with `main`.** Deployed code calls both functions with
no arguments, which still resolves; every account is Free, so every cap is
still 20.

Apply it the way the scouting migrations were: check the live bodies against
the repo first, one transaction, fingerprint check, then verify grants.

## Code

| File                                                            | Change                                                                                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/services/ask/ask.ts`                                   | `reserveAskQuestion()` and `spentCount()` pass the scope's program id; the refusal carries `scope`                             |
| `src/lib/services/ask/cache.ts`                                 | the replayed `done` event reads the right quota; its made-up fallback of 20 goes                                               |
| `src/app/api/ask/route.ts`                                      | passes the verified program id; `limitReached()` words it by scope                                                             |
| `src/lib/services/mcp/server.ts`                                | `ask` passes its `program_id`; same wording. `INSTRUCTIONS` and the tool text say a team's questions are its team's            |
| `src/lib/services/ask/arrival.ts`                               | confirm it still spends nothing                                                                                                |
| `src/lib/data/ask-server.ts`                                    | `getAskQuota(programId?)`, `AskQuota.scope`                                                                                    |
| `src/app/dashboard/team/ask/page.tsx`                           | passes the program; its header comment says the limit is the asker's own and is rewritten                                      |
| `src/components/dashboard/ask/ask-rail.tsx`, `ask-composer.tsx` | "Unlimited questions" for paid (the admins' block), "Fair-use limit reached" at it; the bar and "Shared by the team" on a pool |
| landing pricing page, `llms.txt` (separate PR)                  | "Unlimited, fair use"                                                                                                          |

Wording at the limit, per decision 9 ("Contact us", not a paywall). Draft, for
Cj's yes:

- Free: "You have used all 20 questions for this month." (as today)
- Player, Player Pro: "You've reached this month's fair-use limit. Ask comes
  back on Dec 1." and a Contact us button. The rail swaps "Unlimited questions"
  for "Fair-use limit reached", so the two never sit together.
- Team: notice "Your team has used this month's 1,000 questions"; refusal "Your
  team has used all 1,000 questions for this month. Contact us if you need more."

## Tests

- `tests/database/ask-plan-limits.test.mjs` (PGlite): each plan's last allowed
  question and first refused; a pool shared by two members; a pool question
  leaves the member's own month alone and the reverse; the day before, the
  first, the last and the day after a season; a non-member and a removed
  member; a pilot team; admin; release returns a pool question; two sessions at
  one left, only one passes; `anon` refused, and the cap function callable by
  nobody.
- A spec that reads the migration and fails if a figure differs from
  `ASK_QUESTIONS_PER_MONTH` / `ASK_TEAM_QUESTIONS_PER_MONTH`.
- `ask-route`, `ask-orchestration`, `ask-cache`, `mcp-route`: team scope sends
  the program, personal sends none, the 429's wording by scope.
- Component specs for the rail: Free segments, paid Unlimited and at fair use, pool bar at 2,000 and spent; and that no 150 or 300 appears in any paid response, refusal or page.
- `npm run test:database`, full gate, `/pr-check` (RLS reviewer and the Postgres
  rules both apply).

## Order

1. Cj's yes to 2–5 and the wording.
2. **If `main` is to ship first:** delete `NEXT_PUBLIC_PLANS_ON_SALE` from
   Vercel Production. Sales then open January 1, or when it is set again.
3. Migration and code in one PR into `splitstep-integration`; meter
   before/after in the PR.
4. Apply the migration, then merge, then `main`.
5. Landing PR the same day, so the two sites never disagree.
6. Set `NEXT_PUBLIC_PLANS_ON_SALE=1`, redeploy, and check one real paid account
   shows Unlimited.

About one session of work plus the gate.

## Left out

- An "Unlimited Ask questions" line on the paid plan rows in Settings › Plan and
  checkout: a new line on screens nobody has seen it on. Cj's call.
- Agent-mode weight (decision 3).
- Buying extra questions, or a pool per squad.
- Showing who on a team used what. The rows hold it; no screen asks for it.
- A per-member ceiling inside a pool: one player could spend the team's month.
  Worth adding if it happens.
