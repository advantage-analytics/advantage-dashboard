---
name: pr-check
description: Run the full pre-merge gate on the current branch — lint, typecheck, tests, then quality and safety review via /simplify, the vercel-react-best-practices skill, this project's guardrail subagents, and an eyes-on pass that opens every changed page in a headless browser. Use before opening a PR or merging to main. .github/workflows/ci.yml runs the same lint/typecheck/test trio on every PR and push, but only this skill runs the review stages.
disable-model-invocation: true
argument-hint: "[optional: 'full' to force every reviewer at full effort, or a scope like 'ui only']"
---

# Pre-merge check

**`.github/workflows/ci.yml` runs lint, typecheck, format:check and the test
suite on every PR and on pushes to `main`/`splitstep-integration`** — but it
runs no review stage. `/simplify`, the guardrail subagents, and `code-review`
only run here. Do not skip a stage because the diff "looks small" — the
failure modes this catches are the silent kind.

**`/pr-check full` is the paranoid mode.** It raises `code-review` from
`medium` to `high`. That is now its whole effect: the guardrail reviewers run
on every `/pr-check`, `full` or not, so there is no longer a coverage
difference between the two modes — only a depth one. Use it at the
merge-to-`main` moment, or when the branch carries hand-made commits you want
swept twice.

## What to review — read this before stage 1

**A clean working tree means the work is committed, not that there is nothing
to review.** `/task-next` commits every task it completes, so by the time you
run this the tree is usually clean. Reviewing "the current diff" would then
find nothing and report green over a whole branch of unreviewed work — the
worst failure a gate can have.

Pick the target before you start, and say which you picked:

- **Working tree dirty** — review `git diff HEAD` **and**
  `git ls-files --others --exclude-standard`. The second command is required:
  `git diff HEAD` never shows untracked files, so uncommitted work that is
  entirely new files would otherwise review as nothing.
- **Working tree clean** — review the branch range:

```bash
base=$(git merge-base HEAD splitstep-integration) || { echo "no merge base — stop"; exit 1; }
[ "$base" != "$(git rev-parse HEAD)" ] || { echo "base == HEAD: range is empty — stop"; exit 1; }
git diff "$base"...HEAD --stat
```

**`base == HEAD` means you are standing on `splitstep-integration` itself**,
and the range is empty — `merge-base` against your own branch is yourself.
That is not "nothing to review"; it is the branch-range framing not applying.
Stop, pick an explicit target, and say which you picked:

- `HEAD^1..HEAD` — what the most recent merge brought in. Usually the right
  target right after merging a feature branch.
- Everything on this branch not yet in `main` — the whole picture before the
  eventual merge, and large. Use the same guarded shape, never the inline
  substitution this section forbids below:

```bash
mbase=$(git merge-base HEAD main) || { echo "no merge base with main — stop"; exit 1; }
git diff "$mbase"...HEAD --stat
```

Guarding only against `merge-base` **failing** is not enough. It can also
succeed trivially, and that path produces the identical empty diff and the
identical false green — reached without anything going wrong.

Do not use the unguarded one-liner form
(`git diff $(git merge-base ...)...HEAD`) — if `merge-base` fails (branch
not fetched, renamed, or a shallow clone), the empty substitution collapses
it to `git diff ...HEAD --stat`, which succeeds with empty output and exit 0. That is this section reporting green over the exact unreviewed branch it
exists to catch. Fail loud instead: if `merge-base` fails, stop and say so
rather than reviewing anything.

**A cloud session's clone may have no local `splitstep-integration`.** Fetch
it once before anything else, so every `merge-base` in this file resolves:

```bash
git rev-parse -q --verify splitstep-integration >/dev/null || git fetch origin splitstep-integration:splitstep-integration
```

If `merge-base` still fails, the clone is shallow: `git fetch --unshallow
origin`, then try again.

Pass that same range to `code-review`, which accepts a branch target, and
scope `simplify` to the files it lists.

