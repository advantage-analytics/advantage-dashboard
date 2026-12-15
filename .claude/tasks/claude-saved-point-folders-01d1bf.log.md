# Run log — claude/saved-point-folders-01d1bf

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## T1 · Write the playlist tables migration — done

**gate:** mechanical pass (first run failed on lint in two untracked scratch scripts in the worktree root, `zz-folders-*.mjs`, not part of the task; moved out and re-run) · completion pass
**changed:** `supabase/migrations/20261215120000_match_playlists.sql` creates `match_playlists` and `match_playlist_items` with RLS, set-based policies on the workspace helpers (scouting matches never shown to players), a same-match trigger, `updated_at` triggers, and `add_match_playlist_points(uuid, uuid[])` returning the count added. `tests/database/match-playlists.test.mjs` adds 21 PGlite tests.
**follow-ups:**

1. Run the Supabase advisors after the migration is applied.
2. Label publish (T15) must re-link items with direct table writes: `add_match_playlist_points` refuses the service role (no `auth.uid()`).
3. Check the migration header's rollback order at `/pr-check`.

## T1 · migration applied

**applied:** 2026-12-15, to production through the Supabase connector as `match_playlists`, under Cj's standing rule for T1, T16 and T22 (add-only: no drop, nothing existing changed, nothing to `anon`). Verified after: RLS on both tables, 4 + 3 policies, grants `authenticated` and `service_role` only. Security advisor: one new WARN, `add_match_playlist_points` is a `security definer` function `authenticated` can call; expected, it checks the caller inside.
