# Tasks — claude/personal-workspace-roster-page-72dfc7

> Scope: personal and team Statistics pages built as the roster profile layout (no Trends tab yet).

Run one with `/task-next`. To drain the file, loop a plain-text instruction —
**not** `/loop /task-next`, which a scheduled fire cannot invoke:

> `/loop Read .claude/skills/task-next/SKILL.md and follow it exactly — run one task from this branch's queue; do not add, edit, or reorder tasks; then stop.`

Append freely while it runs: the queue is re-read at the start of every
iteration, and the runner only ever rewrites a task's `status:` line.
Mark a task `next` to jump the queue.

Status values: `todo` (eligible to run), `next` (jump the queue), `doing` /
`done` / `blocked` (written by the runner around a dispatch), and `later`
(deferred — `/task-next`'s picker never selects it, so a loop drain skips
straight past it; promote a task to `todo` by hand once it's actually
ready).

## T1 · Add the personal season loader (viewer's own matches, seat by viewerSide)

- **status:** done
- **model:** fable
- **files:** (guess) new `src/lib/data/personal-season-server.ts`; `src/lib/data/player-season-server.ts` (`requestCaching`), `src/lib/data/season-points-cache.ts` (`SeasonPointsScope`); new `tests/personal-season-loader.spec.ts`, `tests/season-points-cache.spec.ts`
- **done when:**
  - [ ] A new server module exports `cache()`d `getPersonalSeason()` and `getPersonalSeasonCourts()` whose one matches read filters `created_by = <signed-in viewer>` AND `program_id IS NULL` on the cookie client, and which return through the existing `loadPlayerSeason` / `loadPlayerSeasonCourts` — the diff adds no second copy of `readAnalyzedMatches` or of the fold
  - [ ] Each side's `isPlayer1` is `viewerSide(match, getMyPlayerIdsOrThrow() ids, viewerId, created_by) === "player1"`; a match where `viewerSide` answers null is left out; no seat is hard-coded to seat one or read from a name
  - [ ] Practice and scouting rows pass through `countedSides()` before any points, stats or ball-paths read; the module also exports a summary (`matchesPlayed` without practice or scouting, `practiceCount`, `opponentsCount` distinct by `personalOpponentKey`) computed from the same sides list without awaiting the season
  - [ ] The ball-paths (service-role) reader is only ever called with match ids the viewer's RLS read returned, and the season-points cache key for a personal season carries a scope that no program id can equal (a kind discriminator or reserved value on `SeasonPointsScope`), with a case in `tests/season-points-cache.spec.ts` showing a personal key and a program key for the same viewer, match and version differ
  - [ ] `tests/personal-season-loader.spec.ts` runs the loader on a fake client and asserts: both filters were asked; a match the viewer sat in seat two of is folded with `isPlayer1: false`; a practice row and a scouting row trigger no points read; a failed matches read throws rather than returning an empty season
- **notes:** `loadPlayerSeason(supabase, sides, deps, caching)` is already seat-agnostic (the opponent profile brings its own sides via `scouted-player-server.ts`), so this is a new sides reader, not a refactor of `player-season-server.ts`. Seat rule and query shape to copy: `loadPersonalOpponents` in `src/lib/data/opponents-load.ts` (lines ~174–220). The intent said "the viewer as seat one"; the repo's rule is `viewerSide()`, which also handles a personal match the viewer sat in seat two of — use it (guardrails §4, `docs/ui-revamp-guardrails.md`). `matches.player1_id` holds an auth uid here, so nothing may go through `program_roster_full` or `canonicalRosterIds`. Fail closed as `player-season-server.ts` does.

## T2 · Add a "self" subject to the season insight, voiced to the player

