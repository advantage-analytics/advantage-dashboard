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

## T3 · A3 · Refuse ineligible scouting inserts in the trigger — done

**gate:** mechanical GATE FAIL on the first run (test stage only; lint and typecheck passed), then a full `npm test` re-run passed 11015/0 — a transient flake on a diff that touches only SQL and the PGlite test, which `npm test` does not run; counted as passed per the recorded gate-flake rule · completion VERDICT: pass
**changed:** New migration `20261125200000_scouting_trigger.sql`: `scouting_upload_refusal(p_program_id, p_uploader)` (signed out → personal "Scouting is for team workspaces for now." → workspace → approval → player refused → upload-policy ladder; service_role only); `matches_block_client_regraft` calls it on INSERT when `new.scouting`, refuses any UPDATE that changes `scouting`, and the trigger's column list gains `scouting` (body otherwise byte-equal to live); `stamp_match_training_exclusion()` gains `or new.scouting`. `scouting.test.mjs` +9 cases; test:database 94/94.
**follow-ups:**

1. T7 must copy the SQL sentences verbatim, including the trailing period on "Scouting is for team workspaces for now." and the new player sentence "Scouting film is uploaded by a team's owner, coaches and staff, so it can't be recorded from a player account."
2. Re-diff the rewritten `matches_block_client_regraft` body against live right before T5 applies it.
3. Steps 1–3 sentences now live in two functions; the PGlite fixture pins them equal against a copy of the live body that must be refreshed if live changes.
4. Service-role writes skip the insert rule and the flip refusal, as for the rest of this trigger.

## T4 · A4 · Add `scouted_player` and `set_scouted_lineup` — done

**gate:** mechanical GATE PASS · completion VERDICT: pass
**changed:** New migration `20261125210000_scouted_player_read.sql`. `scouted_player(p_player_id uuid)` (sql, stable, SECURITY DEFINER, `search_path = ''`) returns 0–1 rows: id, first_name, last_name, hand, backhand, lineup_spot, updated_at, program_id, school_name, school_abbrev, conference, crest_path, can_set_lineup — only when a readable (`can_read_match`) scouting match seats the player via `scouted_player1_id` or `opponent_player_id`. `set_scouted_lineup(p_player_id uuid, p_spot integer)` (plpgsql, SECURITY DEFINER) updates `lineup_spot` only for staff of `contributed_by_program_id` (null clears; refusals 28000 / 42501 "not authorized to set this player's lineup" / 42501 "that program manages its own roster" / 22023 "a lineup spot starts at 1"). Both EXECUTE to `authenticated` only. `scouting.test.mjs` +14 cases; test:database 108/108.
**follow-ups:**

1. Lineup edits are refused once the player's own program has members (mirrors `contribute_opponent_player`); confirm this product rule with the open "name-only seat" question.
2. `scouted_player` does not follow `merged_into_id`; check whether the roster-merge function repoints `matches.scouted_player1_id` / `opponent_player_id`.
3. Lineup updates are last-write-wins (no row lock).

## T6 · B1 · Add `isScoutingMatch` and `countsTowardRecord` — done

**gate:** mechanical GATE PASS · completion VERDICT: pass · widget-states check recorded (only change to a widget file is a select string; loading/empty/error unchanged)
**changed:** `match-type.ts` exports `MatchKindRow`, `isScoutingMatch(row)` (`scouting === true`) and `countsTowardRecord(row)` (not practice and not scouting); no new imports. `scouting: boolean` added to both shared `DbMatch` types (`match-detail-server.ts`, `matches-list-types.ts`) and `scouting` added to the three selects that fill them (`MATCH_DETAIL_COLUMNS`, home feed `COLUMNS`, the Matches list page select). Seven `DbMatch` test fixtures gained `scouting: false`. `tests/match-type.spec.ts` 10 passed.
**follow-ups:**

1. The three selects now read `scouting`: the Matches list, Home feed, match detail and share links fail on any database without T5 applied. PR1 must not deploy ahead of T5.
2. T9 must add `scouting` to the per-loader row types and selects it touches (`DbPersonalMatch`/`MATCH_COLUMNS`, `TEAM_MATCH_COLUMNS`, arrival `MATCH_COLUMNS`, `DbPlayerMatchRow`, `DbRecentMatch`).
3. Consider a spec pinning `scouting` into `MATCH_DETAIL_COLUMNS`.

## T7 · B2 · Add the scouting upload contract — done