`splitstep-integration` is the integration branch and the correct base. `main`
is deployed and is not the merge target until the whole branch lands.

## Model routing

Which model each stage costs you, because the answer is not in one place and
nobody should have to read three agent definitions to find it:

| Stage                                           | Runs on           | Set where                |
| ----------------------------------------------- | ----------------- | ------------------------ |
| 1 — lint / tsc / test                           | nothing — bash    | —                        |
| 2 — `simplify`                                  | `sonnet` subagent | this file, stage 2       |
| 2 — `vercel-react-best-practices`               | the session model | only when triggered      |
| 3 — `code-review medium`                        | the session model | deliberate — see stage 3 |
| 3 — `pipeline-guardrails-reviewer`              | `sonnet`          | its own frontmatter      |
| 3 — `rls-boundary-reviewer`                     | `sonnet`          | its own frontmatter      |
| 3 — `supabase:supabase-postgres-best-practices` | the session model | only when triggered      |
| 3b — `ui-verifier`                              | `opus`            | its own frontmatter      |
| 3c — speed                                      | nothing — bash    | —                        |

The two `only when triggered` rows are skills, not agents: they load into whatever session invokes
them, so they cost session-model tokens on the runs where their triggers fire
and nothing on the runs where they do not. That is why the trigger checks in
stages 2 and 3 are worth running honestly rather than loading them by reflex.

For the two guardrail reviewers and `ui-verifier`, "its own frontmatter"
means **pass no `model` on their `Agent` calls** and let it answer. To change what they cost,
edit the agent file, not this table.

There is deliberately **no cheap mode**. `full` is the only mode axis. A second
one that makes the merge gate cheaper would get reached for on exactly the
branch that least deserves it, which is the failure this whole file is built
against.

## Stage 1 — mechanical gates

Run all three, each redirected to a scratch file so green output never lands
in the session. Report actual output, not a summary of it, **for anything
that failed**; a pass reports as its exit status alone:

```bash
G=$(mktemp -d)
npm run lint     > "$G/lint.log" 2>&1 || { echo "lint FAILED"; tail -40 "$G/lint.log"; }
npx tsc --noEmit > "$G/tsc.log"  2>&1 || { echo "tsc FAILED";  tail -40 "$G/tsc.log"; }
npm test         > "$G/test.log" 2>&1 || { echo "test FAILED"; tail -40 "$G/test.log"; }
```

Note on `npm test`: Playwright is the runner but most specs are pure logic
tests over library code — no browser, no dev server. They should run fast. If
one wants a browser, that is a change worth mentioning.

**One known false failure.** `tsconfig.json` pulls in `.next/types/**/*.ts`
and `.next/dev/types/**/*.ts` — route-type files generated by a _previous_
build. A pull that deletes or renames a route leaves them pointing at a page
that no longer exists, and `tsc` reports an error in code nobody wrote:

```
.next/types/validator.ts(359,39): error TS2307: Cannot find module
'../../src/app/dashboard/team/compare/page.js'
```

If — and only if — **every** error path is under `.next/`, clear the stale
output and run it again. Judge that from the whole log, not the tail:

```bash
grep 'error TS' "$G/tsc.log" | grep -v '^\.next/'
```

Empty output means every error is stale route types — clear and re-run, under
the same redirect discipline:

```bash
rm -rf .next/types .next/dev/types
npx tsc --noEmit > "$G/tsc.log" 2>&1 || { echo "tsc FAILED"; tail -40 "$G/tsc.log"; }
```

**The re-run is the verdict, not the diagnosis.** One error under `src/` means
it is real: fix it, and clear nothing. Never call a red `tsc` stale without
re-running to green — that is exactly how a genuine type error gets waved
through, and this stage is the cheapest place to catch one.

**If any stage fails, stop and fix it.** Do not proceed to review with a red
build; you will spend the review reading around the failure.

## Stage 2 — quality pass

