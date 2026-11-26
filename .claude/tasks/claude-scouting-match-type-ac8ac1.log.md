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

## T2 · A2 · Add `can_read_match` and point match reads at it — done

**gate:** mechanical GATE PASS · completion VERDICT: pass
**changed:** New migration `20261125190000_scouting_access.sql`: `can_read_match(m matches)` (program scouting row → owner/coach/staff via `is_program_staff`; personal scouting → creator; everything else keeps the four live arms). The matches SELECT policy (`alter policy`) and `visible_match_ids()` call it; `ask.my_matches()` and `ask.my_match_ids()` get the staff-only scouting branch; owners get UPDATE/DELETE policies on their program's scouting rows; grants restated. `scouting.test.mjs` grows to 25 cases (owner/coach/staff read; player, non-member, demoted uploader don't; points/shots/match_stats and Ask hidden from players). test:database 85/85.
**follow-ups:**

1. `can_share_match(uuid)` is SECURITY DEFINER with its own creator arm: a demoted uploader still passes it for a scouting match, and `can_share_match_video` builds on it. Route it through `can_read_match` before share links can reach scouting film.
2. The creator-only UPDATE/DELETE policies are unchanged; add `and can_read_match(matches)` so a demoted uploader's filterless DELETE can't touch scouting rows.
3. `ask.my_matches()` / `ask.my_side()` still give `me_is_player1 = true` for a personal scouting row; force null (C3/B3).
4. Audit other SECURITY DEFINER readers of `matches` (`program_roster_full`, `program_former_players`, `set_opponent_team`, `attach_match_to_event_line`, `preview_program_player_merge`, `point_workspace_id`) with `rls-boundary-reviewer` before A5.
5. At A5, `EXPLAIN ANALYZE` the policy on the branch (`can_read_match` isn't inlined).
6. Diff the transcribed Ask function bodies against live `pg_get_functiondef` at /pr-check (the fixture stubs them).
7. The staff role list ('owner','coach','staff') is repeated by hand in three functions; consider one helper.