**gate:** mechanical GATE PASS · completion VERDICT: pass
**changed:** `uploadEligibility()` accepts a `{ kind: "scouting" }` choice (separate `ScoutingChoice` / `UploadSubjectChoice` types with an overload) that skips the athlete step and answers in the SQL order: workspace, personal, approval, player role, upload-policy ladder; `statusRefusal()` helper shared by both arms. `athleteOnRow()` returns the scouting choice first via `isScoutingMatch`. The upload-url, jobs (`jobs/route.ts`) and resubmit selects read `scouting`, so a scouting row no longer gets `athlete-required`. New `tests/scouting-upload-eligibility.spec.ts` mirrors T3's cases and reads the T3 migration to assert every refusal sentence verbatim; route-level tests added to the three authorization specs. 260 specs passed.
**follow-ups:**

1. The upload-url, jobs and resubmit selects now read `matches.scouting`: these routes fail on a database without T5 applied.
2. The admin-retry, auto and reprocess paths in `resubmit-job.ts` skip the upload contract entirely (as before), so scouting isn't re-checked there.
3. Add a short scouting note to `docs/ui-revamp-guardrails.md` where it documents `athleteOnRow` and these handlers (T27 territory).
4. The wizard (T14) must opt in to the wider `UploadSubjectChoice` type; `subject-eligibility.ts` is untouched.
5. If the handlers' eligibility block is converted to `errorResponse()`, do upload-url and jobs together.

## T8 · B3 · Give scouting matches no viewer side — done

**gate:** mechanical GATE PASS · completion VERDICT: pass
**changed:** `playerSeat`, `viewerSide` (`viewer-side.ts`) and `programSide` (`program-side.ts`) return null for a scouting row before reading ids; `youSeat` pins scouting to `player1`. `resolveYouSide` yields seat one, `viewerIsYou: false` and a null `playerId` (no KPI history) for scouting; share goes through the same path. MCP `matchReport()` selects `scouting`, skips the roster read and returns a new required `viewerIsYou`. `seatCrestUrls` reads a new `player1_program` embed (`programs!matches_player1_program_id_fkey`) for scouting; `MATCH_DETAIL_COLUMNS` gains it. `isScoutingMatch` takes `Partial<MatchKindRow>`. New `tests/scouting-viewer-side.spec.ts` (16) with a creator-is-viewer both-null fixture beside a non-scouting twin; mcp-auth/mcp-route expectations gained `viewerIsYou`.
**follow-ups:**

1. MCP `get_match`: `orientInsights` in `mcp/server.ts` ignores `viewerIsYou` and still returns seat one's "You…" summary as `insights.me` — fix in T13 (C3b).
2. Other `viewerSide` / `programSide` / `youSeat` callers don't select `scouting` yet (`matches-list-types.ts`, `opponents-load.ts`, `home-recent-data.ts`, `support-server.ts`, `performance-server.ts`, `team-home-server.ts`, `ask-tags.ts`, `ask-server.ts`, `search-command-palette.tsx`); PR 2 must add the column to those selects, not only swap in `countsTowardRecord`.
3. The `player1_program` embed in `MATCH_DETAIL_COLUMNS` makes every match-detail and share read fail until T5; the FK name `matches_player1_program_id_fkey` is assumed (Postgres default).
4. `opponentIsTeammate` has no scouting branch (unreachable while the CHECK holds; cheap guard).

## T9 · C1a · Swap `isPracticeMatch` for `countsTowardRecord` at the inventory — blocked

**gate:** completion VERDICT: needs-work (mechanical gate was stopped once the review failed; not run to completion)
**reason:** Criterion 1 names `team-home-server.ts:583` (`matchContext`) explicitly, and the work left it on `isPracticeMatch`. The implementer's reason is sound: that site is a display label ("Practice"), so swapping it would label a scouting match "Practice". The criterion needs an author decision: drop 583 from the inventory, or give scouting its own `matchContext` label (e.g. "Scouting"). Every other inventory site was swapped, every feeding select/row type gained `scouting`, and the three practice specs gained scouting fixtures (290 specs passed offline, typecheck clean).
**stash:** 3a222d3fc0edb56d95d2d0800f242b850ee48974 (`git stash apply 3a222d3fc0edb56d95d2d0800f242b850ee48974`)
**follow-ups:**

