# Scouting uploads: build plan

Design and every decision: https://claude.ai/artifact/4Kbszg3cziv5FhKUJYaRq2.
Each step below is sized for one fresh context and lists the files it touches, what
changes, and how it's verified. Steps within a phase run in order. The phases ship as
the five PRs at the end, all targeting `splitstep-integration`.

## What the live database changes about the design

- **Opponent players already have a registry.** `contribute_opponent_player()` writes a
  `program_players` row under the *opponent's* program (`contributed_by_program_id` =
  ours). That row carries `lineup_spot`, `hand` and `backhand`, and
  `matches.opponent_player_id` points at it. A scouted player uses the same registry.
  Seat two goes in `opponent_player_id`, and seat one gets a new `scouted_player1_id`.
  The scouting profile is keyed by that id, and Lineup is `lineup_spot`, dated by
  `updated_at`.
- **Our staff can't read those rows.** `program_players` RLS is "members of the row's
  program", and contributed opponent rows belong to the opponent's program. The
  profile therefore reads through a SECURITY DEFINER function (step F2).
- **The contribution is refused when the opponent school runs its own roster** (it has
  members). In that case the scouted seat stays name-only: it appears on Opponents,
  but has no profile page or Lineup until we decide otherwise.
- `programs` already has `school_abbrev`, `conference` and `crest_path`, which is
  everything profile header D needs. No new columns.

## Phase A · Database (PR 1)

**A1 · Columns and shape.** New migration `scouting_matches`.
- Files: `supabase/migrations/<ts>_scouting_matches.sql`.
- Change: add `matches.scouting boolean not null default false`,
  `scouted_player1_id uuid → program_players`, `player1_program_id uuid → programs`
  and `player1_school text`. Add the CHECK `matches_scouting_shape`:
  - when `scouting` is true: `player1_id`, `player2_id` and `event_entry_id` are null;
  - when `scouting` is false: the three new seat-one columns are null.
  `program_id` may be null in the CHECK, so personal Coach plans fit later (decision 2).
  The trigger is what refuses personal scouting today. Add a partial index on
  `(program_id) where scouting`. There is no audience column (decision 8).
- Verify: a `tests/database/scouting.test.mjs` (PGlite) case for each CHECK arm.

**A2 · One access rule.** Migration `scouting_access`.
- Change: `public.can_read_match(m matches)`. For scouting rows, a program match is
  readable by owner, coach or staff of that program, and a personal one only by its
  creator. Every other row keeps today's four arms. Point the `matches` SELECT policy
  and `visible_match_ids()` at it. Add the scouting branch to `ask.my_matches()`
  (SECURITY DEFINER, so it skips RLS). Owners also get UPDATE/DELETE on their
  program's scouting rows, because the program owns the film (decision 6).
- Verify (PGlite): owner, coach and staff can read; player, non-member and a demoted
  uploader can't; `points`, `shots` and `match_stats` follow through
  `visible_match_ids()`; `ask.my_matches()` returns nothing to a player.

**A3 · Who may create one.** Migration `scouting_trigger`.
- Change: a new `scouting_upload_refusal(program, uploader)`. It reuses steps 1–3 of
  `upload_eligibility_refusal()` (workspace, approval, the program's upload-policy
  ladder; decision 5), refuses the `player` role outright, and refuses personal
  scouting with "Scouting is for team workspaces for now". In
  `matches_block_client_regraft`, the INSERT branch calls it when `new.scouting`, and
  the UPDATE branch refuses any change to `scouting`. Add `scouting` to the trigger's
  column list. Extend `stamp_match_training_exclusion()` so `scouting` forces
  `exclude_from_training` (decision 7).
- Verify (PGlite): a player insert is refused; an owner-only program refuses a coach;
  a flip in either direction is refused; `exclude_from_training` is stamped.

**A4 · Reading the registry.** Migration `scouted_player_read`.
- Change: `scouted_player(p_player_id)`, SECURITY DEFINER. It returns the registry row
  (name, hand, backhand, `lineup_spot`, `updated_at`, school, abbreviation,
  conference, crest) only when the caller can read at least one scouting match that
  seats it. Also add `set_scouted_lineup(p_player_id, p_spot)` for staff of the
  contributing program. Grants go to `authenticated` only.
- Verify (PGlite): a stranger gets nothing; staff of the contributing program can read
  and set the lineup; a player of that program can't.

**A5 · Apply and regenerate.** Apply A1–A4 through the Supabase MCP to a branch, then
to the live project. Regenerate the TypeScript types. Run `get_advisors` (security)
and expect zero new findings.

## Phase B · Shared contracts (PR 1)

**B1 · One test for "counts as ours".**
- Files: `src/lib/matches/match-type.ts`.
- Change: `isScoutingMatch(row)` and `countsTowardRecord(row)` (not practice and not
  scouting). Add `scouting` to the match row types and the shared select lists.
- Verify: an offline spec for both helpers.

