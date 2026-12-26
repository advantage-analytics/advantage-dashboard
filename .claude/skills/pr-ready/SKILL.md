---
name: pr-ready
description: Take the current feature branch from "work done" to an open PR — run /pr-check, sort and fix what it flags, re-gate the final commit, push, and open one PR into splitstep-integration (a draft when not ready). Use when a branch is finished and you want it gated, fixed and put up for review in one go.
disable-model-invocation: true
argument-hint: "[optional: 'full', passed through to /pr-check]"
---

# Gate, fix, open the PR

This wraps `/pr-check`; it does not replace or restate it. The gate's stages,
targets and receipt rules live in `.claude/skills/pr-check/SKILL.md` — read
that file and follow it for every gate run. Only what is written here differs.

## 1. Stop early

Stop and say why, changing nothing, on `splitstep-integration` or `main`, or
when the tree holds changes unrelated to this branch's work (they would ride
into the fix commits and the PR). Otherwise bring the base up to date first:
`git fetch origin splitstep-integration:splitstep-integration`. The gate
measures against that local copy, and a stale one pulls merged work into the range.

## 2. Run the gate, then sort every flag

Run `/pr-check` (with `full` if given). Put each flag in exactly one bucket:

- **fix** — a real defect in this branch's range. Fix it (step 3).
- **environment** — a stage could not run here (`BLOCKED-ENV:`); stays `not-ready`.
- **my decision** — layout, copy, pricing or privacy. These are the user's
  calls: do not guess and do not stop. Leave the code as it is and carry the
  question to the PR, with before/after screenshots for a layout question.
- **not ours** — already on the base, outside the range. Name it; leave it.
- **false alarm** — only with evidence (the line, the test, the query result
  that shows it). "Looks fine" is not evidence; without it, it is a **fix**.

## 3. Fix

- Fix the root cause. For a behaviour bug, write the test first and watch it
  fail, then pass, where that is practical; say so where it is not.
- Never get to green by weakening a test, a type, a lint rule or a threshold.
  A check that is itself wrong is a **my decision** flag, not a fix.
- When a fix shows a missing check, add one at the cheapest level that would
  have caught it: types, then ESLint, then a logic test, then a browser test.
  Suggest an `AGENTS.md` rule in the PR only if none of those can.
- Invoking this skill is the user's ask to commit: commit fixes, and the first
  run's `simplify` edits, on this feature branch as ordinary commits.

## 4. Re-gate the final commit

A receipt attests one commit. If anything changed since the last receipt (a
commit, or an edit in the tree), run the full gate again on the new HEAD. If
nothing changed, do not: the receipt already covers HEAD.

- **Three gate runs at most**, counting the first. Each costs an Opus verifier
  and production builds; a branch still red after three needs a person.
- After the first run, stage 2 changes: `simplify` reports and edits nothing,
  so a re-gate cannot move the commit it is attesting. List what it reported.

**Ready** means the newest receipt (`.claude/hooks/pr-check-receipt.sh show`)
is `ready`, for HEAD, `branch-range`, and the tree is clean. Nothing else is.

## 5. Push and open one PR

Push the feature branch (plain `git push -u`, never forced) and open one PR
into `splitstep-integration`: a draft unless ready. If the branch already has
a PR, update that one. The description carries:

1. **Receipt** — the `show` output for HEAD, and the number of gate runs.
2. **Fixes** — each flag fixed, its root cause, and the check added for it.
3. **Proof** — failing-then-passing tests, eyes-on verdicts, speed numbers.
4. **Needs a human** — every _my decision_ question, _environment_ block,
   _not ours_ and _false alarm_ (with its evidence), unapplied `simplify`
   notes, and anything still failing.

Then report the PR link and the verdict, and stop.

## Do not

- Do not merge, force-push, deploy, or apply a migration (list it for review).
- Do not mark a draft ready, or open a second PR, to make the result look done.
