# Tasks — claude/scouting-match-type-ac8ac1

> Scope: scouting uploads — staff upload film of two players off their roster; plan at `work/scouting-upload/plan.md`, design at https://claude.ai/artifact/4Kbszg3cziv5FhKUJYaRq2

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

## T1 · A1 · Add scouting columns and shape CHECK

- **status:** done
- **model:** fable
- **files:** `supabase/migrations/<ts>_scouting_matches.sql` (new), `tests/database/scouting.test.mjs` (new), `tests/database/fixtures/` (guess: minimal dependency tables for the harness)
- **done when:**
  - [ ] The migration adds `matches.scouting boolean not null default false`, `scouted_player1_id uuid` referencing `program_players`, `player1_program_id uuid` referencing `programs`, and `player1_school text`, and adds no audience column
  - [ ] A `matches_scouting_shape` CHECK requires `player1_id`, `player2_id` and `event_entry_id` to be null when `scouting` is true, requires the three new seat-one columns to be null when it is false, and leaves `program_id` free to be null
  - [ ] The migration creates a partial index on `(program_id) where scouting`
  - [ ] `tests/database/scouting.test.mjs` runs the migration on PGlite and has one accepted and one rejected insert for each CHECK arm
- **notes:** PR1 (A+B). Plan step A1 in `work/scouting-upload/plan.md`; design and decisions at https://claude.ai/artifact/4Kbszg3cziv5FhKUJYaRq2. Write the file only: applying it is T5. Never hand-format `supabase/migrations/`. The repo's migrations run about 100 behind the live database, so check the live `matches` and `program_players` shape through the Supabase MCP (read-only) before writing, and build the PGlite fixture from that. The CHECK allows a null `program_id` so personal Coach plans fit later (decision 2); the trigger in T3 is what refuses personal scouting today.

## T2 · A2 · Add `can_read_match` and point match reads at it

- **status:** done
- **model:** fable
- **needs:** T1
- **files:** `supabase/migrations/<ts>_scouting_access.sql` (new), `tests/database/scouting.test.mjs`
- **done when:**
  - [ ] The migration defines `public.can_read_match(m matches)`: a program scouting row is readable by that program's owner, coach or staff, a personal scouting row only by its creator, and every non-scouting row keeps today's four arms unchanged
  - [ ] The `matches` SELECT policy and `visible_match_ids()` both call `can_read_match`, and `ask.my_matches()` gains the same scouting branch
  - [ ] Program owners get UPDATE and DELETE on their program's scouting rows
  - [ ] The PGlite test shows owner, coach and staff reading a scouting match, and a player, a non-member and a demoted uploader reading nothing
  - [ ] The PGlite test shows `points`, `shots` and `match_stats` hidden from the player through `visible_match_ids()`, and `ask.my_matches()` returning no scouting row to a player
- **notes:** PR1 (A+B). Plan step A2. This is the main proof that players and non-members can't read scouting film. `ask.my_matches()` is SECURITY DEFINER and skips RLS, so its branch has to be written by hand. Read the live definitions of the SELECT policy, `visible_match_ids()` and `ask.my_matches()` before replacing them. A `drop` + `create` resets grants (AGENTS.md), so re-grant whatever each function had. Owners get UPDATE/DELETE because the program owns the film (decision 6).

## T3 · A3 · Refuse ineligible scouting inserts in the trigger