1. The reviewer judged the `lib/schedule/actions.ts` / `lib/wizard/actions.ts` select additions and `DisplayMatch.scouting` not strictly required by criterion 2 (harmless).
2. `team-roster-server.ts` sets `MemberResult.practice = true` for a scouting row; a `scouting` field would be more honest if a display reads `practice`.
3. `support-server.ts` has its own `DbRecentMatch`; check whether it counts matches.

## T11 · C2 · Show scouting in the matches list — done

**gate:** mechanical GATE PASS · completion VERDICT: pass · widget-states check recorded (no loading/empty/Suspense changes)
**changed:** A scouting row shows an outlined `StatePill` "Scouting" in the Draft slot (Draft wins while it's a draft; the Teammate pill is suppressed so a row carries one pill) and an `EmptyMark` em dash ("Scouting, no result") in place of the result mark. The Won/Lost filter never matches a scouting row, and the Result sort puts scouting rows after every decided row in both directions. The title row reads "· N scouting" when N > 0 (a practice-and-scouting row counts once, as scouting). `DisplayMatch` carries `scouting`; the list page feeds it to the title row. New `tests/matches-scouting-rows.spec.ts`; 99 specs passed.
**follow-ups:**

1. The Won/Lost filter and the result sort have no spec; extracting them from `matches-page-content.tsx` into helpers would let a spec pin them.
2. Practice rows also show an em dash but still count in the Won/Lost filter and sort; they could skip the same way.

## T12 · C3a · Add scouting to the ask views — blocked

**gate:** completion VERDICT: pass · mechanical GATE FAIL (test stage; lint and typecheck passed)
**reason:** `tests/ask-prompt.spec.ts` pins the TypeScript `ASK_SCHEMA` (`src/lib/services/ask/schema.ts`) to every column comment in the migrations. The new migration adds `ask.scouting_stats` columns (`player_name`, `player_school`, `opponent_name`, `opponent_school`, …) and rewrites the `ask.matches.player_name` comment, so two tests fail: "ASK_SCHEMA holds every column the migrations comment on" and "player_name is the one column only the team planner is shown". `schema.ts` belongs to T13, so the SQL half cannot pass the gate alone. Needs an author decision: let T12 also update `ASK_SCHEMA` (and the pinned `player_name` comment), or merge T12 and T13 into one task.
**stash:** 364a8fd80fd52a7f042877e79dfac49d1c94fa1c (`git stash apply 364a8fd80fd52a7f042877e79dfac49d1c94fa1c`)
**follow-ups:**

1. `ask.scouting_stats` must join `ASK_VIEWS` in `sql-guard.ts`, `schema.ts` and `describe.ts` before it is queryable (T13).
2. `ask.my_matches()` personal arm still reads a both-null creator row as seat one; add `when m.scouting then null` (latent while personal scouting is refused).
3. `player_school` / `opponent_school` use the `org_type = 'college'` join, so non-college programs show no school name.
4. `ask.scouting_stats` is keyed by name; two spellings of one player are two keys.

## T19 · E2a · Refit the Opponents table tracks and cells — done

**gate:** mechanical GATE PASS · completion VERDICT: pass · widget-states check recorded (team skeleton resized to the new cells; empty/error unchanged)
**changed:** Team tracks `minmax(200px,1fr) 200px 130px 76px 100px 84px` (870px floor ≤ 888px card content at 1280; compact `minmax(150px,1fr) 0 130px 0 100px 84px` = 544px beside the drawer); floors `min-w-[870px]` / `lg:min-w-[544px]`. Plays renders "R · 2H" via new `opponentPlaysShort()` with the full words in a `ChromeTooltip` (lint bans native `title`). School names truncate with the full name in a tooltip. The last column is "Last played": a date (`formatMatchDayShortYear`) linking to the report, no result mark or score. Empty form ticks kept. New `tests/opponents-table-layout.spec.ts` (11) asserts the width arithmetic from `PANEL_WIDTH`; 181 opponents specs passed; the keyboard spec is unchanged.
**follow-ups:**

1. Take the 2a‴ before/after screenshots at 1280 (and with the drawer open) for the PR description.
2. PR #839 sets different tracks (`minmax(150px,1fr) minmax(120px,160px) 124px 130px 92px 190px`, 886px floor, Faced by closes with the drawer); whichever lands second rebases.
3. The personal Opponents table still uses the long Plays wording and the old Last match cell; decide whether it follows.
4. `OpponentLastMatchCell` / `LastMatchPending` are now used only by the personal table.

## T22 · F1 · Adopt shared profile header D on the roster profile — blocked

**gate:** completion VERDICT: pass · mechanical GATE FAIL (test stage: `tests/design-drift.spec.ts` "design drift matches its seeded counts"; lint and typecheck passed)
**reason:** The design-drift gate's "lower-case middot segment" count rose from 2 to 3: `src/components/dashboard/team/player-identity.tsx:148` renders `" · as of {asOf}"`. The fix is sentence case after the middot ("· As of …"), a one-word change, but per the run rules a failed task is not reworked in the run. Everything else met the criteria (header D: crest badge, abbrev · conference with tooltip, Record/Lineup/Plays, scouted-only date; 135 profile specs passed).
**stash:** 5d8ed8b730aa4516097d77ab9a1aafc27dccbabb (`git stash apply 5d8ed8b730aa4516097d77ab9a1aafc27dccbabb`, then capitalise "As of" at `player-identity.tsx:148`)
**follow-ups:**

1. Class year no longer shows on the roster profile (header D has none); Record and Plays now render a dash when empty — confirm with the author.
2. The roster header's player switcher says "Singles N" while the rail says "#N singles"; align.
3. `profile.classYear` is now unused on the profile.
4. Take the 12a/12b before/after screenshots for the PR.

## T23 · F2 · Build the scouting profile route — done

**gate:** mechanical GATE PASS · completion VERDICT: pass · widget-states check recorded (route reuses `PlayerProfileSkeleton`; non-null Suspense fallbacks; error and not-found pages; one justified `return null` dropping the optional "· N analyzed" clause on a failed read)
**changed:** New `/dashboard/opponents/[playerId]` (`page`, `layout`, `loading`, `not-found`, `error`) reusing `ProfileTitle`/`ProfileViewWhen` from `profile-frame.tsx` and a new `ScoutedProfileRail` in `profile-rail.tsx`. Loader `scouted-player-server.ts` reads the player only through `scouted_player()` and builds the season from the player's seat (`scouted_player1_id` → seat one, `opponent_player_id` → seat two) in the active program's readable scouting matches; `notFound()` when no row. New `ScoutingBadge` beside the Statistics heading, "Opponents" breadcrumb root, "Upload scouting film" via `advButton("primary","md")` (hidden when the viewer fails scouting eligibility). Small optional props in `profile-header-slot.tsx` and `profile-statistics-view.tsx`; `player-season-server.ts` exports `readAnalyzedMatches`; `new-match-visit.ts` adds `SCOUTING_UPLOAD_HREF`. `MAP.md` regenerated. New `tests/scouted-player-profile.spec.ts`.
**follow-ups:**

1. T14 should read `?subject=scouting` (or change `SCOUTING_UPLOAD_HREF`).
2. T25 can reuse `ScoutingBadge` on the match page.
3. T20 Opponents rows should link here only when the seat has a `program_players` id.
4. Matches are scoped to the active team workspace; decide whether multi-program staff see film across workspaces.
5. No insight, Ask or ⋯ actions (each needs a roster id); rail Matches/Opponents are plain counts; Net game shows "Passed or lobbed" (the lob read is service-role).
6. Eyes-on against frame 2d once a scouting match exists.

## T25 · G1 · Mark scouting on the match page — done

**gate:** mechanical GATE PASS · completion VERDICT: pass · widget-states check recorded (title row only; no loading/empty changes)
**changed:** `Match` gains optional `isScouting` (set in `transformDbMatchToMatch`); `MatchReportTitle` (`report-title-row.tsx`) puts the shared `ScoutingBadge` beside the heading for a scouting match and renders the bare `<h1>` otherwise. Side labels already read names (`viewerIsYou` false since T8) and `page.tsx` already picks the observer summary via `insightSummaryFor`; the new `tests/match-report-scouting.spec.ts` (9) pins the badge, its absence on a normal match, no "You", and the observer voice. 67 related specs passed.
**follow-ups:**

1. The badge is on the shared title, so it shows on Statistics, Visualizations and Video; restrict to Statistics with a `state.view` check if wanted.
2. The share link and admin loaders don't read the scouting flag, so neither shows the badge; decide for share links.
3. "Save as view" still suggests names like "You serving" on a scouting report.

- **gate:** not run. The subagent returned two decisions that are the user's call, so the work was stashed before the gate.
- **stash:** fc4d664f010ea34aafb91f47ceb313453bcd506f ("blocked: T26")
- **reason:**
  1. The usage ledger has one row per member (the `program_usage_by_member` RPC), not one per upload. The pill needed a split "Scouting" row per member, which is a layout change the artifact doesn't show (AGENTS.md: layout is the user's call).
  2. Labelling other members' uploads needs a service-role read of `processing_usage`/`processing_jobs`/`matches.scouting`, because coach RLS can't see them. Options: approve the service-role read, or add a SECURITY DEFINER RPC (a migration).