- **status:** done
- **model:** fable
- **needs:** T1
- **files:** (guess) `src/app/api/player-insight/route.ts`, `src/lib/data/player-insight.ts`, `src/lib/data/insight-voice.ts`, `src/components/dashboard/team/player-profile/profile-insight-card.tsx`, `profile-insight-empty.tsx`, `profile-statistics-view.tsx`; `tests/player-insight-prompt.spec.ts`, `tests/profile-insight-card.spec.ts`
- **done when:**
  - [ ] `POST /api/player-insight` accepts `{ "self": true }` as a third subject, exclusive with `playerId` / `opponentId` (two together → `invalid_request`; unknown keys still refused by name); it reads no id from the body and resolves the season with T1's loader for the `auth.getUser()` viewer, with the route's existing `NO_BALL_PATHS` (no service-role read)
  - [ ] The self subject is answered without a team workspace; `playerId` and `opponentId` keep their current `not_a_program` / `player_not_found` refusals unchanged
  - [ ] `src/lib/data/insight-voice.ts` exports the function that picks the season card's voice (player voice for self; observer voice for a roster player or opponent), and `buildPlayerInsightPrompt` calls it: for self the prompt instructs second person ("You…", "your") and the figure and row labels read "You", never the viewer's name in the third person
  - [ ] `tests/player-insight-prompt.spec.ts` gains self-subject cases asserting the second-person instruction and labels, and its existing player and opponent assertions are unmodified in the diff
  - [ ] `ProfileInsightCard` / `ProfileStatisticsView` accept `insightSubject="self"`, post `{ self: true }`, and `ProfileInsightEmpty` addresses the reader as "you" for it — pinned by a case in `tests/profile-insight-card.spec.ts`
- **notes:** `insight-voice.ts` today only picks between a match's `summary` and `observer_summary`; the season card has never had a player voice — the prompt is third person by design (`player-insight.ts` ~line 280). Keep the claim's "no digits, figures by key" contract (`resolvePlayerInsight`). Refusals stay on `errorResponse()`. MAP.md's `player-insight` sentence in the `src/app/api/` row describes the body; update it if that row is hand-written.

## T3 · Build personal Statistics as the profile layout and lift its nav flag

- **status:** done
- **model:** opus
- **needs:** T1, T2
- **files:** (guess) `src/app/dashboard/statistics/page.tsx` (+ new `loading.tsx`, `error.tsx`), `src/components/dashboard/team/player-profile/profile-rail.tsx`, `profile-actions.tsx`, `profile-header-slot.tsx`, `src/lib/dashboard/nav.ts`, `src/components/dashboard/opponents/opponent-drawer.tsx` + `opponent-drawer-shared.ts`; `tests/profile-rail.spec.ts`, `tests/opponent-drawer-shared.spec.ts`
- **routes:** /dashboard/statistics, /dashboard/statistics?tab=visualizations, /dashboard/opponents
- **done when:**
  - [ ] `src/app/dashboard/statistics/page.tsx` no longer imports `ComingSoonPage`; it renders `MatchReportFrame` with a rail and a `MatchReportPane` holding `ProfileStatisticsView` (insight card with `insightSubject="self"`, Head to head, Differential, Game profile, How points ended, Rally length, Net game) or `ProfileVisualizationsView` — one body per request by `?tab=` as the roster profile does — over T1's loaders, with the `SeasonMatchScope` "N of M matches" picker in the title actions; it calls no roster RPC and reads no program id
  - [ ] A personal rail (new export in `profile-rail.tsx`) draws the viewer's avatar and name, a school line only when a non-null school is passed, and no crest, Lineup row, coach-managed glyph or "Personal" subtitle; then `ProfileViewSwitcher` (Statistics and Visualizations only), "Matches N" → `/dashboard/matches` and "Opponents N" → `/dashboard/opponents` (a zero count is plain text), and New match → `/dashboard/matches/new` — pinned by new cases in `tests/profile-rail.spec.ts`
  - [ ] `PERSONAL_NAV`'s Statistics entry has no `comingSoon`, and the comments in `nav.ts` and the page that call it a stub are rewritten
  - [ ] The personal opponent drawer's primary button still reads "View matches vs. …" and links to `opponentMatchesHref(name)` after the flag is lifted — pinned in `tests/opponent-drawer-shared.spec.ts`
  - [ ] A signed-out request redirects through `loginRedirectPath`, a team-workspace request redirects to `/dashboard/team/statistics`, and the route has `loading.tsx` / `error.tsx` built from `player-profile-pending.tsx`'s parts