- **status:** done
- **model:** fable
- **needs:** T1
- **files:** `supabase/migrations/<ts>_scouting_trigger.sql` (new), `tests/database/scouting.test.mjs`
- **done when:**
  - [ ] The migration adds `scouting_upload_refusal(program, uploader)`, which applies steps 1–3 of `upload_eligibility_refusal()` (workspace, approval, the program's upload-policy ladder), refuses the `player` role, and refuses personal scouting with the sentence "Scouting is for team workspaces for now"
  - [ ] `matches_block_client_regraft` calls it on INSERT when `new.scouting`, refuses any UPDATE that changes `scouting`, and lists `scouting` in the trigger's column list
  - [ ] `stamp_match_training_exclusion()` sets `exclude_from_training` on every scouting row
  - [ ] The PGlite test shows a player insert refused, a coach refused in an owner-only program, a flip refused in both directions, and `exclude_from_training` stamped
- **notes:** PR1 (A+B). Plan step A3 (decisions 5 and 7). T7 copies these refusal sentences word for word into TypeScript, so keep each one on a single greppable line. Read the live bodies of `upload_eligibility_refusal()`, `matches_block_client_regraft` and `stamp_match_training_exclusion()` first; the repo copies may be stale.

## T4 · A4 · Add `scouted_player` and `set_scouted_lineup`

- **status:** done
- **model:** fable
- **needs:** T2
- **files:** `supabase/migrations/<ts>_scouted_player_read.sql` (new), `tests/database/scouting.test.mjs`
- **done when:**
  - [ ] `scouted_player(p_player_id)` is SECURITY DEFINER and returns name, hand, backhand, `lineup_spot`, `updated_at`, school, abbreviation, conference and crest only when the caller can read at least one scouting match that seats that player
  - [ ] `set_scouted_lineup(p_player_id, p_spot)` updates `lineup_spot` only for owner, coach or staff of the contributing program
  - [ ] Both functions grant EXECUTE to `authenticated` only, with no `anon` grant
  - [ ] The PGlite test shows a stranger getting no row, staff of the contributing program reading and setting the lineup, and a player of that program doing neither
- **notes:** PR1 (A+B). Plan step A4. The function exists because `program_players` RLS is "members of the row's program" and contributed opponent rows belong to the opponent's program, so our staff can't read them directly. "Seats it" means `scouted_player1_id` or `opponent_player_id`. Use `can_read_match` from T2 for the visibility test, and pin `search_path` in both functions.

## T5 · A5 · Apply A1–A4 and record advisors

- **status:** later
- **model:** fable
- **needs:** T1, T2, T3, T4
- **files:** `supabase/migrations/<ts>_scouting_*.sql` and `<ts>_scouted_player_read.sql` (rename to the applied versions), `work/scouting-upload/apply-log.md` (new)
- **done when:**
  - [ ] `work/scouting-upload/apply-log.md` names the Supabase branch the four migrations were applied to and the version `list_migrations` reports for each
  - [ ] Each of the four migration filenames in `supabase/migrations/` starts with the version recorded in the log
  - [ ] The log holds the `get_advisors` (security) result taken after the apply and states that it adds zero findings over the result taken before
- **notes:** PR1 (A+B), and PR1 must not merge until this is done: T6 adds `scouting` to shared select lists, which fail against a database without the column. Status is `later` on purpose. Promoting it to `todo` is the author's go-ahead for the Supabase branch run only; applying to the live project (`pouxujkhtbvkdwbzfvka`) needs the author's explicit yes in session and must never happen in an unattended run. Apply through the Supabase MCP `apply_migration`, branch first, then live. The plan says "regenerate the TypeScript types", but this repo has no generated types file, so the hand-written row types in T6 are the equivalent. No live-DB spec runs against production (`LIVE_DB_ALLOW_PROD` rule).

## T6 · B1 · Add `isScoutingMatch` and `countsTowardRecord`

- **status:** done
- **model:** opus
- **needs:** T1
- **files:** `src/lib/matches/match-type.ts`, `src/lib/data/types.ts` (guess: match row types), the shared match select lists under `src/lib/data/` (guess), `tests/match-type.spec.ts`
- **done when:**
  - [ ] `match-type.ts` exports `isScoutingMatch(row)` and `countsTowardRecord(row)`, where `countsTowardRecord` is false for a practice row, false for a scouting row and true otherwise
  - [ ] `match-type.ts` still imports nothing from `next/headers` or Supabase
  - [ ] The match row types carry `scouting: boolean` and the shared select lists include the `scouting` column
  - [ ] `tests/match-type.spec.ts` covers both helpers, including a row that is both practice and scouting and a row whose `scouting` is undefined
- **notes:** PR1 (A+B). Plan step B1. `isPracticeMatch` takes the `match_type` string; the new helpers take a row, so settle the smallest row shape (`{ match_type, scouting }`) here. T9 swaps the call sites, so don't touch them in this task. The select-list change reads a column that exists live only after T5.

## T7 · B2 · Add the scouting upload contract

- **status:** done
- **model:** fable
- **needs:** T3, T6
- **files:** `src/lib/workspace/upload-eligibility.ts`, `src/lib/services/splitstep/match-athlete.ts`, `src/app/api/splitstep/upload-url/handler.ts` and `route.ts`, `src/app/api/splitstep/jobs/handler.ts`, `src/lib/services/splitstep/resubmit-job.ts`, `tests/upload-eligibility.spec.ts` or a new `tests/scouting-upload-eligibility.spec.ts` (guess)
- **done when:**
  - [ ] `upload-eligibility.ts` accepts a `scouting` athlete choice that skips the athlete step and still applies the workspace, approval, role and upload-policy checks
  - [ ] `athleteOnRow()` reads `scouting` from the row, and the upload-url, jobs and resubmit paths no longer answer a scouting match with `athlete-required`
  - [ ] An offline spec covers the same cases as T3's database test: player refused, coach refused in an owner-only program, personal workspace refused, staff allowed where policy allows
  - [ ] The spec reads T3's migration file and asserts each TypeScript refusal sentence appears in it verbatim
- **notes:** PR1 (A+B). Plan step B2. The SQL trigger is the authority and this is its mirror, so a sentence that differs is a bug in this task. Read `docs/ui-revamp-guardrails.md` before touching `match-athlete.ts`: the athlete choice is one of the inputs that attributes every statistic to a player. Refusals go through `errorResponse()` in `src/lib/services/match-video/http.ts`.

## T8 · B3 · Give scouting matches no viewer side

- **status:** done
- **model:** fable
- **needs:** T6
- **files:** `src/lib/data/viewer-side.ts`, `src/lib/data/program-side.ts`, `src/lib/data/match-detail-server.ts` (`resolveYouSide`), `src/lib/data/match-share-server.ts`, `src/lib/services/mcp/user-reads.ts`, `src/lib/data/match-crests.ts`, a new `tests/scouting-viewer-side.spec.ts` (guess)
- **done when:**
  - [ ] Viewer-side and program-side resolution return no side for a scouting row, and the match report is pinned to seat one
  - [ ] `viewerIsYou` is false for every scouting match, in the match-detail, share and MCP read paths
  - [ ] Seat one's crest for a scouting match is resolved from `player1_program_id`, not from the uploading program
  - [ ] An offline spec shows a scouting row never resolving to "player1 = you", including when the viewer created the match and both `player1_id` and `player2_id` are null
- **notes:** PR1 (A+B). Plan step B3. Because `viewerIsYou` is false, `src/lib/data/insight-voice.ts` picks the observer voice by itself; don't edit that file. The null-ids case is the dangerous one: a reader that falls back to "the creator is player one" would label a scouted player as "You".

## T9 · C1a · Swap `isPracticeMatch` for `countsTowardRecord` at the inventory

- **status:** done
- **model:** sonnet
- **needs:** T6
- **files:** `src/lib/data/opponents-load.ts`, `opponents-server.ts`, `player-profile-server.ts`, `player-season-server.ts`, `team-roster-server.ts`, `team-home-server.ts`, `home-feed-server.ts`, `home-recent-data.ts`, `home-serve-data.ts`, `match-stats-server.ts`, `performance-server.ts`, `personal-kpis-server.ts`, plus `tests/practice-excluded-from-record.spec.ts`, `tests/practice-excluded-from-team.spec.ts`, `tests/opponents-practice-excluded.spec.ts`
- **done when:**
  - [ ] Each call site in the plan's C1 inventory (`opponents-load.ts:107`, `opponents-server.ts:221/244`, `player-profile-server.ts:216`, `player-season-server.ts:215`, `team-roster-server.ts:377`, `team-home-server.ts:1241/1386`, `home-feed-server.ts:199`, `home-recent-data.ts:142`, `home-serve-data.ts:59`, `match-stats-server.ts:146`, `performance-server.ts:925`, `personal-kpis-server.ts:66`) calls `countsTowardRecord` in place of `isPracticeMatch`
  - [ ] Every row type and select feeding those call sites carries `scouting`
  - [ ] The three practice-exclusion specs each gain a scouting fixture row and assert the reader's output is identical with and without it
  - [ ] No `isPracticeMatch` use outside the inventory is changed
- **notes:** PR2 (C; must merge before PR3, or the first real scouting upload counts in Team Home and records). Plan step C1, mechanical half. Line numbers are from the plan and may have drifted, so find each site by its `isPracticeMatch` call. `isPracticeMatch` stays where it means "is this a practice session" for display (`event-cell.tsx`, `MatchTypeField.tsx`, `match-detail-server.ts`, `personal-matches-server.ts`, `ask/facts.ts`); leave those alone. `team-home-server.ts:583` (`matchContext`) was dropped from the inventory by author decision 2026-11-26: it is a display caption built only by `teamMatchRow()`, which nothing outside the specs calls, so it stays on `isPracticeMatch`.

## T10 · C1b · Close the scouting leaks in home, team home and wizard lookups

- **status:** done
- **model:** opus
- **needs:** T9
- **files:** `src/lib/data/home-feed-server.ts`, `src/lib/data/team-home-server.ts`, `src/lib/wizard/actions.ts`, `src/lib/data/setup-progress-server.ts`, plus `tests/practice-excluded-from-team.spec.ts` or a new `tests/scouting-excluded.spec.ts` (guess)
- **done when:**
  - [ ] `home-feed-server.ts`'s `lastFive` is unchanged by a scouting row
  - [ ] `team-home-server.ts`'s analysed count, new-results count, `matchCount` and first report back are unchanged by a scouting row
  - [ ] `opponentsPlayed` and `playerStyleFromMatches` in `src/lib/wizard/actions.ts` skip scouting matches
  - [ ] `setup-progress-server.ts` does not count a scouting match toward team setup
  - [ ] An offline spec compares each of those outputs with and without a scouting fixture row and expects them equal
- **notes:** PR2 (C). Plan step C1, the leaks the swap doesn't reach. Open item carried from the plan: "scouting does not count toward setup progress" is the proposal, not yet confirmed by the author. Build it as proposed and say so in the PR description. If a loader can only be tested against a live database, extract the counting into a pure function and test that; no live-DB specs.

## T11 · C2 · Show scouting in the matches list

- **status:** done
- **model:** opus
- **needs:** T6
- **files:** `src/components/dashboard/matches/matches-page-content.tsx`, `match-card-list.tsx`, `matches-title-row.tsx`, `src/lib/data/matches-page-server.ts`, `src/lib/data/matches-list-types.ts`, `tests/matches-practice-rows.spec.ts` or a new `tests/matches-scouting-rows.spec.ts` (guess)
- **routes:** `/dashboard/matches`
- **done when:**
  - [ ] A scouting row renders an outlined `StatePill` reading "Scouting" in the Draft slot, and a scouting row that is still a draft renders "Draft" instead
  - [ ] A scouting row's result renders as an em dash
  - [ ] The Won/Lost filter and the result sort skip scouting rows
  - [ ] The title row appends "· N scouting" when N is above zero and nothing when it is zero
  - [ ] A component spec asserts the pill, the em dash and the title-row count from rendered markup
- **notes:** PR2 (C). Plan step C2. Use the `trace-route` skill first: `matches-page-content.tsx` also exists under `src/components/admin/matches/`, and the dashboard one is the target. Read `.skills/advantage-analytics-design/SKILL.md` before building. The plan's eyes-on screenshot at 1280 is covered by `routes:` and `/pr-check` Stage 3b.

## T12 · C3a · Add scouting to the ask views

- **status:** done
- **model:** fable
- **needs:** T2
- **files:** `supabase/migrations/<ts>_ask_scouting_views.sql` (new), `src/lib/services/ask/schema.ts` (ASK_SCHEMA must match the migration's view comments, which `tests/ask-prompt.spec.ts` pins; author decision 2026-11-26), `tests/database/scouting.test.mjs` or `tests/ask-views-parity.spec.ts` (guess)
- **done when:**
  - [ ] `ask.matches` gains a `scouting` column and fills both player names for a scouting row
  - [ ] A new `ask.scouting_stats` view returns one row per scouted player, keyed by name
  - [ ] Both views read only through `ask.my_matches()`, and a test shows a player in the program getting no row from `ask.scouting_stats`
  - [ ] The migration grants `ask.scouting_stats` to exactly the roles the existing ask views hold (`ask_reader`)
- **notes:** PR2 (C). Plan step C3, SQL half; the plan invited the split. Applying this migration is not in this task: it needs the author's go-ahead like T5, branch first. Read the live definition of `ask.matches` before replacing it. `tests/ask-views-parity.spec.ts` may pin the view list against `describe.ts`; if it fails only because the description is missing, that is T13's half.

## T13 · C3b · Teach Ask and MCP that scouting never counts

- **status:** done
- **model:** opus
- **needs:** T6, T12
- **files:** `src/lib/services/ask/prompts.ts`, `src/lib/services/mcp/describe.ts`, `src/lib/services/mcp/server.ts`, `src/lib/services/mcp/user-reads.ts` (guess), `tests/ask-prompt.spec.ts`, `tests/ask-views-parity.spec.ts`, `tests/mcp-route.spec.ts` (guess)
- **done when:**
  - [ ] The practice rule in `ask/prompts.ts` and in `mcp/server.ts`'s `INSTRUCTIONS` states that practice and scouting never count toward a record, win–loss count, head-to-head or season statistic
  - [ ] `mcp/describe.ts` documents `ask.scouting_stats` and the `scouting` column on `ask.matches`
  - [ ] The `opponent_scouting` tool returns scouting film in a separate `scouting` block and its record figures are the same with and without scouting matches
  - [ ] `list_matches` and `get_match` results carry `scouting: true` for a scouting match
  - [ ] A spec pins the new rule's wording in both prompts, and `tests/mcp-auth.spec.ts` is unchanged and still passes
- **notes:** PR2 (C). Plan step C3, TypeScript half. Don't add a service-role call: `src/lib/services/ask/database.ts` stays at three function calls (AGENTS.md). `INSTRUCTIONS` says "the five ask views"; that count changes with the new view. No new user-side RPC is needed, so the `client_id` write-guard allowlist is untouched.

## T14 · D1 · Add the scouting subject to the wizard model

- **status:** todo
- **model:** fable
- **needs:** T7, T8, T9, T10, T11, T12, T13
- **files:** `src/components/dashboard/matches/new-match-wizard/subject-eligibility.ts`, `useUploadMatchWizard.ts`, `utils.ts`, `types.ts`, `src/app/dashboard/matches/new/page.tsx`, `src/app/dashboard/team/upload/page.tsx`, `src/lib/wizard/draft-row-fields.ts` (guess), a new `tests/upload-scouting-subject.spec.ts` (guess)
- **done when:**
  - [ ] `MatchSubject` has a `scouting` variant, and `subject-eligibility.ts` offers it only to owner, coach or staff of a team workspace
  - [ ] The row writer for a scouting subject sets `scouting: true`, null `player1_id`, `player2_id` and `event_entry_id`, and fills `player1_program_id` and `player1_school`
  - [ ] On save it calls `contribute_opponent_player` once for each seat that has a directory school and stores the returned ids in `scouted_player1_id` and `opponent_player_id`
  - [ ] When `contribute_opponent_player` refuses, the save still succeeds and that seat is stored name-only with a null player id
  - [ ] A wizard unit spec covers the scouting row shape, the refused-contribution case, and a draft that resumes as a scouting subject
- **notes:** PR3 (D). PR2 must merge first, which is why this needs every C task. Plan step D1. Open item carried from the plan: when the opponent school manages its own roster the contribution is refused, and the proposal (not yet confirmed) is that the seat stays name-only, with no profile or Lineup; the alternative is matching their existing roster row by name. Build the name-only path. Read `docs/ui-revamp-guardrails.md` first: this is the writer for the wizard inputs that attribute statistics to a player. Creating a scouting row also needs T5 applied live.

## T15 · D2 · Add the Scouting choice to wizard step 1

- **status:** todo
- **model:** opus
- **needs:** T14
- **files:** `src/components/dashboard/matches/new-match-wizard/SourceStepContent.tsx`, `RosterMenu.tsx`, `SubjectBar.tsx`, `tests/upload-subject-bar.spec.ts`, `tests/roster-subject.spec.ts` (guess)
- **routes:** `/dashboard/matches/new`, `/dashboard/team/upload`
- **done when:**
  - [ ] The For menu renders a section headed "Scouting · staff only" for owner, coach and staff
  - [ ] The section is absent from the rendered menu for a viewer whose role is player
  - [ ] Choosing it shows the chosen state with a binoculars icon in the avatar slot, and `SubjectBar` renders a Scouting subject
  - [ ] A component spec asserts the staff markup, the player markup with no Scouting row, and the Scouting subject bar
- **notes:** PR3 (D). Plan step D2; frames 1a and 1b in the artifact are the reference, compared at 1280×800 in `/pr-check` Stage 3b. The new menu section is an approved layout change, part of the design the author signed off. Read `.skills/advantage-analytics-design/SKILL.md` first. Don't name third-party camera apps anywhere in the wizard.

## T16 · D3 · Two typed players on the details step

- **status:** todo
- **model:** fable
- **needs:** T14
- **files:** `src/components/dashboard/matches/new-match-wizard/DetailsStepContent.tsx`, `src/components/dashboard/matches/opponent-team-field.tsx`, `src/components/dashboard/matches/new-match-wizard/TrimStepContent.tsx`, a new `tests/upload-scouting-details.spec.ts` (guess)
- **routes:** `/dashboard/matches/new`, `/dashboard/team/upload`
- **done when:**
  - [ ] For a scouting subject the details step renders two typed player fields, each with the existing directory school search, and the school sits under the name
  - [ ] The grey scouting note renders on that step for a scouting subject and not for any other subject
  - [ ] The court-end question labels both ends with the typed player names and never renders "You" for a scouting subject
  - [ ] A component spec asserts all three, and the existing non-scouting details and trim specs pass unchanged
- **notes:** PR3 (D). Plan step D3; frames 1c and 1c′ are the reference. Routed to `fable` because the court-end question is one of the three inputs in `docs/ui-revamp-guardrails.md` that attribute every statistic to the wrong player when wrong, with nothing looking broken. Read that doc first. The two-player layout for scouting is approved. The non-scouting step must not move.

## T17 · D4 · Crest in the score grid

- **status:** todo
- **model:** opus
- **files:** `src/components/dashboard/matches/new-match-wizard/ScoreBlock.tsx`, `ScoreCell.tsx` (guess: the score-grid row lives in or beside these), `tests/score-block-translation.spec.ts` or a new `tests/score-block-crest.spec.ts` (guess)
- **routes:** `/dashboard/matches/new`, `/dashboard/team/upload`
- **done when:**
  - [ ] A 20px crest renders left of a player's name in the score grid when that side has a school
  - [ ] When neither side has a school, no crest slot is rendered
  - [ ] When only one side has a school, the other side renders an empty slot of the same width, so the names stay aligned
  - [ ] A component spec asserts all three cases from rendered markup, including a personal-workspace upload
- **notes:** PR3 (D). Plan step D4; frames 1c and 1d (personal) are the reference. This applies to every upload in every workspace, not only scouting, which is why it's its own step and needs nothing else. The layout change is approved by the author; put the before/after in the PR description (it can't live in the diff). Reuse the existing crest component and `src/lib/data/match-crests.ts`.

## T18 · E1 · Load scouted players into Opponents

- **status:** todo
- **model:** opus
- **needs:** T6, T9
- **files:** `src/lib/data/opponents-load.ts`, `src/lib/data/team-opponents.ts`, `src/lib/data/opponents-server.ts`, `src/components/dashboard/opponents/opponents-views.ts`, `tests/team-opponents.spec.ts`, `tests/opponents-views.spec.ts`
- **done when:**
  - [ ] A scouting match adds both of its seats to the opponents list
  - [ ] A scouting match changes no Record, no head-to-head figure and no "no roster player" footnote count
  - [ ] An opponent seen only in scouting matches carries a scouting-only flag, and one also faced in a real match does not
  - [ ] `opponents-views.ts` has a Source facet with the values Any, Faced and Scouting
  - [ ] An offline spec asserts both players appear and every record is equal with and without the scouting match
- **notes:** PR4 (E+F2+F3+G). Plan step E1. A seat stored name-only (the contribution was refused, see T14) still appears here, keyed by name with no player id. The team loader is `team-opponents-server.ts` behind `/dashboard/opponents`; the personal list is not in scope, since personal scouting is refused.

## T19 · E2a · Refit the Opponents table tracks and cells

- **status:** done
- **model:** opus
- **files:** `src/components/dashboard/opponents/opponents-table-layout.ts`, `team-opponents-table.tsx`, `opponent-cells.tsx`, `tests/team-opponents.spec.ts` or a new `tests/opponents-table-layout.spec.ts` (guess)
- **routes:** `/dashboard/opponents`
- **done when:**
  - [ ] The column tracks in `opponents-table-layout.ts` sum to no more than the table's content width at a 1280 viewport, asserted by a spec
  - [ ] The Plays cell renders the short form (for example "R · 2H") with the full words in its hover title
  - [ ] School cells render the full school name with truncation, and the full name stays available on hover
  - [ ] The "Last match" column is headed "Last played" and renders a date for every row
  - [ ] The form strip's empty ticks still render, and the existing keyboard row-navigation spec passes unchanged
- **notes:** PR4. Plan step E2, first half: the changes every row gets. The 2a‴ layout change is approved by the author; ship it with a before/after in the PR description. A separate clipping-fix card may land first on these tracks; if it has, rebase onto its values. Read the design skill's `reference/tables` (through SKILL.md) for the v3 table laws. Dates come from `src/lib/data/match-day.ts`, never `new Date(match.date)`.

## T20 · E2b · Add the scouted group, Source facet and empty state

- **status:** todo
- **model:** opus
- **needs:** T18, T19
- **files:** `src/components/dashboard/opponents/team-opponents-table.tsx`, `opponent-cells.tsx`, `opponents-filter-strip.tsx`, `team-opponents-page-content.tsx`, a new `tests/opponents-scouting-group.spec.ts` (guess)
- **routes:** `/dashboard/opponents`
- **done when:**
  - [ ] Scouting-only opponents render below an `eyebrow-sm` divider reading "Scouted, not yet faced · N", with N equal to the rows under it
  - [ ] A scouted opponent's name is followed by a binoculars icon, and its Faced by cell renders a dash
  - [ ] The filter strip offers the Source facet (Any, Faced, Scouting) and choosing Scouting leaves only scouting rows
  - [ ] With Source set to Scouting and no scouting rows, the Scouting empty state renders
  - [ ] A component spec asserts the divider count, the binoculars and dash, the facet filtering and the empty state
- **notes:** PR4. Plan step E2, second half: everything that exists only because of scouting. Frames 2a‴ and 2c are the reference. Approved layout change; before/after in the PR description. Keep the single consolidated Filter button, and build the empty state from the design skill's `reference/empty-and-loading`.

## T21 · E3 · Add Scouting film to the opponent drawer

- **status:** todo
- **model:** opus
- **needs:** T18
- **files:** `src/components/dashboard/opponents/team-opponent-drawer.tsx`, `tests/drawer-sections.spec.ts` or a new `tests/opponent-drawer-scouting.spec.ts` (guess)
- **routes:** `/dashboard/opponents`
- **done when:**
  - [ ] The drawer renders a "Scouting film" group directly under the head-to-head, listing that opponent's scouting matches
  - [ ] The group is not rendered for an opponent with no scouting matches
  - [ ] The head-to-head figures in the drawer are the same with and without scouting matches
  - [ ] A component spec asserts the group's presence, its absence and its position after the head-to-head
- **notes:** PR4. Plan step E3. The plan gives this step one line, so the row content of the group is not specified: follow the drawer's existing match rows and the artifact (https://claude.ai/artifact/4Kbszg3cziv5FhKUJYaRq2). The 340px rail reuses the roster drawer shell. Adding the group is part of the approved design.

## T22 · F1 · Adopt shared profile header D on the roster profile

- **status:** blocked
- **model:** opus
- **files:** `src/components/dashboard/team/player-profile/profile-rail.tsx`, `src/components/dashboard/team/player-identity.tsx`, `tests/profile-rail.spec.ts`
- **routes:** `/dashboard/team/roster/[playerId]`, `/dashboard/team/roster`
- **done when:**
  - [ ] The avatar carries the program's crest as a badge
  - [ ] The line under the name reads abbreviation · conference with the full school name on hover, and falls back to the short name when the program has no abbreviation
  - [ ] The header shows Record, Lineup and Plays, with Lineup read from `lineup_spot`
  - [ ] Lineup renders its date only when the header is told the player is scouted, and renders no date on the roster profile
  - [ ] `tests/profile-rail.spec.ts` asserts all four, and the link back to Roster is still rendered
- **notes:** PR5 (F1 alone: the roster profile layout change, reviewed on its own). Plan step F1; frames 12a/12b are the before/after. The layout change is approved by the author; attach the before/after to the PR. Everything header D needs is already on `programs` (`school_abbrev`, `conference`, `crest_path`), so no migration. Use `trace-route` first. `player-identity.tsx` is shared by other roster surfaces: don't change what they render.

## T23 · F2 · Build the scouting profile route

- **status:** done
- **model:** fable
- **needs:** T4, T6, T8
- **files:** `src/app/dashboard/opponents/[playerId]/page.tsx` (new), a new loader `src/lib/data/scouted-player-server.ts` (guess), `src/components/dashboard/team/player-profile/profile-frame.tsx`, `profile-rail.tsx`, `MAP.md`, a new `tests/scouted-player-profile.spec.ts` (guess)
- **routes:** `/dashboard/opponents/[playerId]`
- **done when:**
  - [ ] `/dashboard/opponents/[playerId]` exists, reuses `profile-frame.tsx` and `profile-rail.tsx`, and `MAP.md` lists the route
  - [ ] The loader reads the player only through `scouted_player()` and builds season Statistics and Visualizations from that player's seat in the scouting matches the viewer can read
  - [ ] The page calls `notFound()` when `scouted_player()` returns no row, which is what a player in the same program gets
  - [ ] The page renders a Scouting badge beside the header, an "Opponents" breadcrumb, and an "Upload scouting film" primary button built with `advButton()`
  - [ ] A spec asserts the seat mapping (a player in seat two gets seat-two statistics) and the not-found path
- **notes:** PR4. Plan step F2; frame 2d is the reference. Works whether or not F1 (T22, PR5) has landed. Open item carried from the plan: a seat stored name-only (the opponent program manages its own roster) has no `program_players` id, so it has no profile page; Opponents rows for it must not link here. Proposal, not yet confirmed. No service-role client: the SECURITY DEFINER function is the boundary. Read the Next 16 docs in `node_modules/next/dist/docs/` before adding the route, and run `npm run map`. The upload button points at the wizard with the scouting subject from T14.

## T24 · F3 · Add the staff Lineup edit

- **status:** todo
- **model:** sonnet
- **needs:** T4, T23
- **files:** `src/app/dashboard/opponents/[playerId]/page.tsx`, `src/components/dashboard/team/player-profile/profile-rail.tsx` or a new small control beside it (guess), a server action calling `set_scouted_lineup` (guess), `tests/scouted-player-profile.spec.ts`
- **routes:** `/dashboard/opponents/[playerId]`
- **done when:**
  - [ ] The scouting profile renders a Lineup edit control for owner, coach and staff
  - [ ] Saving calls `set_scouted_lineup(p_player_id, p_spot)` as the signed-in user, with no service-role client
  - [ ] The control is not rendered on the roster profile at `/dashboard/team/roster/[playerId]`
  - [ ] A spec asserts the control's presence on the scouting profile and its absence on the roster profile
- **notes:** PR4. Plan step F3. The database refuses non-staff in T4, so the hidden control is a courtesy and the function is the gate. The plan gives this step one line and doesn't specify the control's form: follow the artifact, and stop and ask if it isn't shown there.

## T25 · G1 · Mark scouting on the match page

- **status:** done
- **model:** opus
- **needs:** T8
- **files:** `src/components/dashboard/matches/match-detail/statistics-view.tsx`, `report-title-row.tsx`, `use-match-sides.ts` (all guesses for "the match report header"), a new `tests/match-report-scouting.spec.ts` (guess)
- **routes:** `/dashboard/matches/[matchId]`
- **done when:**
  - [ ] A scouting match renders a Scouting badge beside the Statistics header, and a non-scouting match renders none
  - [ ] Every side label on a scouting match's report shows the player's name and never "You"
  - [ ] The insight summary shown for a scouting match is the observer summary, chosen through `src/lib/data/insight-voice.ts`
  - [ ] A spec asserts the badge, the absence of "You" and the observer voice for a scouting fixture
- **notes:** PR4. Plan step G1. Use `trace-route` first; `matches/[matchId]` is a single page and the report components read `useMatchData()`. T8 already makes `viewerIsYou` false, so most of this is finding labels that hard-code "You". The badge is part of the approved design. `tests/match-report-practice.spec.ts` is the closest existing pattern.

## T26 · G2 · Label scouting uploads in Settings › Usage

- **status:** blocked
- **model:** opus
- **needs:** T6
- **files:** `src/lib/data/usage-server.ts`, `src/lib/data/usage-format.ts`, `src/components/dashboard/settings/program-usage-card.tsx`, `tests/program-usage-card.spec.ts`, `tests/usage-format.spec.ts`
- **routes:** `/dashboard/settings/usage`
- **done when:**
  - [ ] The usage loader reads `matches.scouting` for each ledger entry through `processing_jobs`
  - [ ] A ledger row for a scouting upload renders a "Scouting" label, and a row for any other upload renders none
  - [ ] The usage totals are identical with and without the label, and `FooterMeter.tsx` is not in the diff
  - [ ] A spec asserts the label on a scouting ledger row and its absence on a normal one
- **notes:** PR4. Plan step G2. Scouting hours count against the same monthly budget; this only labels them. A viewer who can see the usage ledger but can't read the match (a player) must not get the match's names from this join; the label is the only thing added.

## T27 · G3 · Document scouting

- **status:** done
- **model:** sonnet
- **needs:** T23
- **files:** `AGENTS.md`, `docs/ui-revamp-guardrails.md`, `MAP.md`
- **done when:**
  - [ ] AGENTS.md's Data flow section says a scouting match (`matches.scouting`) seats no roster player, is readable by program staff only through `can_read_match`, and is counted nowhere a record is counted (`countsTowardRecord`)
  - [ ] `docs/ui-revamp-guardrails.md` states that a scouting upload has no roster seat and that its court-end question uses the typed names
  - [ ] `MAP.md` is regenerated by `npm run map` and lists `/dashboard/opponents/[playerId]`
  - [ ] No `CLAUDE.md` is added
- **notes:** PR4, last. Plan step G3. `GEMINI.md` is a symlink to AGENTS.md, so edit one file. Record the two open items as still open if they haven't been confirmed by then: the name-only seat when the opponent program manages its own roster, and scouting not counting toward setup progress.
