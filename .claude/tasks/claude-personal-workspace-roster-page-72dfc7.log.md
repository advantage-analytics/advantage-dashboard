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

## T4 · Add the team season loader (program as subject, Team vs Opponents) — done

**gate:** mechanical GATE FAIL on the first run (6 unrelated admin/Ask specs failed, 148 did not run; all 6 passed on `--last-failed`), then GATE PASS on a full re-run; completion VERDICT: pass
**changed:** New `src/lib/data/team-season-server.ts`: `cache()`d `getTeamSeason(programId)`, `getTeamSeasonCourts(programId)` and `getTeamSeasonSummary(programId)` over one cookie-client matches read on `program_id`, every side seat one, returning through the existing `loadPlayerSeason*` with `requestCaching(programId)`. Dropped before any read: practice, scouting, teammate-v-teammate (the Opponents page's rule — not stated in the intent), matches whose seat one names no roster player (as `groupTeamOpponents`), and `match_type` "doubles" (none exist in the live DB today; guard only). Summary: W–L by `matchOutcome`, matches, roster players, opponents by `seasonOpponentCount`. Getters throw on a failed read. New `tests/team-season-loader.spec.ts`.

**follow-ups:**

1. The summary could carry an `unattributed` count so the page can explain a gap between matches recorded and the season's count.
2. If doubles lines ever carry a `match_type` other than "Doubles", the guard needs an entries read on `discipline`.
3. The fake client and fixtures are copied across the personal and team loader specs; move them to `tests/fixtures/`.
4. T6 should call exactly one of `getTeamSeason` / `getTeamSeasonCourts` per request; `/pr-check` Stage 3c will measure the whole-program points read.

## T5 · Add a "team" subject to the season insight — done

**gate:** mechanical GATE PASS; completion VERDICT: pass
**changed:** `POST /api/player-insight` accepts `{ "team": true }` (exclusive with the other subjects; no program id read from the body — `programId` is refused as an unexpected field), resolved from the active team workspace with T4's `readTeamMatchSides` and `NO_BALL_PATHS`; a personal workspace still gets `not_a_program`. `SeasonInsightSubject` gains "team" (observer voice); `buildTeamInsightPrompt` writes about the program by name against "opponents", counts per singles match and rates pooled, no "you". `ProfileInsightCard` posts `{ team: true }` (cache key `:team:<programId>:`), `ProfileInsightEmpty` has a team sentence. Specs appended only. `/api/team-insight` untouched. Widget-states check run (copy and props only).

**follow-ups:**

1. Sample the team prompt against the live model once T6 mounts the card ("aces per match" about a whole team is the likeliest to read oddly).
2. T6: pass `subject="team"` and `playerId={programId}`; `firstName` is unread for this subject.
3. The route now imports `readTeamMatchSides` from a module that also imports `lazyAdminClient`; never called on this path (the spec asserts it), but `/pr-check`'s RLS review may note it.

## T6 · Build team Statistics as the profile layout and lift its nav flag — blocked

**gate:** mechanical GATE FAIL — `tests/design-drift.spec.ts` (1 failed, 12495 passed). Two new design-drift findings, both introduced by T6: (1) lower-case middot segment at `profile-rail.tsx:472` (" · individual matches" — capitalise the segment); (2) corner off the radius scale, `rounded-[10px]` at `profile-rail.tsx:449` and `player-profile-pending.tsx:170` (use a `--radius-*` token). Completion review not run.
**stash:** 0b10fe1943e31abdbba250ba99bbf3420fe1df82 (`blocked: T6`)
**changed (stashed, not committed):** `/dashboard/team/statistics` as the profile layout — `TeamProfileRail` (crest, name, squad line, Record "W–L · individual matches", Roster N players, Statistics / Visualizations, Matches / Players / Opponents links, New match when `canUploadForProgram`), `ProfileStatisticsView` with `insightSubject="team"` or `ProfileVisualizationsView` by `?tab=` over T4's loaders, `TEAM_CHIP_LABELS` (Team / Opponents), `ProfileActions mode="team"`, new `loading.tsx` (`rail="team"`), `error.tsx`, `layout.tsx`; `TEAM_NAV` Statistics live; palette spec updated.
**to retry:** `git stash apply 0b10fe1943e31abdbba250ba99bbf3420fe1df82`, fix the two findings, set T6 back to `todo`.

## T6 · Build team Statistics as the profile layout and lift its nav flag — done

**gate:** stash `0b10fe194` applied; the two design-drift findings fixed ("· Individual matches", `rounded-[var(--radius-element)]` on the crest and its skeleton, with `tests/profile-rail.spec.ts` and `tests/player-profile-pending.spec.ts` updated to match); mechanical GATE PASS; completion VERDICT: pass
**changed:** `/dashboard/team/statistics` is the profile layout over T4's loaders: `TeamProfileRail` (crest, name, squad line, Record "W–L · Individual matches", Roster N players, Statistics / Visualizations, Matches / Players / Opponents links, New match only when `canUploadForProgram`), `ProfileStatisticsView` with `insightSubject="team"` or `ProfileVisualizationsView` by `?tab=`, the `SeasonMatchScope` picker and no "All players" picker. Cards get "Team"; `TEAM_CHIP_LABELS` reads Team / Opponents. `ProfileActions mode="team"` (Ask about the team, no ⋯). New `loading.tsx` (`rail="team"`), `error.tsx`, `layout.tsx` (`ProfileBodyCache`). `TEAM_NAV` Statistics live; palette spec updated. MAP.md unchanged. Widget-states check run.

**follow-ups:**

1. Open question for the user: team Record as individual matches (built) or the dual record Team Home shows. The board's form strip is not drawn (T4's summary has no form data).
2. Card empty sentences read "…one of Team's matches…" and the viz wall reads "Team's courts" — could say "the team's".
3. AGENTS.md's Routes bullet still calls both Statistics routes `ComingSoonPage`.
4. `page.tsx` (~450 lines) parallels the personal and roster profile pages; shared extraction is a `/pr-check` simplify question.
5. The blocked-run stash `0b10fe194` is now redundant (its work is in this commit) and can be dropped by hand.