- **stashed work:** `withScoutingShare()` in `usage-server.ts`, `ledgerRows()` in `usage-format.ts`, a `StatePill` in `program-usage-card.tsx`, opt-in `{ withScouting: true }` on Settings › Usage, specs (14 passed locally).

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:** AGENTS.md (Data flow: scouting paragraph), docs/ui-revamp-guardrails.md (§4 scouting uploads). MAP.md was already current, with `/dashboard/opponents/[playerId]` at line 73.
- **follow-ups:** the two open items are recorded as open in both docs. The wizard's court-end step is described as planned (T14–T17).

- **re-run (author decision 2026-11-26):** T12 may edit `schema.ts`. Resumed from stash 364a8fd8.
- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `20261126090000_ask_scouting_views.sql`: `ask.matches.scouting` plus both names; new `ask.scouting_stats` through `ask.my_matches()`; `ask_reader` grant only. The 84 stat-column comments are now static, because the spec regex can't see `format()` comments.
  - `schema.ts`: the `scouting` column, and `ASK_SCOUTING_STATS_SCHEMA`, kept out of `ASK_VIEWS`.
  - `ask-prompt.spec.ts`: parity now covers the new view.
  - `scouting.test.mjs`.
- **follow-ups:**
  - **T13** must also touch `sql-guard.ts`, `focus.ts` and `tests/ask-sql-guard.spec.ts` to move scouting_stats into `ASK_VIEWS`. Once it's queryable, the `matches.scouting` comment can name the view again.
  - **Personal-scope leak (latent):** a programless scouting row would read as side 'me' in `match_stats`/`points`/`shots`/`point_plays`. T3's trigger refuses personal scouting today; it needs a guard before personal scouting ships.
