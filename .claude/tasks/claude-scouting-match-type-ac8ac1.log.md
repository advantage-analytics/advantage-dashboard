# Run log — claude/scouting-match-type-ac8ac1

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## T1 · A1 · Add scouting columns and shape CHECK — done

**gate:** mechanical GATE PASS · completion VERDICT: pass
**changed:** New migration `20261125180000_scouting_matches.sql` adds `matches.scouting`, `scouted_player1_id`, `player1_program_id`, `player1_school`, the `matches_scouting_shape` CHECK and a partial index on `(program_id) where scouting` (plus two FK partial indexes mirroring `matches_opponent_*_idx`). New PGlite test `tests/database/scouting.test.mjs` (14 cases) covers both CHECK arms; test:database 74/74.
**follow-ups:**

1. Rename the placeholder migration timestamp to the version T5 records, and update the `migrations` array in `scouting.test.mjs`.
2. Nothing stops `player1_program_id` and `player1_school` both being set (seat two has `matches_opponent_program_or_school_check`); decide before D1 writes rows.
3. Add a `scouting.test.mjs` paragraph to `tests/database/README.md`.
4. Lift the inline PGlite fixture into `tests/database/fixtures/` when A2–A4 widen it.
