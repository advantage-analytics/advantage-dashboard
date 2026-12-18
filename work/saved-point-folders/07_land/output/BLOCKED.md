# Stage 07 — blocked

## Why

Gate 1 (sign-off): `../06_review/output/review.md` reads `Sign-off: pending`. This stage lands only after a human edits that line to `approved` (or annotates it). It is the one stage that blocks on a human word.

## What unblocks it

1. Read `work/saved-point-folders/06_review/output/review.md` and change its `Sign-off:` line to `approved`, with any annotation you want on the record.
2. Delete this file.
3. Run `/feature-next saved-point-folders`.

The other gates are already met:
- **Receipt:** `9662f5d`, ready, branch range.
- **Proposal:** the branch is ahead of `origin/splitstep-integration` by the stage 06 and 07 pipeline commits.

The feature itself is already merged (PR #1007). The landing PR will carry only the deletion of `work/saved-point-folders/` and the branch's queue pair.