- **migration not applied** (like T5).

- **re-run (author decision 2026-11-26):** `team-home-server.ts:583` (`matchContext`) was dropped from the inventory: it's a caption built only by `teamMatchRow()`, which nothing outside the specs calls. Resumed from stash 3a222d3f.
- **fix during the re-run:** the stash auto-merge added a duplicate `scouting` field to `matches-list-types.ts` (T11 already had it). I reverted that file to HEAD.
- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - 13 inventory sites now use `countsTowardRecord`.
  - Selects and row types now carry `scouting`, including the ask-server/arrival/personal-matches, schedule and wizard selects that feed `headToHeadRows`.
  - `MatchKindRow.match_type` is now optional.
  - The 3 practice-exclusion specs gained scouting fixtures.
- **follow-ups:** the `teamMatchRow` comment "A practice session is listed, never marked" now also applies to scouting.

- **gate:**
  - lint and typecheck PASS.
  - First test run was killed by an outside SIGTERM partway through, with no failures before the kill.
  - Re-run: 11104 passed, 1 failed. The failure was `viz-approach-filters-browser.spec.ts`, whose beforeAll harness start hit the 30s timeout; the machine was loaded (47 min run). It's unrelated to the diff, and re-run alone it passed 18/18. Treated as a flake.
  - Completion review VERDICT: pass.
- **changed:**
  - `team-home-server.ts`: `teamSeasonCounts` (pure; drops scouting before analysed / new-results / matchCount / first report).
  - `wizard/actions.ts`: `opponentsPlayed` and `playerStyleFromMatches` filter `.not("scouting","is",true)` in the query.
  - `setup-progress-server.ts`: `anySentMatch` skips scouting.
  - `home-feed-server.ts`: exports `summarize`.
  - New `tests/scouting-excluded.spec.ts` (6 tests).
