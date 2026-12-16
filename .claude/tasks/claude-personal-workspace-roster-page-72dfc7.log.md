# Run log — claude/personal-workspace-roster-page-72dfc7

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## T1 · Add the personal season loader (viewer's own matches, seat by viewerSide) — done

**gate:** mechanical GATE PASS; completion VERDICT: pass
**changed:** New `src/lib/data/personal-season-server.ts` (`getPersonalSeason`, `getPersonalSeasonCourts`, `getPersonalSeasonSummary`, one cookie-client matches read on `created_by = viewer` and `program_id IS NULL`, seat by `viewerSide()`, returns through the existing `loadPlayerSeason*`). `SeasonPointsScope` gains a `kind: "personal"` variant; program keys now read `program:<id>` (in-process cache, cold on deploy). `requestPersonalCaching()` beside `requestCaching`. New `tests/personal-season-loader.spec.ts`; one new case in `tests/season-points-cache.spec.ts`. The personal season overrides `opponentsCount` with the summary's count so both read the same number.
**follow-ups:**

1. The `DbPlayerMatchRow` select list now lives as a string in three places (`player-profile-server.ts`, `scouted-player-server.ts`, `personal-season-server.ts`); export one constant to stop drift.

## T2 · Add a "self" subject to the season insight, voiced to the player — done

**gate:** mechanical GATE PASS; completion VERDICT: pass
**changed:** `POST /api/player-insight` accepts `{ "self": true }` (exclusive with `playerId` / `opponentId`; no id read from the body), resolved from T1's personal sides with `NO_BALL_PATHS`, answered in any workspace; other subjects keep `not_a_program` / `player_not_found`. `insight-voice.ts` exports `seasonInsightVoice()`; the self prompt is second person with "You" labels and no name. `ProfileInsightCard` posts `{ self: true }` (session cache keyed `:self:`), `ProfileStatisticsView` passes `insightSubject`, `ProfileInsightEmpty` speaks to "you". MAP.md's `player-insight` sentence updated. New cases in `tests/player-insight-prompt.spec.ts` and `tests/profile-insight-card.spec.ts`. Widget-states check run (copy and props only; loading, empty and error paths unchanged).

**follow-ups:**

1. Sample the self prompt against the live model before T3 ships (it addresses the model as "you" and labels the player "You").
2. `docs/llm-setup.md` lines 6–8 still describe `/api/player-insight` as the team profile's claim only.
3. A small no-service-role wrapper in `personal-season-server.ts` could replace the three calls the route makes inline.
4. T3: the card still needs `playerId` (cache key only) and `firstName` (unread for self) — pass the viewer's id and first name.

## T3 · Build personal Statistics as the profile layout and lift its nav flag — done

**gate:** mechanical GATE PASS; completion VERDICT: pass
**changed:** `/dashboard/statistics` is the profile layout over T1's loaders: `PersonalProfileRail` (avatar, name, school only when non-null; Statistics / Visualizations; Matches N and Opponents N links; New match), `ProfileStatisticsView` with `insightSubject="self"` or `ProfileVisualizationsView` by `?tab=`, and the `SeasonMatchScope` picker. Signed out → login; team workspace → `/dashboard/team/statistics`. New `loading.tsx` (`PlayerProfileSkeleton rail="personal"`), `error.tsx`, and `layout.tsx` (`ProfileBodyCache`). `PERSONAL_NAV` Statistics is live; stub comments rewritten. `opponentDrawerFooter` drops its `statisticsHref` parameter, so the drawer keeps "View matches vs. …". `tests/search-palette-pages.spec.ts` now expects Statistics in the personal palette. `users.school_name` exists but is set on 0 of 118 users, so the page passes `school={null}`. Widget-states check run.

**follow-ups:**

1. "Matches 0" is plain text even when the viewer has practice sessions; the roster rail keeps that row a link. Product call.
2. `ProfileAnalytics` is not wired on the personal page; a personal-page analytics event may be wanted.
3. "Open statistics vs. …" in the opponent drawer can return once this page has a per-opponent cut.
4. Eyes-on check of `/dashboard/statistics` and `?tab=visualizations` signed in as a personal-workspace user (left to `/pr-check` Stage 3b via `routes:`).