**B2 · Upload contract.**
- Files: `src/lib/workspace/upload-eligibility.ts`,
  `src/lib/services/splitstep/match-athlete.ts`,
  `src/app/api/splitstep/upload-url/handler.ts` (+ `route.ts` select),
  `src/app/api/splitstep/jobs/handler.ts`, `src/lib/services/splitstep/resubmit-job.ts`.
- Change: a `scouting` athlete choice that skips the athlete step but keeps workspace,
  approval, role and policy (matching A3 sentence for sentence). `athleteOnRow()`
  reads `scouting`. The three routes stop refusing scouting with `athlete-required`.
- Verify: an offline spec mirroring A3's cases. Each refusal sentence is identical to
  the SQL one.

**B3 · Whose side is it.**
- Files: `src/lib/data/viewer-side.ts`, `src/lib/data/program-side.ts`,
  `src/lib/data/match-detail-server.ts` (`resolveYouSide`),
  `src/lib/data/match-share-server.ts`, `src/lib/services/mcp/user-reads.ts`,
  `src/lib/data/match-crests.ts`.
- Change: a scouting match has no viewer side, and its report is pinned to seat one.
  `viewerIsYou` is always false, so `insight-voice.ts` picks the observer voice. Seat
  one's crest comes from `player1_program_id`, not the uploading program.
- Verify: an offline spec. A scouting row never resolves to "player1 = you", including
  when the uploader is the creator and both ids are null.

## Phase C · Keep scouting out of "our players" (PR 2)

**C1 · Data layer.** Swap `isPracticeMatch` for `countsTowardRecord` at every call
site in the inventory: `opponents-load.ts:107`, `opponents-server.ts:221/244`,
`player-profile-server.ts:216`, `player-season-server.ts:215`,
`team-roster-server.ts:377`, `team-home-server.ts:583/1241/1386`,
`home-feed-server.ts:199`, `home-recent-data.ts:142`, `home-serve-data.ts:59`,
`match-stats-server.ts:146`, `performance-server.ts:925`, `personal-kpis-server.ts:66`.
Close the leaks too: `home-feed-server.ts` `lastFive`, and `team-home-server.ts`
analysed / new-results / `matchCount` / first report back.
`lib/wizard/actions.ts` `opponentsPlayed` / `playerStyleFromMatches` must skip
scouting. Also decide `setup-progress-server.ts` (proposed: scouting doesn't count
toward setup).
- Verify: each touched loader's existing spec passes, plus a scouting fixture that
  changes no count.

**C2 · Matches list.**
- Files: `matches-page-content.tsx`, `match-card-list.tsx`, `matches-title-row.tsx`,
  `matches-page-server.ts` / `matches-list-types.ts`.
- Change: the outlined `StatePill` "Scouting" in the Draft slot (Draft wins while it's
  a draft). Result is an em dash. Skip scouting in the Won/Lost filter and the sort.
  The title row gets "· N scouting".
- Verify: a component spec, and an eyes-on screenshot at 1280.

**C3 · Ask and MCP.** Split it if it runs long.
- SQL (migration): `ask.matches` gains `scouting` and fills both names. A new
  `ask.scouting_stats` view gives per-player rows by name, and `describe_views`
  documents it.
- TS: in `ask/prompts.ts`, the practice rule becomes "practice and scouting never
  count". Update `mcp/describe.ts` and the `mcp/server.ts` INSTRUCTIONS. The
  `opponent_scouting` tool gains a separate `scouting` block (never folded into the
  record). `list_matches` and `get_match` carry `scouting: true`.
- Verify: `tests/generate-insights-prompt.spec.ts` style pins for the new rule; the
  MCP auth spec still passes.

## Phase D · Upload wizard (PR 3)

**D1 · Model.**
- Files: `new-match-wizard/subject-eligibility.ts`, `useUploadMatchWizard.ts`,
  `utils.ts`, `types.ts`, the seed pages (`matches/new/page.tsx`, `team/upload/page.tsx`).
- Change: `MatchSubject` gains `scouting`. The row writer sets `scouting: true`, null
  ids, and `player1_program_id`/`player1_school`. On save it calls
  `contribute_opponent_player` for each seat that has a directory school and stores
  the ids (`scouted_player1_id`, `opponent_player_id`). Drafts round-trip it.
- Verify: a wizard unit spec covering scouting rows and draft resume.

**D2 · Step 1.**
- Files: `SourceStepContent.tsx`, `RosterMenu.tsx`, `SubjectBar.tsx`.
- Change: a staff-only "Scouting · staff only" section in the For menu, the chosen
  state (binoculars in the avatar slot), and a Scouting subject bar.
- Verify: frames 1a/1b match, and a player never sees the row.

**D3 · Step 4 players.**
- Files: `DetailsStepContent.tsx`, `opponent-team-field.tsx`, `TrimStepContent.tsx`.
- Change: two typed players, each with the existing directory search. The school sits
  under the name (1c′). Add the grey scouting note. The court-end question uses typed
  names, never "You".
- Verify: frames 1c/1c′.

**D4 · Crest in the score grid, all workspaces.** This applies to every upload, so it
gets its own step.
- Files: `ScoreBlock.tsx` (+ the score-grid row component).
- Change: a 20px crest left of each name when that side has a school. When neither side
  has one, no slot is drawn; when only one side has one, the other keeps an empty slot.