- **notes:** Layout approved by the user from the canvas boards (https://claude.ai/artifact/Db8EKEBordhAvMn5QEZmRF, board FullPersonal). No Trends tab and no placeholder for it. Read `docs/ui-revamp-guardrails.md` and `.skills/advantage-analytics-design/SKILL.md` first; trace `src/app/dashboard/team/roster/[playerId]/page.tsx` — its doc comment is the spec for streaming, the match scope and one-body-per-request. `src/app/dashboard/opponents/[playerId]/page.tsx` is the precedent for a second subject reusing the same parts with its own rail (`OpponentProfileRail`). Why the drawer criterion: `opponentDrawerFooter` flips the primary to "Open statistics vs. {name}" → `/dashboard/statistics` the moment the flag lifts, and this page has no per-opponent cut, so that label would be untrue. Profile school: Settings › Profile reads no school column from `users` (`settings/profile/page.tsx`); check the live DB, pass null if there is none, add no migration. Ask link: `askEntryHref` returns null for a player tag outside a team — link plain `/dashboard/ask`. Saved views and bands key on `active.id`, which a personal workspace has. Do not touch `viewerFooterHref` in `app-sidebar.tsx` (the avatar footer keeps going to Settings › Profile). `ProfileHeaderSlot`'s `Roster › name` trail and switcher do not apply here. Run `npm run map`; commit MAP.md only if it changes.

## T4 · Add the team season loader (program as subject, Team vs Opponents)

- **status:** done
- **model:** fable
- **needs:** T1
- **files:** (guess) new `src/lib/data/team-season-server.ts`; `src/lib/data/player-season-server.ts`, `src/lib/data/player-profile-server.ts` (`countedSides`, `DbPlayerMatchRow` columns), `src/lib/data/team-opponents.ts` (`groupTeamOpponents` rule); new `tests/team-season-loader.spec.ts`
- **done when:**
  - [ ] A new server module exports `cache()`d `getTeamSeason(programId)` and `getTeamSeasonCourts(programId)` whose matches read filters `program_id = <program>` on the viewer's cookie client (visibility left to RLS / `visible_match_ids()`, no service-role matches read) and which return through the existing `loadPlayerSeason` / `loadPlayerSeasonCourts`
  - [ ] Every side is the team's seat: seat one, as `groupTeamOpponents` attributes a team match; a match whose other side is on the program's roster (teammate v teammate, the `opponentOnRoster` rule) and any practice or scouting row are dropped before any points, stats or file read
  - [ ] The module exports a team summary computed without awaiting the season: W–L over the counted matches from the team's seat (`matchOutcome`), counted matches, roster player count, and distinct opponents counted by the same key the team Opponents page groups on
  - [ ] The ball-paths reader is only called with ids the RLS read returned, and points go through `requestCaching(programId)` and `SEASON_READ_CONCURRENCY` as the player loader's do
  - [ ] `tests/team-season-loader.spec.ts` asserts on a fake client: the program filter was asked; two different roster players' matches both fold with `isPlayer1: true`; a teammate-v-teammate row, a practice row and a scouting row trigger no points read; the summary's record matches the fixture's results
- **notes:** Head to head needs no new arithmetic: `foldSeasonRows` over every counted team match already gives per-match averages and pooled rates on `H2H_GROUPS`' rows, with "you" = Team and "opp" = Opponents. Singles only: check in the live DB whether doubles produce `matches` rows (`program_event_entries.discipline`) and exclude them if they do. Cost: this reads a whole program's points where the player profile reads one player's — `/pr-check` Stage 3c will measure it, so lean on the season-points cache and read nothing above the pane body. Excluding teammate-v-teammate matches follows the Opponents page; the intent did not state it, so say so in the commit message.

## T5 · Add a "team" subject to the season insight

- **status:** done
- **model:** fable
- **needs:** T2, T4
- **files:** (guess) `src/app/api/player-insight/route.ts`, `src/lib/data/player-insight.ts`, `src/lib/data/insight-voice.ts`, `src/components/dashboard/team/player-profile/profile-insight-card.tsx`, `profile-insight-empty.tsx`; `tests/player-insight-prompt.spec.ts`, `tests/profile-insight-card.spec.ts`
- **done when:**
  - [ ] `POST /api/player-insight` accepts `{ "team": true }`, exclusive with the other subjects; the program is the active team workspace from `getWorkspaceContext()` (none read from the body; a personal workspace gets the existing `not_a_program` refusal) and the season is T4's loader with `NO_BALL_PATHS`
  - [ ] For the team subject `buildPlayerInsightPrompt` writes about the program by name against "opponents", in the observer voice chosen through `insight-voice.ts`, states that counts are per singles match and rates pooled, and never addresses the reader as "you"
  - [ ] `tests/player-insight-prompt.spec.ts` gains team-subject cases (program name present, "opponents" as the other side, no "you"), with the player, opponent and self assertions unmodified in the diff
  - [ ] `ProfileInsightCard` accepts `subject="team"` and posts `{ team: true }`, and `ProfileInsightEmpty` has a team sentence — pinned in `tests/profile-insight-card.spec.ts`
- **notes:** `/api/team-insight` is Team Home's Focus card (KPI movers, streamed plain text) — a different contract; do not reuse or change it. The card's session cache keys on `playerId:signature`; give the team subject a stable key (the program id).

## T6 · Build team Statistics as the profile layout and lift its nav flag

- **status:** blocked
- **model:** opus
- **needs:** T3, T4, T5
- **files:** (guess) `src/app/dashboard/team/statistics/page.tsx` (+ new `loading.tsx`, `error.tsx`), `src/components/dashboard/team/player-profile/profile-rail.tsx`, `profile-actions.tsx`, `profile-visualizations-view.tsx` (chip labels), `src/lib/dashboard/nav.ts`; `tests/profile-rail.spec.ts`
- **routes:** /dashboard/team/statistics, /dashboard/team/statistics?tab=visualizations
- **done when:**
  - [ ] `src/app/dashboard/team/statistics/page.tsx` no longer imports `ComingSoonPage`; it renders `MatchReportFrame` with a team rail and a pane holding `ProfileStatisticsView` (`insightSubject="team"`) or `ProfileVisualizationsView` — one body per request by `?tab=` — over T4's loaders, with the `SeasonMatchScope` picker and no "All players" picker
  - [ ] A team rail (new export in `profile-rail.tsx`) draws the program crest, name and squad line from `teamLabel()` (e.g. "Men's team"), a Record row (T4's W–L) and a "Roster N players" row, then `ProfileViewSwitcher` (Statistics and Visualizations only), "Matches N" → `/dashboard/matches`, "Players N" → `/dashboard/team/roster`, "Opponents N" → `/dashboard/opponents`, and New match only when `canUploadForProgram(active)` — pinned by new cases in `tests/profile-rail.spec.ts`
  - [ ] The Head to head and the cards are handed "Team" as the subject and the other column reads "Opponents"; the Visualizations side switch reads Team / Opponents (never "You")
  - [ ] `TEAM_NAV`'s Statistics entry has no `comingSoon`, and `nav.ts`'s "Team Statistics is still a `ComingSoonPage` stub" comment is rewritten
  - [ ] The route has `loading.tsx` / `error.tsx` built from `player-profile-pending.tsx`'s parts, and the page adds no guard of its own beyond `team/layout.tsx`'s
- **notes:** Layout approved by the user from the canvas boards (https://claude.ai/artifact/Db8EKEBordhAvMn5QEZmRF, board FullTeam); no Trends tab or placeholder. Read `docs/ui-revamp-guardrails.md` and the design skill first. `SeasonHeadToHeadCard` and its siblings take `playerName` and print a surname — check that a one-word "Team" survives that. The Record here is individual matches W–L, not the dual record Team Home prints; label it so the two cannot be read as one number (open question for the user: individual vs dual record). Ask link: `askEntryHref` with the team scope and no player tag. Saved views: `getSavedViews(active.id)` with `workspaceRole={active.role}`, as on the roster profile. Run `npm run map`; commit MAP.md only if it changes. AGENTS.md's Routes bullet still calls both Statistics routes `ComingSoonPage`; it is not in this task's criteria.