Dispatch this as a subagent on **`sonnet`** — `Agent` with
`subagent_type: "general-purpose"` and `model: "sonnet"` — rather than running
it in this session. The agent type matters as much as the model here: this
stage edits files, so a read-only type such as `Explore` or `Plan` would
report findings it cannot apply and the stage would silently do nothing.
Reviewing a known file list against fixed rules is the tier `task-add` routes
to sonnet ([queue-format](../task-add/reference/queue-format.md)). Keeping the
whole diff plus its reasoning out of the main context is most of the saving.
Tell the subagent to:

- invoke the `simplify` skill, scoped to the files the range lists,
- apply the fixes itself, and
- report back **what it changed**, file by file.

That last point is not optional. The edits no longer happen where you can see
them, so an agent that returns "done" has given you nothing to put in stage 4.

`simplify` reviews for reuse, simplification, efficiency and altitude. It does
not hunt for bugs — that is stage 3, and a subagent that wanders into
correctness is duplicating the stage behind it.

**Run the next check yourself, in this session — not inside that subagent.**
Order does not matter — these greps read the committed range, which the
subagent does not change — but **the shell does not carry `base` between tool
calls.** Re-derive it in the same command that greps, using the guarded shape
from "What to review". An empty `$base` collapses `git diff "$base"...HEAD`
into `git diff ...HEAD`, which exits 0 with no output, so every check below
reports "no trigger" on a branch that has one — the same false green that
section exists to prevent. End each `grep -c` with `|| true` as well: it exits 1 when the count is zero,
which is the ordinary case, and will otherwise abort a chained run before the
later checks execute.
The subagent's remit is `simplify` alone, and these greps decide whether a
_second_, separate skill is owed; folding that decision into the stage 2 agent
buries it where stage 4 cannot report it.

Load the `vercel-react-best-practices` skill only when the diff shows one of
the things it checks — not merely because a `.tsx` file changed:

- a `"use client"` line **added** anywhere in the range
  (`git diff "$base"...HEAD -- 'src/**/*.tsx' | grep -c '^+.*"use client"'`),
- a **new** component file
  (`git diff "$base"...HEAD --diff-filter=A --name-only -- 'src/**/*.tsx'`), or
- a visible change to data fetching inside a component.

None of the three → skip it and say so in stage 4. This project is React 19 on
Next 16 — a `"use client"` added without cause is the most common regression,
it costs bundle size on every dashboard page, and the first check is exactly
the one that catches it.

## Stage 3 — correctness and safety

Run the general review:

- The `code-review` skill at **`medium`** effort — invoke it as
  `code-review medium`, never bare. With no level it silently reuses the last
  level anyone typed, so one old `high` run would make every later `/pr-check`
  expensive forever. Medium — fewer, high-confidence findings — is the right
  calibration for a second net behind the per-task gates. `full` mode raises
  it to `high` deliberately.

  **It runs on the session model, and that is the decision, not an
  oversight.** Stage 2 routes down to sonnet; this one does not, because it is
  the stage that finds the silent bugs — and `task-add`'s own rule sends
  security, RLS and data-model judgment _up_ a tier, never down. It is already
  at `medium`, the cheap setting. `code-review` is also a harness built-in
  with no file on disk: if it fans out to its own agents internally, wrapping
  it in one sonnet subagent fights that design instead of saving anything.
  Do not "optimise" this to match stage 2.

Then run the project reviewers. **This is the only place they run** — no
range is exempt, and there is no "already covered" shortcut.

That deserves stating plainly, because the shortcut is easy to re-derive and
wrong. `/task-next` used to dispatch both guardrail reviewers on every task's
own diff, and this stage used to skip them whenever every commit in the range
was a `/task-next` commit. The per-task dispatch is gone — an N-task drain
paid for 2N reviewer context windows to find what one pass over the branch
finds once. Reinstating the skip without reinstating that dispatch leaves the
guardrails running **nowhere**, on precisely the branches the old check judged
safest.