- **follow-ups:**
  - The PR description must say "scouting does not count toward setup progress" is built as proposed but not yet confirmed by the author.
  - The home feed's analyzing/analyzed/matchCount still include scouting rows (not in this task's scope).

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `prompts.ts`: `ASK_PRACTICE_RULE` now reads "PRACTICE AND SCOUTING NEVER COUNT" and uses `ASK_RECORD_FILTER` (adds `and not scouting`); new team-only `ASK_TEAM_SCOUTING_RULE`.
  - `mcp/server.ts`: `INSTRUCTIONS` now says "six ask views"; `opponent_scouting` gains a `scouting` block; `list_matches`/`get_match` carry `scouting`; `get_match` returns `stats.players` for scouting.
  - `describe.ts`: documents the view (team only) and the column.
  - `schema.ts`, `sql-guard.ts`, `focus.ts`: `scouting_stats` moves into `ASK_VIEWS`, team-only. New guard rule: a query reading `scouting_stats` must mention `player_name`.
  - Specs: `ask-prompt`, `ask-sql-guard`, `mcp-route`.
  - `database.ts` and `mcp-auth.spec.ts` untouched.
- **follow-ups:**
  - **Deploy order:** the code reads `ask.matches.scouting` and `ask.scouting_stats`, so T12's migration must be applied before this ships, or every record query fails.
  - The new player_name refusal in sql-guard needs the whole-branch review to look at it.

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `team-opponents.ts`: `scoutedSeats`, `scoutingOnlyOpponent`; `TeamOpponent.scoutingOnly` / `scoutingMatchIds`.
  - `opponents-load.ts`: keeps scouting rows and reads seat-one columns; no stat reads for film.
  - `opponents-views.ts`: Source facet (Any / Faced / Scouting) in the model only.
  - Specs: `team-opponents`, `opponents-views`, and `opponents-practice-excluded` (rewrite of T9's identical-page assertion; faced rows stay field-for-field equal).
- **widget-states:** pure view-model edit with no render change; marked.
- **follow-ups:**
  - MCP `opponent_scouting` now lists scouting-only players in `opponents` (played 0) and in `totals.opponents`, as well as under `scouting`. It should filter `scoutingOnly` (a T13 area follow-up).
  - `opponents-analytics.ts` should track the `source` facet when T20 wires it.

- **gate:** PASS (lint, typecheck, full npm test), after the prefill fix; completion review VERDICT: pass; pipeline-guardrails review: the played path is unchanged.
- **changed:**
  - `MatchSubject` gains `scouting`, offered via `isProgramStaff` and refused in the admin console.
  - `buildMatchData` writes the scouting row shape.
  - New `scouting-seats.ts`: `resolveScoutingSeats` makes one `contribute_opponent_player` call per seat; a refusal leaves the seat name-only.
  - `rosterSubjectFor` takes an optional workspace and resumes scouting drafts.
  - New `tests/upload-scouting-subject.spec.ts` (33 tests).
- **fix from the guardrails review:** the profile prefill no longer fills seat one with the uploader's name or style for a scouting subject (chosen mid-flight or seeded).
- **decisions:**
  - Single-token names and the program's own school make no RPC call (same as the played save).
  - New form keys `playerTeamProgram` / `playerTeamSchool` / `playerTeamSource` for seat one's school; T16 binds them.
  - Two new refusals: a scouting save with a scheduled line, and from the admin console.
- **for T16 (from the guardrails review; latent until T15 ships the picker):**
  - The court-end prompt falls back to "You" for scouting (`TrimStepContent.tsx:1163` / `wizard-view.ts subjectFirstNameOf`); this is T16's criterion.
  - The details step treats scouting as isSelf (`UploadWizardSteps.tsx:435`): it shows the "You" pill and offers "Save to my profile", which would write the scouted player's style to the coach's users row.
  - `playerSubjectIsRoster:false` makes a missing seat-one name read as "your name".
  - SwingVision's "player 1 is the selected athlete" confirmation has an empty name.

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `RosterMenu.tsx`: `ScoutingMenuSection`, heading "Scouting · Staff only". The capital S follows design-drift Check 8, not the task text.
  - `SourceStepContent.tsx`: scouting chosen state with binoculars.
  - `SubjectBar.tsx`: scouting bar with "Not scouting?".
  - `useUploadMatchWizard.ts`: exposes `whoPlayed.scoutingOffered`.
  - New `tests/upload-scouting-for-menu.spec.ts` (7 tests).
- **widget-states:** not a data widget; the `return null` is the not-offered case for players.
- **follow-ups:**
  - `StartOverDialog` wording still says "a different player" for scouting.
  - The binoculars glyph is drawn in two places (simplify candidate).
  - The 1280 frame comparison is left for /pr-check 3b.

- **gate:** PASS (lint, typecheck, full npm test), after the guardrail fixes; completion review VERDICT: pass (re-judged after the fixes); pipeline-guardrails review: played path byte-identical.
- **changed:**
  - New `ScoutingPlayers.tsx`: two typed seats, school under the name, grey note from frame 1c.
  - New `court-end-question.ts`: names both ends; "Player 1 / Player 2" before names exist, plus a hint.
  - `isSelf` is false for scouting: no You pill, no Save to my profile.
  - `validation.ts`: neutral `SEAT_LABELS`.
  - `ImportIdentityNotice.tsx`: scouting branch.
  - `program-crest.tsx`: new 20px size.
  - New spec `upload-scouting-details.spec.ts` (25 tests).
- **guardrail fixes:**
  - Renaming a seat that was named at answer time clears `initialTopPlayerIsPlayer1` (`courtEndAnswerOutdated`).
  - A subject-kind change into or out of scouting clears it.
- **open for the author:**
  - The trim step is asked before names exist, and an answer given while the seats are unnamed can be swapped later without detection.
  - A read-back micro line under each name ("Top of frame at the start") would close it, but that's a layout addition to frame 1c′.
- **follow-ups (/pr-check):**
  - A ref is set inside the setFormData updater, and it isn't persisted with a draft.
  - `validation.ts` uses a reverse label lookup.
  - The 20px crest is a new DS size.
  - Long names in the answer cards are nowrap.

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `ScoreBlock.tsx`: an optional `crests` prop. A 20px `ProgramCrest` sits left of the name, an invisible 20px slot holds alignment when only one side has a school, and there's no slot when neither does. Seat order is unchanged.
  - `match-crests.ts`: `wizardSeatSchools`.
  - `DetailsStepContent.tsx` / `UploadWizardSteps.tsx`: wire the team program.
  - New `tests/score-block-crest.spec.ts` (5 tests).
- **widget-states:** visual-only row addition with no loading state; marked.
- **open for the author:**
  - A personal upload has no player-school source, so that row gets an empty slot (frame 1d showed a crest).
  - Personal opponent crests appear only when a draft already carries a team.
  - A before/after for the PR description is still owed (can't live in the diff).

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `team-opponents-table.tsx`: `ScoutedDivider` "Scouted, not yet faced · N" (eyebrow-sm, no hairline).
  - `opponent-cells.tsx`: binoculars after the name; Faced by and Record show `EmptyMark`.
  - `opponents-toolbar.tsx`: the Source facet in the single Filters panel, staff-only via `canScout`.
  - `ScoutingEmptyBody` (empty state).
  - `opponents-views.ts`: `groupScoutedLast`, `isScoutingFilmEmpty`.
  - `TableEmptyBody`: description and link action.
  - Skeleton remembers scouted rows.
  - Analytics tracks `source`.
  - New `tests/opponents-scouting-group.spec.ts` (10 tests).
- **widget-states:**
  - loading: the skeleton draws the divider from shape memory;
  - empty: the honest Scouting empty state;
  - error: unchanged.
- **follow-ups:**
  - `SCOUTING_UPLOAD_HREF` (`/dashboard/matches/new?subject=scouting`, from T23) isn't read by the wizard page, so the "Upload scouting film" links open a plain wizard. The page needs a `subject` search param that seeds `{kind:"scouting"}` for staff.
  - The before/after for the PR description is still owed.

- **gate:** PASS (lint, typecheck, full npm test); completion review VERDICT: pass
- **changed:**
  - `team-opponent-drawer.tsx`: mounts `ScoutingFilmSection` after Recent matches when `scoutingMatchIds` is non-empty.
  - New `opponent-scouting-film.ts`: `useScoutingFilm`, a browser-client read of `matches` by id through RLS (no service role), cached per opponent.
  - New `opponent-scouting-film-section.tsx`: rows on `RECENT_MATCH_GRID` with a binoculars mark.
  - New `tests/opponent-drawer-scouting.spec.ts` (10 tests).
- **widget-states:**
  - loading: a `PendingRegion` skeleton, one row per known id;
  - error: one line;
  - empty: "No scouting film to show."
- **follow-ups:**
  - A scouting-only opponent's drawer shows a thin "All 0-0" head-to-head.
  - The Plays Add/Change action shows for scouting-only opponents.
  - The RLS read needs the rls-boundary review at /pr-check.
