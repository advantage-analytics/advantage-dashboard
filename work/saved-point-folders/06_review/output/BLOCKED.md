# Stage 06 — blocked

## Why

This stage's contract says: run the pr-check skill over the feature's commit range (`5db9f74d9..08ae77551`, from `../05_build/output/build.md`), then record what it found.

`/pr-check` sets `disable-model-invocation`: only Cj starts it. Following its SKILL.md by hand, or through subagents, is ruled out (Cj, 2026-10-31: merge only on gates the user started). So this stage cannot run the gate itself, and a review written without it would have no findings to record.

No pr-check receipt covers this range. `.claude/hooks/pr-check-receipt.sh show` lists only a receipt for an older range (to `443768c46`).

## What unblocks it

1. Cj types `/pr-check` in this session. The working tree is clean, so it reviews the branch range. It runs code-review, simplify, the `rls-boundary-reviewer` (T23's Ask functions are already live in production), `pipeline-guardrails-reviewer`, and the eyes-on pass as a coach and as a player.
   - Eyes-on is the first real check of the match page and Matches list reads that embed `match_player_settings` and `programs.players_match_scope`.
2. Once it records a receipt, delete this file and run `/feature-next saved-point-folders`. The stage then writes `review.md` from that run's findings: Sign-off `pending`, the brief's success criteria, findings and fixes, and what was left.