These reviewers are not ceremony. `rls-boundary-reviewer` found a real
seat-reservation bug at a task gate — no unique index on
`(program_id, player_id)`, so a duplicate open invite holds a seat with no
release path short of deleting the row by hand — traced through
`accept_program_invite` to the exact state the seat count treats as reserved.
It is written up at `.claude/tasks/splitstep-integration.md` T18. Nothing
mechanical would have caught it; lint and `tsc` do not know what a seat is.
Do not add the skip back.

Determine the surfaces mechanically rather than by eye:

```bash
bash .claude/skills/task-next/check.sh surfaces "$base"...HEAD
```

It names each reviewer the range is due, reading `git diff <range>
--name-only`. Use the working-tree form (no argument) instead when "What to
review" picked a dirty tree — that form additionally consults
`git ls-files --others --exclude-standard`, so a change made entirely of new
files is not missed.

Run the project-specific reviewers **in parallel**, for whichever surfaces the
diff touches:

- **`pipeline-guardrails-reviewer`** — if anything under
  `src/app/dashboard/`, `src/components/dashboard/`, or the upload wizard
  changed. This is the reviewer that checks the three wizard inputs which
  misattribute every statistic to the wrong player while every screen still
  looks correct.
- **`rls-boundary-reviewer`** — if anything under `src/lib/supabase/`,
  `src/lib/data/`, `src/app/api/`, or `supabase/migrations/` changed, or if
  any new table, view or query appeared.
- **`supabase:supabase-postgres-best-practices` skill** — if anything under
  `supabase/migrations/` changed, or the diff adds or alters SQL, a table, a
  column type, an index, an RLS policy, or a database function. This is the
  schema-and-query counterpart to the React skill in stage 2; `rls-boundary-reviewer`
  asks who may read a row, this asks whether the table is built right. It is
  registered plugin-qualified, so it must be invoked as `supabase:supabase-postgres-best-practices`,
  not the bare name, and it requires the `supabase` plugin to be enabled. If
  the trigger applies but the skill is not available, do not skip it silently
  — report Stage 3's output as an explicit skip for this reviewer, naming the
  reason ("supabase plugin not enabled"), the same way Stage 4 reports any
  other skipped reviewer.

Send the two reviewer subagents in one message so they run concurrently.
Invoke the `supabase:supabase-postgres-best-practices` skill separately, in
this session, if its trigger applies — same as stage 2's React skill, and for
the same reason: a skill loaded inside a subagent reports where stage 4 cannot
see it.

## Stage 3b — eyes-on

The stages above read code. This one looks at screens, because the failures
this project is most afraid of look fine in a diff: a page of zeroes, an empty
serve chart that reads as "you hit no serves", both players' stats swapped, a
route that bounces to `/login`. `docs/ui-revamp-guardrails.md` lists them; a
reviewer holding only the diff cannot see any of them.

**Runs when `check.sh surfaces` printed `ui-verifier: needed`.** That is the
only trigger and the only legitimate skip: "UI surface not touched",
established mechanically by that command. Do not skip it because the change
"is just copy" — a copy change that broke a layout is exactly what this finds.

**It runs in a fresh subagent, never in this session.** Dispatch
`.claude/agents/ui-verifier.md` — `Agent` with `subagent_type: "ui-verifier"`
and **no `model` arg**. If that type is not registered (a cloud or project
session that did not start in this repo), dispatch `general-purpose` with
`model: "opus"` instead and make its first instruction "Read
`.claude/agents/ui-verifier.md` and follow it exactly"; it gets the same four
things below and nothing more. That is the same fresh pair of eyes, not a skip.
Only when this session has no `Agent` tool at all is the stage blocked:
`BLOCKED-ENV: no subagent access`. The implementer reviewing its own screens sees what it
meant to build; a verifier that has never seen the conversation, the run log
or memory sees what is there. Do not hand it any of those. Hand it exactly:

1. **The range** — the same `"$base"...HEAD` the other stages use.
2. **The intent** — the task blocks that landed in the range, title and
   `done when:` only. Derive them from the commit subjects
   (`git log "$base"..HEAD --format=%s | grep -o '^T[0-9]*'`) and pull each
   heading's block from `.claude/tasks/<slug>.md` or its log sibling (a finished
   task's block may live only in the log). A branch with no queue gets the
   commit subjects themselves.