- Verify: frames 1c and 1d (personal).

## Phase E · Opponents (PR 4)

**E1 · Loader.**
- Files: `opponents-load.ts`, `team-opponents.ts`, `opponents-server.ts`,
  `opponents-views.ts`.
- Change: scouting matches add both seats as opponents, kept out of Record, head-to-head
  and the "no roster player" footnote. A scouting-only flag groups them. Add a Source
  facet (Any · Faced · Scouting).
- Verify: an offline spec. A scouting match changes no record, and both players appear.

**E2 · Table 2a‴.** The layout change is approved; ship it with a before/after.
- Files: `opponents-table-layout.ts`, `team-opponents-table.tsx`, `opponent-cells.tsx`,
  `opponents-filter-strip.tsx`, `team-opponents-page-content.tsx`.
- Change:
  - tracks that fit 1280 (coordinate with the separate clipping-fix card if it lands
    first);
  - Plays as "R · 2H" (full words on hover);
  - full school names that truncate;
  - Last match becomes a "Last played" date for every row;
  - an `eyebrow-sm` "Scouted, not yet faced · N" divider;
  - binoculars after the name, a dash under Faced by;
  - the Source facet, and the Scouting empty state.
  Form-strip empty ticks stay.
- Verify: frame 2a‴ at 1280, the empty state 2c, and keyboard row navigation intact.

**E3 · Drawer.** `team-opponent-drawer.tsx`: a "Scouting film" group under the
head-to-head.

## Phase F · Profiles

**F1 · Shared header D (PR 5, its own change).**
- Files: `team/player-profile/profile-rail.tsx`, `player-identity.tsx`.
- Change:
  - the crest badge on the avatar;
  - abbreviation · conference under the name (full name on hover; the short name when
    there's no abbreviation);
  - Record / Lineup / Plays, with Lineup from `lineup_spot`, dated only for scouted
    players.
  The roster profile adopts it.
- Verify: the 12a/12b before/after, and Roster still links.

**F2 · Scouting profile (PR 4).**
- Files: new route `src/app/dashboard/opponents/[playerId]/` reusing `profile-frame.tsx`
  and `profile-rail.tsx`, a loader that reads through `scouted_player()` and the
  visible scouting matches, and `npm run map`.
- Change: the season Statistics and Visualizations come from that player's seat. Add the
  Scouting badge beside the header, an "Opponents" breadcrumb, and an "Upload scouting
  film" primary.
- Verify: frame 2d. A player in the same program gets a 404.

**F3 · Edit Lineup.** A staff-only control on the profile, calling `set_scouted_lineup`.

## Phase G · Match page and hours (PR 4)

**G1 · Match page.** The Scouting badge beside the Statistics header, names in place of
"You", and the observer voice. Files: the match report header in
`matches/match-detail/`.

**G2 · Usage ledger.** Settings › Usage labels scouting uploads (join
`processing_jobs → matches.scouting`). The footer meter is unchanged.

**G3 · Docs.** AGENTS.md data-flow note, `docs/ui-revamp-guardrails.md` (scouting has
no roster seat), and `npm run map`.

## PR slicing and order

| PR | Steps | Why this boundary |
|---|---|---|
| 1 | A1–A5, B1–B3 | Schema and contracts with no UI. Safe to ship dark, because nothing creates a scouting row yet. |
| 2 | C1–C3 | Every reader is safe before the first scouting row can exist. |
| 3 | D1–D4 | Creating scouting matches turns on here. |
| 4 | E1–E3, F2–F3, G1–G3 | Where scouting shows up. |
| 5 | F1 | The roster profile layout change, reviewed on its own. |

PR 2 must merge before PR 3. Otherwise the first real scouting upload would count in
Team Home and records.

## Test strategy

- **Database:** a new `tests/database/scouting.test.mjs` on PGlite (`npm run
  test:database`). It covers the CHECK, `can_read_match` across roles, the trigger
  refusals, `exclude_from_training`, and both registry functions. This is the main
  proof that players and non-members can't read scouting film.
- **Offline specs:** eligibility parity with SQL, side resolution, `countsTowardRecord`,
  opponents loader grouping, and the C3 prompt-rule pins.
- **UI:** each PR's changed pages go through `/pr-check` Stage 3b (eyes-on, verifier
  account), compared against the artifact's frames at 1280×800. Each layout change
  (D4, E2, F1) carries its before/after.
- **Live DB:** no live specs against production (the `LIVE_DB_ALLOW_PROD` rule). Migrations
  are proved on a Supabase branch first.
- **Gate per PR:** `npm run typecheck`, `npm run lint`, `npm run format:check`,
  `npm run test`, `npm run test:database`.

## Open before build

- When the opponent school manages its own roster, `contribute_opponent_player`
  refuses. The proposal is to keep that seat name-only (no profile or Lineup).
  Confirm it, or decide to match their existing roster row by name.
- `setup-progress-server.ts`: proposed that scouting doesn't count toward team setup.
- Juniors (decision 9): check against the junior video terms before launch.
