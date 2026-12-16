# Run log — claude/personal-workspace-roster-page-72dfc7

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## T1 · Add the personal season loader (viewer's own matches, seat by viewerSide) — done

**gate:** mechanical GATE PASS; completion VERDICT: pass
**changed:** New `src/lib/data/personal-season-server.ts` (`getPersonalSeason`, `getPersonalSeasonCourts`, `getPersonalSeasonSummary`, one cookie-client matches read on `created_by = viewer` and `program_id IS NULL`, seat by `viewerSide()`, returns through the existing `loadPlayerSeason*`). `SeasonPointsScope` gains a `kind: "personal"` variant; program keys now read `program:<id>` (in-process cache, cold on deploy). `requestPersonalCaching()` beside `requestCaching`. New `tests/personal-season-loader.spec.ts`; one new case in `tests/season-points-cache.spec.ts`. The personal season overrides `opponentsCount` with the summary's count so both read the same number.
**follow-ups:**

1. The `DbPlayerMatchRow` select list now lives as a string in three places (`player-profile-server.ts`, `scouted-player-server.ts`, `personal-season-server.ts`); export one constant to stop drift.