3. **Candidate routes** — every `- **routes:**` line those blocks carry, plus
   the routes `MAP.md`'s table maps for each changed `page.tsx`/`layout.tsx`,
   plus the route the `trace-route` skill resolves for each changed component
   under `src/components/`. Name a dynamic segment as-is
   (`/dashboard/matches/[matchId]`); the verifier resolves an id from the
   index page's links.
4. **The harness command and a scratch dir** —
   `node --no-warnings scripts/eyes-on/capture.mjs --out "$OUT" <paths…>`,
   with `$OUT` under the session scratchpad. The script starts (or attaches
   to) a dev server, signs in as the `EYES_ON_*` account (from the
   shell in a cloud session, else `.env.local`),
   dismisses the beta welcome dialog, selects the `EYES_ON_TEAM_WORKSPACE`
   program for `/dashboard/team` paths and for any path prefixed `team:`
   (e.g. `team:/dashboard/opponents`, which keeps its URL), signs in as the
   separate `EYES_ON_LABELLER_*` account for `/label` paths and for any path
   prefixed `labeller:` (e.g. `labeller:/label/guide`), filling a
   `[sessionId]` segment from `EYES_ON_LABELLER_SESSION_ID` (the session
   `scripts/eyes-on/seed-labeller-session.ts` seeds), and writes the PNGs and
   `report.json` the agent reads. It opens each path at 1440, 1024 and 768
   wide, plus 390 for the pages phone users can read, so hand over only
   routes the range changed; the agent opens anything else it needs with
   `--unchanged`, at one size. Pass a `routes:` line's `team:` or
   `labeller:` prefix through unchanged. It never prints the credentials, and
   neither do you.

**Setup missing** — the harness exits 2 and prints one line starting
`BLOCKED-ENV:` that names what is missing (a variable, the Supabase host, a
browser), and the agent's verdict is `unverifiable`. That is an explicit skip,
named in stage 4 with that line, and by the rule in "Do not" below a skipped
stage makes the branch **`not-ready`**. Say so plainly; a UI branch nobody has
looked at is not ready. Do not look for another way in, and never ask for a
value: name the variable and where it is set. `.env.example` documents the
account and what a cloud environment needs.

**Exit 4** is not a setup gap: every page was captured, and one scrolls
sideways or the phone gate failed (`failures` in the report). On a route the
range touched that is a `needs-work`, whatever the agent thought of the
screen. Fix the overflow without moving, adding or removing a block; when only
a layout change would fix it, show the user before and after and ask.

**A cloud session has no service-role key or video storage, on purpose.**
`report.json` lists those under `notConfigured`, and a page whose server asked
for one carries a `BLOCKED-ENV:` note. A changed page that cannot be judged
without them (match video, Settings › Plan) is blocked, not broken: record
`not-ready` with `BLOCKED-ENV: <page> needs <names>; run /pr-check on a machine
with .env.local`.

**Fail-closed**, same standard as `/task-next` 5b: the first line of the
report must be the literal `VERDICT: pass`. `VERDICT: needs-work`,
`VERDICT: unverifiable`, prose with no verdict, or a crashed agent are all a
failed stage. Read the `## Routes` and `## Findings` sections for the reason.

**Send the screenshots to the user.** Whatever the verdict, pass the PNGs the
agent named — every `[finding]` and at least the first `[ok]` — through
`SendUserFile`, so the human gets eyes on the branch too. This stage exists
because "no eyes-on yet" kept appearing on merged PRs; a verdict without the
frames would rebuild that gap one level up.

The harness leaves `.next/dev` alone — it may belong to the user's own dev
server. If Next reports an existing server for this checkout, the harness
attaches to it rather than starting a second; that is expected, not a finding.

## Stage 3c — speed

A page can pass every stage above and still be slow, because each piece looks
reasonable alone. The player profile did: the React and Postgres skills had
nothing to say, and every filter pill was a whole server render with 27
database requests behind it. Only measuring shows that, so this stage measures.

**Runs when `check.sh surfaces` printed `speed: needed`.** No judgment call:
"the change is small" is how the profile got there.

Do it after 3b: it needs the CPU to itself, and the storage state 3b's capture
wrote. Pick the pages the range changes (the routes 3b used; skip `/label`),
and for each the clicks a reader makes most: open a card, a filter, a tab, a
sort. Always include a filter or tab on a page that has one.

```bash
W=$PWD
S=<scratch dir>; P=("/dashboard/…" "/dashboard/team/…?tab=visualizations::All serves*::Filters::T")
node --no-warnings scripts/speed/build.mjs > "$S/head-build.log" 2>&1 || { echo "head build FAILED"; tail -20 "$S/head-build.log"; }
node --no-warnings scripts/speed/measure.mjs --state <3b's out>/storage-state.json --out "$S/head.json" "${P[@]}"

# The base, built in its own checkout so .next is never shared.
base=$(git merge-base HEAD splitstep-integration) || { echo "no merge base — stop"; exit 1; }
git worktree add -q --detach "$S/base" "$base" && { cp -Rc node_modules "$S/base/node_modules" 2>/dev/null || cp -R node_modules "$S/base/"; }
( cd "$S/base" && node "$W/scripts/link-env-local.mjs" && node --no-warnings "$W/scripts/speed/build.mjs" > "$S/base-build.log" 2>&1 )
node --no-warnings scripts/speed/measure.mjs --dir "$S/base" --state <3b's out>/storage-state.json --out "$S/base.json" "${P[@]}"

node --no-warnings scripts/speed/measure.mjs --compare "$S/head.json" "$S/base.json"
git worktree remove --force "$S/base"; rm -f <3b's out>/storage-state.json
```

- **Use `scripts/link-env-local.mjs`, never `cp`, for the base's `.env.local`.**
  `guard-secrets.sh` denies the copy on purpose.
- `scripts/speed/build.mjs` is `next build` with fake Stripe secrets when none
  are set, because the build fails without them. Never set real ones for this.
- The storage state is a signed-in session. Delete it when the stage ends.
- Run the script from THIS checkout for both measurements (`--dir` names the
  build to serve), so a base without `scripts/speed/` still measures.
- A page the base does not have is measured alone; only the absolute rule
  applies to it. Drop `base.json` from `--compare` if the base has none of them.
- Do not run it beside the test suite, a build or another worktree's gate.

**What fails**, because it is counted and not timed: a click that makes the
server render the page it is already on (unless it did before), a click that
adds two or more database requests, a load that grows by a fifth and at least
three. **What only warns**, because it moves with the network: time and
document size. `scripts/speed/compare.mjs` holds the numbers.

A fail is fixed, or the user accepts it by name; it is never averaged away by
re-running until it passes. A warn goes in the report. Once, if a failed count
looks like another request landing in the window, measure both again and say
you did.

**A new or changed query gets an `EXPLAIN (ANALYZE, BUFFERS)`**: in the range,
any migration that adds a function, view, policy or index, and any loader that
gains a read. Run it through the Supabase MCP as an ordinary signed-in reader,
inside `begin … rollback`, on the biggest program or match there is, and report
the time. `select set_config('request.jwt.claims', …)` then
`set local role authenticated`: as the owner it skips RLS, and RLS is usually
where the time goes. Only `select`s are run this way; a migration not yet
applied is created inside the same rolled-back transaction, and only with the
user's go-ahead, since a lock on a live table is real even when rolled back.

No storage state (exit 2, so 3b was blocked: carry its `BLOCKED-ENV:` line
over) or a build that will not
run is an explicit skip, named in stage 4 and 5, and a skipped stage makes the
branch `not-ready`.

## Stage 4 — report

Give the user:

1. Pass/fail per mechanical gate, with real output for anything that failed.
2. What `simplify` changed, if anything.
3. Findings from each reviewer that ran, worst first — and which reviewers you
   skipped, with the reason. **Surface not touched** is the only legitimate
   reason to skip a guardrail reviewer here, and `check.sh surfaces` is what
   establishes it. "Already covered per-task" is not a reason: nothing runs
   them per-task any more.
4. The eyes-on verdict, route by route (`[ok]`, `[finding]`, `[bounced]`,
   `[error]`, `[not covered]`), the screenshot filenames sent, and any
   `## Not covered` intent — or the skip and its reason: `no UI surface
touched` (legitimate) or its `BLOCKED-ENV:` line (a `not-ready`).
5. The speed verdict (`pass`, `warn` or `fail`) with the head and base numbers
   for each page and click, and each `EXPLAIN`'s time, or the skip and its
   reason: `speed: no page or data surface touched` (legitimate) or anything
   else (a `not-ready`).
6. A plain verdict: ready to merge, or the specific list of what is not.

Do not soften a failure into "mostly passing". If it is not ready, say what
blocks it.

## Stage 5 — record the verdict

Run this once, last, **whatever the verdict was**:

```bash
.claude/hooks/pr-check-receipt.sh record --verdict ready \
  --reviewed branch-range --note "<one line>" \
  --ran lint,tsc,test,simplify,code-review,eyes-on,speed \
  --skipped "rls-boundary-reviewer: no data surface touched"
```

`eyes-on` goes in `--ran` only when `ui-verifier` returned a verdict; otherwise
name it in `--skipped` with the reason (`ui-verifier: no UI surface touched`,
or `ui-verifier: BLOCKED-ENV: EYES_ON_EMAIL unset`). A receipt that lists neither
says the stage was forgotten, which is the state this stage was added to end.
`speed` follows the same rule: in `--ran` when the comparison printed a
verdict, else in `--skipped` with its reason.

**When a stage could not run because of setup**, the verdict stays `not-ready`
and `--note` starts with `BLOCKED-ENV:` and names what is missing, so a reader
can tell "nobody could look" from "somebody looked and it is wrong":

```bash
.claude/hooks/pr-check-receipt.sh record --verdict not-ready \
  --reviewed branch-range \
  --note "BLOCKED-ENV: EYES_ON_EMAIL, EYES_ON_PASSWORD unset" \
  --ran lint,tsc,test,simplify,code-review \
  --skipped "ui-verifier: BLOCKED-ENV: EYES_ON_EMAIL, EYES_ON_PASSWORD unset; speed: BLOCKED-ENV: no storage state"
```

The helper refuses `ready` with a `BLOCKED-ENV:` in it, and a blocked stage
whose note does not start with it. If a stage that did run also failed, put
that after the missing names in the same note.

`--reviewed` must match the target you picked in "What to review" above. A
`working-tree` receipt does not attest that the commit was gated, and the
helper renders it differently for exactly that reason — passing the wrong one
turns an honest record into a false one.

Then tell the user the receipt it printed.

`--verdict not-ready` is not optional and not a failure to hide. A recorded
`not-ready` is what later distinguishes "the gate ran and said no" from "the
gate never ran" — different problems, needing different responses. Nothing else
in this repo records that this gate ran at all.

Read prior receipts with `.claude/hooks/pr-check-receipt.sh show`.

## Do not

- Do not commit or push unless the user asks. Report the verdict and stop.
- Do not record a receipt for a run you did not finish. A stage you skipped
  makes it a `not-ready` with the skip named — never a `ready`.
- Do not skip stage 3 because stage 1 was green. Lint and tsc do not know what
  a workspace is, and cannot tell you a query crossed an account boundary.
- Do not run stage 3b in this session, and do not brief `ui-verifier` with the
  conversation, the run log, or memory. Its whole value is that it has not
  seen how the branch was built.
- Do not open the pages yourself as a substitute for the agent, and do not
  type the verifier credentials anywhere. The harness owns sign-in.
